import { type ChatPeer, chatReadCache } from "@pibot/client-core";
import {
  type Bot,
  canonicalImageModelId,
  type ImageModelInfo,
  type ModelInfo,
  type ModelOverride,
  RpcError,
  resolveThinkingLevel,
  type ThinkingLevel,
  thinkingLevelsForModel,
} from "@pibot/protocol";
import { modelDisplayName, useComboboxText, useT } from "@pibot/renderer-kit";
import { Combobox } from "@pibot/ui";
import { useEffect, useState } from "react";
import styles from "../chat.module.css";

type CatalogModel = ModelInfo | ImageModelInfo;
const EMPTY_MODELS: CatalogModel[] = [];
const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();
const key = ({ provider, id }: ModelOverride) => JSON.stringify([provider, id]);
const DEFAULT = "default";

/** Provider names for the picker's second line: a custom provider's id is an opaque UUID. */
function useProviderNames(peer: ChatPeer) {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(EMPTY_NAMES);
  useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      void peer.call("providers.list", undefined, { signal }).then(
        (providers) => {
          if (!signal.aborted) setNames(new Map(providers.map(({ id, name }) => [id, name])));
        },
        () => {
          // Safe to ignore: without names the picker shows provider ids and still works.
        },
      );
    };
    refresh();
    const off = peer.on("providers.changed", refresh);
    return () => {
      controller?.abort();
      off();
    };
  }, [peer]);
  return names;
}

function thinkingPreference(source: Pick<Bot, "thinkingPreference" | "thinkingLevel">) {
  return source.thinkingPreference === undefined ? source.thinkingLevel : source.thinkingPreference;
}

export function useOverrideModels(peer: ChatPeer, category: "chat" | "image" | undefined) {
  const [models, setModels] = useState<CatalogModel[]>(EMPTY_MODELS);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!category) return;
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      const cache = chatReadCache(peer);
      const result =
        category === "image"
          ? cache.read(
              "images:available",
              (read) =>
                peer.call("models.images", { availableOnly: true, limit: 200 }, { signal: read }),
              signal,
            )
          : cache.read(
              "models:available",
              (read) => peer.call("models.list", { availableOnly: true }, { signal: read }),
              signal,
            );
      void result.then(
        (rows) => {
          if (signal.aborted) return;
          setFailed(false);
          setModels(rows);
        },
        () => {
          if (!signal.aborted) setFailed(true);
        },
      );
    };
    refresh();
    const off = peer.on("providers.changed", refresh);
    return () => {
      controller?.abort();
      off();
    };
  }, [peer, category]);
  return { models, failed };
}

export function findOverrideModel<T extends CatalogModel>(
  models: readonly T[],
  override: ModelOverride | undefined,
) {
  if (!override) return undefined;
  return models.find(
    (model) =>
      model.provider === override.provider &&
      model.id ===
        ("modes" in model ? canonicalImageModelId(model.provider, override.id) : override.id),
  );
}

type PickerBot = Pick<
  Bot,
  "category" | "modelProvider" | "modelId" | "thinkingPreference" | "thinkingLevel"
>;
type PickerScope = { kind: "topic" | "task"; bot: PickerBot } | { kind: "groupTopic"; bot?: never };

