// Which Pi Bot tools an external agent gets through the `pibot` bridge, with the exact
// names, descriptions and schemas Pi Bot's own Bots see.
import type { LocalService } from "@pibot/brain/kit";

/**
 * What an ordinary Bot can do that the agent cannot do itself (owner 2026-12-02: "the same as other
 * Bots, without Pi's"). Without routines, an agent asked for a daily reminder set one in its own
 * runtime, which Pi Bot never sees, restarts lose and no policy covers, and said it was done.
 *
 * Not offered:
 * - what the agent does natively: files, commands, code search, web fetch and search, asking the
 *   user, its own plan list;
 * - Pi Bot's run machinery: tasks, group plans and steps, reviews, delegation, workplace and
 *   runner choice, tool loading;
 * - Pi's manager tools (`mainBotOnly`), routine-run bookkeeping (`unattendedOnly`) and role tools;
 * - the browser's credential tools (browser_network, browser_request, browser_secret,
 *   browser_login): they hand out secret handles or saved passwords that only Pi Bot's own command
 *   and request paths can consume.
 */
export const BRIDGE_TOOLS: ReadonlySet<string> = new Set([
  "browser_open",
  "browser_snapshot",
  "browser_screenshot",
  "browser_click",
  "browser_type",
  "browser_select",
  "browser_keys",
  "browser_scroll",
  "browser_back",
  "browser_wait",
  "browser_tabs",
  "browser_close",
  "browser_inspect",
  "browser_diagnostics",
  "browser_download_list",
  "connector_discover",
  "connector_call",
  "send_file",
  "skill_read",
  "reveal_in_folder",
  // Routines: a proposal card the user confirms, never saved by the agent alone.
  "routine_propose",
  "routine_query",
  "memory_add",
  "memory_update",
  "memory_remove",
  "memory_search",
  "memory_get",
  "personal_todo",
  "knowledge_search",
  "knowledge_read",
  "knowledge_create",
  "knowledge_update",
  "knowledge_delete",
  "plugin_install",
  "calendar_list_events",
  "calendar_create_event",
  "contacts_count",
  "contacts_search",
  "contacts_create",
  "office_capabilities",
  "office_convert",
  "office_create",
  "office_edit",
  "office_inspect",
  "office_preview",
  "office_read",
  "office_render",
  "office_template_fields",
  "office_template_fill",
  "office_validate",
  "list_video_models",
  "generate_video",
  "phone_calls",
  "phone_notifications",
  "phone_media",
  "phone_media_get",
  "phone_sms_code",
  // Operating the computer, under the same per-app grants and cards as any Bot.
  "screenshot",
  "pointer",
  "keys",
  "open_app",
  "open_file",
  "ui_tree",
  "ui_action",
]);

/** A bridge tool this host offers to an ordinary Bot (never Pi's own, run-only or role tools). */
function offered(local: LocalService, name: string) {
  const spec = local.deps.capabilityTools.specs[name];
  return BRIDGE_TOOLS.has(name) && !spec?.mainBotOnly && !spec?.unattendedOnly && !spec?.roleIds;
}

export interface BridgeToolListing {
  name: string;
  description: string;
  inputSchema: { type: "object"; [key: string]: unknown };
}

/**
 * The listing an agent caches for its whole session, so it does not depend on one turn: Pi Bot's
 * catalog filtered to the bridge set and to what this host can do. Whether a call may run is
 * decided per call by the turn's own tool gate (Bot levels, images, policy, approvals).
 */
export function bridgeToolOffered(local: LocalService, name: string) {
  return offered(local, name);
}

export function bridgeToolListing(local: LocalService): BridgeToolListing[] {
  const browser = !!local.deps.host.browser;
  return local.toolDefinitions
    .filter((tool) => offered(local, tool.name))
    .filter((tool) => browser || !tool.name.startsWith("browser_"))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { ...tool.parameters, type: "object" as const },
    }));
}
