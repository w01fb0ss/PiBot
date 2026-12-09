// Generic installer for pinned, checksum-verified plugin binaries.
// Installs strictly inside the plugin's own data directory, locks version dir & binary read-only
// (0500), never writes an installer receipt, and verifies binary SHA-256 before every run.
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { PluginSignInProgress } from "@pibot/protocol-base";
import type { PluginAuditEvent } from "../server/stdio.ts";
import {
  extractPinnedTarGz,
  extractPinnedZip,
  PinnedArchiveError,
  type PinnedArchiveSpec,
} from "./archive.ts";
import { downloadPinnedArchive, PinnedDownloadError } from "./download.ts";

const DOWNLOAD_TIMEOUT_MS = 180_000;
const DIGEST_FILE = "binary.sha256";
const SHA256_HEX = /^[a-f0-9]{64}$/;

export type PinnedInstallFailure =
  | "download_failed"
  | "checksum_mismatch"
  | "archive_invalid"
  | "install_changed";

export class PinnedInstallError extends Error {
  constructor(readonly reason: PinnedInstallFailure) {
    super(reason);
  }
}

export interface PinnedRelease {
  url: string;
  allowedHost: string;
  bytes: number;
  sha256: string;
  archive: "tar.gz" | "zip";
  binary: string;
}

export interface InstalledPinnedBinary {
  binary: string;
  runtimeRoot: string;
  stateDir: string;
}

export interface PinnedInstallerOptions {
  /** Injectable downloader for offline tests; production uses downloadPinnedArchive. */
  downloadArchive?: (options: {
    url: string;
    allowedHost: string;
    expectedBytes: number;
    expectedSha256: string;
    signal: AbortSignal;
    env?: NodeJS.ProcessEnv;
    onProgress?: (progress: { receivedBytes: number; totalBytes: number; percent: number }) => void;
  }) => Promise<Buffer>;
  /** Optional extra-file subdirectory name inside the version directory (default "skill"). */
  extraDirName?: string;
  /** Source env for proxy resolution during download. */
  env?: NodeJS.ProcessEnv;
  onProgress?: (progress: PluginSignInProgress) => void;
  onAudit?: (event: { event: PluginAuditEvent; resultCode?: string }) => Promise<void> | void;
}

const missing = (error: NodeJS.ErrnoException) => {
  if (error.code !== "ENOENT") throw error;
  return undefined;
};

/** Case-insensitive drive letter comparison on Windows, matching Pi Bot's three-platform rule. */
export function normalizeForContainment(path: string, platform: NodeJS.Platform): string {
  if (platform !== "win32") return path;
  return /^[a-z]:/i.test(path) ? `${path[0]?.toUpperCase()}${path.slice(1)}` : path;
}

export function isPathWithin(root: string, target: string, platform: NodeJS.Platform): boolean {
  const rest = relative(
    normalizeForContainment(root, platform),
    normalizeForContainment(target, platform),
  );
  return rest !== "" && !rest.startsWith("..") && !isAbsolute(rest);
}

export class PinnedBinaryInstaller {
  private flight: Promise<InstalledPinnedBinary> | undefined;
  private readonly root: string;
  private readonly versionDir: string;
  readonly stateDir: string;
  private readonly downloadArchive: NonNullable<PinnedInstallerOptions["downloadArchive"]>;
  private readonly extraDirName: string;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly onProgress?: PinnedInstallerOptions["onProgress"];
  private readonly onAudit?: PinnedInstallerOptions["onAudit"];

  constructor(
    dataDir: string,
    runtimeName: string,
    private readonly version: string,
    private readonly release: PinnedRelease,
    private readonly archiveSpec: PinnedArchiveSpec,
    private readonly platform: NodeJS.Platform,
    options: PinnedInstallerOptions = {},
  ) {
    this.root = join(dataDir, "runtimes", runtimeName);
    this.versionDir = join(this.root, version);
    this.stateDir = join(dataDir, "state");
    this.downloadArchive = options.downloadArchive ?? downloadPinnedArchive;
    this.extraDirName = options.extraDirName ?? "skill";
    this.env = options.env;
    this.onProgress = options.onProgress;
    this.onAudit = options.onAudit;
  }

  private get binary() {
    return join(this.versionDir, this.release.binary);
  }

  private async emitAudit(event: PluginAuditEvent, resultCode?: string) {
    try {
      await this.onAudit?.({ event, ...(resultCode ? { resultCode } : {}) });
    } catch {
      // Audit reporting failure never weakens a security check.
    }
  }

