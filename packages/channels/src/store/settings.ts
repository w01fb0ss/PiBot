import type { DatabaseSync } from "node:sqlite";
import {
  type ChannelAlias,
  ChannelAliasSchema,
  type ChannelNotifySettings,
  ChannelNotifySettingsSchema,
  type ChannelTarget,
  DEFAULT_NOTIFY_EVENTS,
} from "@pibot/channels-contract";
import { RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import { transaction } from "@pibot/storage";
import { parseTarget, type Row, targetKey } from "./rows.ts";

const DEFAULT_NOTIFY: ChannelNotifySettings = {
  targets: [],
  events: DEFAULT_NOTIFY_EVENTS,
  summaries: false,
  quiet: null,
  approvals: true,
};

export class ChannelSettingsRepo {
  constructor(private readonly db: DatabaseSync) {
    this.db
      .prepare("INSERT OR IGNORE INTO channel_settings(singleton,notify) VALUES(1,?)")
      .run(JSON.stringify(DEFAULT_NOTIFY));
  }
  notify(): ChannelNotifySettings {
    const row = this.db.prepare("SELECT notify FROM channel_settings WHERE singleton = 1").get();
    const stored = ChannelNotifySettingsSchema.safeParse(JSON.parse(String(row?.notify)));
    // Events added in later versions default on or off as listed, without a migration.
    return stored.success
      ? { ...stored.data, events: { ...DEFAULT_NOTIFY_EVENTS, ...stored.data.events } }
      : DEFAULT_NOTIFY;
  }
  setNotify(value: ChannelNotifySettings) {
    this.db
      .prepare("UPDATE channel_settings SET notify = ? WHERE singleton = 1")
      .run(JSON.stringify(ChannelNotifySettingsSchema.parse(value)));
    return this.notify();
  }

  aliases(): ChannelAlias[] {
    return this.db
      .prepare("SELECT alias, target FROM channel_aliases ORDER BY alias")
      .all()
      .map((row) =>
        ChannelAliasSchema.parse({
          alias: (row as Row).alias,
          target: parseTarget((row as Row).target),
        }),
      );
  }
  /** One alias per Bot or group; a name another target already uses is refused. */
  setAlias(target: ChannelTarget, alias: string): ChannelAlias {
    const key = targetKey(target);
    return transaction(this.db, () => {
      const taken = this.db
        .prepare("SELECT target FROM channel_aliases WHERE alias = ?")
        .get(alias);
      if (taken && String(taken.target) !== key)
        throw new RpcError(RpcErrorCodes.invalidParams, "channel_alias_taken");
      this.db.prepare("DELETE FROM channel_aliases WHERE target = ?").run(key);
      this.db.prepare("INSERT INTO channel_aliases(alias,target) VALUES(?,?)").run(alias, key);
      return { alias, target };
    });
  }
  removeAlias(target: ChannelTarget) {
    this.db.prepare("DELETE FROM channel_aliases WHERE target = ?").run(targetKey(target));
  }
}
