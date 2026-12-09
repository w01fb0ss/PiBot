import { createTranslator } from "@pibot/i18n";
import { isPiManagerCategory } from "@pibot/protocol-base";
import { z } from "zod";

/** The parts of an approval that decide whether, and what, "always allow" remembers. */
export const RememberFields = z.object({
  runId: z.string().optional(),
  category: z.string().optional(),
  risk: z.string().optional(),
  canRemember: z.boolean().optional(),
  source: z.string().optional(),
  routineRunId: z.string().nullable().optional(),
  searchDisclosure: z.unknown().optional(),
  domain: z.string().optional(),
  grantScope: z
    .object({
      kind: z.string(),
      root: z.string().optional(),
      path: z.string().optional(),
      domain: z.string().optional(),
      origin: z.string().optional(),
      provider: z.string().optional(),
      model: z.string().optional(),
    })
    .optional(),
  grantScopeProviderName: z.string().optional(),
  facts: z.array(z.object({ kind: z.string(), value: z.string() })),
  explanation: z.array(z.object({ code: z.string() })).optional(),
});
type RememberFields = z.infer<typeof RememberFields>;

/**
 * The desktop card's rule for its "Always allow" button (apps/desktop ApprovalCard), less what IM
 * never offers: routine cards remember per routine on the computer, and a search-service card
 * only changes the provider there.
 */
export function offersRemember(approval: RememberFields) {
  return (
    approval.canRemember === true &&
    approval.category !== "read_ai_config" &&
    approval.risk !== "danger" &&
    !approval.searchDisclosure &&
    !approval.routineRunId &&
    (approval.source ?? "chat") === "chat"
  );
}

const serviceCard = (approval: RememberFields) =>
  approval.explanation?.some(
    (step) => step.code === "local_service_once" || step.code === "system_service_once",
  ) ?? false;

/** The desktop's button label for "always allow" on this card. */
export function rememberLabel(approval: RememberFields, language: "zh" | "en") {
  const t = createTranslator(language);
  return serviceCard(approval)
    ? t("approval.sandboxRemember")
    : approval.category === "connector"
      ? t("approval.allowFuture")
      : t("approval.allowAlways");
}

/**
 * What "always allow" remembers, in the desktop card's words, plus the folder it covers when the
 * scope names one, so the owner reads exactly what they grant before pressing it.
 */
export function rememberHint(approval: RememberFields, language: "zh" | "en") {
  const t = createTranslator(language);
  const category = approval.category ?? "";
  if (isPiManagerCategory(category))
    return t("approval.alwaysHint", { scope: t(`approval.piRemember.${category}`) });
  const scope = approval.grantScope;
  const service = serviceCard(approval);
  const paidModel =
    scope?.kind === "paid_image"
      ? `${approval.grantScopeProviderName || scope.provider || ""} / ${scope.model ?? ""}`
      : "";
  const text = service
    ? t("approval.sandboxRemember")
    : category === "connector"
      ? t("approval.rememberConnector")
      : scope?.kind === "submit"
        ? t("approval.rememberSubmit", { scope: scope.domain ?? "" })
        : scope?.kind === "private_origin"
          ? t("approval.rememberPrivateOrigin", { origin: scope.origin ?? "" })
          : scope?.kind === "web_read"
            ? t("approval.rememberWebRead")
            : scope?.kind === "paid_image"
              ? t("approval.rememberPaidImage", { model: paidModel })
              : category === "web"
                ? t("approval.rememberWeb", { scope: approval.domain ?? "" })
                : category === "run_command"
                  ? t("approval.rememberPrograms", {
                      programs: approval.facts
                        .filter(
                          (fact) =>
                            fact.kind === "program" && !fact.value.startsWith("script-file:"),
                        )
                        .map((fact) =>
                          /^script:[0-9a-f]+$/.test(fact.value)
                            ? t("facts.value.scriptByContent")
                            : fact.value,
                        )
                        .join(", "),
                    })
                  : category === "write_file"
                    ? t("approval.rememberWrite")
                    : t("approval.rememberFolder");
  const where =
    scope?.kind === "workplace" || scope?.kind === "programs"
      ? scope.root
      : scope?.kind === "folder"
        ? scope.path
        : undefined;
  return t(service ? "approval.sandboxRememberHint" : "approval.alwaysHint", {
    scope: where ? `${text} · ${where}` : text,
  });
}
