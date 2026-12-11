import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { FEED_FILE, feedValue, formatFeed, parseFeed } from "./update-feed.ts";

const run = promisify(execFile);

export type NotaryCredentials =
  | { kind: "api-key"; key: string; keyId: string; issuer: string }
  | { kind: "apple-id"; appleId: string; password: string; teamId: string }
  | { kind: "keychain-profile"; profile: string; keychain?: string };

/**
 * The variables electron-builder's own notarize step reads for the .app, in its order (Apple ID,
 * then API key, then a notarytool keychain profile), so the app and the disk image always go to
 * Apple with the same account. A half-filled set is refused instead of silently not notarizing.
 */
export function notaryCredentials(env: NodeJS.ProcessEnv): NotaryCredentials | undefined {
  const value = (name: string) => env[name] || undefined;
  const appleId = value("APPLE_ID");
  const password = value("APPLE_APP_SPECIFIC_PASSWORD");
  const teamId = value("APPLE_TEAM_ID");
  if (appleId || password) {
    if (!appleId || !password || !teamId)
      throw new Error(
        "Notarizing with an Apple ID needs APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID together.",
      );
    return { kind: "apple-id", appleId, password, teamId };
  }
  const key = value("APPLE_API_KEY");
  const keyId = value("APPLE_API_KEY_ID");
  const issuer = value("APPLE_API_ISSUER");
  if (key || keyId || issuer) {
    if (!key || !keyId || !issuer)
      throw new Error(
        "Notarizing with an App Store Connect API key needs APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER together.",
      );
    if (!isAbsolute(key) || !existsSync(key))
      throw new Error(
        "APPLE_API_KEY must be the absolute path of the downloaded AuthKey_<key id>.p8 file.",
      );
    return { kind: "api-key", key, keyId, issuer };
  }
  const profile = value("APPLE_KEYCHAIN_PROFILE");
  if (profile) return { kind: "keychain-profile", profile, keychain: value("APPLE_KEYCHAIN") };
  return undefined;
}

function notarytoolAuth(credentials: NotaryCredentials) {
  switch (credentials.kind) {
    case "api-key":
      return [
        "--key",
        credentials.key,
        "--key-id",
        credentials.keyId,
        "--issuer",
        credentials.issuer,
      ];
    case "apple-id":
      return [
        "--apple-id",
        credentials.appleId,
        "--password",
        credentials.password,
        "--team-id",
        credentials.teamId,
      ];
    case "keychain-profile":
      return [
        "--keychain-profile",
        credentials.profile,
        ...(credentials.keychain ? ["--keychain", credentials.keychain] : []),
      ];
  }
}

/**
 * Never throws execFile's own error: its message repeats the whole command line, which holds the
 * app-specific password when notarizing with an Apple ID.
 */
async function notarytool(args: string[], credentials: NotaryCredentials, signal: AbortSignal) {
  try {
    const { stdout, stderr } = await run(
      "/usr/bin/xcrun",
      ["notarytool", ...args, ...notarytoolAuth(credentials)],
      { encoding: "utf8", signal, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL" },
    );
    return { ok: true, stdout, stderr };
  } catch (error) {
    const failed = error as { stdout?: unknown; stderr?: unknown; code?: unknown };
    return {
      ok: false,
      stdout: typeof failed.stdout === "string" ? failed.stdout : "",
      stderr:
        typeof failed.stderr === "string"
          ? failed.stderr
          : `notarytool did not finish (${String(failed.code ?? "aborted")})`,
    };
  }
}

const Submission = z.object({ id: z.string(), status: z.string(), message: z.string().optional() });

/** Signs a disk image, sends it to Apple's notary service, waits for the verdict and staples it. */
export async function notarizeDiskImage(
  dmg: string,
  identity: string,
  credentials: NotaryCredentials,
  signal = AbortSignal.timeout(90 * 60_000),
) {
  await run("/usr/bin/codesign", ["--force", "--sign", identity, "--timestamp", dmg], {
    signal,
    timeout: 5 * 60_000,
    killSignal: "SIGKILL",
  });
  console.info(`Sending ${basename(dmg)} to Apple's notary service; this usually takes minutes.`);
  const submitted = await notarytool(
    ["submit", dmg, "--wait", "--output-format", "json"],
    credentials,
    signal,
  );
  let submission: z.infer<typeof Submission> | undefined;
  try {
    submission = Submission.parse(JSON.parse(submitted.stdout));
  } catch {
    // Not JSON means notarytool failed before Apple saw the file (sign-in, network, arguments).
    throw new Error(
      `Notarization of ${basename(dmg)} failed before Apple reviewed it: ${submitted.stderr.trim() || submitted.stdout.trim()}`,
    );
  }
  if (submission.status !== "Accepted") {
    // The log names each rejected file and Apple's reason; it carries no credentials.
    const log = await notarytool(["log", submission.id], credentials, signal);
    throw new Error(
      `Apple did not accept ${basename(dmg)} (status ${submission.status}, submission ${submission.id}). ${submission.message ?? ""}\n${log.stdout.trim() || log.stderr.trim()}`,
    );
  }
  await run("/usr/bin/xcrun", ["stapler", "staple", dmg], {
    signal,
    timeout: 5 * 60_000,
    killSignal: "SIGKILL",
  });
  console.info(`Notarized and stapled ${basename(dmg)} (submission ${submission.id}).`);
}

async function sha512(file: string) {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("base64");
}

/**
 * Signing and stapling rewrite the disk image (and the bridge rewrites the update zip) after
 * builder recorded its checksum and blockmap. The update manifests must name the final bytes
 * (publish.mjs compares them), and the stale blockmap goes: without one, electron-updater
 * downloads the whole file instead of a differential update.
 */
export async function refreshArtifactRecords(directory: string, version: string, file: string) {
  const name = basename(file);
  const checksum = await sha512(file);
  const size = String((await stat(file)).size);
  const named = (raw: string | undefined) => raw !== undefined && basename(raw) === name;
  for (const file of await readdir(directory)) {
    if (!FEED_FILE.test(file)) continue;
    const path = join(directory, file);
    const feed = parseFeed(await readFile(path, "utf8"));
    if (feedValue(feed.top, "version") !== version) continue;
    let changed = false;
    feed.files = feed.files.map((entry) => {
      if (!named(feedValue(entry, "url"))) return entry;
      changed = true;
      return entry
        .filter(([key]) => key !== "blockMapSize")
        .map(([key, raw]) =>
          key === "sha512" ? [key, checksum] : key === "size" ? [key, size] : [key, raw],
        );
    });
    if (named(feedValue(feed.top, "path"))) {
      changed = true;
      feed.top = feed.top.map(([key, raw]) => [key, key === "sha512" ? checksum : raw]);
    }
    if (changed) await writeFile(path, formatFeed(feed));
  }
  await rm(`${file}.blockmap`, { force: true });
}
