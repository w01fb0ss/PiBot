/**
 * Text a language pack may never replace: whatever a person reads when deciding what a Bot, a
 * program or another device may do. A pack that swapped "Allow" and "Deny", or softened a warning,
 * would otherwise decide for them. Applied when a pack is imported, when it is loaded and again at
 * every lookup; `tools/dev/check-i18n-keys.ts` checks that the approval cards use only such text.
 * No imports: the first-paint renderer bundle includes this file.
 */
export const LOCKED_SECURITY_KEY_PREFIXES = [
  "approval.",
  "auth.",
  "autoCheck.",
  "browserDebug.",
  "builtin.permission",
  "channels.pairing.",
  "channels.people",
  "channels.privacy",
  "commandProtection.",
  "computerGuard.",
  "computerHandoff.",
  "computerUse.blocklist",
  "computerUse.card.",
  "computerUse.duration.",
  "computerUse.foreground",
  "computerUse.permission",
  "computerUse.preauth",
  "computerUse.result.",
  "computerUse.system.",
  "connections.drawer.",
  "connectors.access",
  "connectors.action",
  "connectors.allow",
  "connectors.command",
  "connectors.confirmation",
  "connectors.directGrants",
  "connectors.nativeConfirmation",
  "connectors.network.",
  "connectors.noDirectGrants",
  "connectors.outsideSandbox.",
  "connectors.paste.",
  "connectors.recovery.",
  "connectors.revoke",
  "connectors.startFailure.where.",
  "connectors.toolMode",
  "connectors.toolReadOnly",
  "connectors.unsupported.",
  "connectors.use",
  "connectors.windowsWarning",
  "connectors.writeTool",
  "conversationImport.confirm",
  "conversationImport.quoteCloud",
  "credentials.",
  "dispatch.",
  "docker.",
  "draft.",
  "errors.video_approval_changed",
  "execution.groupPermissions",
  "externalAgents.codexCommandApprovals",
  "externalAgents.noAskMode",
  "externalAgents.unisolated.",
  "externalAgents.windows",
  "facts.",
  "folders.boundary",
  "folders.writable",
  "googleCompat.",
  "group.approvalContext",
  "group.memberPermissions",
  "group.permission",
  "group.skillImportWarning",
  "hooks.",
  "isolation.",
  "keychain.",
  "knowledge.permissions",
  "knowledge.repoint",
  "knowledge.writable",
  "languagePacks.confirm",
  "languagePacks.lockNotice",
  "managed.confirm",
  "panel.grants",
  "panel.permissions",
  "paths.",
  "permissions.",
  "piSettings.apply",
  "piSettings.connectionConfirmation",
  "piSettings.directRun",
  "piSettings.granted",
  "piSettings.revoke",
  "piSettings.risk",
  "piSettings.savedDirectRun",
  "piSettings.security",
  "piSettings.windowsYolo",
  "piSettings.yolo",
  "policy.",
  "remote.cap",
  "remote.confirm",
  "remote.copyPairCode",
  "remote.disclosure",
  "remote.newPairCode",
  "remote.pair",
  "remote.removeAnyway",
  "remote.revoke",
  "remote.runnerControl",
  "remote.securityCode",
  "remote.shareCodeWarning",
  "routineProposal.",
  "routines.addAllowed",
  "routines.allowFuture",
  "routines.allowOnce",
  "routines.autoApprove.",
  "routines.blockedSteps",
  "routines.canDo",
  "routines.computerPreauth",
  "routines.firstRun",
  "routines.nonRememberable",
  "routines.paidImage",
  "routines.permissions.",
  "routines.preauth",
  "routines.scope",
  "search.allow",
  "search.bingDisclosure",
  "search.chatDisclosure",
  "search.confirm",
  "search.disclosure",
  "search.keylessDisclosure",
  "search.querySummary",
  "search.sends",
  "settings.runCleanupConfirm",
  "skills.runtime",
  "skills.secrets",
  "skills.tools",
  "ssh.",
  "teams.confirm",
  "teams.lowered",
  "teams.permission",
  "teams.untrusted",
  "tool.networkSettings",
  "tool.sandbox",
  "tool.website",
  "video.model",
  "topic.delete",
  "workflows.outside",
  "workspace.approval",
  "workspace.confirmMemory",
  "workspace.delete",
  "workspace.globalPermissions",
  "workspace.network",
  "workspace.permissions",
  "workspace.secrets",
  "yolo.",
] as const;

/** Mobile security key prefixes (approvals, Face ID / unlock, YOLO, pairing safety code, permissions, offline runner confirmations). */
export const LOCKED_MOBILE_SECURITY_PREFIXES = [
  "approval",
  "checkHint",
  "checkNote",
  "checkTitle",
  "code",
  "confirm",
  "endpoints",
  "face",
  "offlineRunner",
  "pair",
  "permissions",
  "phoneData",
  "revoke",
  "rp",
  "unlock",
  "unpair",
  "yolo",
] as const;

/** Exact mobile security keys that language packs may NEVER override. */
export const LOCKED_MOBILE_SECURITY_KEYS = [
  "allow",
  "allowOnce",
  "allowed",
  "allowedToast",
  "browserSecure",
  "browserTypeSecure",
  "byTime",
  "danger",
  "dangerOp",
  "denied",
  "deniedToast",
  "deny",
  "desktopOnly",
  "draftExpiry",
  "forgetFailed",
  "gpEvidenceConfirmHint",
  "grants",
  "handshake_failed",
  "hideSteps",
  "modeExecuteHint",
  "noGrants",
  "noticeApproval",
  "openContext",
  "pasteCode",
  "remember",
  "rememberDanger",
  "rememberNo",
  "reviewCommand",
  "scopeHint",
  "showSteps",
  "startPair",
  "supersededToast",
  "why",
  "widenNote",
] as const;

const LOCKED_MOBILE_KEY_SET: ReadonlySet<string> = new Set(LOCKED_MOBILE_SECURITY_KEYS);

/** Rejects ASCII control chars (except \t, \n, \r) and Unicode BiDi spoofing overrides/isolates. */
export function hasUnsafeControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

export function isLockedSecurityKey(key: string): boolean {
  for (const prefix of LOCKED_SECURITY_KEY_PREFIXES) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

export function isLockedMobileSecurityKey(key: string): boolean {
  if (LOCKED_MOBILE_KEY_SET.has(key) || isLockedSecurityKey(key)) return true;
  for (const prefix of LOCKED_MOBILE_SECURITY_PREFIXES) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

export function extractPlaceholders(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\{(\w+)\}/g)) {
    if (match[1]) names.add(match[1]);
  }
  return [...names].sort();
}

export function hasMatchingPlaceholders(reference: string, candidate: string): boolean {
  const expected = extractPlaceholders(reference);
  const actual = extractPlaceholders(candidate);
  if (expected.length !== actual.length) return false;
  return expected.every((name, index) => name === actual[index]);
}

export function stripLockedSecurityKeys(
  strings: Readonly<Record<string, string>>,
  kind: "shared" | "mobile" = "shared",
): { safe: Record<string, string>; blocked: string[] } {
  const safe: Record<string, string> = Object.create(null);
  const blocked: string[] = [];
  const check = kind === "mobile" ? isLockedMobileSecurityKey : isLockedSecurityKey;
  for (const [key, value] of Object.entries(strings)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    if (check(key)) {
      blocked.push(key);
      continue;
    }
    safe[key] = value;
  }
  return { safe, blocked };
}
