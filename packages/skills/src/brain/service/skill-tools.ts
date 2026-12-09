import { createHash, randomUUID } from "node:crypto";
import { lstat, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CapabilityContext } from "@pibot/brain/kit";
import {
  childNodeRuntime,
  directoryIdentity,
  ExecError,
  hasCommandOnPath,
  skillToolBinDirectory,
  skillToolDirectory,
  skillToolDomains,
  skillToolPaths,
  skillToolWriteRoots,
  withPublicDownload,
} from "@pibot/execution";
import {
  RpcError,
  RpcErrorCodes,
  type SkillInstalledTool,
  type SkillToolOffer,
  type SkillToolPlan,
  type SkillToolResult,
} from "@pibot/skills-contract/full";
import { z } from "zod";
import { knownToolOffer, type SkillToolLookup, validToolPackage } from "./skill-cli.ts";
import { installFailure } from "./skill-runtime.ts";
import { ensurePrivateDir, type SkillUv, SkillUvError, UV_VERSION } from "./skill-runtime-uv.ts";

type NetworkProxy = Parameters<typeof withPublicDownload>[0]["proxy"];
type Source = SkillToolPlan["source"];

export interface SkillToolAudit {
  botId: string;
  skillName: string;
  program: string;
  manager: SkillToolOffer["manager"];
  package: string;
  version?: string;
  source: Source;
  result: "requested" | "approved" | "declined" | "installed" | "failed" | "removed";
  reasonCode?: string;
}

export interface SkillToolDeps {
  dataDir: string;
  platform: NodeJS.Platform;
  uv: SkillUv;
  proxy?: () => NetworkProxy | undefined;
  local: Pick<CapabilityContext["local"], "target"> & {
    deps?: Partial<Parameters<typeof hasCommandOnPath>[1]>;
  };
  logger: Pick<CapabilityContext["logger"], "info" | "warn">;
  audit(input: SkillToolAudit): void;
}

interface ToolState {
  version: 1;
  toolId: string;
  program: string;
  manager: SkillToolOffer["manager"];
  package: string;
  packageVersion: string;
  installedAt: string;
}
const stateSchema = z.strictObject({
  version: z.literal(1),
  toolId: z.string().regex(/^[a-f0-9]{16}$/),
  program: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  manager: z.enum(["npm", "pypi"]),
  package: z.string().min(1).max(214),
  packageVersion: z.string().min(1).max(64),
  installedAt: z.string().max(64),
});

interface Plan {
  hash: string;
  toolId: string;
  botId: string;
  skillName: string;
  program: string;
  offer: SkillToolOffer & { version: string };
  installScripts: boolean;
  windows: boolean;
  createdAt: number;
}

const STATE_FILE = "pibot-tool.json";
const PLAN_TTL_MS = 30 * 60_000;
const MAX_PLANS = 50;
const MAX_ISSUED = 500;
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
/** uv tool environments use the same managed Python request as skill environments. */
const PYTHON_REQUEST = "3.12";

const npmRecord = z.object({
  name: z.string(),
  version: z.string().min(1).max(64),
  bin: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
  scripts: z.record(z.string(), z.unknown()).optional(),
  gypfile: z.boolean().optional(),
});
const pypiRecord = z.object({
  info: z.object({ name: z.string(), version: z.string().min(1).max(64) }),
  urls: z.array(z.object({ packagetype: z.string() })).max(2000),
});

export class SkillToolError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

function sourceOf(manager: SkillToolOffer["manager"]): Source {
  return manager === "npm" ? "registry.npmjs.org" : "pypi.org";
}

function identity(value: string) {
  return value.toLowerCase().replace(/[_.]+/g, "-");
}

/** The skill's own install line, pinned to the version shown, for the 「手动安装」 fallback. */
export function manualToolCommand(offer: SkillToolOffer & { version?: string }) {
  if (offer.manager === "npm")
    return `npm install -g ${offer.package}${offer.version ? `@${offer.version}` : ""}`;
  return `uv tool install ${offer.package}${offer.version ? `==${offer.version}` : ""}`;
}

/**
 * Installs the command-line programs skills need into `<dataDir>/tools/<id>`, one folder per
 * program and exact version, only after a person confirmed the card. npm packages go through the
 * bundled child Node, PyPI packages through the pinned uv; both run through the local execution
 * target, sandboxed to that folder and the registry hosts.
 */
