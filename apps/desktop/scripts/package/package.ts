import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type AfterPackContext, Arch, build, type Configuration, Platform } from "electron-builder";
import { runAsNodeProblems } from "../../../../tools/dev/run-as-node-check.ts";
import installLinuxLauncher from "./linux-launcher.mjs";
import { type SigningIdentity, writeBridgeUpdateZip } from "./mac-bridge.ts";
import { notarizeDiskImage, notaryCredentials, refreshArtifactRecords } from "./mac-notarize.ts";
import { configurePackageFuses, packagedElectron, verifyPackageFuses } from "./package-fuses.ts";
import {
  BASE_ASAR_UNPACK,
  childNodeUnpack,
  packageFiles,
  packageOptions,
} from "./package-options.ts";
import prepareResources from "./prepare-resources.mjs";
import { writeReleaseRecord } from "./release-record.ts";
import { signNodeHelper, verifyNodeHelper } from "./sign-node-helper.ts";
import { readUpdateFeeds, restoreUpdateFeeds, rewriteUpdateFeeds } from "./update-feed.ts";
import { verifyMacPackage } from "./verify-mac-package.ts";
import { verifyNotarization } from "./verify-notarization.ts";
import { verifyTargetPackage } from "./verify-target-package.ts";

const args = process.argv.slice(2);
// Declared before the top-level await below: packaging runs inside it and reads this.
/** Same feed as electron-builder.yml `publish.url` and app-updater.ts `UPDATE_FEED_URL`. */
const UPDATE_FEED_URL = "https://pibot.space/updates/";
if (args.includes("--help")) {
  console.info(
    "pnpm package [--mac|--win|--linux|--all] [--x64] [--arm64] [--dir|--dmg] [--release|--test] [--plan]\n--all selects all three platforms and both architectures. Default: test, host platform/architecture. Release output: dist/release/<platform>-<arch>. No publishing or app restart.\nSet PIBOT_DEVTOOLS=1 before pnpm package to include Development > Developer Tools in the packaged app. Set PIBOT_LOCAL_GMAIL=1 only for a private local build that includes the unshipped Gmail code. This does not open a remote debugging port.\nmacOS signing: PIBOT_SIGN_IDENTITY=adhoc for ad-hoc, a certificate SHA-1 or exact name to require that certificate; unset picks an Apple Development, then the local Pi Bot Dev certificate.\nmacOS notarization (--release only): set APPLE_API_KEY (path to the .p8), APPLE_API_KEY_ID and APPLE_API_ISSUER, or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID, or APPLE_KEYCHAIN_PROFILE, with a Developer ID Application certificate in the keychain. Check afterwards: pnpm release:verify-mac.",
  );
} else {
  const jobs = packageOptions(args);
  if (args.includes("--plan")) console.info(JSON.stringify(jobs, null, 2));
  else await packageTargets(jobs);
}
async function packageTargets(jobs: ReturnType<typeof packageOptions>) {
  // Option a: refuse to package while any code path still runs Pi Bot as Node.
  const runAsNode = runAsNodeProblems();
  if (runAsNode.length)
    throw new Error(`ELECTRON_RUN_AS_NODE is still set:\n${runAsNode.join("\n")}`);
  if (jobs.some((job) => job.platform === "mac") && process.platform !== "darwin")
    throw new Error(
      "macOS signing/DMG needs a Mac. Run the mac targets on macOS; Windows/Linux targets can be cross-built with their required toolchain.",
    );
  const projectDir = fileURLToPath(new URL("../../", import.meta.url));
  const workspace = JSON.parse(
    await readFile(new URL("../../../../package.json", import.meta.url), "utf8"),
  ) as { packageManager?: unknown };
  if (
    typeof workspace.packageManager !== "string" ||
    !/^pnpm@\d+\.\d+\.\d+$/u.test(workspace.packageManager)
  )
    throw new Error("The packaging workspace must pin its pnpm version");
  // Builder probes the app directory, which has no lockfile; plain Node must not select npm.
  process.env.npm_config_user_agent = workspace.packageManager.replace("@", "/");
  process.env.ELECTRON_BUILDER_CACHE = join(projectDir, ".cache", "electron-builder");
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  for (const key of [
    "CSC_LINK",
    "CSC_KEY_PASSWORD",
    "CSC_NAME",
    "CSC_KEYCHAIN",
    "CSC_INSTALLER_LINK",
    "CSC_INSTALLER_KEY_PASSWORD",
    "WIN_CSC_LINK",
    "WIN_CSC_KEY_PASSWORD",
  ])
    delete process.env[key];
  const { version } = JSON.parse(
    await readFile(new URL("../../package.json", import.meta.url), "utf8"),
  ) as { version: string };
  const execute = promisify(execFile);
  const macJobs = jobs.some((job) => job.platform === "mac");
  // Refuses a half-filled credential set before any work, so a release is never silently left
  // unnotarized. Without any of the variables everything below behaves as before.
  const notary = macJobs ? notaryCredentials(process.env) : undefined;
  // Test builds are reinstalled locally all day; notarizing them would only add minutes and move
  // the owner's installed copy to another signing identity.
  const notarize = notary !== undefined && jobs.some((job) => job.mode === "release");
  if (notary && !notarize)
    console.info(
      "Notarization credentials found, but this is a test build: signing as before, not notarizing. Add --release to notarize.",
    );
  if (notarize && process.env.PIBOT_SIGN_IDENTITY === "adhoc")
    throw new Error(
      "Notarization needs a Developer ID Application certificate; PIBOT_SIGN_IDENTITY=adhoc cannot be notarized.",
    );
  let identity: string | undefined;
  let identityName: string | undefined;
  let bridge: SigningIdentity | undefined;
  if (process.platform === "darwin" && macJobs && process.env.PIBOT_SIGN_IDENTITY !== "adhoc") {
    const { stdout } = await execute("/usr/bin/security", ["find-identity", "-p", "codesigning"], {
      encoding: "utf8",
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    // An Apple Development certificate (free Personal Team in Xcode) carries a Team ID, so the
    // keychain recognises every rebuild and stops asking for the login password; the self-signed
    // "Pi Bot Dev" has none, so macOS partitions keychain access per build hash.
    const valid = (name: string) =>
      new RegExp(`^\\s*\\d+\\)\\s+([\\dA-Fa-f]{40})\\s+"(${name})"(?:\\s|$)`, "m").exec(stdout);
    const requested = process.env.PIBOT_SIGN_IDENTITY?.trim();
    if (requested) {
      // A named certificate (SHA-1 or exact name) must exist: release builds signed with another
      // certificate, or ad-hoc, could no longer update the installed app in place.
      const lines = stdout.split("\n");
      const match = findIdentity(lines, requested);
      if (!match) throw new Error("PIBOT_SIGN_IDENTITY names no valid code-signing identity");
      identity = match[1];
      identityName = match[2];
      if (notarize && !identityName?.startsWith("Developer ID Application:"))
        throw new Error(
          "Notarization needs a Developer ID Application certificate, but PIBOT_SIGN_IDENTITY names another kind. Point it at the Developer ID Application certificate or unset it.",
        );
    } else if (notarize) {
      const developerId = stdout
        .split("\n")
        .map((line) =>
          /^\s*\d+\)\s+([\dA-Fa-f]{40})\s+"(Developer ID Application: [^"]+)"(.*)$/.exec(line),
        )
        .find((found) => found && !found[3]?.includes("CSSMERR"));
      if (!developerId)
        throw new Error(
          "Notarization credentials are set, but no valid Developer ID Application certificate is in the keychain. Import it into the login keychain or unset the APPLE_* variables to build without notarization.",
        );
      identity = developerId[1];
      identityName = developerId[2];
    } else {
      const apple = valid('Apple Development: [^"]+');
      const local = valid("Pi Bot Dev");
      identity = (apple ?? local)?.[1];
      identityName = (apple ?? local)?.[2];
    }
    // The one-release hand-over from the old Apple Development signature (mac-bridge.ts).
    const requestedBridge = process.env.PIBOT_BRIDGE_SIGN_IDENTITY?.trim();
    if (requestedBridge && notarize) {
      const match = findIdentity(stdout.split("\n"), requestedBridge);
      if (!match?.[1] || !match[2])
        throw new Error("PIBOT_BRIDGE_SIGN_IDENTITY names no valid code-signing identity");
      bridge = { hash: match[1], name: match[2] };
    }
  }
  for (const job of jobs) {
    const platform =
      job.platform === "mac"
        ? Platform.MAC
        : job.platform === "win"
          ? Platform.WINDOWS
          : Platform.LINUX;
    const targetArch = job.arch === "x64" ? Arch.x64 : Arch.arm64;
    const native = platform.nodeName === process.platform && job.arch === process.arch;
    const electronDist = join(projectDir, "node_modules", "electron", "dist");
    const binary =
      process.platform === "darwin"
        ? join(electronDist, "Electron.app", "Contents", "MacOS", "Electron")
        : join(electronDist, process.platform === "win32" ? "electron.exe" : "electron");
    const release = job.mode === "release";
    // Developer ID: builder signs every nested binary with hardened runtime, a secure timestamp and
    // build/developer-id*.entitlements.plist, notarizes and staples the app (APPLE_* variables);
    // nothing may touch the bundle after that, so the re-signing below is skipped.
    const developerId = notarize && job.platform === "mac" && identity !== undefined;
    const output = release
      ? join(projectDir, "dist", "release", `${job.platform}-${job.arch}`)
      : native
        ? join(projectDir, "dist")
        : join(projectDir, "dist", `${job.platform}-${job.arch}`);
    // A failed rebuild must not leave a previous build's publication approval behind.
    if (release) await rm(join(output, "release-package.json"), { force: true });
    let application: string | undefined;
    let unpacked: string | undefined;
    console.info(`Packaging ${job.mode} ${job.platform}-${job.arch}: ${job.targets.join(", ")}`);
    // Builder archives the tar.gz in the background while the .deb target writes its package-type
    // marker and AppArmor profile into the same unpacked folder, so one run could ship them in the
    // tarball. The .deb is made in a second run from the folder the first run verified.
    const later = job.targets.filter((target) => target === "deb");
    const first = job.targets.filter((target) => target !== "deb");
    // Let builder download the target Electron. A host Electron is never relabelled as foreign.
    const config: Configuration = {
      extends: join(projectDir, "electron-builder.yml"),
      beforePack: prepareResources,
      files: packageFiles(job.platform, job.arch),
      // Child entries and their dependencies run on the helper Node.
      asarUnpack: [...BASE_ASAR_UNPACK, ...childNodeUnpack(projectDir)],
      artifactName: `PiBot-\${version}-\${os}-\${arch}${release ? "" : "-test"}.\${ext}`,
      extraMetadata: {
        ...(job.platform === "win" ? { name: "pi-bot" } : {}),
        pibotBuildMode: job.mode,
      },
      mac: developerId
        ? {
            extendInfo: {
              PiBotBuildMode: job.mode,
              NSAppleEventsUsageDescription:
                "Pi Bot controls other apps only when a Bot operates the computer or uses a connection you enabled.",
            },
            identity,
            hardenedRuntime: true,
            entitlements: join(projectDir, "build", "developer-id.entitlements.plist"),
            entitlementsInherit: join(
              projectDir,
              "build",
              "developer-id-inherit.entitlements.plist",
            ),
            // Signed in afterPack with its own identifier and entitlements (sign-node-helper.ts).
            signIgnore: ["/Contents/Resources/bin/node$"],
            notarize: true,
          }
        : { extendInfo: { PiBotBuildMode: job.mode } },
      // Builder embeds the ASAR header hash in macOS Info.plist / Windows PE resources.
      disableAsarIntegrity: false,
      ...(native && existsSync(binary) ? { electronDist } : {}),
      // Keep the legacy host package location used by app:run. Foreign targets have their own root.
      directories: { output },
      afterPack: async (context) => {
        await installLinuxLauncher(context);
        const { appOutDir } = context;
        await ensureUpdateConfig(context);
        unpacked = appOutDir;
        application = packagedElectron(appOutDir, platform.nodeName);
        await configurePackageFuses(application, job.mode);
        if (developerId && identity) await signNodeHelper(application, identity, projectDir, true);
        if (job.platform !== "mac")
          await verifyTargetPackage(appOutDir, platform.nodeName, job.arch, job.mode);
      },
      afterSign: async ({ appOutDir }) => {
        if (job.platform === "mac") {
          const app = join(appOutDir, "Pi Bot.app");
          // Its own identifier and entitlements; then the bundle seal below covers it again.
          if (!developerId) await signNodeHelper(app, identity ?? "-", projectDir);
          if (developerId) console.info(`Signed and notarized ${app} with ${identityName}.`);
          else if (!identity)
            await execute(
              "/usr/bin/codesign",
              [
                "--force",
                "--sign",
                "-",
                "--preserve-metadata=identifier,entitlements,flags,runtime",
                app,
              ],
              { timeout: 120_000, killSignal: "SIGKILL" },
            );
          if (identity && !developerId) {
            // Resources is not a standard nested-code directory; sign it explicitly first.
            for (const target of [join(app, "Contents", "Resources", "cua-driver"), app])
              await execute(
                "/usr/bin/codesign",
                [
                  "--force",
                  "--deep",
                  "--sign",
                  identity,
                  "--timestamp=none",
                  "--preserve-metadata=identifier,entitlements,flags,runtime",
                  target,
                ],
                { timeout: 120_000, killSignal: "SIGKILL" },
              );
            console.info(`Signed ${app} with ${identityName}.`);
          }
          await verifyMacPackage(app, undefined, job.arch, job.mode);
          console.info(
            JSON.stringify({
              event: "package.node_helper.verified",
              version: await verifyNodeHelper(app, native),
              launched: native,
            }),
          );
        } else {
          await verifyPackageFuses(packagedElectron(appOutDir, platform.nodeName), job.mode);
        }
      },
    };
    const artifacts = await build({
      projectDir,
      targets: platform.createTarget(first, targetArch),
      publish: "never",
      config,
    });
    // Unsigned targets skip afterSign; always re-read the final binary after build as well.
    if (!application) throw new Error("Packager did not produce an application");
    await verifyPackageFuses(application, job.mode);
    if (later.length) {
      if (!unpacked) throw new Error("Packager did not report the unpacked application");
      const feeds = await readUpdateFeeds(output, version);
      // Prepackaged: builder skips packing, hooks and signing and only wraps the folder.
      artifacts.push(
        ...(await build({
          projectDir,
          prepackaged: unpacked,
          targets: platform.createTarget(later, targetArch),
          publish: "never",
          config,
        })),
      );
      await restoreUpdateFeeds(output, version, feeds);
      await verifyPackageFuses(application, job.mode);
    }
    if (developerId && identity && notary) {
      for (const dmg of artifacts.filter((file) => file.endsWith(".dmg"))) {
        await notarizeDiskImage(dmg, identity, notary);
        await refreshArtifactRecords(output, version, dmg);
      }
      await verifyNotarization(output, { require: true });
      if (bridge && identityName && application) {
        // Checked notarized first, so the bridge copy starts from the exact verified bundle.
        for (const zip of artifacts.filter((file) => file.endsWith(".zip")))
          await writeBridgeUpdateZip({
            app: application,
            zip,
            output,
            version,
            desktop: projectDir,
            bridge,
            developerId: { hash: identity, name: identityName },
          });
      }
      const stale = new Set(
        artifacts.filter((file) => file.endsWith(".blockmap") && !existsSync(file)),
      );
      artifacts.splice(0, artifacts.length, ...artifacts.filter((file) => !stale.has(file)));
      if (bridge) await verifyNotarization(output, { require: true });
    }
    if (release) {
      for (const feed of await rewriteUpdateFeeds(output, version))
        console.info(`Update manifest ${feed} now points at the release download folder.`);
      await writeReleaseRecord(
        output,
        { version, platform: job.platform, arch: job.arch },
        artifacts,
      );
    }
  }
}

/**
 * electron-builder's PublishManager skips app-update.yml for --dir targets on macOS and Windows;
 * emit the same generic feed config before signing and package checks. Its own afterPack
 * handler runs first, so real dmg/zip/nsis builds keep the generated file.
 */
async function ensureUpdateConfig(context: AfterPackContext) {
  const path = join(context.packager.getResourcesDir(context.appOutDir), "app-update.yml");
  if (existsSync(path)) return;
  await writeFile(
    path,
    `provider: generic\nurl: ${UPDATE_FEED_URL}\nupdaterCacheDirName: ${context.packager.appInfo.updaterCacheDirName}\n`,
  );
}

/** A valid code-signing identity from `security find-identity` output, by SHA-1 or exact name. */
function findIdentity(lines: readonly string[], requested: string) {
  return lines
    .map((line) => /^\s*\d+\)\s+([\dA-Fa-f]{40})\s+"([^"]+)"(.*)$/.exec(line))
    .find(
      (found) =>
        found &&
        !found[3]?.includes("CSSMERR") &&
        (found[1]?.toUpperCase() === requested.toUpperCase() || found[2] === requested),
    );
}
