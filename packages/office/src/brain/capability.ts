import { randomUUID } from "node:crypto";
import type { BrainCapability } from "@pibot/brain/kit";
import { libreOfficeInstalled, libreOfficePlatformSupported } from "@pibot/execution";
import {
  OFFICE_COMPARE_PORT,
  type OfficeComparePort,
  type OfficeMethodParams,
} from "@pibot/office-contract";
import { legacyOfficeFormat } from "@pibot/protocol-base";
import { BotsRepo } from "@pibot/storage";
import { OfficeError } from "./errors.ts";
import { executeOffice } from "./execute.ts";
import { RenderReports } from "./render-reports.ts";
import { registerOfficeRpc } from "./rpc.ts";
import { OfficeWorkers } from "./worker.ts";
export function officeCapability(): BrainCapability {
  return {
    id: "office",
    register(ctx) {
      const workers = new OfficeWorkers();
      const reports = new RenderReports(ctx.db);
      ctx.rpc.handle("office.renderStep", async (input: OfficeMethodParams["office.renderStep"]) =>
        reports.step(input),
      );
      ctx.rpc.handle(
        "office.renderSnapshot",
        async (input: OfficeMethodParams["office.renderSnapshot"]) => reports.snapshot(input),
      );
      ctx.office.provide({
        delivery: async (bytes, format, signal) => {
          const result = await workers.run({ action: "delivery", bytes, format }, signal);
          if (!result.delivery) throw new OfficeError("office_invalid");
          return result.delivery;
        },
        execute: (run, prepared, input, signal) =>
          executeOffice(
            run,
            prepared,
            input,
            signal,
            workers,
            reports,
            new BotsRepo(ctx.db).get(run.context.botId)?.name ?? "Bot",
          ),
        convertAttachment: async (bytes, format, botId, signal) => {
          const legacy = legacyOfficeFormat(format);
          const convert = ctx.local.target.convertOfficeDocument;
          if (!legacy || !convert) return undefined;
          const run = {
            bytes,
            source: legacy.source,
            dataDir: ctx.dataDir,
            runId: randomUUID(),
            signal,
            assertCurrent: () => signal.throwIfAborted(),
          };
          const attempt = async (target: typeof legacy.target | "txt") => {
            const engine = target === "txt" ? "textutil" : "LibreOffice";
            const audit = ctx.local.approvals.audit;
            const started = Date.now();
            // Automatic conversion reads only the supplied attachment bytes, never an arbitrary path.
            audit.append({
              botId,
              kind: "exec.started",
              summary: `Attachment extraction: ${engine}`,
              detail: {},
            });
            try {
              return await convert({ ...run, target });
            } finally {
              audit.append({
                botId,
                kind: "exec.finished",
                summary: `Attachment extraction ended: ${engine}`,
                detail: { durationMs: Date.now() - started },
              });
            }
          };
          const { platform, env } = ctx.local.deps;
          if (libreOfficePlatformSupported(platform) && libreOfficeInstalled(platform, env)) {
            const converted = await attempt(legacy.target);
            if (converted.status === "converted")
              return { bytes: converted.bytes, format: legacy.target };
            if (converted.reason === "libreoffice_cleanup_unconfirmed") return undefined;
          }
          signal.throwIfAborted();
          // textutil uses the same isolated, private conversion directory and cleanup as LibreOffice.
          if (platform !== "darwin" || legacy.target !== "docx") return undefined;
          const text = await attempt("txt");
          return text.status === "converted" ? { bytes: text.bytes, format: "txt" } : undefined;
        },
        extract: async (bytes, format, signal) => {
          const result = await workers.run({ action: "extract", bytes, format }, signal);
          if (!result.extracted) throw new OfficeError("office_invalid");
          return result.extracted;
        },
      });
      // The changes panel compares by document structure through this port; it never
      // links the office implementation, only its contract.
      const compare: OfficeComparePort = {
        diff: async ({ format, before, after, signal }) => {
          const result = await workers.run({ action: "diff", before, after, format }, signal);
          if (!result.diff) throw new OfficeError("office_invalid");
          return result.diff;
        },
        restore: async ({ format, before, after, item, signal }) => {
          const result = await workers.run(
            { action: "restore", before, after, format, item },
            signal,
          );
          return result.restored && result.bytes ? result.bytes : null;
        },
      };
      ctx.ports.provide(OFFICE_COMPARE_PORT, compare);
      registerOfficeRpc(ctx.rpc.handle, {
        db: ctx.db,
        dataDir: ctx.dataDir,
        host: ctx.host,
        workers,
        signal: ctx.local.shutdown.signal,
        redactor: ctx.redactor,
        target: ctx.local.target,
        changes: () => ctx.local.changes,
      });
      return {
        stop: async () => {
          reports.stop();
          await workers.stop();
        },
      };
    },
  };
}