export function ModelOverrideControl({
  peer,
  kind,
  bot,
  override,
  inheritedOverride,
  catalog,
  disabled,
  save,
}: PickerScope & {
  peer: ChatPeer;
  override?: ModelOverride;
  inheritedOverride?: ModelOverride;
  catalog?: readonly CatalogModel[];
  disabled?: boolean;
  save(override: ModelOverride | null): Promise<unknown>;
}) {
  const t = useT();
  const groupTopic = kind === "groupTopic";
  const isTopic = kind !== "task";
  const text = useComboboxText();
  const category = bot?.category ?? "chat";
  const remote = useOverrideModels(peer, catalog ? undefined : category);
  const models = catalog ?? remote.models;
  const providerNames = useProviderNames(peer);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"failed" | "vision" | "external" | "unavailable">();
  const botModel =
    bot?.modelProvider && bot.modelId
      ? { provider: bot.modelProvider, id: bot.modelId }
      : undefined;
  const defaultRef = groupTopic ? undefined : (inheritedOverride ?? botModel);
  const defaultPreference = groupTopic
    ? undefined
    : (inheritedOverride?.thinkingLevel ?? thinkingPreference(bot));
  const currentRef = override ?? defaultRef;
  const defaultModel = findOverrideModel(models, defaultRef);
  const selected = override ? findOverrideModel(models, override) : defaultModel;
  const chatModel =
    category === "chat" && selected && "reasoning" in selected ? selected : undefined;
  const levels = chatModel?.reasoning ? thinkingLevelsForModel(chatModel) : [];
  const requested = override
    ? (override.thinkingLevel ?? (groupTopic ? undefined : thinkingPreference(bot)))
    : defaultPreference;
  const thinking =
    groupTopic && requested === undefined ? DEFAULT : resolveThinkingLevel(chatModel, requested);
  const value = currentRef ? key(selected ?? currentRef) : "";
  const modelName = currentRef && modelDisplayName(selected?.name ?? currentRef.id);
  const title = t(isTopic ? "chat.topicModel.select" : "chat.taskModel.select");
  const thinkingTitle = t(isTopic ? "chat.topicModel.thinking" : "chat.taskModel.thinking");
  const variant = isTopic ? "subtitle" : "badge";
  const modelLabel = (name: string) =>
    t(isTopic ? "chat.topicModel.current" : "chat.taskModel.current", {
      model: modelDisplayName(name),
    });
  const options = [
    // Without a default to return to (a Bot with no model of its own), "restore" would leave the
    // topic with no model at all; the group topic always falls back to each member's model.
    ...(override && (groupTopic || defaultRef)
      ? [
          {
            value: DEFAULT,
            label: t(
              groupTopic
                ? "chat.topicModel.members"
                : isTopic
                  ? "chat.topicModel.restore"
                  : "chat.taskModel.clear",
            ),
          },
        ]
      : []),
    ...(override && !selected ? [{ value, label: modelLabel(override.id) }] : []),
    ...models.map((model) => ({
      value: key(model),
      label: override && model === selected ? modelLabel(model.name) : modelDisplayName(model.name),
      secondary: providerNames.get(model.provider) ?? model.provider,
      keywords: [model.id, model.provider, providerNames.get(model.provider) ?? ""],
    })),
  ];
  const persist = async (next: ModelOverride | null) => {
    if (disabled || pending) return;
    setPending(true);
    setError(undefined);
    try {
      await save(next);
    } catch (failure) {
      const reason = failure instanceof RpcError ? failure.message : "";
      setError(
        reason === "model_override_image_input_required"
          ? "vision"
          : reason === "model_override_external_agent"
            ? "external"
            : reason === "model_override_unavailable"
              ? "unavailable"
              : "failed",
      );
    } finally {
      setPending(false);
    }
  };
  /**
   * Stores a thinking level only when the user picked one. A model-only choice keeps following the
   * Bot's (or each member's) thinking preference, so a later change there still applies.
   */
  const choose = (model: CatalogModel, explicit: ThinkingLevel | undefined) => {
    const { provider, id } = model;
    const chat = category === "chat" && "reasoning" in model ? model : undefined;
    const thinkingLevel =
      chat?.reasoning && explicit !== undefined ? resolveThinkingLevel(chat, explicit) : undefined;
    if (
      override &&
      model === defaultModel &&
      (thinkingLevel === undefined ||
        (chat && thinkingLevel === resolveThinkingLevel(chat, defaultPreference)))
    ) {
      void persist(null);
    } else {
      void persist({ provider, id, ...(thinkingLevel && { thinkingLevel }) });
    }
  };
  return (
    <div className={styles.modelOverride}>
      <div className={styles.modelOverridePickers}>
        <Combobox
          {...text}
          variant={variant}
          hideLabel
          label={title}
          placeholder={t(groupTopic ? "chat.topicModel.members" : "chat.topicModel.default")}
          triggerLabel={modelName}
          options={options}
          value={value}
          disabled={disabled || pending}
          onValueChange={(next) => {
            if (next === DEFAULT) void persist(null);
            else if (next !== value) {
              const model = models.find((item) => key(item) === next);
              // Keep a level the user already picked here; otherwise follow the preference.
              if (model) choose(model, override?.thinkingLevel ?? undefined);
            }
          }}
        />
        {chatModel && levels.length > 0 && (
          <>
            {isTopic && (
              <span className={styles.headerSeparator} aria-hidden="true">
                ·
              </span>
            )}
            <div className={styles.modelOverrideThinking}>
              <Combobox
                {...text}
                variant={variant}
                hideLabel
                label={thinkingTitle}
                placeholder={thinkingTitle}
                popupMinWidth={180}
                options={[
                  ...(groupTopic
                    ? [{ value: DEFAULT, label: t("chat.topicModel.memberThinking") }]
                    : []),
                  ...levels.map((level) => ({
                    value: level,
                    label: t(`models.thinking.${level}`),
                  })),
                ]}
                value={thinking}
                disabled={disabled || pending}
                onValueChange={(next) => {
                  if (next === thinking) return;
                  if (groupTopic && next === DEFAULT) {
                    choose(chatModel, undefined);
                    return;
                  }
                  const level = levels.find((level) => level === next);
                  if (level) choose(chatModel, level);
                }}
              />
            </div>
          </>
        )}
      </div>
      {(error || remote.failed) && (
        <span className={styles.modelOverrideError} role="alert">
          {t(`chat.topicModel.${error ?? "unavailable"}`)}
        </span>
      )}
    </div>
  );
}
