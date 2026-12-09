import type { AgentSessionOptions } from "@pibot/external-agents-contract";
import { useT } from "@pibot/renderer-kit";
import { IconTile } from "@pibot/ui";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { SlashEntry } from "./SkillCommands.tsx";
import styles from "./skill-commands.module.css";

type Command = AgentSessionOptions["commands"][number];
type PiBotSection = {
  kind: "skill" | "app" | "mcp";
  icon: "puzzle" | "box" | "plug";
  tone: "violet" | "blue";
  entries: SlashEntry[];
};
type Row = { kind: "command"; command: Command } | { kind: "piBot"; entry: SlashEntry };
/** OpenCode lists every skill it has as a command; past this, typing narrows the list. */
const SHOWN = 80;

/**
 * The composer's "/" menu in an external agent's topic. It lists the agent's own commands
 * (ACP `available_commands_update`, kept live by `externalAgents.optionsChanged`) below the Pi Bot
 * apps, MCP and skills this Bot may use, which the agent reaches through Pi Bot's bridged
 * `connector_call` / `skill_read` tools (maintainers 2026-12-05). Choosing one only edits the
 * draft to `/name `; the message goes to the agent unchanged. A Pi Bot entry named like one of
 * the agent's commands is left out: the agent would run its own command. Same return shape as
 * `useSkillCommands`, so the composer treats both menus alike.
 */
