import type { Bot } from "@pibot/protocol";
import { BotAvatar, useT } from "@pibot/renderer-kit";
import { Button, Icon, IconTile } from "@pibot/ui";
import { type ReactNode, useState } from "react";
import appStyles from "../app-menu.module.css";
import { MenuPopover } from "../MenuPopover.tsx";
import styles from "./conversation-import.module.css";
import type { Destination, FolderTarget, Plan, ProjectDestination } from "./import-state.ts";

const MENU_WIDTH = 300;

/** A chip that opens the app menu right-aligned under it, kept inside the dialog. */
function ChipMenu({
  label,
  title,
  chip,
  disabled,
  plain,
  children,
}: {
  label: string;
  title?: string;
  chip: ReactNode;
  disabled?: boolean;
  /** Text only, no leading avatar or icon. */
  plain?: boolean;
  children(close: () => void): ReactNode;
}) {
  const [menu, setMenu] = useState<{ opener: HTMLElement; x: number; y: number }>();
  const close = () => setMenu(undefined);
  return (
    <>
      <button
        type="button"
        className={styles.chip}
        data-plain={plain || undefined}
        aria-label={label}
        title={title ?? label}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        disabled={disabled}
        onClick={(event) => {
          if (menu) return close();
          const box = event.currentTarget.getBoundingClientRect();
          const frame = event.currentTarget.closest("dialog")?.getBoundingClientRect();
          const left = frame ? frame.left + 8 : 8;
          const right = frame ? frame.right - 8 : window.innerWidth - 8;
          const x = Math.max(left, Math.min(box.right - MENU_WIDTH, right - MENU_WIDTH));
          setMenu({ opener: event.currentTarget, x, y: box.bottom + 6 });
        }}
      >
        {chip}
        <Icon name="chevron" size={13} className={styles.caret} />
      </button>
      {menu && (
        <MenuPopover {...menu} label={label} close={close}>
          {children(close)}
        </MenuPopover>
      )}
    </>
  );
}

function MenuItem({
  lead,
  name,
  note,
  current,
  onClick,
}: {
  lead: ReactNode;
  name: ReactNode;
  note?: ReactNode;
  current: boolean;
  onClick(): void;
}) {
  return (
    <Button
      variant="ghost"
      role="menuitem"
      className={appStyles.profile}
      aria-current={current || undefined}
      onClick={onClick}
    >
      {lead}
      <span className={styles.menuItem}>
        {name}
        {note && <small>{note}</small>}
      </span>
      {current && <Icon name="check" size={16} className={styles.check} />}
    </Button>
  );
}

/** One line of a Bot's role for the menu; the first line of its description. */
function roleLine(bot: Bot) {
  return bot.description?.split(/\r?\n/u)[0]?.slice(0, 80) || undefined;
}

/** The destination menu body: 关于你 first when allowed, then this batch's projects, then Bots. */
function DestinationItems({
  value,
  bots,
  aboutYou,
  projects = [],
  choose,
}: {
  value: Destination | undefined;
  bots: readonly Bot[];
  aboutYou: boolean;
  projects?: readonly ProjectDestination[];
  choose(next: Destination): void;
}) {
  const t = useT();
  return (
    <>
      {aboutYou && (
        <>
          <MenuItem
            lead={<IconTile icon="user" tone="pink" size="lg" className={styles.person} />}
            name={t("appMenu.aboutYou")}
            note={t("conversationImport.aboutYouNote")}
            current={value === "user"}
            onClick={() => choose("user")}
          />
          <div className={appStyles.separator} />
        </>
      )}
      {projects.length > 0 && (
        <>
          <div className={styles.menuLabel}>{t("conversationImport.projectsMenu")}</div>
          {projects.map((project) => (
            <MenuItem
              key={project.target}
              lead={<IconTile icon="folder" tone="orange" size="lg" />}
              name={<span dir="auto">{project.name}</span>}
              note={t("conversationImport.projectMemoryNote")}
              current={value === project.target}
              onClick={() => choose(project.target)}
            />
          ))}
          <div className={appStyles.separator} />
        </>
      )}
      {(aboutYou || projects.length > 0) && (
        <div className={styles.menuLabel}>{t("conversationImport.onlyOneBot")}</div>
      )}
      {bots.map((item) => (
        <MenuItem
          key={item.id}
          lead={<BotAvatar bot={item} size={30} />}
          name={item.name}
          note={roleLine(item)}
          current={item.id === value}
          onClick={() => choose(item.id)}
        />
      ))}
    </>
  );
}

