import { execFile } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { refreshArtifactRecords } from "./mac-notarize.ts";
import { signNodeHelper } from "./sign-node-helper.ts";

const run = promisify(execFile);
const APP = "Pi Bot.app";
const BUNDLE_ID = "app.pibot.desktop";
// Certificate extensions Apple uses in default designated requirements.
const APPLE_DEVELOPMENT_CA = "certificate 1[field.1.2.840.113635.100.6.2.1]";
const DEVELOPER_ID_CA = "certificate 1[field.1.2.840.113635.100.6.2.6]";
const DEVELOPER_ID_LEAF = "certificate leaf[field.1.2.840.113635.100.6.1.13]";

export interface SigningIdentity {
  hash: string;
  name: string;
}

/**
 * 0.2.0 and earlier were signed with an Apple Development certificate, and Squirrel.Mac only
 * installs an update that satisfies the running app's designated requirement, which names that
 * certificate. A Developer ID build can never pass it, so one release ships its update zip signed
 * with the old certificate but with a requirement that also accepts our team's Developer ID; the
 * next release can then update in place to a notarized build. Disk images stay notarized.
 */
export function bridgeRequirements(bridge: SigningIdentity, developerId: SigningIdentity) {
  const team = /\(([A-Z0-9]{10})\)$/.exec(developerId.name)?.[1];
  if (!team) throw new Error(`No team ID in the Developer ID identity name: ${developerId.name}`);
  if (!bridge.name.startsWith("Apple Development:"))
    throw new Error(
      `The bridge identity must be the Apple Development certificate older releases were signed with, not ${bridge.name}`,
    );
  const old = `certificate leaf[subject.CN] = "${bridge.name}" and ${APPLE_DEVELOPMENT_CA} /* exists */`;
  const notarized = `${DEVELOPER_ID_CA} /* exists */ and ${DEVELOPER_ID_LEAF} /* exists */ and certificate leaf[subject.OU] = "${team}"`;
  return {
    /** What an already installed old release demands of an update. */
    legacy: `identifier "${BUNDLE_ID}" and anchor apple generic and ${old}`,
    /** What the bridge build demands of the next update: the old certificate or our Developer ID. */
    bridge: `identifier "${BUNDLE_ID}" and anchor apple generic and (${old} or ${notarized})`,
  };
}

async function codesign(args: string[]) {
  await run("/usr/bin/codesign", args, { timeout: 5 * 60_000, killSignal: "SIGKILL" });
}

/** Throws unless `target` is validly signed and satisfies `requirement`. */
export async function assertRequirement(target: string, requirement: string, what: string) {
  try {
    await codesign(["--verify", "--deep", "--strict", `-R=${requirement}`, target]);
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    throw new Error(`${what}: ${typeof stderr === "string" ? stderr.trim() : "check failed"}`);
  }
}

/**
 * Replaces the update zip next to the notarized `app` with a bridge-signed copy of the same
 * bundle, checks both directions of the hand-over, and points the update manifest at the new bytes.
 */
export async function writeBridgeUpdateZip(options: {
  app: string;
  zip: string;
  output: string;
  version: string;
  desktop: string;
  bridge: SigningIdentity;
  developerId: SigningIdentity;
}) {
  const { app, zip, output, version, desktop, bridge, developerId } = options;
  const requirements = bridgeRequirements(bridge, developerId);
  const folder = await mkdtemp(join(tmpdir(), "pibot-bridge-"));
  try {
    const copy = join(folder, APP);
    await run("/usr/bin/ditto", [app, copy], { timeout: 10 * 60_000, killSignal: "SIGKILL" });
    // The stapled ticket belongs to the notarized signature this copy is about to lose.
    await rm(join(copy, "Contents", "CodeResources"), { force: true });
    await signNodeHelper(copy, bridge.hash, desktop);
    // Same re-signing as a non-notarized release; nested code keeps its own requirements.
    for (const target of [join(copy, "Contents", "Resources", "cua-driver"), copy])
      await codesign([
        "--force",
        "--deep",
        "--sign",
        bridge.hash,
        "--timestamp=none",
        "--preserve-metadata=identifier,entitlements,flags,runtime",
        target,
      ]);
    // Only the outer bundle carries the bridge requirement (no --deep, so helpers keep theirs).
    await codesign([
      "--force",
      "--sign",
      bridge.hash,
      "--timestamp=none",
      "--preserve-metadata=identifier,entitlements,flags,runtime",
      `-r=designated => ${requirements.bridge}`,
      copy,
    ]);
    await assertRequirement(
      copy,
      requirements.legacy,
      "Installed older releases would refuse the bridge update",
    );
    await assertRequirement(
      app,
      requirements.bridge,
      "The bridge build would refuse the next notarized update",
    );
    const zipped = join(folder, "update.zip");
    await run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", copy, zipped], {
      timeout: 10 * 60_000,
      killSignal: "SIGKILL",
    });
    await cp(zipped, zip);
    await refreshArtifactRecords(output, version, zip);
    console.info(
      `Update zip ${zip} is the bridge build signed with ${bridge.name}; the disk image stays notarized.`,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
