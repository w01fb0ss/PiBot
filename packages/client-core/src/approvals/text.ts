import { type createTranslator, type Language, toBuiltinLanguage } from "@pibot/i18n";
import { type Approval, credentialSiteLabel, type RoutinePreauthInput } from "@pibot/protocol";
import { approvalFactText } from "./facts.ts";

/**
 * The card's title and facts in the current UI language. brain writes both languages;
 * approvals created before that only have the text of the language they were made in.
 */
export function approvalText(approval: Approval, language: Language) {
  return (
    approval.localized?.[toBuiltinLanguage(language)] ?? {
      title: approval.title,
      facts: approval.facts,
    }
  );
}

/** Plain-language summary of the narrowed scope remembered when pre-authorizing a routine step. */
export function routinePreauthScopeText(
  operation: RoutinePreauthInput,
  t: ReturnType<typeof createTranslator>,
  providerName?: string,
): string {
  const { category, scope } = operation;
  if (scope.kind === "folder") {
    return t(category === "list_dir" ? "routines.scope.listFolder" : "routines.scope.readFolder", {
      path: scope.path,
    });
  }
  if (scope.kind === "workplace") {
    return t("routines.scope.writeFolder", { root: scope.root });
  }
  if (scope.kind === "programs") {
    const scriptFile = scope.programs
      .find((item) => item.startsWith("script-file:"))
      ?.slice("script-file:".length);
    if (scriptFile || scope.programs.some((item) => item.startsWith("script:"))) {
      return t("routines.scope.script", { script: scriptFile || "script" });
    }
    const programs = scope.programs.filter((item) => !item.startsWith("script-file:")).join(", ");
    return t("routines.scope.programs", { root: scope.root, programs });
  }
  if (scope.kind === "domain") {
    return t("routines.scope.domain", { domain: scope.domain });
  }
  if (scope.kind === "submit") {
    return t("routines.scope.submit", { domain: scope.domain });
  }
  if (scope.kind === "login") {
    return t("routines.scope.login", { site: credentialSiteLabel(scope.site) });
  }
  if (scope.kind === "paid_image") {
    return t("routines.scope.paidImage", {
      model: `${providerName || scope.provider} / ${scope.model}`,
    });
  }
  if (scope.kind === "apps") {
    return t("routines.scope.apps", { apps: scope.apps.join(", ") });
  }
  if (scope.kind === "connector") {
    return t("routines.scope.connector", { connector: scope.connectorId });
  }
  if (scope.kind === "send_target") {
    return t("routines.scope.sendTarget", { tool: scope.tool, target: scope.target });
  }
  return "";
}

// A custom provider's id is a UUID; the brain also sends the name people gave it.
const paidImageModel = (scope: { provider: string; model: string }, providerName?: string) =>
  `${providerName || scope.provider} / ${scope.model}`;

/** The exact scope and revocation location of a lasting consent, shared by desktop and phone. */
export function approvalRememberHint(
  approval: Approval,
  canPreauthorize: boolean,
  t: ReturnType<typeof createTranslator>,
) {
  const sandboxService = approval.explanation?.some(
    (step) => step.code === "local_service_once" || step.code === "system_service_once",
  );
  // Command and write grants cover the workplace root, which cannot be inferred from cwd.
  const rememberText = sandboxService
    ? t("approval.sandboxRemember")
    : approval.category === "connector"
      ? t("approval.rememberConnector")
      : approval.grantScope?.kind === "submit"
        ? t("approval.rememberSubmit", { scope: approval.grantScope.domain })
        : approval.grantScope?.kind === "private_origin"
          ? t("approval.rememberPrivateOrigin", { origin: approval.grantScope.origin })
          : approval.grantScope?.kind === "web_read"
            ? t("approval.rememberWebRead")
            : approval.grantScope?.kind === "paid_image"
              ? t("approval.rememberPaidImage", {
                  model: paidImageModel(approval.grantScope, approval.grantScopeProviderName),
                })
              : approval.category === "web"
                ? t("approval.rememberWeb", { scope: approval.domain ?? "" })
                : approval.category === "run_command"
                  ? t("approval.rememberPrograms", {
                      // Same wording as the program rows: a script is named by its content.
                      programs: approval.facts
                        .filter(
                          (fact) =>
                            fact.kind === "program" && !fact.value.startsWith("script-file:"),
                        )
                        .map((fact) => approvalFactText(fact, t))
                        .join(", "),
                    })
                  : approval.category === "write_file"
                    ? t("approval.rememberWrite")
                    : t("approval.rememberFolder");
  const scope = approval.grantScope;
  const scopeText =
    scope?.kind === "workplace" || scope?.kind === "programs"
      ? scope.root
      : scope?.kind === "folder"
        ? scope.path
        : scope?.kind === "domain"
          ? scope.domain
          : scope?.kind === "private_origin"
            ? t("permissions.privateOriginScope", { origin: scope.origin })
            : scope?.kind === "submit"
              ? t("permissions.submitScope", { site: scope.domain })
              : scope?.kind === "web_read"
                ? t("permissions.webReadScope")
                : scope?.kind === "paid_image"
                  ? t("permissions.paidImageScope", {
                      model: paidImageModel(scope, approval.grantScopeProviderName),
                    })
                  : "";
  const routineScopeText = approval.preauthorizeScope
    ? routinePreauthScopeText(approval.preauthorizeScope, t, approval.grantScopeProviderName)
    : scopeText;
  // The routine also keeps the card's tokens (by value) when the person chooses it.
  const secretNames = [...new Set((approval.secretUses ?? []).map((use) => use.name))];
  const routineSecretText = secretNames.length
    ? t("routines.scope.secrets", { names: secretNames.join(", ") })
    : "";
  return canPreauthorize
    ? t("approval.routineRememberHint", {
        scope: [t("routines.allowFuture"), routineScopeText, routineSecretText]
          .filter(Boolean)
          .join(" · "),
      })
    : t(sandboxService ? "approval.sandboxRememberHint" : "approval.alwaysHint", {
        scope: rememberText,
      });
}
