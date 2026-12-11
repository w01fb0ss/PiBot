import type { TranslationKey } from "@pibot/i18n";
import { ProviderForm, type Task } from "@pibot/models/ui";
import type { ModelInfo, Provider } from "@pibot/protocol";
import { modelDisplayName, useComboboxText, useT } from "@pibot/renderer-kit";
import {
  type BrandGlyph,
  Combobox,
  type ComboboxOption,
  type IconName,
  type Tone,
} from "@pibot/ui";
import { useState } from "react";
import shared from "../../../../../../packages/renderer-kit/src/widgets/setup/setup.module.css";
import styles from "./welcome.module.css";

/**
 * The recommended route for a new user, the same in every language (owner 2026-12-10, replacing
 * the 2026-11-19 DeepSeek-first route for Chinese): OpenRouter, one key for many vendors, free
 * models too, with a preselected model that is cheap and handles tool calls well.
 */
export interface RecommendedRoute {
  provider: string;
  model: string;
  keyUrl: string;
  label: TranslationKey;
  note: TranslationKey;
  privacy: TranslationKey;
  getKey: TranslationKey;
  mark: { icon: IconName; brand?: never } | { brand: BrandGlyph; icon?: never };
  tone: Tone;
}
/** OpenRouter's starting model on a paid (or not yet known) account, whichever route reached it. */
export const OPENROUTER_START_MODEL = "~deepseek/deepseek-v4-flash-latest";
export const RECOMMENDED_ROUTE: RecommendedRoute = {
  provider: "openrouter",
  model: OPENROUTER_START_MODEL,
  keyUrl: "https://openrouter.ai/keys",
  label: "welcome.model.openrouter",
  note: "welcome.model.openrouterShort",
  privacy: "welcome.model.recommendedPrivacy",
  getKey: "welcome.model.getKey",
  mark: { icon: "network" },
  tone: "violet",
};

export function RecommendedSetup({
  route,
  provider,
  epoch,
  task,
  refresh,
  onDirtyChange,
  selected,
  freeStart,
  value,
  options,
  disabled,
  change,
}: {
  route: RecommendedRoute;
  provider?: Provider;
  epoch: number;
  task: Task;
  refresh(): Promise<void>;
  onDirtyChange(dirty: boolean): void;
  selected?: ModelInfo;
  /** The selection is the free model a free OpenRouter account starts on. */
  freeStart: boolean;
  value: string;
  options: ComboboxOption[];
  disabled: boolean;
  change(value: string): void;
}) {
  const t = useT();
  const comboboxText = useComboboxText();
  const [picking, setPicking] = useState(false);
  return (
    <>
      <p className={shared.note}>
        {t(route.privacy)}{" "}
        <a className={styles.link} href={route.keyUrl} target="_blank" rel="noreferrer">
          {t(route.getKey)}
        </a>
      </p>
      {provider && (
        <ProviderForm
          key={`${epoch}:${provider.id}`}
          provider={provider}
          testModelId={route.model}
          task={task}
          refresh={refresh}
          onDirtyChange={onDirtyChange}
          compact
        />
      )}
      {selected && !picking && (
        <p className={shared.note}>
          {t(freeStart ? "openrouter.freeAccount" : "welcome.model.recommendedModel", {
            name: modelDisplayName(selected.name),
          })}{" "}
          <button
            type="button"
            className={styles.textButton}
            disabled={disabled}
            onClick={() => setPicking(true)}
          >
            {t("welcome.model.changeModel")}
          </button>
        </p>
      )}
      {/* The picker opens by itself when the recommended model is missing from the catalog. */}
      {!!options.length && (picking || !selected) && (
        <Combobox
          {...comboboxText}
          label={t("models.defaultModel")}
          placeholder={t("setup.chooseModel")}
          options={options}
          value={selected ? value : ""}
          disabled={disabled}
          onValueChange={change}
        />
      )}
    </>
  );
}
