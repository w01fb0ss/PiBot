// Structured, output-free audit handler for trusted built-in stdio plugins.
// Accepts only fixed event identifiers, operation codes, result codes and durations —
// never raw CLI output, QR data, URLs, paths or secrets.
import { type ConnectorCallContext, connectorAuditEvents } from "@pibot/plugins-contract/full";
import type { AuditRepo } from "@pibot/storage";
import { z } from "zod";

const pluginAuditRequestSchema = z.strictObject({
  kind: z.enum(["changed", "called"]),
  event: z.enum([
    "runtime_installed",
    "runtime_install_failed",
    "runtime_tampered",
    "runtime_disconnected",
    "runtime_operation",
  ]),
  operation: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,47}$/)
    .optional(),
  resultCode: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
    .optional(),
  durationMs: z.number().int().min(0).max(660_000).optional(),
});

const LIFECYCLE_AUDIT_EVENT = {
  runtime_installed: connectorAuditEvents.runtimeInstalled,
  runtime_install_failed: connectorAuditEvents.runtimeInstallFailed,
  runtime_tampered: connectorAuditEvents.runtimeTampered,
  runtime_disconnected: connectorAuditEvents.runtimeDisconnected,
} as const;

export function createPluginAuditHandler(deps: {
  audit: AuditRepo;
  connectorId: string;
  actorBotId: string;
  outsideSandbox?: boolean;
}) {
  return (
    rawParams: unknown,
    callContext: ConnectorCallContext | undefined,
  ): Record<string, never> => {
    const params = pluginAuditRequestSchema.parse(rawParams);
    const botId = callContext?.botId ?? deps.actorBotId;
    const runId = callContext?.runId;
    const outside = deps.outsideSandbox ? { outsideSandbox: true as const } : {};
    if (params.event === "runtime_operation") {
      deps.audit.append({
        botId,
        ...(runId ? { runId } : {}),
        kind: "connector.called",
        summary: "Plugin runtime operation / 插件程序操作",
        detail: {
          connectorId: deps.connectorId,
          ...outside,
          ...(params.operation ? { toolName: params.operation } : {}),
          ...(params.resultCode ? { reasonCode: params.resultCode } : {}),
          ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
        },
      });
      return {};
    }
    deps.audit.append({
      botId,
      ...(runId ? { runId } : {}),
      kind: "connector.changed",
      summary: LIFECYCLE_AUDIT_EVENT[params.event],
      detail: {
        connectorId: deps.connectorId,
        ...outside,
        ...(params.operation ? { toolName: params.operation } : {}),
        ...(params.resultCode ? { reasonCode: params.resultCode } : {}),
        ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
      },
    });
    return {};
  };
}
