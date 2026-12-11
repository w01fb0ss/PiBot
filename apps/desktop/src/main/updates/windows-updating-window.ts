import { spawn } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join, win32 } from "node:path";
import type { Logger } from "@pibot/observability";

/**
 * Exists from 「立即重启」 until a Pi Bot (the new version, or the old one coming back) starts and
 * removes it; the 「正在更新」 helper closes as soon as it is gone.
 */
const MARKER = "update-in-progress";

export interface UpdatingWindowContent {
  title: string;
  detail: string;
  /** Resolved theme token values (#rrggbb) for the theme in use right now. */
  colors: {
    background: string;
    text: string;
    muted: string;
    border: string;
    track: string;
    accent: string;
  };
  font: string;
}

/** Called by every starting Pi Bot: whichever version comes up, the update wait is over. */
export async function clearUpdatingWindow(dataDir: string) {
  await rm(join(dataDir, MARKER), { force: true });
}

/**
 * Windows runs the NSIS installer only after this process has quit, and the install takes a few
 * minutes with nothing of Pi Bot on screen. A small window from the PowerShell that ships with
 * Windows outlives the app without locking any installed file (a second Electron process would run
 * from the folder being replaced, and the installer stops every process started from there).
 *
 * It closes when the marker is removed, when this app has quit and no installer has run for a
 * while (the install failed, or the new version never started), or after ten minutes.
 */
