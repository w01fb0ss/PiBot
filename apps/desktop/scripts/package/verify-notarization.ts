import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const APP = "Pi Bot.app";

interface Check {
  target: string;
  check: string;
  ok: boolean;
  detail: string;
}

async function attempt(file: string, args: string[], timeout = 120_000) {
  try {
    const { stdout, stderr } = await run(file, args, {
      encoding: "utf8",
      timeout,
      killSignal: "SIGKILL",
    });
    return { ok: true, output: `${stdout}${stderr}`.trim() };
  } catch (error) {
    const failed = error as { stdout?: unknown; stderr?: unknown; code?: unknown };
    const output = [failed.stdout, failed.stderr]
      .filter((part) => typeof part === "string")
      .join("");
    return { ok: false, output: output.trim() || `exit ${String(failed.code ?? "unknown")}` };
  }
}

/** The signing authority, or "ad-hoc" / "unsigned". Never notarized unless Developer ID. */
async function signer(target: string) {
  const { ok, output } = await attempt("/usr/bin/codesign", ["-dvv", target], 30_000);
  if (!ok) return "unsigned";
  if (/^Signature=adhoc$/m.test(output)) return "ad-hoc";
  return /^Authority=(.+)$/m.exec(output)?.[1] ?? "unknown";
}

async function checkCode(target: string, kind: "app" | "dmg"): Promise<Check[]> {
  const label = basename(target);
  const codesign = await attempt("/usr/bin/codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    target,
  ]);
  // A disk image is assessed as a document to open, an application as code to run.
  const spctl = await attempt(
    "/usr/sbin/spctl",
    kind === "app"
      ? ["-a", "-vv", "-t", "exec", target]
      : ["-a", "-vv", "-t", "open", "--context", "context:primary-signature", target],
  );
  const notarized = spctl.ok && /source=Notarized Developer ID/.test(spctl.output);
  const stapler = await attempt("/usr/bin/xcrun", ["stapler", "validate", target]);
  return [
    {
      target: label,
      check: "codesign --verify --deep --strict",
      ok: codesign.ok,
      detail: codesign.output,
    },
    {
      target: label,
      check: "spctl -a -vv",
      ok: notarized,
      detail: notarized ? "accepted: Notarized Developer ID" : spctl.output,
    },
    { target: label, check: "stapler validate", ok: stapler.ok, detail: stapler.output },
  ];
}

/**
 * A bridge build (mac-bridge.ts) is signed with the old Apple Development certificate, so it is not
 * notarized; it passes only if it is validly signed and the notarized app beside it, which stands
 * for every later release, satisfies its designated requirement.
 */
async function checkBridge(app: string, notarized: string): Promise<Check[]> {
  const codesign = await attempt("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  const shown = await attempt("/usr/bin/codesign", ["-d", "-r-", app], 30_000);
  const requirement = /^designated => (.+)$/m.exec(shown.output)?.[1];
  const accepts = requirement
    ? await attempt("/usr/bin/codesign", ["--verify", `-R=${requirement}`, notarized])
    : { ok: false, output: shown.output };
  return [
    {
      target: APP,
      check: "codesign --verify --deep --strict",
      ok: codesign.ok,
      detail: codesign.output,
    },
    {
      target: APP,
      check: "bridge accepts the notarized build",
      ok: accepts.ok,
      detail: accepts.ok ? "accepted" : accepts.output,
    },
  ];
}

/** The app inside the update zip is what an installed copy swaps in; it must carry the ticket too. */
async function checkUpdateZip(zip: string, notarized: string): Promise<Check[]> {
  const folder = await mkdtemp(join(tmpdir(), "pibot-notarization-"));
  try {
    const extracted = await attempt("/usr/bin/ditto", ["-x", "-k", zip, folder], 10 * 60_000);
    if (!extracted.ok || !existsSync(join(folder, APP)))
      return [{ target: basename(zip), check: "extract", ok: false, detail: extracted.output }];
    const app = join(folder, APP);
    const bridge = (await signer(app)).startsWith("Apple Development:");
    if (bridge)
      console.info(`${basename(zip)} holds the bridge build for older installed releases.`);
    return (await (bridge ? checkBridge(app, notarized) : checkCode(app, "app"))).map((check) => ({
      ...check,
      target: `${basename(zip)} → ${APP}`,
    }));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Checks a macOS packaging output folder (dist/release/mac-<arch>): the app, the disk image and
 * the update zip. Not Developer ID signed means not notarized; that is reported and skipped,
 * unless `require` is set (a notarizing package run).
 */
export async function verifyNotarization(directory: string, options: { require?: boolean } = {}) {
  const entries = await readdir(directory).catch(() => [] as string[]);
  const apps = entries
    .filter((entry) => /^mac(-arm64|-universal)?$/.test(entry))
    .map((entry) => join(directory, entry, APP))
    .filter((app) => existsSync(app));
  const dmgs = entries
    .filter((entry) => entry.endsWith(".dmg"))
    .map((entry) => join(directory, entry));
  const zips = entries
    .filter((entry) => /^PiBot-.+-mac-.+\.zip$/.test(entry))
    .map((entry) => join(directory, entry));
  if (!apps.length) throw new Error(`No ${APP} in ${directory}; package the mac build first.`);
  const signers = await Promise.all(apps.map(signer));
  if (!signers.every((authority) => authority.startsWith("Developer ID Application:"))) {
    const message = `Not notarized: ${directory} is signed ${signers.join(", ")}, not with a Developer ID Application certificate. Skipping codesign / spctl / stapler notarization checks.`;
    if (options.require) throw new Error(message);
    console.info(message);
    return "skipped" as const;
  }
  const checks: Check[] = [];
  for (const app of apps) checks.push(...(await checkCode(app, "app")));
  for (const dmg of dmgs) checks.push(...(await checkCode(dmg, "dmg")));
  for (const zip of zips) checks.push(...(await checkUpdateZip(zip, apps[0] as string)));
  for (const { target, check, ok, detail } of checks) {
    console.info(`${ok ? "PASS" : "FAIL"}  ${target}  ${check}`);
    if (!ok) console.info(`      ${detail.split("\n").join("\n      ")}`);
  }
  const failed = checks.filter((check) => !check.ok).length;
  if (failed)
    throw new Error(
      `${failed} notarization check(s) failed in ${directory}; see FAIL lines above.`,
    );
  console.info(`Notarization verified: ${checks.length} checks passed in ${directory}.`);
  return "notarized" as const;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const require = args.includes("--require");
  let folders = args.filter((arg) => !arg.startsWith("--")).map((arg) => resolve(arg));
  if (!folders.length) {
    const release = fileURLToPath(new URL("../../dist/release/", import.meta.url));
    folders = (await readdir(release).catch(() => [] as string[]))
      .filter((entry) => entry.startsWith("mac-"))
      .map((entry) => join(release, entry));
  }
  if (!folders.length)
    throw new Error("No macOS release output found; run pnpm package:release --mac --dmg first.");
  if (process.platform !== "darwin") throw new Error("Notarization can only be checked on macOS.");
  for (const folder of folders) await verifyNotarization(folder, { require });
}
