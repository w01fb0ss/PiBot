import { hilog } from '@kit.PerformanceAnalysisKit';
import { setLanguagePackOverrides } from '../I18n';
import { LanguagePackEntryView } from '../model/ViewModels';
import { KEY_LANGUAGE_PACK, KEY_LANGUAGE_PACK_LIST } from '../model/StoreKeys';
import { StoreContext } from './StoreContext';

interface RawLanguagePackListResult {
  entries?: Array<LanguagePackEntryView>;
}

interface RawLanguagePackReadResult {
  importedAt?: string;
  mobileStrings?: Record<string, string>;
  strings?: Record<string, string>;
}

interface SavedLanguagePack {
  locale: string;
  name: string;
  importedAt: string;
  mobileStrings: Record<string, string>;
}

export class LanguagePackService {
  private readonly ctx: StoreContext;
  private savedPack: SavedLanguagePack | null = null;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async loadCachedLanguagePacks(): Promise<void> {
    try {
      const rawList = await this.ctx.sqlite.get(KEY_LANGUAGE_PACK_LIST);
      if (rawList) {
        const parsed = JSON.parse(rawList) as Array<LanguagePackEntryView>;
        if (Array.isArray(parsed)) {
          this.ctx.languagePacks = parsed;
        }
      }
      const rawPack = await this.ctx.sqlite.get(KEY_LANGUAGE_PACK);
      if (rawPack) {
        const pack = JSON.parse(rawPack) as SavedLanguagePack;
        if (pack && pack.locale && pack.mobileStrings) {
          this.savedPack = pack;
          if (this.ctx.activeLanguagePackLocale === pack.locale) {
            setLanguagePackOverrides(pack.locale, pack.mobileStrings);
          }
        }
      }
    } catch {
      // Ignore corrupt cache.
    }
  }

  async refreshLanguagePacks(): Promise<void> {
    const session = this.ctx.session;
    if (!session) return;
    try {
      const raw = await session.callJson('languagePacks.list', '{}');
      const res = JSON.parse(raw) as RawLanguagePackListResult;
      const entries = Array.isArray(res?.entries) ? res.entries : [];
      this.ctx.languagePacks = entries;
      await this.ctx.sqlite.put(KEY_LANGUAGE_PACK_LIST, JSON.stringify(entries));
      const targetLocale = this.ctx.activeLanguagePackLocale;
      if (targetLocale) {
        const matched = entries.find((e) => e.locale === targetLocale);
        if (!matched) {
          await this.clearActivePack();
        } else if (!this.savedPack || this.savedPack.locale !== matched.locale || this.savedPack.importedAt !== matched.importedAt) {
          await this.downloadAndApplyPack(matched);
        }
      }
      this.ctx.notify();
    } catch (err) {
      // Older desktops may not support languagePacks.list; keep existing saved pack.
      hilog.info(0x0000, 'PiBotLink', 'languagePacks.list skipped %{public}s', String(err));
    }
  }

  async activateLanguagePack(locale: string): Promise<boolean> {
    if (!locale) {
      await this.clearActivePack();
      this.ctx.notify();
      return true;
    }
    this.ctx.activeLanguagePackLocale = locale;
    if (this.savedPack && this.savedPack.locale === locale) {
      setLanguagePackOverrides(locale, this.savedPack.mobileStrings);
      this.ctx.notify();
    }
    const entry = this.ctx.languagePacks.find((e) => e.locale === locale);
    if (entry && this.ctx.session) {
      const ok = await this.downloadAndApplyPack(entry);
      this.ctx.notify();
      return ok;
    }
    this.ctx.notify();
    return this.savedPack?.locale === locale;
  }

  async clearActivePack(): Promise<void> {
    this.ctx.activeLanguagePackLocale = '';
    setLanguagePackOverrides('', null);
  }

  private async downloadAndApplyPack(entry: LanguagePackEntryView): Promise<boolean> {
    const session = this.ctx.session;
    if (!session) return false;
    try {
      const raw = await session.callJson(
        'languagePacks.read',
        JSON.stringify({ locale: entry.locale, part: 'mobile' }),
      );
      const data = JSON.parse(raw) as RawLanguagePackReadResult;
      const merged: Record<string, string> = {};
      if (data?.strings) {
        const sKeys = Object.keys(data.strings);
        for (let i = 0; i < sKeys.length; i++) {
          merged[sKeys[i]] = data.strings[sKeys[i]];
        }
      }
      if (data?.mobileStrings) {
        const mKeys = Object.keys(data.mobileStrings);
        for (let i = 0; i < mKeys.length; i++) {
          merged[mKeys[i]] = data.mobileStrings[mKeys[i]];
        }
      }
      const next: SavedLanguagePack = {
        locale: entry.locale,
        name: entry.name,
        importedAt: data?.importedAt ?? entry.importedAt,
        mobileStrings: merged,
      };
      this.savedPack = next;
      await this.ctx.sqlite.put(KEY_LANGUAGE_PACK, JSON.stringify(next));
      setLanguagePackOverrides(next.locale, next.mobileStrings);
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'languagePacks.read failed %{public}s', String(err));
      return false;
    }
  }
}
