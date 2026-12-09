import { createHash } from "node:crypto";

// This is the bundled index.js inside the SHA-verified codex-acp 2.6.0 tarball.
export const CODEX_ADAPTER_SOURCE_SHA256 =
  "733b7521c2a437a34ed016d45a6f46bebff2bac123a172467574ee827db98b99";
export const CODEX_ADAPTER_PATCHED_SHA256 =
  "bf4115cca4c968fc11a04fecc1c6970a4097371d824a394b279d1f9ffb277968";

export const CODEX_MANAGED_APPROVALS = "PIBOT_CODEX_MANAGED_APPROVALS";

const runtime = `process.env.${CODEX_MANAGED_APPROVALS}`;
const enabled = `(${runtime} === "outer" || ${runtime} === "native")`;

const replacements = [
  ['        trust_level: "trusted"', `        trust_level: ${enabled} ? "untrusted" : "trusted"`],
  [
    '    return await this.sendRequest({ method: "turn/start", params });',
    `    if (${runtime} === "outer" && params.permissions !== "pibot-outer") {
      throw new Error("Pi Bot's outer sandbox permission profile is unavailable");
    }
    if (${enabled}) {
      params = { ...params, approvalPolicy: "untrusted", approvalsReviewer: "user" };
    }
    return await this.sendRequest({ method: "turn/start", params });`,
  ],
  [
    "    if (!userPromptText.trim()) return;",
    // The adapter's private title turn has no active ACP conversation to answer approvals.
    `    if (${enabled} || !userPromptText.trim()) return;`,
  ],
  [
    '    return await this.sendRequest({ method: "review/start", params });',
    // Review starts a native turn without turn/start's explicit permission fields.
    `    if (${enabled}) throw new Error("Native review cannot use Pi Bot's approval policy");
    return await this.sendRequest({ method: "review/start", params });`,
  ],
  [
    "...effectiveConfig?.config?.approval_policy != null && { approvalPolicy: effectiveConfig.config.approval_policy },\n      ...effectiveConfig?.config?.approvals_reviewer != null && { approvalsReviewer: effectiveConfig.config.approvals_reviewer }",
    `...(${enabled} ? { approvalPolicy: "untrusted", approvalsReviewer: "user" } : {
        ...effectiveConfig?.config?.approval_policy != null && { approvalPolicy: effectiveConfig.config.approval_policy },
        ...effectiveConfig?.config?.approvals_reviewer != null && { approvalsReviewer: effectiveConfig.config.approvals_reviewer }
      })`,
  ],
  ...["start", "resume", "fork"].map(
    (action) =>
      [
        `    return await this.sendRequest({ method: "thread/${action}", params });`,
        `    if (!(${enabled}) || !params.cwd) {
      return await this.sendRequest({ method: "thread/${action}", params });
    }
    const response = await this.sendRequest({
      method: "thread/${action}",
      params: { ...params, approvalPolicy: "untrusted", approvalsReviewer: "user" }
    });
    if (response.approvalPolicy !== "untrusted" || response.approvalsReviewer !== "user") {
      throw new Error("Codex did not activate Pi Bot's approval policy");
    }
    return response;`,
      ] as const,
  ),
] as const;

export function codexAdapterHash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function patchCodexAdapter(bytes: Buffer) {
  if (codexAdapterHash(bytes) !== CODEX_ADAPTER_SOURCE_SHA256) return undefined;
  let source = bytes.toString("utf8");
  for (const [before, after] of replacements) {
    const offset = source.indexOf(before);
    if (offset < 0 || source.indexOf(before, offset + before.length) >= 0) return undefined;
    source = source.slice(0, offset) + after + source.slice(offset + before.length);
  }
  const patched = Buffer.from(source);
  return codexAdapterHash(patched) === CODEX_ADAPTER_PATCHED_SHA256 ? patched : undefined;
}