  /**
   * Undefined while nothing is installed; throws `install_changed` and emits `runtime_tampered`
   * whenever the installed binary fails its SHA-256 or path-containment check.
   */
  async status(signal: AbortSignal): Promise<InstalledPinnedBinary | undefined> {
    const info = await lstat(this.binary).catch(missing);
    if (!info) return undefined;
    const digestPath = join(this.versionDir, DIGEST_FILE);
    const [dirInfo, digestInfo] = await Promise.all([
      lstat(this.versionDir).catch(missing),
      lstat(digestPath).catch(missing),
    ]);
    if (
      !dirInfo?.isDirectory() ||
      dirInfo.isSymbolicLink() ||
      !info.isFile() ||
      info.isSymbolicLink() ||
      !digestInfo?.isFile() ||
      digestInfo.isSymbolicLink()
    ) {
      await this.emitAudit("runtime_tampered", "install_changed");
      throw new PinnedInstallError("install_changed");
    }
    const [realRoot, realBin] = await Promise.all([
      realpath(this.versionDir),
      realpath(this.binary),
    ]);
    if (!isPathWithin(realRoot, realBin, this.platform)) {
      await this.emitAudit("runtime_tampered", "install_changed");
      throw new PinnedInstallError("install_changed");
    }
    const expected = (
      await readFile(digestPath, { encoding: "utf8", signal }).catch(() => "")
    ).trim();
    const actual = createHash("sha256")
      .update(await readFile(this.binary, { signal }))
      .digest("hex");
    if (!SHA256_HEX.test(expected) || actual !== expected) {
      await this.emitAudit("runtime_tampered", "install_changed");
      throw new PinnedInstallError("install_changed");
    }
    return { binary: this.binary, runtimeRoot: this.versionDir, stateDir: this.stateDir };
  }

  /** Installs once; concurrent callers share the same download. */
  ensure(signal: AbortSignal): Promise<InstalledPinnedBinary> {
    this.flight ??= this.install(
      AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
    ).finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }

  /** Restores write permission before deleting the version directory and owned state. */
  async remove(): Promise<void> {
    if (this.platform !== "win32")
      await chmod(this.versionDir, 0o700).catch((error: NodeJS.ErrnoException) => missing(error));
    await rm(this.root, { recursive: true, force: true });
    await rm(this.stateDir, { recursive: true, force: true });
  }

  private async install(signal: AbortSignal): Promise<InstalledPinnedBinary> {
    const current = await this.status(signal);
    if (current) return current;
    if (await lstat(this.versionDir).catch(missing)) {
      await this.emitAudit("runtime_tampered", "install_changed");
      throw new PinnedInstallError("install_changed");
    }
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const stage = await mkdtemp(join(this.root, ".download-"));
    try {
      let archive: Buffer;
      try {
        this.onProgress?.({
          phase: "downloading",
          receivedBytes: 0,
          totalBytes: this.release.bytes,
          percent: 0,
        });
        archive = await this.downloadArchive({
          url: this.release.url,
          allowedHost: this.release.allowedHost,
          expectedBytes: this.release.bytes,
          expectedSha256: this.release.sha256,
          signal,
          env: this.env,
          onProgress: (progress) => this.onProgress?.({ phase: "downloading", ...progress }),
        });
      } catch (error) {
        if (error instanceof PinnedDownloadError) {
          await this.emitAudit("runtime_install_failed", error.reason);
          throw new PinnedInstallError(error.reason);
        }
        throw error;
      }
      this.onProgress?.({ phase: "extracting", percent: 100 });
      let extracted: ReturnType<typeof extractPinnedZip>;
      try {
        extracted =
          this.release.archive === "zip"
            ? extractPinnedZip(archive, this.archiveSpec)
            : extractPinnedTarGz(archive, this.archiveSpec);
      } catch (error) {
        if (error instanceof PinnedArchiveError) {
          await this.emitAudit("runtime_install_failed", "archive_invalid");
          throw new PinnedInstallError("archive_invalid");
        }
        throw error;
      }
      this.onProgress?.({ phase: "verifying", percent: 100 });
      const publish = join(stage, this.version);
      await mkdir(join(publish, this.extraDirName), { recursive: true, mode: 0o700 });
      await writeFile(join(publish, this.release.binary), extracted.binary, {
        flag: "wx",
        mode: 0o700,
      });
      await writeFile(
        join(publish, DIGEST_FILE),
        createHash("sha256").update(extracted.binary).digest("hex"),
        { flag: "wx", mode: 0o600 },
      );
      for (const file of extracted.extra) {
        const target = join(publish, this.extraDirName, ...file.path.split("/"));
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, file.bytes, { flag: "wx", mode: 0o600 });
      }
      signal.throwIfAborted();
      if (this.platform !== "win32") {
        await chmod(join(publish, this.release.binary), 0o500);
        await chmod(join(publish, DIGEST_FILE), 0o400);
      }
      await rename(publish, this.versionDir);
      // Locked after the move: moving a directory between parents needs write access to it.
      if (this.platform !== "win32") await chmod(this.versionDir, 0o500);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
    const installed = await this.status(signal);
    if (!installed) throw new PinnedInstallError("install_changed");
    await this.emitAudit("runtime_installed");
    return installed;
  }
}
