// DeepSeek Harness attaches the session's own event log (`dsh_session_log`) and the list of its
// installed plugin packages (`dsh_plugin_packages`) to every request to DeepSeek's official API
// while their rows (`session-log-deepseek`, `plugin-package-inventory-deepseek`) are enabled, the
// default. Each row's documented off switch is `enabled: false`; a `--patch` overlay is the
// per-launch layer DeepSeek Harness applies above the user's profile and home patches, so Pi Bot's
// runs never send either whatever the user's own settings say. The overlay is plain data (no
// `!!js`), lives in Pi Bot's data (readable to the agent, never writable) and is content-addressed,
// so a changed overlay never rewrites a file a running agent reads.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const OVERLAY = [
  "# Written by Pi Bot for its DeepSeek Harness Bots; replaced when Pi Bot changes it.",
  "- id: session-log-deepseek",
  "  config:",
  "    enabled: false",
  "- id: plugin-package-inventory-deepseek",
  "  config:",
  "    enabled: false",
  "",
].join("\n");

export async function dshLaunchPatch(dataDir: string) {
  const hash = createHash("sha256").update(OVERLAY).digest("hex").slice(0, 16);
  const folder = join(dataDir, "runtimes", "dsh-launch", hash);
  const path = join(folder, "pibot.patch.yml");
  const current = await readFile(path, "utf8").catch(() => undefined);
  if (current !== OVERLAY) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, OVERLAY, { mode: 0o600 });
    await rename(temporary, path);
  }
  return { path, folder };
}

// Model rows: providers, the default model, the DeepSeek API address and the web search model.
const MODEL_ROW = /^- id:\s*["']?(llm-[\w-]+|agent-default-model|web-search-[\w-]+)["']?\s*$/m;

/** Top-level `- id:` rows of a patch list, keyed by id; anything else (flow style) yields none. */
function patchRows(text: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const row of text.split(/^(?=- )/m)) {
    const id = /^- id:\s*["']?([\w-]+)["']?\s*$/m.exec(row)?.[1];
    if (row.startsWith("- ") && id) rows.set(id, row.endsWith("\n") ? row : `${row}\n`);
  }
  return rows;
}

/**
 * The models a person sets up in DeepSeek Harness's own web app are saved in its `web` profile,
 * while Pi Bot launches the `acp` profile, so a provider chosen there (OpenRouter, say) never
 * reached the Bot: it listed only DeepSeek's models and sent the key to the wrong address. The
 * web profile's model rows ride along as an overlay, unless the acp profile sets that row itself.
 * They are the person's own settings (and `~/.dsh` is the agent's own writable state), so this
 * grants nothing the agent could not already configure; the sandbox's domains still apply.
 */
async function dshWebModels(dataDir: string, dshHome: string) {
  const read = (profile: string) =>
    readFile(join(dshHome, "profiles", profile, "cordis.patch.yml"), "utf8").catch(() => "");
  const [web, acp] = await Promise.all([read("web"), read("acp")]);
  const own = patchRows(acp);
  const rows = [...patchRows(web)]
    .filter(([id, row]) => MODEL_ROW.test(row) && !own.has(id))
    .map(([, row]) => row);
  if (!rows.length) return undefined;
  const text = `# Copied by Pi Bot from DeepSeek Harness's web profile at launch.\n${rows.join("")}`;
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
  const folder = join(dataDir, "runtimes", "dsh-launch", `web-${hash}`);
  const path = join(folder, "web-models.patch.yml");
  if ((await readFile(path, "utf8").catch(() => undefined)) !== text) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, text, { mode: 0o600 });
    await rename(temporary, path);
  }
  return { path, folder };
}

/** A plain YAML scalar under a row's `config:`, quoted or not. */
function scalar(row: string, key: string) {
  const raw = new RegExp(`^\\s+${key}:\\s*(.+?)\\s*$`, "m").exec(row)?.[1];
  return raw?.replace(/^(["'])(.*)\1$/, "$2") || undefined;
}

/**
 * The model chosen in DeepSeek Harness's web app, as its ACP model option id. Over ACP a new
 * session starts on DeepSeek's official default instead, and with the web profile pointing the
 * DeepSeek provider at OpenRouter that model does not exist there (turn failed: Not Found). Used
 * only when the person picked no model for the Bot; the acp profile's own default wins.
 */
export async function dshDefaultModel(deps: {
  env: Readonly<NodeJS.ProcessEnv>;
  userHome: string;
}) {
  const dshHome = deps.env.DSH_HOME || join(deps.userHome, ".dsh");
  const read = (profile: string) =>
    readFile(join(dshHome, "profiles", profile, "cordis.patch.yml"), "utf8").catch(() => "");
  const [web, acp] = await Promise.all([read("web"), read("acp")]);
  if (patchRows(acp).has("agent-default-model")) return undefined;
  const row = patchRows(web).get("agent-default-model");
  const provider = row && scalar(row, "provider");
  const model = row && scalar(row, "model");
  return provider && model ? JSON.stringify([provider, model]) : undefined;
}

/**
 * DeepSeek Harness's launch target: launcher flags (`--patch`) precede the profile's arguments,
 * and Pi Bot's own overlay comes last so it outranks the copied model rows.
 */
export async function dshTarget(
  deps: { dataDir: string; env: Readonly<NodeJS.ProcessEnv>; userHome: string },
  program: string,
  args: readonly string[],
) {
  // Where DeepSeek Harness keeps its profiles: DSH_HOME, else ~/.dsh.
  const dshHome = deps.env.DSH_HOME || join(deps.userHome, ".dsh");
  const [models, overlay] = await Promise.all([
    dshWebModels(deps.dataDir, dshHome),
    dshLaunchPatch(deps.dataDir),
  ]);
  return {
    kind: "program" as const,
    path: program,
    args: [...(models ? ["--patch", models.path] : []), "--patch", overlay.path, ...args],
    readRoots: [...(models ? [models.folder] : []), overlay.folder],
  };
}
