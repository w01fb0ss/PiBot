import { pickLocalized } from "@pibot/i18n";
import type {
  BringOverResult,
  BuiltinApp,
  Connector,
  PluginInstallation,
  PluginSummary,
} from "@pibot/plugins-contract/full";
import {
  hostPlatform,
  type Peer,
  useNavigation,
  useRpc,
  useRpcEvent,
  useSettings,
  useWorkspace,
} from "@pibot/renderer-kit";
import { Button, Chip, Icon, PageHeading, pageTone, Tabs } from "@pibot/ui";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppSetup } from "../setup/AppSetup.tsx";
import { ImportPlugin } from "../setup/ImportPlugin.tsx";
import { UninstallPlugin } from "../setup/UninstallPlugin.tsx";
import { useConnectorOperations } from "../shell/operations.ts";
import { connectorError, useConnectorPage, useConnectorRead } from "../shell/remote.ts";
import { ConnectorDetails } from "./ConnectorDetails.tsx";
import { ConnectorFeedback } from "./ConnectorFeedback.tsx";
import { ConnectorPanel } from "./ConnectorPanel.tsx";
import { runsOutsideSandbox } from "./connection-state.ts";
import { type AddChoice, AddMenu } from "./connections/AddMenu.tsx";
import {
  BringBar,
  type BringOverAssignmentTargets,
  BringOverDialog,
  type BringOverEnableResult,
  BringOverSummary,
  EmptyState,
  type ListKind,
} from "./connections/BringOver.tsx";
import { ConnectionPanel, needsKey } from "./connections/ConnectionPanel.tsx";
import styles from "./connections/connections.module.css";
import { Faces, letterTone, monogram, resolveAccess } from "./connections/Faces.tsx";
import { localText } from "./connections/local-text.ts";
import type { PackagedSkillRow } from "./connections/packaged-skills.ts";
import {
  type ImportedRuntimeSkill,
  RuntimePrepareSuggestions,
  SkillImportDialog,
} from "./connections/SkillImport.tsx";
import { PackageActions, SkillPackage } from "./connections/SkillPackage.tsx";
import { SkillsTab } from "./connections/SkillsTab.tsx";
import { TokensDialog, type TokensSlot } from "./connections/TokensDialog.tsx";
import { offeredIn, useDiscovery } from "./connections/use-discovery.ts";
import {
  type SkillEditorSlot,
  type SkillExtrasSlot,
  type SkillWriterSlot,
  WriteSkillPanel,
} from "./connections/WriteSkillPanel.tsx";
import { knowledgeError } from "./knowledge/errors.ts";
import { type KnowledgeAddRequest, KnowledgeTab } from "./knowledge/KnowledgeTab.tsx";
import { LanguagePacksPluginPanel } from "./LanguagePacksPluginPanel.tsx";
import { builtinAppDescription, builtinAppName } from "./presentation.ts";

type Tab = "apps" | ListKind | "knowledge";
// Plugins are packages, not a separate permission kind: their MCP servers remain under MCP and
// their skills under 技能. Complete imported packages also get an app card below so a user can
// find and manage a service made by 小匠 without knowing that it is backed by MCP.
// Knowledge sources are connections too, but they are read-only mounts, hence their own tab.
const TABS: readonly Tab[] = ["apps", "mcp", "skills", "knowledge"];
const TAB_KEY = "pibot.connections.tab";

function rememberedTab(): Tab {
  try {
    const value = localStorage.getItem(TAB_KEY);
    if (value === "plugins") return "mcp";
    return TABS.includes(value as Tab) ? (value as Tab) : "apps";
  } catch {
    // Storage can be unavailable (private profile); the first tab is the documented default.
    return "apps";
  }
}

function Row({
  name,
  description,
  open,
  right,
  status,
  card,
  who,
}: {
  name: string;
  description: ReactNode;
  open?(): void;
  right: ReactNode;
  /** A status chip shown inline beside the name. */
  status?: ReactNode;
  /** Apps tab: a card in a grid with a 谁能用 strip at the bottom. */
  card?: boolean;
  /** The right side is the faces that can use it, so the strip gets its label. */
  who?: boolean;
}) {
  const { t } = useSettings();
  const content = (
    <>
      <span className={styles.icon} data-tone={letterTone(name)} aria-hidden="true">
        {monogram(name)}
      </span>
      <span className={styles.rowText}>
        <b>{name}</b>
        <div>{description}</div>
      </span>
    </>
  );
  const opener = open ? (
    <button type="button" className={styles.rowOpen} onClick={open}>
      {content}
    </button>
  ) : (
    <span className={styles.rowOpen}>{content}</span>
  );
  if (card)
    return (
      <div className={styles.appCard}>
        <div className={styles.cardTop}>
          {opener}
          {status}
        </div>
        <div className={styles.cardFoot}>
          {who && <span className={styles.who}>{t("connections.panel.who")}</span>}
          {right}
        </div>
      </div>
    );
  return (
    <div className={styles.row}>
      {opener}
      {status}
      {right}
    </div>
  );
}

function connectorTone(connector: Connector) {
  if (connector.status === "error") return "danger" as const;
  if (connector.status === "needs_auth" || connector.status === "needs_setup")
    return "warn" as const;
  if (connector.status === "ready" || connector.status === "idle") return "ok" as const;
  return "neutral" as const;
}

