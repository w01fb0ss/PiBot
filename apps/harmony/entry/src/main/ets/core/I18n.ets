import { getI18nLanguage, setI18nLanguage, translateKey } from './pibot_i18n_bundle';

export function setLanguage(lang: 'zh' | 'en'): void {
  setI18nLanguage(lang);
}

export function getLanguage(): 'zh' | 'en' {
  return getI18nLanguage();
}

export function t(key: string, lang?: 'zh' | 'en'): string {
  return translateKey(key, undefined, lang);
}

export function t1(
  key: string,
  varName: string,
  value: string | number,
  lang?: 'zh' | 'en',
): string {
  const rec: Record<string, string | number> = {};
  rec[varName] = value;
  return translateKey(key, JSON.stringify(rec), lang);
}

export function t2(
  key: string,
  varName1: string,
  value1: string | number,
  varName2: string,
  value2: string | number,
  lang?: 'zh' | 'en',
): string {
  const rec: Record<string, string | number> = {};
  rec[varName1] = value1;
  rec[varName2] = value2;
  return translateKey(key, JSON.stringify(rec), lang);
}

const WEEKDAYS_ZH: Array<string> = [
  '星期日',
  '星期一',
  '星期二',
  '星期三',
  '星期四',
  '星期五',
  '星期六',
];

const WEEKDAYS_EN: Array<string> = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function startOfLocalDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Matches `apps/mobile/src/ui/time.ts` `useTimeText().list`:
 * today -> HH:mm (local time), yesterday -> t('yesterday'),
 * within 7 days -> weekday, older -> M/D.
 */
export function formatListTime(iso: string, lang?: 'zh' | 'en'): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const effectiveLang = lang ?? getI18nLanguage();
  const now = new Date();
  const days = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86_400_000);
  if (days <= 0) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  if (days === 1) {
    return t('yesterday', effectiveLang);
  }
  if (days < 7) {
    const names = effectiveLang === 'en' ? WEEKDAYS_EN : WEEKDAYS_ZH;
    return names[date.getDay()] ?? '';
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
