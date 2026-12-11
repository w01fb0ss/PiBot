import { relationalStore } from '@kit.ArkData';
import { common } from '@kit.AbilityKit';

export interface KvRow {
  key: string;
  value: string;
}

const DB_NAME = 'pibot_mobile.db';
const TABLE_NAME = 'pibot_kv';

/**
 * SQLite-backed KV and outbox persistence via HarmonyOS ArkData relationalStore.
 */
export class ArkDataSqliteAdapter {
  private store: relationalStore.RdbStore | null = null;
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async open(): Promise<void> {
    if (this.store) {
      return;
    }
    const config: relationalStore.StoreConfig = {
      name: DB_NAME,
      securityLevel: relationalStore.SecurityLevel.S2,
    };
    this.store = await relationalStore.getRdbStore(this.context, config);
    await this.store.executeSql(
      `CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL)`,
    );
  }

  private requireStore(): relationalStore.RdbStore {
    if (!this.store) {
      throw new Error('sqlite_store_not_opened');
    }
    return this.store;
  }

  async get(key: string): Promise<string | null> {
    await this.open();
    const predicates = new relationalStore.RdbPredicates(TABLE_NAME);
    predicates.equalTo('k', key);
    const rs = await this.requireStore().query(predicates, ['v']);
    try {
      if (rs.goToFirstRow()) {
        return rs.getString(rs.getColumnIndex('v'));
      }
      return null;
    } finally {
      rs.close();
    }
  }

  async put(key: string, value: string): Promise<void> {
    await this.open();
    const bucket: relationalStore.ValuesBucket = { k: key, v: value };
    await this.requireStore().insert(
      TABLE_NAME,
      bucket,
      relationalStore.ConflictResolution.ON_CONFLICT_REPLACE,
    );
  }

  async remove(key: string): Promise<void> {
    await this.open();
    const predicates = new relationalStore.RdbPredicates(TABLE_NAME);
    predicates.equalTo('k', key);
    await this.requireStore().delete(predicates);
  }

  async removePrefix(prefix: string): Promise<void> {
    await this.open();
    const predicates = new relationalStore.RdbPredicates(TABLE_NAME);
    predicates.beginsWith('k', prefix);
    await this.requireStore().delete(predicates);
  }

  async listPrefix(prefix: string): Promise<Array<KvRow>> {
    await this.open();
    const predicates = new relationalStore.RdbPredicates(TABLE_NAME);
    predicates.beginsWith('k', prefix);
    const rs = await this.requireStore().query(predicates, ['k', 'v']);
    const rows: Array<KvRow> = [];
    try {
      while (rs.goToNextRow()) {
        rows.push({
          key: rs.getString(rs.getColumnIndex('k')),
          value: rs.getString(rs.getColumnIndex('v')),
        });
      }
      return rows;
    } finally {
      rs.close();
    }
  }

  async close(): Promise<void> {
    this.store = null;
  }
}