/**
 * What the Bots can use on this computer — apps, plugins, MCP and skills —
 * with one thing on the right of each row: the faces that can use it when all is well, or the
 * single action that is needed. Other AI tools' items are brought over from the strip or the
 * empty state; there is no online catalog. Keys moved to the footer.
 */
export function ConnectorsPage({
  secrets,
  skillWriter,
  skillEditor,
  skillExtras,
}: {
  secrets: TokensSlot;
  skillWriter: SkillWriterSlot;
  skillEditor: SkillEditorSlot;
  skillExtras: SkillExtrasSlot;
}) {
  const { t, language, availableLanguagePacks = [] } = useSettings();
  const navigation = useNavigation();
  const workspace = useWorkspace();
  const link = navigation.view.connection;
  const skillLink = navigation.view.skillConnection;
  const knowledgeLink = navigation.view.knowledgeSourceId;
  const builtinPluginLink = navigation.view.builtinPlugin;
  const tokensLink = navigation.view.tokens;
  const closeSkillLink = () => navigation.navigate({ name: "connectors" });
  const [languagePacksOpen, setLanguagePacksOpen] = useState(
    () => builtinPluginLink === "language-packs",
  );
  useEffect(() => {
    if (builtinPluginLink === "language-packs") {
      setLanguagePacksOpen(true);
      setTabState("apps");
    }
  }, [builtinPluginLink]);
  const { peer } = useRpc();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const opener = document.activeElement;
    heading.current?.focus({ preventScroll: true });
    return () => {
      const target =
        opener instanceof HTMLElement && opener.isConnected
          ? opener
          : document.querySelector<HTMLElement>("[data-connectors-trigger]");
      target?.focus({ preventScroll: true });
    };
  }, []);
  const [selectedTab, setTabState] = useState<Tab>(() =>
    builtinPluginLink
      ? "apps"
      : skillLink
        ? "skills"
        : knowledgeLink
          ? "knowledge"
          : rememberedTab(),
  );
  const tab = skillLink ? "skills" : knowledgeLink ? "knowledge" : selectedTab;
  const setTab = (next: Tab) => {
    cancelSetup();
    if (skillLink || knowledgeLink) closeSkillLink();
    setTabState(next);
    // A details panel belongs to the tab it was opened from (second-Mac test).
    setPanel(undefined);
    setRemovedName(undefined);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // Remembering the tab is a convenience only.
    }
  };
  const [localTokens, setLocalTokens] = useState<{ secretName?: string }>();
  // A deep link takes effect in the same render that hides the details drawer.
  const tokens = tokensLink ?? localTokens;
  const openTokens = (secretName?: string) => setLocalTokens({ secretName });
  const [snapshot, setSnapshot] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const changed = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setSnapshot((v) => v + 1);
    }, 150);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useRpcEvent("plugins.changed", changed);
  useRpcEvent("connectors.changed", changed);
  useRpcEvent("connectors.toolsChanged", changed);
  useRpcEvent("skills.changed", changed);
  useRpcEvent("groups.changed", changed);
  useRpcEvent("knowledge.changed", changed);
  const operations = useConnectorOperations(changed);
  const apps = useConnectorRead(
    useCallback((peer: Peer, signal: AbortSignal) => peer.call("apps.list", {}, { signal }), []),
  );
  // One read per list. A single failing list (a broken skills catalog was enough) used
  // to blank every tab, and the retry it offered could never succeed.
  // Each read depends on `snapshot`: adding or removing an installation, MCP server or skill bumps
  // it, and without the dependency the lists and tab counts kept showing the state from first load.
  const summariesRead = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads the list, even though the call itself only sends a limit.
    useCallback(
      (peer: Peer, signal: AbortSignal) =>
        peer.call("plugins.available", { limit: 100 }, { signal }),
      [snapshot],
    ),
  );
  const installationsRead = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads the list, even though the call itself only sends a limit.
    useCallback(
      (peer: Peer, signal: AbortSignal) => peer.call("plugins.list", { limit: 100 }, { signal }),
      [snapshot],
    ),
  );
  const connectorsRead = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads the list, even though the call itself only sends a limit.
    useCallback(
      (peer: Peer, signal: AbortSignal) => peer.call("connectors.list", { limit: 100 }, { signal }),
      [snapshot],
    ),
  );
  // Only the count is needed for the tab, so one row is enough (the result carries the total).
  const skillCountRead = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads the count, even though the call itself only sends a limit.
    useCallback(
      (peer: Peer, signal: AbortSignal) => peer.call("skills.catalog", { limit: 1 }, { signal }),
      [snapshot],
    ),
  );
  const discovery = useDiscovery(changed);
  // Bringing a skill over (or deleting one that was) changes what is left to bring over, but a
  // skills-only bring-over never goes through `connections.bringOver`, which is what re-looks.
  // The skill count moving is the cheap signal; the look itself reads only names and keys.
  const skillTotal = skillCountRead.value?.total;
  const seenSkillTotal = useRef<number | undefined>(undefined);
  const lookedBefore = discovery.result?.consent === true;
  const reloadDiscovery = discovery.load;
  useEffect(() => {
    if (skillTotal === undefined) return;
    const before = seenSkillTotal.current;
    seenSkillTotal.current = skillTotal;
    if (before !== undefined && before !== skillTotal && lookedBefore) void reloadDiscovery();
  }, [skillTotal, lookedBefore, reloadDiscovery]);
  // The knowledge tab owns its own list: it has its own codes and its own empty state, and the
  // page only needs the count for the tab label. Paged like every other list, so a person with
  // more than one page of sources still sees all of them instead of a silent cut at 100.
  const knowledge = useConnectorPage(
    useCallback(async (peer: Peer, signal: AbortSignal, cursor?: string) => {
      // The RPC names its cursor `before` (`knowledge.list`); the page helper wants `nextCursor`.
      const page = await peer.call("knowledge.list", { before: cursor, limit: 100 }, { signal });
      return { items: page.items, nextCursor: page.nextBefore };
    }, []),
    snapshot,
    true,
    knowledgeError,
  );
  // What this computer already has. Asked only while the Knowledge tab is open (the same
  // "look only when asked" rule as reading another agent's skills) and re-read with the page, so a
  // vault just added stops being offered.
  const knowledgeTab = tab === "knowledge";
  const detected = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads what is added, even though the call itself only sends nothing.
    useCallback(
      async (peer: Peer, signal: AbortSignal) =>
        knowledgeTab ? await peer.call("knowledge.detect", {}, { signal }) : undefined,
      [knowledgeTab, snapshot],
    ),
    knowledgeError,
  );
  const [adding, setAdding] = useState<BuiltinApp>();
  const [autoSignInId, setAutoSignInId] = useState<string>();
  const [importing, setImporting] = useState<
    | { text: string }
    | { custom?: boolean }
    | { selectionId: string; discoveryKey: string }
    | { bringOverKey: string; discoveryKey: string }
  >();
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState<ReturnType<typeof connectorError>>();
  const setupAbort = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(true);
  const cancelSetup = useCallback(() => {
    setupAbort.current?.abort();
    setupAbort.current = undefined;
    setSetupBusy(false);
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setupAbort.current?.abort();
      setupAbort.current = undefined;
    };
  }, []);
  const [writingSkill, setWritingSkill] = useState(false);
  // The link dialog is its own step; a link lands in the same preview as a picked folder.
  const [linking, setLinking] = useState(false);
  const [knowledgeAdd, setKnowledgeAdd] = useState<KnowledgeAddRequest>();
  const [bringing, setBringing] = useState<{ tab?: "mcp" | "skills" }>();
  const [results, setResults] = useState<BringOverResult[]>();
  const [resultsBatch, setResultsBatch] = useState(0);
  const [importedRuntimes, setImportedRuntimes] = useState<ImportedRuntimeSkill[]>([]);
  const [broughtSkills, setBroughtSkills] = useState<ImportedRuntimeSkill[]>([]);
  const [manage, setManage] = useState<string | undefined>(
    tokensLink ? undefined : link?.connectorId,
  );
  const [panel, setPanel] = useState<string>();
  // The summary row vanishes as soon as removal lands, so the name shown while the panel is open
  // is captured when it opens rather than looked up live (it fell back to 「扩展」 otherwise).
  const [uninstalling, setUninstalling] = useState<{
    installation: PluginInstallation;
    name?: string;
    skillCount?: number;
  }>();
  const [removedName, setRemovedName] = useState<string>();
  // A brief confirmation, not a lasting notice (maintainers 2026-10-31): it fades on its own.
  useEffect(() => {
    if (!removedName) return;
    const timer = setTimeout(() => setRemovedName(undefined), 4000);
    return () => clearTimeout(timer);
  }, [removedName]);
  useEffect(() => {
    if (tokensLink) return;
    if (link?.connectorId) setManage(link.connectorId);
    else if (link && apps.value) setAdding(apps.value.items.find((app) => app.id === link.id));
  }, [link, tokensLink, apps.value]);
  const appItems = apps.value?.items ?? [];
  const summaries = summariesRead.value?.items ?? [];
  const connectors = connectorsRead.value?.items ?? [];
  const installations = installationsRead.value?.items ?? [];
  const bots = workspace.bots.filter((bot) => !bot.archivedAt);
  const groups = workspace.groups.filter((group) => !group.archivedAt);
  const transitional =
    connectors.some((row) => row.status === "starting" || row.status === "stopping") ||
    installations.some((row) => row.status === "removing");
  useEffect(() => {
    if (!peer || !transitional) return;
    const poll = setInterval(changed, 5_000);
    return () => clearInterval(poll);
  }, [peer, transitional, changed]);
  const byKind = (kind: "json" | "directory") =>
    summaries.filter((summary) => summary.sourceKind === kind);
  const connectorsOf = (installationId: string) =>
    connectors.filter((connector) => connector.pluginInstallationId === installationId);
  // Application packages are shown as app cards; ordinary imported packages remain MCP/skills.
  const mcpItems = [
    ...byKind("json").filter((summary) => !summary.managedByKnowledge),
    ...byKind("directory").filter(
      (summary) => !summary.application && connectorsOf(summary.installationId).length > 0,
    ),
  ];
  const pluginAppItems = byKind("directory").filter(
    (summary) => summary.application && connectorsOf(summary.installationId).length > 0,
  );
  const skillPackages = byKind("directory").filter(
    (summary) => !summary.application && !connectorsOf(summary.installationId).length,
  );
  // Which packages carry only skills is known once both lists are in; until then no package's
  // skills are asked for, so an MCP package's skills never flash into the skills list.
  const skillPackageIds =
    summariesRead.value && connectorsRead.value
      ? JSON.stringify(skillPackages.map((summary) => summary.installationId))
      : undefined;
  const packageSkillsRead = useConnectorRead(
    // biome-ignore lint/correctness/useExhaustiveDependencies: a changed snapshot still re-reads which skills were given out, even though the call only sends the package ids.
    useCallback(
      async (peer: Peer, signal: AbortSignal) => {
        if (skillPackageIds === undefined) return undefined;
        const installationIds = JSON.parse(skillPackageIds) as string[];
        if (!installationIds.length) return { items: [] };
        return peer.call("plugins.packageSkills", { installationIds }, { signal });
      },
      [skillPackageIds, snapshot],
    ),
  );
  const skillPackageById = new Map(
    skillPackages.map((summary) => [summary.installationId, summary] as const),
  );
  const packagedSkills: PackagedSkillRow[] = (packageSkillsRead.value?.items ?? []).flatMap(
    (item) => {
      const summary = skillPackageById.get(item.installationId);
      if (!summary) return [];
      const packageName = localText(pickLocalized(summary.name, language), language);
      return [
        {
          key: `${item.installationId}:${item.skill?.path ?? ""}`,
          installationId: item.installationId,
          name: item.skill?.name ?? packageName,
          description:
            item.skill?.description ??
            localText(pickLocalized(summary.description, language), language),
          ...(item.skill ? { path: item.skill.path } : {}),
          packageName,
        },
      ];
    },
  );
  const summaryById = new Map(summaries.map((summary) => [summary.installationId, summary]));
  const counts: Record<Tab, number | undefined> = {
    // Always includes the built-in pure-data Language Packs plugin card.
    apps: apps.value ? appItems.length + pluginAppItems.length + 1 : undefined,
    plugins: undefined,
    mcp: summariesRead.value ? mcpItems.length : undefined,
    // The tab counts what the list shows: the catalog plus the packaged skills nobody has yet.
    skills:
      skillCountRead.value && packageSkillsRead.value
        ? skillCountRead.value.total + packagedSkills.length
        : undefined,
    // Only a fully loaded list is a truthful count; while pages remain the tab shows no number
    // rather than the size of the first page.
    knowledge: knowledge.value && !knowledge.next ? knowledge.value.items.length : undefined,
  };
  // A package with one connection opens that connection's drawer directly; one with several (or
  // only skills) opens the package panel that lists them.
  const openInstallation = (installationId: string) => {
    const rows = connectorsOf(installationId);
    if (rows.length === 1 && rows[0]) setManage(rows[0].id);
    else setPanel(installationId);
  };
  const startUninstall = (summary: PluginSummary) => {
    const installation = installations.find((row) => row.id === summary.installationId);
    setPanel(undefined);
    setManage(undefined);
    setRemovedName(undefined);
    if (installation)
      setUninstalling({
        installation,
        name: localText(pickLocalized(summary.name, language), language),
        skillCount: summary.skillCount,
      });
  };
  const access = (installationId: string) =>
    summaries.find((summary) => summary.installationId === installationId)?.access;
  const setupDiscoveredPlugin = async (key: string) => {
    if (!peer || setupBusy) return;
    if (discovery.rows().find((row) => row.key === key)?.kind === "mcp") {
      setImporting({ bringOverKey: key, discoveryKey: key });
      return;
    }
    const controller = new AbortController();
    setupAbort.current = controller;
    setSetupBusy(true);
    setSetupError(undefined);
    try {
      const { selectionId } = await peer.call(
        "connections.adoptBringOver",
        { key },
        { signal: controller.signal },
      );
      if (controller.signal.aborted || !mounted.current) {
        await peer.call("plugins.cancelPreview", { selectionId }, { timeoutMs: 5_000 });
        return;
      }
      setBringing(undefined);
      setImporting({ selectionId, discoveryKey: key });
    } catch (failure) {
      if (controller.signal.aborted || !mounted.current) return;
      setSetupError(connectorError(failure));
    } finally {
      if (setupAbort.current === controller) {
        setupAbort.current = undefined;
        if (mounted.current) setSetupBusy(false);
      }
    }
  };
  const enableAndAssignBroughtOver = async (
    installationIds: string[],
    action: { targets: BringOverAssignmentTargets } | { retryId: string },
  ): Promise<BringOverEnableResult> => {
    const result: BringOverEnableResult = {
      assigned: new Map(),
      errors: new Map(),
    };
    if (!peer || !installationIds.length) return result;
    setSetupError(undefined);
    const timeoutMs = hostPlatform() === "win32" ? 330_000 : 30_000;
    for (const installationId of installationIds) {
      try {
        // Query connectors by installationId directly so installations beyond the first 100
        // connectors on the page are still assigned and enabled.
        const { items: rows } = await peer.call(
          "connectors.list",
          { installationId, limit: 100 },
          { timeoutMs: 30_000 },
        );
        const first = rows[0];
        if (!first) continue;
        if ("targets" in action) {
          await peer.call(
            "connectors.update",
            {
              id: first.id,
              expectedRevision: first.revision,
              access: { mode: "selected", ...action.targets },
            },
            { timeoutMs: 30_000 },
          );
          result.assigned.set(installationId, action.targets);
        }
        for (const connector of rows) {
          if ("retryId" in action && action.retryId !== connector.id) continue;
          if (connector.enabled && !["disabled", "error"].includes(connector.status)) {
            result.errors.set(connector.id, undefined);
            continue;
          }
          // Saving the installation-wide grant advances every connector's revision once.
          const revision = connector.revision + ("targets" in action ? 1 : 0);
          try {
            const operation = await peer.call(
              "connectors.setEnabled",
              { id: connector.id, expectedRevision: revision, enabled: true },
              { timeoutMs },
            );
            operations.track(operation.operationId, connector.pluginInstallationId, connector.id);
            result.errors.set(connector.id, undefined);
          } catch (failure) {
            result.errors.set(connector.id, connectorError(failure));
          }
        }
      } catch (failure) {
        setSetupError(connectorError(failure));
      }
    }
    changed();
    return result;
  };
  const choose = (choice: AddChoice) => {
    cancelSetup();
    if (choice === "bringOver") setBringing({});
    else if (choice === "mcp") setImporting({ custom: true });
    else if (choice === "plugin") setImporting({});
    else if (choice === "link") setLinking(true);
    else if (choice === "skill") setWritingSkill(true);
    else {
      // Adding a source opens its own tab, which owns the folder dialog and the detail panel.
      setTab("knowledge");
      setKnowledgeAdd({ kind: choice, at: Date.now() });
    }
  };
  const faces = (installationId: string) => {
    const value = access(installationId);
    if (!value) return undefined;
    const resolved = resolveAccess(value, bots, groups);
    return resolved.bots.length || resolved.groups.length ? (
      <Faces bots={resolved.bots} groups={resolved.groups} />
    ) : undefined;
  };
  // A skills-only plugin has no connection access; who has its skills is who got a copy.
  const skillFaces = (targets: PluginSummary["skillTargets"]) => {
    if (!targets) return undefined;
    const resolved = resolveAccess({ mode: "selected", ...targets }, bots, groups);
    return resolved.bots.length || resolved.groups.length ? (
      <Faces bots={resolved.bots} groups={resolved.groups} />
    ) : undefined;
  };
  const unsupportedText = (reason: string | null) => {
    const key =
      reason === "eds_driver_unavailable" ||
      reason === "douyin_linux_pending" ||
      reason === "douyin_device_sdk_unsupported" ||
      reason === "douyin_platform_unsupported"
        ? (`connectors.unsupportedReason.${reason}` as const)
        : ("connectors.appUnsupported" as const);
    return t(key);
  };
  const appRow = (app: BuiltinApp) => {
    const connector = connectors.find((row) => row.appId === app.id);
    const connected = !!connector && (connector.enabled || connector.status === "stopping");
    const outside =
      app.outsideSandbox === "always" ||
      (!!connector && runsOutsideSandbox(connector, hostPlatform()));
    const signInStatus = connected && connector ? connector.signInStatus : undefined;
    const right = !app.supported ? (
      <span className={styles.note}>{unsupportedText(app.unsupportedReason)}</span>
    ) : connected && connector && needsKey(connector) ? (
      <Button variant="secondary" onClick={() => setManage(connector.id)}>
        {t(connector.signInStatus ? "connectors.signIn.action.start" : "connections.action.check")}
      </Button>
    ) : connected && connector ? (
      (faces(connector.pluginInstallationId) ?? (
        <Button variant="secondary" onClick={() => setManage(connector.id)}>
          {t("connections.action.give")}
        </Button>
      ))
    ) : (
      <Button variant="secondary" disabled={!peer} onClick={() => setAdding(app)}>
        {t("connections.action.connect")}
      </Button>
    );
    const shownFaces =
      connected && connector && !needsKey(connector)
        ? faces(connector.pluginInstallationId)
        : undefined;
    const statusChip = signInStatus ? (
      <Chip
        tone={
          signInStatus === "signed_in"
            ? "ok"
            : signInStatus === "reauth_required"
              ? "warn"
              : "neutral"
        }
      >
        {t(`connectors.signIn.status.${signInStatus}`)}
      </Chip>
    ) : connected && connector ? (
      <Chip tone={connectorTone(connector)}>{t(`connectors.status.${connector.status}`)}</Chip>
    ) : undefined;
    const badges =
      outside || statusChip ? (
        <span className={styles.cardBadges}>
          {outside && <Chip tone="warn">{t("connectors.outsideSandbox.badge")}</Chip>}
          {statusChip}
        </span>
      ) : undefined;
    return (
      <Row
        key={app.id}
        card
        who={!!shownFaces}
        status={badges}
        name={builtinAppName(app, language, t)}
        description={builtinAppDescription(app, language, t)}
        open={
          connected && connector
            ? () => setManage(connector.id)
            : app.supported
              ? () => setAdding(app)
              : undefined
        }
        right={right}
      />
    );
  };
  const pluginAppRow = (summary: PluginSummary) => {
    const rows = connectorsOf(summary.installationId);
    const missing = rows.find(needsKey);
    const failed = rows.find((connector) => connector.status === "error");
    const outside = rows.some((connector) => runsOutsideSandbox(connector, hostPlatform()));
    const supported =
      summary.applicationPlatforms.length === 0 ||
      summary.applicationPlatforms.includes(hostPlatform() as "darwin" | "win32" | "linux");
    const right = missing ? (
      <Button variant="secondary" onClick={() => setManage(missing.id)}>
        {t("connections.action.addKey")}
      </Button>
    ) : failed ? (
      <Button variant="secondary" onClick={() => setManage(failed.id)}>
        {t("connections.action.check")}
      </Button>
    ) : !supported ? (
      <span className={styles.note}>{t("connectors.appUnsupported")}</span>
    ) : (
      (faces(summary.installationId) ?? (
        <Button variant="secondary" onClick={() => openInstallation(summary.installationId)}>
          {t("connections.action.give")}
        </Button>
      ))
    );
    const active = rows.find((connector) => connector.enabled || connector.status === "stopping");
    return (
      <Row
        key={`plugin-app:${summary.installationId}`}
        card
        who={!!faces(summary.installationId)}
        status={
          outside ? (
            <Chip tone="warn">{t("connectors.outsideSandbox.badge")}</Chip>
          ) : active ? (
            <Chip tone={connectorTone(active)}>{t(`connectors.status.${active.status}`)}</Chip>
          ) : undefined
        }
        name={localText(pickLocalized(summary.name, language), language)}
        description={[
          t("connections.fromPackage"),
          localText(pickLocalized(summary.description, language), language),
        ]
          .filter(Boolean)
          .join(" · ")}
        open={() => openInstallation(summary.installationId)}
        right={right}
      />
    );
  };
  const installationRow = (summary: PluginSummary) => {
    const rows = connectorsOf(summary.installationId);
    const missing = rows.find(needsKey);
    const failed = rows.find((connector) => connector.status === "error");
    const open = () => openInstallation(summary.installationId);
    const right = missing ? (
      <Button variant="secondary" onClick={() => setManage(missing.id)}>
        {t("connections.action.addKey")}
      </Button>
    ) : failed ? (
      <Button variant="secondary" onClick={() => setManage(failed.id)}>
        {t("connections.action.check")}
      </Button>
    ) : (
      ((rows.length ? faces(summary.installationId) : skillFaces(summary.skillTargets)) ?? (
        <Button variant="secondary" onClick={open}>
          {t("connections.action.give")}
        </Button>
      ))
    );
    const name = localText(pickLocalized(summary.name, language), language);
    const description = localText(pickLocalized(summary.description, language), language);
    const outside = rows.some((connector) => runsOutsideSandbox(connector, hostPlatform()));
    return (
      <Row
        key={summary.installationId}
        name={name}
        status={
          outside ? <Chip tone="warn">{t("connectors.outsideSandbox.badge")}</Chip> : undefined
        }
        description={
          summary.sourceKind === "directory"
            ? [t("connections.fromPackage"), description].filter(Boolean).join(" · ")
            : description
        }
        open={open}
        right={right}
      />
    );
  };
  const listTab = (kind: "mcp") => {
    const items = mcpItems;
    // Plugin packages that carry servers are offered here; skill-only ones in the 技能 tab.
    const found = discovery.rows().filter((row) => offeredIn(row, "mcp"));
    if (summariesRead.value && !items.length)
      return (
        <EmptyState
          kind={kind}
          discovery={discovery}
          open={() => setBringing({ tab: "mcp" })}
          addYourself={() => choose("mcp")}
        />
      );
    return (
      <>
        <BringBar kind={kind} rows={found} open={() => setBringing({ tab: "mcp" })} />
        <div className={styles.rows}>{items.map(installationRow)}</div>
      </>
    );
  };
  // Each tab reports only the reads it needs, so one broken list cannot hide the rest.
  const tabReads =
    tab === "apps"
      ? [apps]
      : tab === "skills"
        ? [skillCountRead, summariesRead, installationsRead, connectorsRead, packageSkillsRead]
        : tab === "mcp"
          ? [summariesRead, installationsRead, connectorsRead]
          : [];
  const tabError = tabReads.find((read) => read.error)?.error;
  const tabLoading = tabReads.some((read) => read.loading);
  const reloadTab = () => {
    for (const read of tabReads) read.refresh();
  };
  // A change event re-reads the list and its value is undefined until the new page lands. Dropping
  // the panel then unmounted it, and remounting called showModal again, which put it on top of an
  // open connection's settings: after turning a connection on, its start error sat hidden behind
  // the overview (Linux acceptance 2026-11-15). Keep the open panel's last row while re-reading.
  const lastPanelSummary = useRef<(typeof summaries)[number] | undefined>(undefined);
  const foundPanelSummary = summaries.find((summary) => summary.installationId === panel);
  if (foundPanelSummary || summariesRead.value) lastPanelSummary.current = foundPanelSummary;
  const panelSummary =
    foundPanelSummary ??
    (lastPanelSummary.current?.installationId === panel ? lastPanelSummary.current : undefined);
  // Removing a connection from its drawer removes the package it came from (not built-in apps).
  const manageInstallation = connectors.find((row) => row.id === manage)?.pluginInstallationId;
  const manageSummary = summaries.find(
    (summary) => summary.installationId === manageInstallation && summary.sourceKind !== "builtin",
  );
  const uninstallTarget =
    installations.find((row) => row.id === uninstalling?.installation.id) ??
    uninstalling?.installation;
  return (
    <main className={styles.page} style={pageTone("blue")}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <PageHeading icon="link" tone="blue" ref={heading} tabIndex={-1}>
            {t("connectors.title")}
          </PageHeading>
          <p>{t("connections.subtitle")}</p>
        </div>
        {/* Tokens sit beside 添加 and open as a dialog (maintainers 2026-10-31). */}
        <div className={styles.headerActions}>
          <Button variant="secondary" onClick={() => openTokens()}>
            <Icon name="key" size={14} />
            {t("connections.tokens.title")}
          </Button>
          <AddMenu
            choose={choose}
            disabled={!peer}
            notionInstalled={
              knowledgeTab &&
              (detected.value?.notion.installed ?? false) &&
              !(knowledge.value?.items ?? []).some((source) => source.kind === "notion")
            }
          />
        </div>
      </header>
      {tokens && (
        <TokensDialog
          key={tokens.secretName ?? ""}
          secrets={secrets}
          initialSecret={tokens.secretName}
          close={() => {
            setLocalTokens(undefined);
            if (tokensLink) {
              setManage(link?.connectorId);
              navigation.navigate({ name: "connectors", ...(link ? { connection: link } : {}) });
            }
          }}
        />
      )}
      <Tabs
        className={styles.tabs}
        label={t("connectors.title")}
        value={tab}
        onValueChange={setTab}
        tabs={TABS.map((value) => ({
          value,
          label: t(`connections.tab.${value}`),
          count: counts[value],
        }))}
      />
      <div className={styles.scroll}>
        <div className={styles.body} role="tabpanel">
          {results && (
            <BringOverSummary
              key={resultsBatch}
              results={results}
              rows={discovery.rows()}
              setupPlugin={(key) => void setupDiscoveredPlugin(key)}
              setupBusy={setupBusy}
              setupError={setupError}
              bots={bots}
              groups={groups}
              connectors={connectors}
              snapshot={snapshot}
              operations={operations.rows}
              openConnector={(id) => setManage(id)}
              enableAndAssign={enableAndAssignBroughtOver}
              skills={broughtSkills}
            />
          )}
          <RuntimePrepareSuggestions
            skills={importedRuntimes}
            beforeOpen={() => setImportedRuntimes([])}
          />
          {removedName && (
            <p role="status" className={styles.note}>
              {t("connectors.removedNamed", { name: removedName })}
            </p>
          )}
          <ConnectorFeedback loading={tabLoading} error={tabError} retry={reloadTab} />
          {tab === "apps" && (
            <div className={styles.cards}>
              {appItems.map(appRow)}
              {pluginAppItems.map(pluginAppRow)}
              <Row
                key="builtin:language-packs"
                card
                status={
                  <span className={styles.cardBadges}>
                    <Chip tone="ok">{t("languagePacks.builtinBadge")}</Chip>
                    {availableLanguagePacks.length > 0 && (
                      <Chip tone="neutral">{availableLanguagePacks.length}</Chip>
                    )}
                  </span>
                }
                name={t("builtinApps.language-packs.name")}
                description={t("builtinApps.language-packs.description")}
                open={() => setLanguagePacksOpen(true)}
                right={
                  <Button variant="secondary" onClick={() => setLanguagePacksOpen(true)}>
                    {t("languagePacks.manage")}
                  </Button>
                }
              />
            </div>
          )}
          {tab === "mcp" && listTab("mcp")}
          {tab === "skills" && (
            <SkillsTab
              snapshot={snapshot}
              editor={skillEditor}
              extras={skillExtras}
              bar={
                <BringBar
                  kind="skills"
                  rows={discovery.rows().filter((row) => offeredIn(row, "skills"))}
                  open={() => setBringing({ tab: "skills" })}
                />
              }
              empty={
                <EmptyState
                  kind="skills"
                  discovery={discovery}
                  open={() => setBringing({ tab: "skills" })}
                  addYourself={() => choose("skill")}
                />
              }
              packaged={packagedSkills}
              openPackage={openInstallation}
              packageActions={(installationId) => {
                const summary = summaryById.get(installationId);
                return summary ? (
                  <PackageActions
                    summary={summary}
                    manage={openInstallation}
                    remove={startUninstall}
                  />
                ) : null;
              }}
              packageOf={(skillId) => (
                <SkillPackage
                  skillId={skillId}
                  summaryOf={(id) => summaryById.get(id)}
                  manage={openInstallation}
                  remove={startUninstall}
                />
              )}
            />
          )}
          {tab === "knowledge" && (
            <KnowledgeTab
              sources={knowledge.value?.items ?? []}
              loading={knowledge.loading}
              error={knowledge.error}
              retry={knowledge.refresh}
              snapshot={snapshot}
              changed={changed}
              more={knowledge.next}
              request={knowledgeAdd}
              // Maintainers 2026-11-13: a kept request was replayed on every visit to this tab, so a
              // connected Notion re-ran its add and opened its panel; it is used once.
              requestHandled={() => setKnowledgeAdd(undefined)}
              initialOpen={knowledgeLink}
              bots={bots}
              groups={groups}
              detection={detected.value}
              detecting={detected.loading}
            />
          )}
          <div className={styles.foot}>
            {tab === "apps" && <p className={styles.note}>{t("connections.appsFoot")}</p>}
          </div>
        </div>
      </div>
      {skillLink && (
        <ConnectorPanel
          key={JSON.stringify([skillLink.groupId, skillLink.botId, skillLink.skillId])}
          title={skillLink.name}
          close={closeSkillLink}
        >
          {skillExtras(skillLink)}
        </ConnectorPanel>
      )}
      {adding && (
        <AppSetup
          app={adding}
          close={() => setAdding(undefined)}
          changed={changed}
          connected={(connector: Connector) => {
            const hasPluginSignIn = adding.modes.some((mode) => mode.auth === "plugin");
            setAdding(undefined);
            setAutoSignInId(hasPluginSignIn ? connector.id : undefined);
            setManage(connector.id);
            changed();
          }}
        />
      )}
      {importing && (
        <ImportPlugin
          initialText={"text" in importing ? importing.text : undefined}
          custom={"custom" in importing ? importing.custom : false}
          bringOverKey={"bringOverKey" in importing ? importing.bringOverKey : undefined}
          initialSelectionId={"selectionId" in importing ? importing.selectionId : undefined}
          broughtOverImported={
            "discoveryKey" in importing
              ? (installationId) => {
                  const key = importing.discoveryKey;
                  setResults((current) => [
                    ...(current ?? []).filter((item) => item.key !== key),
                    { key, outcome: "imported", installationId },
                  ]);
                }
              : undefined
          }
          close={() => {
            setImporting(undefined);
          }}
          changed={() => {
            changed();
            if ("discoveryKey" in importing) void discovery.load();
          }}
          connected={(installationId, connectorIds) => {
            setImporting(undefined);
            if (connectorIds.length === 1 && connectorIds[0]) setManage(connectorIds[0]);
            else setPanel(installationId);
            void discovery.load();
          }}
        />
      )}
      {writingSkill && (
        <WriteSkillPanel writer={skillWriter} bots={bots} close={() => setWritingSkill(false)} />
      )}
      {linking && (
        <SkillImportDialog
          bots={bots}
          close={() => setLinking(false)}
          imported={changed}
          openTokens={() => openTokens()}
        />
      )}
      {bringing && (
        <BringOverDialog
          tab={bringing.tab}
          discovery={discovery}
          bots={bots}
          setupPlugin={(key) => void setupDiscoveredPlugin(key)}
          setupBusy={setupBusy}
          setupError={setupError}
          clearSetupError={() => setSetupError(undefined)}
          openTokens={() => openTokens()}
          close={() => {
            cancelSetup();
            setSetupError(undefined);
            setBringing(undefined);
          }}
          done={(value, runtimes, skills) => {
            setBroughtSkills(skills ?? []);
            setResults(value);
            setResultsBatch((batch) => batch + 1);
            setSetupError(undefined);
            setImportedRuntimes(runtimes ?? []);
            setBringing(undefined);
          }}
        />
      )}
      {panelSummary && !tokens && (
        <ConnectionPanel
          key={panelSummary.installationId}
          summary={panelSummary}
          connectors={connectorsOf(panelSummary.installationId)}
          snapshot={snapshot}
          operations={operations}
          changed={changed}
          manage={(id) => setManage(id)}
          remove={() => startUninstall(panelSummary)}
          close={() => setPanel(undefined)}
        />
      )}
      {manage && !tokens && (
        <ConnectorDetails
          key={manage}
          id={manage}
          initialSection={link?.section}
          requestedTarget={link?.target}
          autoSignIn={autoSignInId === manage}
          apps={appItems}
          snapshot={snapshot}
          operations={operations}
          remove={manageSummary && (() => startUninstall(manageSummary))}
          openTokens={openTokens}
          changed={changed}
          close={() => {
            setManage(undefined);
            setAutoSignInId(undefined);
            if (link) navigation.navigate({ name: "connectors" });
          }}
        />
      )}
      {languagePacksOpen && (
        <LanguagePacksPluginPanel
          close={() => {
            setLanguagePacksOpen(false);
            if (builtinPluginLink) navigation.navigate({ name: "connectors" });
          }}
        />
      )}
      {uninstalling && uninstallTarget && (
        <UninstallPlugin
          key={uninstallTarget.id}
          installation={uninstallTarget}
          name={uninstalling.name}
          skillCount={uninstalling.skillCount}
          apps={appItems}
          snapshot={snapshot}
          operations={operations}
          changed={changed}
          done={() => {
            setRemovedName(uninstalling.name ?? t("connectors.pluginFallback"));
            setUninstalling(undefined);
            changed();
          }}
          close={() => setUninstalling(undefined)}
        />
      )}
    </main>
  );
}
