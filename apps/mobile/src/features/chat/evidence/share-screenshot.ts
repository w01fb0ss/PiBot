import { CryptoDigestAlgorithm, digest, randomUUID } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { AppState, Platform } from "react-native";
import {
  encodeRedactedScreenshot,
  readScreenshotPng,
  ScreenshotError,
  type ScreenshotMask,
} from "./screenshot-png.ts";

export type ReviewedScreenshot = ReturnType<typeof readScreenshotPng> & { digest: string };

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes));
  return Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("");
}

// Android's shareAsync resolves the same way whether the person closed the sheet or the system
// refused to show it (seen on a phone held by Factory Reset Protection), so "nothing happened"
// looked like success. Opening the sheet pauses our activity; a share that never left the
// foreground, or came back faster than a person can read and close a sheet, was not shown.
const MIN_SHEET_MS = 600;

function watchShareSheet() {
  const started = Date.now();
  let left = false;
  let elapsed = 0;
  const leave = () => {
    left = true;
  };
  const subscriptions = [
    AppState.addEventListener("change", (state) => {
      if (state !== "active") leave();
    }),
    AppState.addEventListener("blur", leave),
  ];
  return {
    stop() {
      elapsed = Date.now() - started;
      for (const subscription of subscriptions) subscription.remove();
    },
    shown: () => left && elapsed >= MIN_SHEET_MS,
  };
}

export async function reviewScreenshot(base64: string): Promise<ReviewedScreenshot> {
  const reviewed = readScreenshotPng(base64);
  return { ...reviewed, digest: await sha256(reviewed.bytes) };
}

export async function shareRedactedScreenshot(
  source: ReviewedScreenshot,
  masks: readonly ScreenshotMask[],
  options?: { signal?: AbortSignal },
): Promise<void> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  if (!(await isAvailableAsync())) throw new ScreenshotError("share_unavailable");
  signal?.throwIfAborted();
  // Snapshot before crossing an async native API. Hash exactly the bytes that will be encoded.
  const bytes = source.bytes.slice();
  if ((await sha256(bytes)) !== source.digest) throw new ScreenshotError("image_changed");
  signal?.throwIfAborted();
  const data = encodeRedactedScreenshot(bytes, masks);
  const folder = new Directory(Paths.cache, `pibot-evidence-${randomUUID()}`);
  let sheet: ReturnType<typeof watchShareSheet> | undefined;
  try {
    folder.create();
    const copy = new File(folder, "pibot-evidence-redacted.png");
    copy.create();
    await copy.write(data);
    signal?.throwIfAborted();
    // Expo exposes no recipient or send confirmation; at best we learn the sheet was shown.
    // iOS presents the sheet inside the app and resolves only after it closes: no check there.
    if (Platform.OS === "android") sheet = watchShareSheet();
    try {
      await shareAsync(copy.uri, { mimeType: "image/png", UTI: "public.png" });
    } finally {
      sheet?.stop();
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ScreenshotError("share_failed");
  } finally {
    try {
      if (folder.exists) folder.delete();
    } catch {
      // Preserve the share outcome if cache cleanup fails. Only the redacted copy was written.
      console.warn(JSON.stringify({ module: "evidence-export", code: "cache_cleanup_failed" }));
    }
  }
  if (sheet && !sheet.shown()) throw new ScreenshotError("share_not_shown");
}