export class SkillToolService implements SkillToolLookup {
  private readonly issued = new Map<string, true>();
  private readonly plans = new Map<string, Plan>();
  private readonly active = new Map<string, Promise<SkillToolResult>>();
  private cache: Promise<ToolState[]> | undefined;
  readonly platform: NodeJS.Platform;

  constructor(private readonly deps: SkillToolDeps) {
    this.platform = deps.platform;
  }

  private root() {
    return join(this.deps.dataDir, "tools");
  }

  /** Each installed program, read once and again after every install or removal. */
  list(): Promise<ToolState[]> {
    this.cache ??= this.scan().catch((error: unknown) => {
      this.cache = undefined;
      throw error;
    });
    return this.cache;
  }

  private async scan(): Promise<ToolState[]> {
    let names: string[];
    try {
      names = await readdir(this.root());
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const states: ToolState[] = [];
    for (const name of names.filter((entry) => /^[a-f0-9]{16}$/.test(entry)).slice(0, 200)) {
      const state = await this.readState(name);
      if (!state) continue;
      // Installs made before the shims were dropped at install time get the same treatment here.
      await this.dropPowerShellShims(skillToolBinDirectory(this.deps.dataDir, state.toolId));
      states.push(state);
    }
    return states;
  }

  private async readState(toolId: string): Promise<ToolState | undefined> {
    try {
      const path = join(skillToolDirectory(this.deps.dataDir, toolId), STATE_FILE);
      const info = await lstat(path);
      if (!info.isFile() || info.size > 8192) return undefined;
      const parsed = stateSchema.safeParse(JSON.parse(await readFile(path, "utf8")));
      return parsed.success && parsed.data.toolId === toolId ? parsed.data : undefined;
    } catch {
      // A folder without a complete record is an interrupted install; it never counts as present.
      return undefined;
    }
  }

  async installed(program: string) {
    const state = (await this.list()).find((item) => item.program === program);
    return state ? { version: state.packageVersion, toolId: state.toolId } : undefined;
  }

  issue(program: string, offer: SkillToolOffer) {
    const key = `${program}\n${offer.manager}\n${offer.package}\n${offer.version ?? ""}`;
    this.issued.delete(key);
    this.issued.set(key, true);
    while (this.issued.size > MAX_ISSUED) {
      const oldest = this.issued.keys().next().value;
      if (oldest === undefined) break;
      this.issued.delete(oldest);
    }
  }

  private known(program: string, offer: SkillToolOffer) {
    const fixed = knownToolOffer(program);
    if (
      fixed &&
      fixed.manager === offer.manager &&
      fixed.package === offer.package &&
      !offer.version
    )
      return true;
    return this.issued.has(
      `${program}\n${offer.manager}\n${offer.package}\n${offer.version ?? ""}`,
    );
  }

  /** Programs this Bot's skills use that Pi Bot installed; the rest of PATH is left alone. */
  async toolIds(programs: ReadonlySet<string>): Promise<string[]> {
    if (!programs.size) return [];
    return (await this.list())
      .filter((state) => programs.has(state.program))
      .map((state) => state.toolId)
      .slice(0, 20);
  }

  async unused(used: ReadonlySet<string>): Promise<SkillInstalledTool[]> {
    return (await this.list())
      .filter((state) => !used.has(state.program) && !this.active.has(state.toolId))
      .slice(0, 50)
      .map((state) => ({
        toolId: state.toolId,
        program: state.program,
        manager: state.manager,
        package: state.package,
        version: state.packageVersion,
      }));
  }

  async check(program: string, signal: AbortSignal): Promise<"found" | "missing" | "unknown"> {
    if (await this.installed(program)) return "found";
    const environment = this.deps.local.deps;
    if (!environment?.platform || !environment.env || !environment.userHome || !environment.tempDir)
      return "unknown";
    try {
      return (await hasCommandOnPath(
        program,
        {
          platform: environment.platform,
          env: environment.env,
          userHome: environment.userHome,
          tempDir: environment.tempDir,
          resourcesDir: environment.resourcesDir,
        },
        signal,
      ))
        ? "found"
        : "missing";
    } catch {
      signal.throwIfAborted();
      return "unknown";
    }
  }

  private toolId(offer: SkillToolOffer & { version: string }) {
    return createHash("sha256")
      .update(
        ["skill-tool-v1", offer.manager, offer.package, offer.version, this.platform].join("\n"),
      )
      .digest("hex")
      .slice(0, 16);
  }

  private prune() {
    const now = Date.now();
    for (const [hash, plan] of this.plans)
      if (now - plan.createdAt > PLAN_TTL_MS || this.plans.size > MAX_PLANS)
        this.plans.delete(hash);
  }

  private unsupported(
    program: string,
    offer: SkillToolOffer,
    reason: string,
    version: string | null = offer.version ?? null,
  ): SkillToolPlan {
    return {
      state: "unsupported",
      program,
      manager: offer.manager,
      package: offer.package,
      version,
      source: sourceOf(offer.manager),
      planHash: null,
      installScripts: false,
      networkDomains: [],
      folder: null,
      command: null,
      manualCommand: manualToolCommand({ ...offer, ...(version ? { version } : {}) }),
      reason,
    };
  }

  async plan(
    input: { botId: string; skillName: string; program: string; offer: SkillToolOffer },
    signal: AbortSignal,
  ): Promise<SkillToolPlan> {
    const { program, offer } = input;
    // Only what a skill named (or the fixed table) is ever planned: the renderer cannot ask for an
    // arbitrary package, and nothing outside the validated simple forms gets this far.
    if (!validToolPackage(offer.manager, offer.package) || !this.known(program, offer))
      throw new RpcError(RpcErrorCodes.invalidParams, "skill_tool_not_offered");
    const present = (await this.list()).find((state) => state.program === program);
    if (present)
      return {
        ...this.unsupported(program, offer, "installed", present.packageVersion),
        state: "installed",
        manager: present.manager,
        package: present.package,
        source: sourceOf(present.manager),
        folder: skillToolDirectory(this.deps.dataDir, present.toolId),
        reason: null,
      };
    if (!["darwin", "win32", "linux"].includes(this.platform))
      return this.unsupported(program, offer, "platform_unsupported");
    if (offer.manager === "pypi" && !this.deps.uv.release)
      return this.unsupported(program, offer, "uv_unsupported_platform");
    let resolved: { version: string; installScripts: boolean };
    try {
      resolved = await this.resolve(program, offer, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof SkillToolError) return this.unsupported(program, offer, error.reason);
      throw error;
    }
    const windows = this.platform === "win32";
    // Windows commands run without isolation: a package's own setup code runs there only after a
    // second, explicit confirmation (owner 2026-12-06), which `install` checks.
    const pinned = { ...offer, version: resolved.version };
    const toolId = this.toolId(pinned);
    const domains = skillToolDomains(offer.manager === "npm" ? "npm" : "uv");
    const command = this.command(pinned, toolId, resolved.installScripts);
    const hash = createHash("sha256")
      .update(
        JSON.stringify({
          toolId,
          program,
          offer: pinned,
          installScripts: resolved.installScripts,
          domains,
          windows,
          command,
          botId: input.botId,
        }),
      )
      .digest("hex");
    this.prune();
    if (!this.plans.has(hash))
      this.deps.audit({
        botId: input.botId,
        skillName: input.skillName,
        program,
        manager: offer.manager,
        package: offer.package,
        version: resolved.version,
        source: sourceOf(offer.manager),
        result: "requested",
      });
    this.plans.set(hash, {
      hash,
      toolId,
      botId: input.botId,
      skillName: input.skillName,
      program,
      offer: pinned,
      installScripts: resolved.installScripts,
      windows,
      createdAt: Date.now(),
    });
    return {
      state: this.active.has(toolId) ? "installing" : "ready",
      program,
      manager: offer.manager,
      package: offer.package,
      version: resolved.version,
      source: sourceOf(offer.manager),
      planHash: hash,
      installScripts: resolved.installScripts,
      ...(windows ? { requiresUnisolatedConfirmation: true as const } : {}),
      ...(windows && resolved.installScripts ? { requiresScriptsConfirmation: true as const } : {}),
      networkDomains: windows ? [] : domains,
      folder: skillToolDirectory(this.deps.dataDir, toolId),
      command,
      manualCommand: manualToolCommand(pinned),
      reason: null,
    };
  }

  /** Reads only the registry's version record; the version is pinned before anyone is asked. */
  private async resolve(
    program: string,
    offer: SkillToolOffer,
    signal: AbortSignal,
  ): Promise<{ version: string; installScripts: boolean }> {
    const work = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
    const npm = offer.manager === "npm";
    const url = npm
      ? `https://registry.npmjs.org/${offer.package.replace("/", "%2f")}/${offer.version ?? "latest"}`
      : `https://pypi.org/pypi/${offer.package}/${offer.version ? `${offer.version}/` : ""}json`;
    let body: unknown;
    try {
      body = await withPublicDownload(
        {
          url,
          hosts: new Set([npm ? "registry.npmjs.org" : "pypi.org"]),
          method: "GET",
          signal: work,
          proxy: this.deps.proxy?.(),
        },
        async (response) => {
          if (response.status === 404) throw new SkillToolError("install_package_missing");
          if (!response.ok || !response.body) throw new SkillToolError("registry_unavailable");
          const chunks: Buffer[] = [];
          let bytes = 0;
          for await (const chunk of response.body) {
            bytes += chunk.length;
            if (bytes > MAX_RECORD_BYTES) throw new SkillToolError("registry_unavailable");
            chunks.push(Buffer.from(chunk));
          }
          return JSON.parse(Buffer.concat(chunks).toString("utf8"));
        },
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof SkillToolError) throw error;
      throw new SkillToolError("install_network_failed");
    }
    if (npm) {
      const record = npmRecord.safeParse(body);
      if (!record.success || record.data.name !== offer.package)
        throw new SkillToolError("registry_unavailable");
      const { bin, scripts, gypfile, version } = record.data;
      const bins =
        typeof bin === "string" ? [offer.package.replace(/^@[^/]+\//, "")] : Object.keys(bin ?? {});
      // The package must itself provide the program the skill runs; a lookalike name does not.
      if (!bins.includes(program)) throw new SkillToolError("program_not_in_package");
      return {
        version,
        installScripts:
          gypfile === true ||
          ["preinstall", "install", "postinstall"].some((name) => !!scripts?.[name]),
      };
    }
    const record = pypiRecord.safeParse(body);
    if (!record.success || identity(record.data.info.name) !== identity(offer.package))
      throw new SkillToolError("registry_unavailable");
    // Wheels only, as for skill environments: no package build code runs during install.
    if (!record.data.urls.some((file) => file.packagetype === "bdist_wheel"))
      throw new SkillToolError("install_wheel_missing");
    return { version: record.data.info.version, installScripts: false };
  }

  private quote(value: string) {
    return this.platform === "win32"
      ? `'${value.replaceAll("'", "''")}'`
      : `'${value.replace(/'/g, `'\\''`)}'`;
  }

  private npm() {
    let node: ReturnType<typeof childNodeRuntime> | undefined;
    try {
      node = childNodeRuntime();
    } catch (error) {
      if (!(error instanceof ExecError) || error.code !== "isolation_unavailable") throw error;
      return undefined;
    }
    const invoke = this.platform === "win32" ? "& " : "";
    const nodeCommand = `${invoke}${this.quote(node.executable)}`;
    return {
      node: node.executable,
      command:
        node.source === "bundled"
          ? `${nodeCommand} ${this.quote(join(dirname(node.executable), "npm", "bin", "npm-cli.js"))}`
          : this.platform === "win32"
            ? "npm.cmd"
            : "npm",
    };
  }

  private command(
    offer: SkillToolOffer & { version: string },
    toolId: string,
    installScripts: boolean,
  ): string {
    const dir = skillToolDirectory(this.deps.dataDir, toolId);
    if (offer.manager === "npm") {
      const npm = this.npm()?.command ?? "npm";
      const windows = this.platform === "win32";
      // A global install into the program's own prefix links only this package's programs. On
      // Windows npm puts launchers in the prefix itself, so the prefix is the bin folder there.
      // There setup scripts run only for a package that needs them and was confirmed twice.
      const flags = windows ? `${installScripts ? "" : " --ignore-scripts"} --allow-git=none` : "";
      return `${npm} install --global --prefix ${this.quote(windows ? join(dir, "bin") : dir)} ${this.quote(`${offer.package}@${offer.version}`)} --omit=dev --no-audit --no-fund --no-update-notifier${flags}`;
    }
    const invoke = this.platform === "win32" ? "& " : "";
    return `${invoke}${this.quote(this.deps.uv.path)} tool install --no-build --python ${PYTHON_REQUEST} ${this.quote(`${offer.package}==${offer.version}`)}`;
  }

  decline(planHash: string) {
    const plan = this.plans.get(planHash);
    if (!plan) return;
    this.plans.delete(planHash);
    this.deps.audit({
      botId: plan.botId,
      skillName: plan.skillName,
      program: plan.program,
      manager: plan.offer.manager,
      package: plan.offer.package,
      version: plan.offer.version,
      source: sourceOf(plan.offer.manager),
      result: "declined",
    });
  }

  install(
    planHash: string,
    confirmWithoutIsolation: boolean,
    signal: AbortSignal,
    confirmScripts = false,
  ): Promise<SkillToolResult> {
    const plan = this.plans.get(planHash);
    if (!plan || Date.now() - plan.createdAt > PLAN_TTL_MS)
      throw new RpcError(RpcErrorCodes.invalidParams, "skill_tool_plan_changed");
    if (plan.windows && (!confirmWithoutIsolation || (plan.installScripts && !confirmScripts)))
      throw new RpcError(RpcErrorCodes.invalidParams, "skill_tool_confirmation_required");
    const running = this.active.get(plan.toolId);
    if (running) return running;
    // One confirmation, one install: a replayed request cannot reinstall after a removal.
    this.plans.delete(planHash);
    const work = this.run(plan, signal).finally(() => {
      this.active.delete(plan.toolId);
      this.cache = undefined;
    });
    this.active.set(plan.toolId, work);
    return work;
  }

  private async run(plan: Plan, signal: AbortSignal): Promise<SkillToolResult> {
    const audit = (result: SkillToolAudit["result"], reasonCode?: string) =>
      this.deps.audit({
        botId: plan.botId,
        skillName: plan.skillName,
        program: plan.program,
        manager: plan.offer.manager,
        package: plan.offer.package,
        version: plan.offer.version,
        source: sourceOf(plan.offer.manager),
        result,
        ...(reasonCode ? { reasonCode } : {}),
      });
    // The record says when a package's own setup code ran without isolation (Windows).
    audit("approved", plan.windows && plan.installScripts ? "windows_install_scripts" : undefined);
    const manager = plan.offer.manager === "npm" ? "npm" : "uv";
    const install = {
      toolId: plan.toolId,
      manager,
      ...(manager === "uv" ? { uvVersion: UV_VERSION } : {}),
      ...(plan.windows ? { windowsConfirmed: true as const } : {}),
    } as const;
    const paths = skillToolPaths(this.deps.dataDir, install);
    const work = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]);
    let reason: string | undefined;
    let keep = false;
    try {
      const isolation = await this.deps.local.target.isolationStatus(work);
      if (!isolation.available && !(plan.windows && isolation.reason === "windows_unisolated"))
        throw new SkillToolError("isolation_unavailable");
      await ensurePrivateDir(this.root());
      await rm(paths.tool, { recursive: true, force: true });
      await ensurePrivateDir(paths.tool);
      let pathEntries: string[] | undefined;
      if (manager === "uv") {
        await this.deps.uv.ensure(work);
        await ensurePrivateDir(join(this.deps.dataDir, "runtimes"));
        await ensurePrivateDir(paths.python);
        await ensurePrivateDir(paths.cache);
      } else {
        const npm = this.npm();
        if (!npm) throw new SkillToolError("node_not_found");
        // Package setup steps start `node`; the bundled one is the only Node they may find.
        pathEntries = [dirname(npm.node)];
      }
      let output = "";
      const result = await this.deps.local.target.runCommand({
        command: this.command(plan.offer, plan.toolId, plan.installScripts),
        cwd: paths.tool,
        rootIdentities: [await directoryIdentity(paths.tool)],
        dataDir: this.deps.dataDir,
        botHome: join(this.deps.dataDir, "bots", plan.botId, "home"),
        writeRoots: skillToolWriteRoots(paths, manager),
        network: plan.windows
          ? { allowAll: true, domains: [] }
          : { allowAll: false, domains: skillToolDomains(manager) },
        ...(plan.windows ? { allowUnisolated: true } : {}),
        skillToolInstall: install,
        ...(pathEntries ? { pathEntries } : {}),
        timeoutSec: 600,
        runId: randomUUID(),
        signal: work,
        onOutput: (text) => {
          output = (output + text).slice(-32 * 1024);
        },
      });
      work.throwIfAborted();
      if (result.timedOut) throw new SkillToolError("install_timed_out");
      if (result.exitCode !== 0)
        throw new SkillToolError(installFailure(result.truncatedOutput || output));
      await this.dropPowerShellShims(paths.bin);
      if (!(await this.launcher(paths.bin, plan.program)))
        throw new SkillToolError("program_missing_after_install");
      await this.writeState(plan);
      audit("installed");
      this.deps.logger.info(
        JSON.stringify({
          module: "skills",
          event: "tool_installed",
          botId: plan.botId,
          manager: plan.offer.manager,
        }),
      );
      return {
        state: "installed",
        program: plan.program,
        version: plan.offer.version,
        reason: null,
        manualCommand: null,
      };
    } catch (error) {
      keep = error instanceof ExecError && error.reason === "cleanup_failed";
      reason = signal.aborted
        ? "cancelled"
        : error instanceof SkillToolError
          ? error.reason
          : error instanceof SkillUvError
            ? error.reason
            : error instanceof ExecError && error.reason === "windows_proxy_credentials"
              ? "windows_proxy_credentials"
              : error instanceof ExecError && error.code === "isolation_unavailable"
                ? "isolation_unavailable"
                : work.aborted
                  ? "install_timed_out"
                  : "install_failed";
      if (!(error instanceof SkillToolError) && !(error instanceof SkillUvError))
        this.deps.logger.warn(
          JSON.stringify({
            module: "skills",
            event: "tool_install_failed",
            botId: plan.botId,
            reasonCode: reason,
            error: error instanceof ExecError ? error.code : "unexpected",
          }),
        );
      // A tree whose teardown was not confirmed stays; without a record it never counts as present.
      if (!keep) await rm(paths.tool, { recursive: true, force: true }).catch(() => undefined);
      audit("failed", reason);
      return {
        state: "failed",
        program: plan.program,
        version: plan.offer.version,
        reason,
        manualCommand: manualToolCommand(plan.offer),
      };
    }
  }

  /** npm and uv both put launchers in `bin`; Windows ones carry an extension. */
  private async launcher(bin: string, program: string) {
    const names =
      this.platform === "win32"
        ? [`${program}.cmd`, `${program}.exe`, `${program}.ps1`]
        : [program];
    for (const name of names)
      try {
        if ((await stat(join(bin, name))).isFile()) return true;
      } catch {
        // Not this launcher form; the next one may exist.
      }
    return false;
  }

  /**
   * npm writes `x`, `x.cmd` and `x.ps1` for each program. PowerShell picks `.ps1` first, and
   * Windows' default execution policy refuses to run it, so a Bot typing `x` got "running scripts
   * is disabled". Removing the `.ps1` from Pi Bot's own folder lets PowerShell fall back to
   * `x.cmd`, which runs the same program, without loosening the person's execution policy. Only
   * a `.ps1` with a `.cmd` beside it goes, so no program disappears. uv writes `.exe` launchers
   * and is untouched.
   */
  private async dropPowerShellShims(bin: string) {
    if (this.platform !== "win32") return;
    let names: string[];
    try {
      names = await readdir(bin);
    } catch {
      // No bin folder means no launchers to fix; the launcher check reports a missing program.
      return;
    }
    const lower = new Set(names.map((name) => name.toLowerCase()));
    for (const name of names.slice(0, 500)) {
      if (!/\.ps1$/i.test(name)) continue;
      if (!lower.has(`${name.slice(0, -4).toLowerCase()}.cmd`)) continue;
      try {
        const info = await lstat(join(bin, name));
        if (info.isFile()) await rm(join(bin, name), { force: true });
      } catch (error) {
        // A shim that cannot be removed only means PowerShell keeps refusing that one name; the
        // `.cmd` still works, so the install itself stands.
        this.deps.logger.warn(
          JSON.stringify({
            module: "skills",
            event: "tool_shim_not_removed",
            error: (error as NodeJS.ErrnoException).code ?? "unexpected",
          }),
        );
      }
    }
  }

  private async writeState(plan: Plan) {
    const state: ToolState = {
      version: 1,
      toolId: plan.toolId,
      program: plan.program,
      manager: plan.offer.manager,
      package: plan.offer.package,
      packageVersion: plan.offer.version,
      installedAt: new Date().toISOString(),
    };
    const dir = skillToolDirectory(this.deps.dataDir, plan.toolId);
    const temp = join(dir, `.${randomUUID()}.json`);
    const handle = await open(temp, "wx", 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(state));
      } finally {
        await handle.close();
      }
      await rename(temp, join(dir, STATE_FILE));
    } finally {
      await rm(temp, { force: true });
    }
  }

  async remove(toolId: string, botId: string): Promise<void> {
    if (this.active.has(toolId)) throw new RpcError(RpcErrorCodes.busy, "skill_tool_busy");
    const state = await this.readState(toolId);
    await rm(skillToolDirectory(this.deps.dataDir, toolId), { recursive: true, force: true });
    this.cache = undefined;
    if (state)
      this.deps.audit({
        botId,
        skillName: state.program,
        program: state.program,
        manager: state.manager,
        package: state.package,
        version: state.packageVersion,
        source: sourceOf(state.manager),
        result: "removed",
      });
  }
}
