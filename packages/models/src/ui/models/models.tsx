// Coordinates model selection and provider management in Settings.
import { readMainBot } from "@pibot/client-core";
import {
  type Bot,
  BuiltinVideoProviderIdSchema,
  MAGPIE_PROVIDER,
  type ModelInfo,
  type Provider,
} from "@pibot/models-contract/full";
import {
  layoutStyles,
  SettingsBack,
  SettingsLinkRow,
  SettingsSection,
  setupStyles as styles,
  useRpc,
  useRpcEvent,
  useSettings,
  useTask,
} from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import type { ReactNode } from "react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { providerIdentity, requirePeer } from "../setup/operations.ts";
import modelStyles from "./models.module.css";
import { AddedModels } from "./providers/AddedModels.tsx";
import { BuiltinVideoModels } from "./providers/BuiltinVideoModels.tsx";
import { MagpieDiscovery } from "./providers/magpie.tsx";
import { useMagpieDetection } from "./providers/magpie-detection.ts";
import { useNewModels } from "./providers/new-models.ts";
import { ProviderCatalog } from "./providers/ProviderCatalog.tsx";
import { ProviderModels } from "./providers/ProviderModels.tsx";
import { ProviderRegion } from "./providers/ProviderRegion.tsx";
import {
  namedProviders,
  providerCatalog,
  resolveTestModelId,
} from "./providers/provider-catalog.ts";
import detailStyles from "./providers/provider-detail.module.css";
import { ProviderForm } from "./providers/provider-form.tsx";
import { AuxiliaryModelSettings } from "./selection/auxiliary-model.tsx";
import { DefaultModelSettings } from "./selection/default-model.tsx";
import { ModelCatalogRefresh } from "./selection/ModelCatalogRefresh.tsx";
import { ModelHealthNotice, useModelHealth } from "./selection/model-health.tsx";

type SubPage = "videos" | "search";

