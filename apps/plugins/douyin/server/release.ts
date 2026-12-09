// The official Douyin Open Platform CLI (closed source, ByteDance), pinned and verified.
import type { PinnedArchiveSpec, PinnedRelease } from "@pibot/plugin-sdk";

/**
 * Pinned release. Archives and `SHA256SUMS-<version>` are versioned files on the official CDN, so
 * the digests live in code instead of trusting a manifest fetched at install time. 1.0.12 was
 * still the latest on 2026-12-05 (official version endpoint). Bump all values together after
 * reading the new release's help and bundled skill.
 */
export const DOUYIN_CLI_VERSION = "1.0.12";
export const DOUYIN_RUNTIME_NAME = "douyin-open-cli";
const RELEASE_BASE = "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli";
export const DOWNLOAD_HOST = "lf-aihub.douyinpic.com";
const RELEASES = {
  "darwin-amd64": [10143280, "9c9d56f3c1d2b1f4f435a076843754f432bfeef33695582338678156ea8f11a0"],
  "darwin-arm64": [9579530, "fdf9dba0a5b3831c256dc6ac3dc3bf87d56c0c89b132ba08a1944ccd84f4138a"],
  "linux-amd64": [10107366, "a8b0ab5a509578f9fcf4fa7539afb4931a71bdec45dd77859fd4316bb6ca7cf1"],
  "linux-arm64": [8582647, "b29a543193581d004aff43f239304b319cb955bda3e6ba58082033211883faf8"],
  "windows-amd64": [10067051, "4b591df97558135e681aa449396fe9a629fae6fb9c3b1d02972c873ac85ce77b"],
  "windows-arm64": [8575382, "6fe392cb02bf2249c0b803df9fff40362c45b9cdfc01788a1ad624b8c88c9643"],
} as const;

/** The official installer's own whitelist (install.sh): binary + SKILL.md + lowercase reference pages. */
export function douyinArchiveSpec(binaryName: string): PinnedArchiveSpec {
  return {
    binaryName,
    extraFilePattern:
      /^skills\/douyin-open-cli\/(SKILL\.md|references\/(?:[a-z0-9][a-z0-9-]*\/)*[a-z0-9][a-z0-9-]*\.md)$/,
    extraDirectoryPattern:
      /^skills\/(?:douyin-open-cli\/(?:references\/(?:[a-z0-9][a-z0-9-]*\/)*)?)?$/,
    extraPrefixStrip: "skills/douyin-open-cli/",
    requiredExtraFile: "SKILL.md",
    maxBinaryBytes: 64 * 1024 * 1024,
    maxExtraFileBytes: 1024 * 1024,
    maxExtraFiles: 64,
  };
}

export type DouyinSupport =
  | { supported: true; release: PinnedRelease }
  | {
      supported: false;
      reason:
        | "douyin_platform_unsupported"
        | "douyin_device_sdk_unsupported"
        | "douyin_linux_pending";
    };

/**
 * macOS and Windows only for now. Linux arm64's device SDK cannot sign in (official auth.md);
 * Linux x64 is meant to run inside the sandbox, which is not verified yet, so it is reported
 * explicitly rather than run outside it.
 */
export function douyinSupport(platform: NodeJS.Platform, arch: string): DouyinSupport {
  const os = { darwin: "darwin", linux: "linux", win32: "windows" }[
    platform as "darwin" | "linux" | "win32"
  ];
  const cpu = arch === "x64" ? "amd64" : arch === "arm64" ? "arm64" : undefined;
  if (!os || !cpu) return { supported: false, reason: "douyin_platform_unsupported" };
  if (os === "linux")
    return {
      supported: false,
      reason: cpu === "arm64" ? "douyin_device_sdk_unsupported" : "douyin_linux_pending",
    };
  const [bytes, sha256] = RELEASES[`${os}-${cpu}` as keyof typeof RELEASES];
  const archive = os === "windows" ? "zip" : "tar.gz";
  return {
    supported: true,
    release: {
      url: `${RELEASE_BASE}/douyin-open-cli-${DOUYIN_CLI_VERSION}-${os}-${cpu}.${archive}`,
      allowedHost: DOWNLOAD_HOST,
      bytes,
      sha256,
      archive,
      binary: os === "windows" ? "douyin-open-cli.exe" : "douyin-open-cli",
    },
  };
}