/**
 * Where something goes: 关于你 (every Bot can use it) or one Bot. Without `aboutYou` it is the
 * plain Bot choice used for project, chat and role owners.
 */
export function DestinationChip({
  value,
  bots,
  aboutYou = false,
  projects,
  label,
  disabled,
  onChange,
}: {
  value: Destination;
  bots: readonly Bot[];
  aboutYou?: boolean;
  /** Projects of this batch whose folder can hold project memory (memories only). */
  projects?: readonly ProjectDestination[];
  label: string;
  disabled?: boolean;
  onChange(value: Destination): void;
}) {
  const t = useT();
  const bot = bots.find(({ id }) => id === value);
  const user = aboutYou && value === "user";
  const project = projects?.find(({ target }) => target === value);
  return (
    <ChipMenu
      label={label}
      disabled={disabled}
      chip={
        <>
          {user ? (
            <IconTile icon="user" tone="pink" size="sm" className={styles.person} />
          ) : project ? (
            <IconTile icon="folder" tone="orange" size="sm" />
          ) : (
            <BotAvatar bot={bot} unknown={!bot} size={18} />
          )}
          <span className={styles.chipLabel} dir="auto">
            {user
              ? t("appMenu.aboutYou")
              : (project?.name ?? bot?.name ?? t("conversationImport.selectBot"))}
          </span>
        </>
      }
    >
      {(close) => (
        <DestinationItems
          value={value}
          bots={bots}
          aboutYou={aboutYou}
          projects={projects}
          choose={(next) => {
            close();
            onChange(next);
          }}
        />
      )}
    </ChipMenu>
  );
}

/** 「整组改到 ▾」: the same destination menu, applied to every memory of one group. */
export function MoveGroupMenu({
  current,
  bots,
  projects,
  label,
  disabled,
  onChange,
}: {
  current: Destination;
  bots: readonly Bot[];
  projects: readonly ProjectDestination[];
  label: string;
  disabled?: boolean;
  onChange(value: Destination): void;
}) {
  const t = useT();
  return (
    <ChipMenu
      label={label}
      disabled={disabled}
      plain
      chip={<span className={styles.chipLabel}>{t("conversationImport.moveGroup")}</span>}
    >
      {(close) => (
        <DestinationItems
          value={current}
          bots={bots}
          aboutYou
          projects={projects}
          choose={(next) => {
            close();
            if (next !== current) onChange(next);
          }}
        />
      )}
    </ChipMenu>
  );
}

export type ProjectTargets = Plan["projects"][number];

function pathBasename(path: string) {
  const parts = path.split(/[\\/]+/u).filter(Boolean);
  return parts.at(-1) ?? path;
}

/** How a folder target reads in the menu (full display path). */
export function folderLabel(
  folder: FolderTarget,
  plan: Plan,
  target: ProjectTargets | undefined,
  t: ReturnType<typeof useT>,
) {
  if (folder.kind === "folder")
    return plan.folders.find(({ id }) => id === folder.folderId)?.display ?? "";
  if (folder.kind === "source") return target?.source ?? "";
  if (folder.kind === "home") return t("folders.home");
  if (!target) return "";
  return target.newExists
    ? target.newDisplay
    : t("conversationImport.folderNew", { path: target.newDisplay });
}