export async function showUpdatingWindow(options: {
  systemRoot: string | undefined;
  dataDir: string;
  appPid: number;
  /** The downloaded installer; its process tells the helper the install is still going. */
  installer: string | undefined;
  /** Pi Bot's executable, for the window's icon. */
  icon: string;
  content: UpdatingWindowContent;
  logger: Pick<Logger, "info" | "warn">;
}): Promise<{ close(): Promise<void> } | undefined> {
  const { systemRoot, logger } = options;
  if (!systemRoot || !win32.isAbsolute(systemRoot)) return undefined;
  const marker = join(options.dataDir, MARKER);
  const installerName = options.installer ? win32.basename(options.installer, ".exe") : "";
  const payload = {
    marker,
    pid: options.appPid,
    installer: /^[^\\/:*?"<>|\p{Cc}]{1,200}$/u.test(installerName) ? installerName : "",
    icon: options.icon,
    ...options.content,
  };
  const close = () =>
    clearUpdatingWindow(options.dataDir).catch(() => {
      // The helper still closes once the installer is gone or after its time limit.
      logger.warn("Update window marker could not be removed");
    });
  try {
    await writeFile(marker, "", { mode: 0o600 });
    const system32 = win32.join(systemRoot, "System32");
    const powershell = win32.join(system32, "WindowsPowerShell", "v1.0", "powershell.exe");
    const encoded = Buffer.from(updatingWindowScript(payload), "utf16le").toString("base64");
    // A detached PowerShell has no console, and its host quits before running anything; an
    // attached one sits in Node's kill-on-close job and dies with this app. So a short attached
    // launcher starts the window with Start-Process: that child gets its own hidden console and
    // leaves the job (Node's job allows silent breakaway), outliving the app as it must.
    const launch = [
      "$ErrorActionPreference = 'Stop'",
      `Start-Process -FilePath ${psQuote(powershell)} -WorkingDirectory ${psQuote(system32)} -WindowStyle Hidden -ArgumentList '-NoLogo','-NoProfile','-NonInteractive','-Sta','-EncodedCommand','${encoded}'`,
    ].join("; ");
    const started = await new Promise<boolean>((resolve) => {
      const child = spawn(
        powershell,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", launch],
        {
          // Never started from (and so never holding open) the install folder.
          cwd: system32,
          stdio: "ignore",
          windowsHide: true,
        },
      );
      // The app quits right after this; the launcher must have handed over before then.
      const timer = setTimeout(() => {
        child.kill();
        resolve(false);
      }, 20_000);
      child.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    });
    if (!started) {
      logger.warn("Update window could not start");
      await close();
      return undefined;
    }
    logger.info("Update window shown");
    return { close };
  } catch {
    logger.warn("Update window could not start");
    await close();
    return undefined;
  }
}

function psQuote(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function updatingWindowScript(payload: object) {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  return [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    `$p = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`,
    "Add-Type -AssemblyName System.Windows.Forms, System.Drawing",
    // In-memory P/Invoke (no Add-Type C# compile); every use below is optional.
    "$u = $null",
    "try {",
    "  $asm = [AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('PiBotUpdatingWin32'), [Reflection.Emit.AssemblyBuilderAccess]::Run)",
    "  $tb = $asm.DefineDynamicModule('M').DefineType('U32', 'Public,Abstract,Sealed')",
    "  function Def($dll, $name, $ret, [Type[]]$params) {",
    "    $m = $tb.DefinePInvokeMethod($name, $dll, [Reflection.MethodAttributes]'Public,Static,PinvokeImpl', [Reflection.CallingConventions]::Standard, $ret, $params, [Runtime.InteropServices.CallingConvention]::Winapi, [Runtime.InteropServices.CharSet]::Unicode)",
    "    $m.SetImplementationFlags([Reflection.MethodImplAttributes]::PreserveSig)",
    "  }",
    "  Def 'user32.dll' 'SetProcessDPIAware' ([bool]) @()",
    "  Def 'user32.dll' 'ShowWindow' ([bool]) @([IntPtr], [int])",
    "  Def 'user32.dll' 'GetWindowRect' ([bool]) @([IntPtr], [int[]])",
    "  Def 'user32.dll' 'SetWindowPos' ([bool]) @([IntPtr], [IntPtr], [int], [int], [int], [int], [uint32])",
    "  Def 'dwmapi.dll' 'DwmSetWindowAttribute' ([int]) @([IntPtr], [int], [int[]], [int])",
    "  $u = $tb.CreateType()",
    "  [void]$u::SetProcessDPIAware()",
    "} catch { $u = $null }",
    "function Col($hex) { [Drawing.ColorTranslator]::FromHtml($hex) }",
    "$form = New-Object Windows.Forms.Form",
    "$form.FormBorderStyle = 'None'",
    "$form.ShowInTaskbar = $false",
    "$form.StartPosition = 'Manual'",
    "$form.TopMost = $true",
    "$form.Text = $p.title",
    "$form.BackColor = Col $p.colors.background",
    "$g = $form.CreateGraphics(); $s = $g.DpiX / 96; $g.Dispose()",
    "function S([double]$v) { [int][Math]::Round($v * $s) }",
    "$form.ClientSize = New-Object Drawing.Size((S 380), (S 116))",
    "$left = S 20",
    "try {",
    "  $icon = [Drawing.Icon]::ExtractAssociatedIcon($p.icon)",
    "  $pic = New-Object Windows.Forms.PictureBox",
    "  $pic.SizeMode = 'Zoom'",
    "  $pic.Image = $icon.ToBitmap()",
    "  $pic.Bounds = New-Object Drawing.Rectangle((S 20), (S 24), (S 32), (S 32))",
    "  $form.Controls.Add($pic)",
    "  $left = S 66",
    "} catch {}",
    "function Add-Line($value, $size, $style, $color, $top, $height) {",
    "  $l = New-Object Windows.Forms.Label",
    "  $l.UseMnemonic = $false",
    "  $l.AutoEllipsis = $true",
    "  $l.Text = $value",
    "  $l.Font = New-Object Drawing.Font($p.font, $size, $style)",
    "  $l.ForeColor = Col $color",
    "  $l.BackColor = $form.BackColor",
    "  $l.Bounds = New-Object Drawing.Rectangle($left, (S $top), ($form.ClientSize.Width - $left - (S 20)), (S $height))",
    "  $form.Controls.Add($l)",
    "}",
    "Add-Line $p.title 11.5 ([Drawing.FontStyle]::Bold) $p.colors.text 20 26",
    "Add-Line $p.detail 9 ([Drawing.FontStyle]::Regular) $p.colors.muted 48 22",
    // An indeterminate bar in the theme's accent; WinForms' own marquee ignores custom colours.
    "$track = New-Object Windows.Forms.Panel",
    "$track.BackColor = Col $p.colors.track",
    "$track.Bounds = New-Object Drawing.Rectangle((S 20), (S 88), ($form.ClientSize.Width - (S 40)), [Math]::Max(2, (S 3)))",
    "$block = New-Object Windows.Forms.Panel",
    "$block.BackColor = Col $p.colors.accent",
    "$block.Bounds = New-Object Drawing.Rectangle((-(S 90)), 0, (S 90), $track.Height)",
    "$track.Controls.Add($block)",
    "$form.Controls.Add($track)",
    "$script:framed = $false",
    "$form.Add_Paint({ param($sender, $e) if (-not $script:framed) { $pen = New-Object Drawing.Pen((Col $p.colors.border), 1); $e.Graphics.DrawRectangle($pen, 0, 0, $form.ClientSize.Width - 1, $form.ClientSize.Height - 1); $pen.Dispose() } })",
    "function Center {",
    "  $wa = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position).WorkingArea",
    "  $form.Location = New-Object Drawing.Point(($wa.X + [int](($wa.Width - $form.Width) / 2)), ($wa.Y + [int](($wa.Height - $form.Height) / 2)))",
    "}",
    // The installer's own window opens behind other apps, and its dialogs (retry, cancel) are
    // centred over it: raise it once, and sit just above or below it so nothing of it is covered.
    "$script:raised = [IntPtr]::Zero",
    "function Place($hwnd) {",
    "  $r = New-Object int[] 4",
    "  if ($hwnd -eq [IntPtr]::Zero -or -not $u -or -not $u::GetWindowRect($hwnd, $r)) { $form.TopMost = $true; return }",
    "  if ($script:raised -ne $hwnd) {",
    "    $script:raised = $hwnd",
    "    [void]$u::SetWindowPos($hwnd, [IntPtr]::new(-1), 0, 0, 0, 0, [uint32]0x0013)",
    "    [void]$u::SetWindowPos($hwnd, [IntPtr]::new(-2), 0, 0, 0, 0, [uint32]0x0013)",
    "  }",
    "  $wa = [Windows.Forms.Screen]::FromHandle($hwnd).WorkingArea",
    "  $x = [Math]::Min([Math]::Max($r[0] + [int](($r[2] - $r[0] - $form.Width) / 2), $wa.Left), $wa.Right - $form.Width)",
    "  $y = $r[1] - (S 12) - $form.Height",
    "  if ($y -lt $wa.Top) { $y = $r[3] + (S 12) }",
    "  if ($y + $form.Height -gt $wa.Bottom) { $form.TopMost = $false; return }",
    "  $form.Location = New-Object Drawing.Point($x, $y)",
    "  $form.TopMost = $true",
    "}",
    "$deadline = [DateTime]::UtcNow.AddMinutes(10)",
    "$script:appGone = $false",
    "$script:quietSince = $null",
    "$script:beside = [IntPtr]::Zero",
    "$pattern = [Management.Automation.WildcardPattern]::Escape([string]$p.installer)",
    "$poll = New-Object Windows.Forms.Timer",
    "$poll.Interval = 500",
    "$poll.Add_Tick({",
    "  try {",
    "    if (-not (Test-Path -LiteralPath $p.marker) -or [DateTime]::UtcNow -gt $deadline) { $form.Close(); return }",
    "    if (-not $script:appGone) { $script:appGone = -not (Get-Process -Id $p.pid -ErrorAction SilentlyContinue) }",
    "    $running = @(if ($pattern) { Get-Process -Name $pattern -ErrorAction SilentlyContinue })",
    "    if (-not $script:appGone -or $running.Count -gt 0) { $script:quietSince = $null }",
    "    elseif (-not $script:quietSince) { $script:quietSince = [DateTime]::UtcNow }",
    "    elseif (([DateTime]::UtcNow - $script:quietSince).TotalSeconds -gt 90) { $form.Close(); return }",
    "    $hwnd = [IntPtr]::Zero",
    "    foreach ($i in $running) { if ($i.MainWindowHandle -ne [IntPtr]::Zero) { $hwnd = $i.MainWindowHandle; break } }",
    "    if ($hwnd -ne [IntPtr]::Zero) { Place $hwnd }",
    "    elseif ($script:beside -ne [IntPtr]::Zero) { Center; $form.TopMost = $true }",
    "    $script:beside = $hwnd",
    "  } catch { $form.Close() }",
    "})",
    "$anim = New-Object Windows.Forms.Timer",
    "$anim.Interval = 30",
    "$anim.Add_Tick({ $x = $block.Left + [Math]::Max(1, (S 4)); if ($x -gt $track.Width) { $x = -$block.Width }; $block.Left = $x })",
    "Center",
    "$form.Show()",
    "if ($u) {",
    // A hidden start makes Windows apply SW_HIDE to the first ShowWindow call; show it again.
    "  [void]$u::ShowWindow($form.Handle, 5)",
    // Windows 11 rounds the corners and draws a border in the theme colour; Windows 10 refuses
    // both, so the window keeps its own one-pixel frame.
    "  try {",
    "    $round = $u::DwmSetWindowAttribute($form.Handle, 33, [int[]]@(2), 4)",
    "    $c = Col $p.colors.border",
    "    $edge = $u::DwmSetWindowAttribute($form.Handle, 34, [int[]]@([int]$c.R -bor ([int]$c.G -shl 8) -bor ([int]$c.B -shl 16)), 4)",
    "    if ($round -eq 0 -and $edge -eq 0) { $script:framed = $true; $form.Invalidate() }",
    "  } catch {}",
    "}",
    "$form.Activate()",
    "$poll.Start()",
    "$anim.Start()",
    "[Windows.Forms.Application]::Run($form)",
    "} catch { exit 1 }",
  ].join("\n");
}
