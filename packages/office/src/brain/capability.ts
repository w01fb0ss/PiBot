import { randomUUID } from "node:crypto";
import type { BrainCapability, ExtractedOffice } from "@pibot/brain/kit";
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
import { isPureJsLegacyFormat } from "./legacy/index.ts";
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
          if (!legacy) return undefined;
          const convert = ctx.local.target.convertOfficeDocument;
          const { platform, env } = ctx.local.deps;
          const hasLibreOffice =
            Boolean(convert && botId) &&
            libreOfficePlatformSupported(platform) &&
            libreOfficeInstalled(platform, env);
          const hasTextutil =
            Boolean(convert && botId) && platform === "darwin" && legacy.target === "docx";

          let emptyPureFallback: ExtractedOffice | undefined;
          let encrypted = false;
          if (isPureJsLegacyFormat(legacy.source)) {
            try {
              const pure = await workers.run(
                { action: "extract-legacy", bytes, format: legacy.source },
                signal,
              );
              const outcome = pure.legacyExtracted;
              // Excel encrypts some .xls files with a fixed password nobody has to type, so a
              // "protected" one may still open in LibreOffice.
              if (outcome?.status === "encrypted") {
                if (legacy.source !== "xls" || !hasLibreOffice) return { reason: "encrypted" };
                encrypted = true;
              }
              if (outcome?.status === "ok") {
                if (outcome.extracted.text.trim().length > 0 || (!hasLibreOffice && !hasTextutil)) {
                  return { extracted: outcome.extracted };
                }
                emptyPureFallback = outcome.extracted;
              }
            } catch {
              // Fall back to external converters when isolated pure-JS extraction cannot parse a file.
              signal.throwIfAborted();
            }
          }

          if (!convert || !botId) {
            return emptyPureFallback ? { extracted: emptyPureFallback } : undefined;
          }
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
          if (hasLibreOffice) {
            const converted = await attempt(legacy.target);
            if (converted.status === "converted")
              return { bytes: converted.bytes, format: legacy.target };
            if (converted.reason === "libreoffice_cleanup_unconfirmed") return undefined;
          }
          signal.throwIfAborted();
          // textutil uses the same isolated, private conversion directory and cleanup as LibreOffice.
          if (encrypted) return { reason: "encrypted" };
          if (!hasTextutil) {
            return emptyPureFallback ? { extracted: emptyPureFallback } : undefined;
          }
          const text = await attempt("txt");
          if (text.status === "converted") return { bytes: text.bytes, format: "txt" };
          return emptyPureFallback ? { extracted: emptyPureFallback } : undefined;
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