export function ModelsSettings({
  active = true,
  target,
  onDirtyChange,
  searchEntry,
  searchSettings,
}: {
  active?: boolean;
  target?: "pi-model";
  searchEntry?(open: (button: HTMLElement) => void): ReactNode;
  searchSettings?: ReactNode;
  onDirtyChange?(dirty: boolean): void;
}) {
  const { t, settings } = useSettings();
  const { peer } = useRpc();
  const magpieDetection = useMagpieDetection(active);
  const [selection, setSelection] = useState<string>();
  const [subPage, setSubPage] = useState<SubPage>();
  // Ids the user chose to add from a provider's new-models hint; the form preselects, never saves.
  const [adding, setAdding] = useState<{ identity: string; ids: string[] }>();
  const task = useTask(selection ?? subPage);
  const modelTask = useTask();
  const auxiliaryTask = useTask();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [allModels, setAllModels] = useState<ModelInfo[]>([]);
  const [dirty, setDirty] = useState(false);
  const dirtyChanged = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirtyChange?.(value);
    },
    [onDirtyChange],
  );
  const [pi, setPi] = useState<Bot>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const defaultPickerId = useId();
  const auxiliaryPickerId = useId();
  const health = useModelHealth(providers, models, allModels);
  const newModels = useNewModels(providers, active && !loading);
  const root = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const listPosition = useRef(0);
  const selectedButton = useRef<HTMLElement | null>(null);
  const generation = useRef(0);
  const lookup = useRef<AbortController>(undefined);
  const scope = useRef({ peer, active: false });
  const refresh = useCallback(async () => {
    if (!scope.current.active || scope.current.peer !== peer) return;
    lookup.current?.abort();
    const read = new AbortController();
    lookup.current = read;
    const serial = ++generation.current;
    try {
      const rpc = requirePeer(peer);
      const [catalog, available, main, included] = await Promise.all([
        rpc.call("providers.list", undefined, { signal: read.signal }),
        rpc.call("models.list", { availableOnly: true }, { signal: read.signal }),
        readMainBot(rpc, read.signal),
        rpc.call("models.list", { availableOnly: false }, { signal: read.signal }),
      ]);
      if (read.signal.aborted || serial !== generation.current) return;
      if (!main) throw new Error("Main Bot unavailable");
      setProviders(catalog);
      setAllModels(included);
      setModels(available);
      setPi(main);
      setLoadError(false);
    } catch {
      if (!read.signal.aborted && serial === generation.current) setLoadError(true);
    } finally {
      if (serial === generation.current) setLoading(false);
      read.abort();
      if (lookup.current === read) lookup.current = undefined;
    }
  }, [peer]);
  useLayoutEffect(() => {
    scope.current = { peer, active: true };
    setSelection(undefined);
    setSubPage(undefined);
    setProviders([]);
    setModels([]);
    setAllModels([]);
    setPi(undefined);
    setLoading(true);
    void refresh();
    return () => {
      scope.current.active = false;
      generation.current++;
      lookup.current?.abort();
    };
  }, [peer, refresh]);
  useRpcEvent("providers.changed", () => {
    void refresh();
  });
  const catalog = providerCatalog(
    namedProviders(
      providers,
      t("chatgpt.title"),
      t("chatgpt.codex.title"),
      t("models.magpie.name"),
    ),
    t("setup.customLabel"),
    t("models.payAsYouGo"),
    t,
  );
  const magpie = catalog.find((provider) => provider.id === MAGPIE_PROVIDER.id);
  const magpieDetected = magpieDetection.result?.running === true;
  // Discovery gates new entry points, not a configuration draft the user already opened.
  const chosen = catalog.find((provider) => providerIdentity(provider) === selection);
  function rememberListPosition(button: HTMLElement) {
    selectedButton.current = button;
    listPosition.current =
      root.current?.closest<HTMLElement>("[data-settings-scroll]")?.scrollTop ?? 0;
  }
  function selectProvider(provider: Provider, button: HTMLElement, ids?: string[]) {
    rememberListPosition(button);
    setSubPage(undefined);
    setAdding(ids ? { identity: providerIdentity(provider), ids } : undefined);
    setSelection(providerIdentity(provider));
  }
  function openSubPage(page: SubPage, button: HTMLElement) {
    rememberListPosition(button);
    setSelection(undefined);
    setSubPage(page);
  }
  function closeDetail() {
    setSelection(undefined);
    setSubPage(undefined);
    setDirty(false);
    onDirtyChange?.(false);
  }

  const chosenIdentity = chosen && providerIdentity(chosen);
  const videoProviders = catalog.flatMap((provider) => {
    const parsed = BuiltinVideoProviderIdSchema.safeParse(provider.id);
    return parsed.success &&
      provider.auth === "apiKey" &&
      provider.available &&
      provider.configured &&
      (provider.selectedAuth ?? "apiKey") === "apiKey"
      ? [{ id: parsed.data, name: provider.name }]
      : [];
  });
  const chosenVideo = videoProviders.find(({ id }) => id === chosen?.id);
  const activeSubPage = subPage === "videos" && videoProviders.length === 0 ? undefined : subPage;
  const inDetail = Boolean(chosenIdentity || activeSubPage);
  // A saved model that has left the catalog cannot be tested; fall back to the provider default for
  // both the request and the label so they always name the same model.
  // A model the user chose for this provider comes first; a free OpenRouter account otherwise
  // starts from its free model, which is all it can call.
  const testModelId =
    resolveTestModelId({
      providerId: chosen?.id,
      models: allModels,
      defaultModel: settings?.defaultModel,
      mainBot: pi,
    }) ?? chosen?.freeModel?.id;
  const detailKey = chosenIdentity ?? activeSubPage;
  useLayoutEffect(() => {
    const scroller = root.current?.closest<HTMLElement>("[data-settings-scroll]");
    if (scroller) scroller.scrollTop = detailKey ? 0 : listPosition.current;
    if (detailKey) detail.current?.focus({ preventScroll: true });
    else {
      selectedButton.current?.focus({ preventScroll: true });
      onDirtyChange?.(false);
    }
  }, [detailKey, onDirtyChange]);
  if (loading) return <p role="status">{t("setup.loading")}</p>;
  return (
    <div ref={root} className={modelStyles.modelsPage}>
      {loadError && (
        <div role="alert" className={styles.error}>
          {t("setup.failed")}{" "}
          <Button variant="secondary" onClick={() => void refresh()}>
            {t("setup.retry")}
          </Button>
        </div>
      )}
      <div hidden={inDetail}>
        <div className={modelStyles.modelsList}>
          <MagpieDiscovery
            provider={magpie}
            result={magpieDetection.result}
            disabled={task.busy || modelTask.busy || auxiliaryTask.busy}
            open={selectProvider}
          />
          {!loadError && (health.default || health.auxiliary) && (
            <div className={modelStyles.health}>
              <ModelHealthNotice
                reason={health.default}
                label={t("models.defaultModel")}
                pickerId={defaultPickerId}
              />
              <ModelHealthNotice
                reason={health.auxiliary}
                label={t("models.auxiliaryModel")}
                pickerId={auxiliaryPickerId}
              />
            </div>
          )}
          {/* Keep model selection, video models and search above the provider catalog. */}
          <DefaultModelSettings
            pickerId={defaultPickerId}
            health={health.default}
            models={models}
            providers={providers}
            task={modelTask}
            disabled={task.busy || auxiliaryTask.busy}
            target={target}
          />
          <AuxiliaryModelSettings
            pickerId={auxiliaryPickerId}
            health={health.auxiliary}
            models={models}
            providers={providers}
            task={auxiliaryTask}
            disabled={task.busy || modelTask.busy}
          />
          {videoProviders.length > 0 && (
            <SettingsSection title={t("video.models")}>
              <SettingsLinkRow
                icon="play"
                tone="pink"
                label={t("video.models")}
                note={videoProviders.map(({ name }) => name).join(" · ")}
                disabled={task.busy || modelTask.busy || auxiliaryTask.busy}
                onClick={(event) => openSubPage("videos", event.currentTarget)}
              />
            </SettingsSection>
          )}
          {searchEntry ? searchEntry((button) => openSubPage("search", button)) : searchSettings}
          <ProviderCatalog
            providers={providers}
            magpieDetected={magpieDetected}
            selection={selection}
            disabled={task.busy || modelTask.busy || auxiliaryTask.busy}
            onSelect={selectProvider}
            newModels={newModels}
            onAddModels={(provider, ids, button) => selectProvider(provider, button, ids)}
          />
        </div>
      </div>
      {activeSubPage === "videos" && (
        <section
          ref={detail}
          tabIndex={-1}
          aria-label={t("video.models")}
          className={layoutStyles.page}
        >
          <SettingsBack label={t("settings.models")} disabled={task.busy} onClick={closeDetail} />
          <h2 className={layoutStyles.subTitle}>{t("video.models")}</h2>
          {active &&
            videoProviders.map(({ id, name }) => (
              <BuiltinVideoModels providerId={id} name={name} task={task} key={id} />
            ))}
        </section>
      )}
      {activeSubPage === "search" && (
        <section
          ref={detail}
          tabIndex={-1}
          aria-label={t("search.title")}
          className={layoutStyles.page}
        >
          <SettingsBack label={t("settings.models")} disabled={task.busy} onClick={closeDetail} />
          <h2 className={layoutStyles.subTitle}>{t("search.title")}</h2>
          {searchSettings}
        </section>
      )}
      {chosen && (
        <section
          ref={detail}
          tabIndex={-1}
          aria-label={chosen.name}
          className={detailStyles.providerDetail}
        >
          <SettingsBack
            label={t("models.backToProviders")}
            disabled={task.busy}
            onClick={closeDetail}
          />
          <ProviderRegion
            provider={chosen}
            providers={catalog}
            disabled={task.busy || dirty}
            change={(region) => setSelection(providerIdentity(region))}
          />
          <ProviderForm
            key={providerIdentity(chosen)}
            provider={chosen}
            testModelId={testModelId}
            task={task}
            refresh={refresh}
            onDirtyChange={dirtyChanged}
            addModelIds={adding?.identity === providerIdentity(chosen) ? adding.ids : undefined}
          />
          <ProviderModels
            key={`models-${providerIdentity(chosen)}`}
            provider={chosen}
            models={allModels}
            testModelId={testModelId}
          />
          {active && chosenVideo && (
            <BuiltinVideoModels providerId={chosenVideo.id} task={task} key={chosenVideo.id} />
          )}
          {chosen.auth === "apiKey" && chosen.available && chosen.configured && (
            <AddedModels
              key={`added-${providerIdentity(chosen)}`}
              provider={chosen}
              models={allModels}
              task={task}
              refresh={refresh}
            />
          )}
          {chosen.id === "openrouter" && <ModelCatalogRefresh />}
        </section>
      )}
    </div>
  );
}