/** Short folder name (basename) for the compact preview chip so the folder name isn't clipped. */
function folderChipLabel(
  folder: FolderTarget,
  plan: Plan,
  target: ProjectTargets | undefined,
  t: ReturnType<typeof useT>,
) {
  if (folder.kind === "folder") {
    const entry = plan.folders.find(({ id }) => id === folder.folderId);
    return entry ? entry.name || pathBasename(entry.display) : "";
  }
  if (folder.kind === "source") return target?.source ? pathBasename(target.source) : "";
  if (folder.kind === "home") return t("folders.home");
  if (!target) return "";
  const base = pathBasename(target.newDisplay);
  return target.newExists ? base : t("conversationImport.folderNew", { path: base });
}

/** Full display path shown in the folder chip tooltip. */
function folderFullPath(folder: FolderTarget, plan: Plan, target: ProjectTargets | undefined) {
  if (folder.kind === "folder")
    return plan.folders.find(({ id }) => id === folder.folderId)?.display;
  if (folder.kind === "source") return target?.source;
  if (folder.kind === "new") return target?.newDisplay;
  return undefined;
}

/** 放进 [folder ▾]: used work folders, the project's own folder, ~/Documents/<name>, or pick. */
export function FolderChip({
  value,
  plan,
  target,
  disabled,
  onChange,
  onPick,
}: {
  value: FolderTarget;
  plan: Plan;
  target?: ProjectTargets;
  disabled?: boolean;
  onChange(value: FolderTarget): void;
  onPick(): void;
}) {
  const t = useT();
  const folderTile = <IconTile icon="folder" tone="orange" size="lg" />;
  const fullPath = folderFullPath(value, plan, target);
  return (
    <ChipMenu
      label={t("conversationImport.folderMenu")}
      title={fullPath ?? t("conversationImport.folderMenu")}
      disabled={disabled}
      chip={
        <>
          <Icon
            name={value.kind === "home" ? "home" : "folder"}
            size={15}
            className={styles.folderIcon}
          />
          <span className={styles.chipLabel} dir="auto">
            {folderChipLabel(value, plan, target, t)}
          </span>
        </>
      }
    >
      {(close) => {
        const choose = (next: FolderTarget) => {
          close();
          onChange(next);
        };
        return (
          <>
            {target && (
              <MenuItem
                lead={
                  <IconTile icon={target.newExists ? "folder" : "plus"} tone="orange" size="lg" />
                }
                name={folderLabel({ kind: "new" }, plan, target, t)}
                note={t(
                  target.newExists
                    ? "conversationImport.folderExists"
                    : "conversationImport.folderCreate",
                )}
                current={value.kind === "new"}
                onClick={() => choose({ kind: "new" })}
              />
            )}
            {target?.source && (
              <MenuItem
                lead={folderTile}
                name={target.source}
                note={t("conversationImport.folderSource")}
                current={value.kind === "source"}
                onClick={() => choose({ kind: "source" })}
              />
            )}
            <MenuItem
              lead={<IconTile icon="home" tone="violet" size="lg" />}
              name={t("folders.home")}
              note={t("conversationImport.folderHomeNote")}
              current={value.kind === "home"}
              onClick={() => choose({ kind: "home" })}
            />
            {plan.folders.length > 0 && (
              <>
                <div className={appStyles.separator} />
                <div className={styles.menuLabel}>{t("conversationImport.folderUsed")}</div>
                {plan.folders.map((folder) => (
                  <MenuItem
                    key={folder.id}
                    lead={folderTile}
                    name={folder.name}
                    note={folder.display}
                    current={value.kind === "folder" && value.folderId === folder.id}
                    onClick={() => choose({ kind: "folder", folderId: folder.id })}
                  />
                ))}
              </>
            )}
            <div className={appStyles.separator} />
            <MenuItem
              lead={<IconTile icon="search" tone="blue" size="lg" />}
              name={t("conversationImport.folderPick")}
              current={false}
              onClick={() => {
                close();
                onPick();
              }}
            />
          </>
        );
      }}
    </ChipMenu>
  );
}
