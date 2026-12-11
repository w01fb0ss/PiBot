import { execFile } from "node:child_process";
import { ComputerError } from "../core/errors.ts";
import type { WindowInfo } from "../core/types.ts";

/**
 * Restores and activates a specific Windows HWND. After the user clicks Allow in Pi Bot's window,
 * Pi Bot holds Windows' foreground lock, so a plain SetForegroundWindow from a helper process is
 * ignored. Attaching briefly to the current foreground thread (and retrying once with a transient
 * HWND_TOPMOST/HWND_NOTOPMOST toggle) lets AllowSetForegroundWindow + SetForegroundWindow succeed
 * without injecting synthetic keys.
 */
export function restoreWindowsWindow(window: WindowInfo, signal: AbortSignal): Promise<void> {
  const ownerPid = window.hostPid ?? window.pid;
  const appPid = window.pid;
  if (
    !Number.isSafeInteger(ownerPid) ||
    ownerPid <= 0 ||
    !Number.isSafeInteger(appPid) ||
    appPid <= 0 ||
    !/^\d{1,20}$/.test(window.id)
  )
    throw new ComputerError("window_not_found", "window_identity_invalid");
  // Only native numeric identifiers enter this fixed script; no model text or titles.
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PiBotWindow {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(uint dwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
'@
$h = [IntPtr]([long]::Parse('${window.id}'))
[uint32]$actualOwnerPid = 0
$targetThread = [PiBotWindow]::GetWindowThreadProcessId($h, [ref]$actualOwnerPid)
if ($targetThread -eq 0 -or $actualOwnerPid -ne ${ownerPid}) { exit 1 }
function Test-IsFront {
  # ShowWindowAsync returns before the restore finishes: a window that is still minimized is not
  # in front yet, or the action retried right after "bring to front" finds it minimized again.
  for ($wait = 0; $wait -lt 30 -and [PiBotWindow]::IsIconic($h); $wait++) { Start-Sleep -Milliseconds 50 }
  if ([PiBotWindow]::IsIconic($h)) { return $false }
  $fg = [PiBotWindow]::GetForegroundWindow()
  if ($fg -eq $h) { return $true }
  if ($fg -eq [IntPtr]::Zero) { return $false }
  [uint32]$fgPid = 0
  [void][PiBotWindow]::GetWindowThreadProcessId($fg, [ref]$fgPid)
  return ($fgPid -eq ${ownerPid} -or $fgPid -eq ${appPid})
}
$initialCmd = if ([PiBotWindow]::IsIconic($h)) { 9 } else { 5 }
[void][PiBotWindow]::ShowWindowAsync($h, $initialCmd)
if (Test-IsFront) { exit 0 }
[void][PiBotWindow]::SetForegroundWindow($h)
if (Test-IsFront) { exit 0 }
$SWP_FLAGS = [uint32](0x0001 -bor 0x0002 -bor 0x0040)
$HWND_TOPMOST = [IntPtr](-1)
$HWND_NOTOPMOST = [IntPtr](-2)
for ($attempt = 0; $attempt -lt 2; $attempt++) {
  $fg = [PiBotWindow]::GetForegroundWindow()
  [uint32]$fgPid = 0
  $fgThread = if ($fg -ne [IntPtr]::Zero) { [PiBotWindow]::GetWindowThreadProcessId($fg, [ref]$fgPid) } else { [uint32]0 }
  $curThread = [PiBotWindow]::GetCurrentThreadId()
  $attachedFg = $false
  $attachedTarget = $false
  $raisedTopmost = $false
  try {
    if ($fgThread -ne 0 -and $fgThread -ne $curThread) {
      $attachedFg = [PiBotWindow]::AttachThreadInput($curThread, $fgThread, $true)
    }
    if ($targetThread -ne $curThread -and $targetThread -ne $fgThread) {
      $attachedTarget = [PiBotWindow]::AttachThreadInput($curThread, $targetThread, $true)
    }
    [void][PiBotWindow]::AllowSetForegroundWindow([uint32]${ownerPid})
    if (${appPid} -ne ${ownerPid}) {
      [void][PiBotWindow]::AllowSetForegroundWindow([uint32]${appPid})
    }
    $cmd = if ([PiBotWindow]::IsIconic($h)) { 9 } else { 5 }
    [void][PiBotWindow]::ShowWindow($h, $cmd)
    if ($attempt -eq 1) {
      $raisedTopmost = [PiBotWindow]::SetWindowPos($h, $HWND_TOPMOST, 0, 0, 0, 0, $SWP_FLAGS)
    }
    [void][PiBotWindow]::BringWindowToTop($h)
    [void][PiBotWindow]::SetForegroundWindow($h)
  } finally {
    if ($raisedTopmost) {
      [void][PiBotWindow]::SetWindowPos($h, $HWND_NOTOPMOST, 0, 0, 0, 0, $SWP_FLAGS)
    }
    if ($attachedTarget) { [void][PiBotWindow]::AttachThreadInput($curThread, $targetThread, $false) }
    if ($attachedFg) { [void][PiBotWindow]::AttachThreadInput($curThread, $fgThread, $false) }
  }
  Start-Sleep -Milliseconds 80
  if (Test-IsFront) { exit 0 }
}
`;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    execFile(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      // A cold PowerShell alone took tens of seconds on a busy machine; the user already chose to
      // bring the window forward, so waiting is better than failing the step.
      { timeout: 30_000, windowsHide: true, signal, maxBuffer: 16 * 1024 },
      (error) => {
        if (error)
          reject(
            new ComputerError(
              signal.aborted ? "cancelled" : "driver_error",
              "window_restore_failed",
            ),
          );
        else resolve();
      },
    );
  });
}