export function useAgentCommandMenu(options: {
  enabled: boolean;
  agentName: string;
  commands: readonly Command[] | undefined;
  piBot?: {
    sections: readonly PiBotSection[];
    loading: boolean;
    commandText(entry: SlashEntry): string;
  };
  text: string;
  edit(text: string): void;
  disabled: boolean;
  textarea: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT();
  const id = useId();
  const [dismissed, setDismissed] = useState<string>();
  const [selected, setSelected] = useState(0);
  const caret = useRef<string | undefined>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const pattern = /^\/([^\s/]*)$/u.exec(options.text);
  const open = options.enabled && !!pattern && dismissed !== options.text && !options.disabled;
  const query = (pattern?.[1] ?? "").toLocaleLowerCase();
  const all = options.commands ?? [];
  // Names that start with what was typed first, then names or descriptions that contain it.
  const matches = query
    ? [
        ...all.filter((command) => command.name.toLocaleLowerCase().startsWith(query)),
        ...all.filter(
          (command) =>
            !command.name.toLocaleLowerCase().startsWith(query) &&
            `${command.name} ${command.description}`.toLocaleLowerCase().includes(query),
        ),
      ]
    : all;
  const entries = matches.slice(0, SHOWN);
  const agentNames = new Set(all.map((command) => command.name.toLocaleLowerCase()));
  const piBotSections = (options.enabled ? (options.piBot?.sections ?? []) : [])
    .map((section) => ({
      ...section,
      entries: section.entries.filter(
        (entry) =>
          !agentNames.has(
            (entry.kind === "skill"
              ? entry.skill.name
              : entry.connection.token
            ).toLocaleLowerCase(),
          ),
      ),
    }))
    .filter((section) => section.entries.length);
  const rows: Row[] = [
    ...piBotSections.flatMap((section) =>
      section.entries.map((entry): Row => ({ kind: "piBot", entry })),
    ),
    ...entries.map((command): Row => ({ kind: "command", command })),
  ];
  const piBotCount = rows.length - entries.length;
  const active = Math.min(selected, Math.max(0, rows.length - 1));
  // After a pick, the draft is `/name ` and the agent's input hint says what to type next.
  const picked = /^\/(\S+) $/u.exec(options.text)?.[1];
  const hint =
    options.enabled && picked ? all.find((command) => command.name === picked)?.hint : undefined;

  useEffect(() => {
    setSelected(0);
    setDismissed((current) => (current === options.text ? current : undefined));
  }, [options.text]);
  useLayoutEffect(() => {
    if (caret.current !== undefined && caret.current === options.text) {
      options.textarea.current?.focus();
      options.textarea.current?.setSelectionRange(options.text.length, options.text.length);
      caret.current = undefined;
    }
  }, [options.text, options.textarea]);
  // Arrow keys move past the visible part of a long list: keep the active row in view.
  useEffect(() => {
    if (open)
      list.current?.querySelector(`#${CSS.escape(`${id}-${active}`)}`)?.scrollIntoView({
        block: "nearest",
      });
  }, [open, active, id]);

  const pick = (row: Row) => {
    const text =
      row.kind === "command"
        ? `/${row.command.name} `
        : `${options.piBot?.commandText(row.entry) ?? ""} `;
    caret.current = text;
    options.edit(text);
    setDismissed(options.text);
    setSelected(0);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, composing: boolean) => {
    if (
      !open ||
      composing ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.shiftKey ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey
    )
      return false;
    if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) return false;
    // With nothing to pick, Enter sends what was typed: the agent may know commands it never listed.
    if ((event.key === "Tab" || event.key === "Enter") && !rows.length) return false;
    event.preventDefault();
    if (event.key === "Escape") setDismissed(options.text);
    else if (event.key === "Enter" || event.key === "Tab") {
      const row = rows[active];
      if (row) pick(row);
    } else
      setSelected(
        (value) =>
          (value + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % Math.max(1, rows.length),
      );
    return true;
  };
  const title = t("externalAgents.commands.title", { name: options.agentName });
  const popup = open ? (
    <div className={styles.anchor}>
      <div className={styles.menu} ref={list}>
        <div id={id} role="listbox" aria-label={title}>
          {piBotSections.map((section) => (
            <fieldset key={section.kind} className={styles.section}>
              <legend className={styles.heading}>
                {t(`skillCommands.piBot.${section.kind}` as const)}
              </legend>
              {section.entries.map((entry) => {
                const index = rows.findIndex((row) => row.kind === "piBot" && row.entry === entry);
                const [key, name, detail] =
                  entry.kind === "skill"
                    ? [entry.skill.id, entry.skill.name, entry.skill.description]
                    : [entry.connection.id, entry.connection.name, `/${entry.connection.token}`];
                return (
                  <button
                    type="button"
                    role="option"
                    tabIndex={-1}
                    id={`${id}-${index}`}
                    key={key}
                    aria-selected={index === active}
                    className={styles.option}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pick({ kind: "piBot", entry })}
                  >
                    <IconTile icon={section.icon} tone={section.tone} className={styles.tile} />
                    <span>{name}</span>
                    <small>{detail}</small>
                  </button>
                );
              })}
            </fieldset>
          ))}
          {(entries.length > 0 || !piBotCount) && <p className={styles.heading}>{title}</p>}
          {entries.map((command, commandIndex) => (
            <button
              type="button"
              role="option"
              tabIndex={-1}
              id={`${id}-${piBotCount + commandIndex}`}
              key={command.name}
              aria-selected={piBotCount + commandIndex === active}
              className={styles.option}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick({ kind: "command", command })}
            >
              <IconTile icon="terminal" tone="blue" className={styles.tile} />
              <span>
                /{command.name}
                {command.hint && <small> {command.hint}</small>}
              </span>
              <small className={styles.clamp} title={command.description}>
                {command.description}
              </small>
            </button>
          ))}
        </div>
        {matches.length > SHOWN && (
          <p className={styles.empty}>
            {t("externalAgents.commands.more", { count: matches.length - SHOWN })}
          </p>
        )}
        {!rows.length &&
          !options.piBot?.loading &&
          (query ? (
            <p className={styles.empty}>
              {t("externalAgents.commands.noMatch", {
                name: options.agentName,
                query: pattern?.[1] ?? "",
              })}
            </p>
          ) : (
            <div className={styles.none}>
              <IconTile icon="terminal" tone="blue" />
              <span>
                <b>{t("externalAgents.commands.none", { name: options.agentName })}</b>
                <small>{t("externalAgents.commands.noneHint")}</small>
              </span>
            </div>
          ))}
      </div>
    </div>
  ) : hint ? (
    <div className={styles.anchor}>
      <p className={`${styles.menu} ${styles.inputHint}`} role="status">
        {t("externalAgents.commands.hint", { hint })}
      </p>
    </div>
  ) : null;
  return { popup, onKeyDown, open, id, activeId: rows.length ? `${id}-${active}` : undefined };
}
