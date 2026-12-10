/** Storage keys, secret prefixes and sync limits shared by PiBotStore. */
export const KEY_COMPUTERS = 'pibot:computers';
export const KEY_ACTIVE_COMPUTER = 'pibot:active_computer';
export const KEY_TODOS = 'pibot:todos';
export const KEY_TODO_QUEUE = 'pibot:todo_queue';
export const KEY_CONVERSATIONS = 'pibot:conversations';
export const KEY_OUTBOX = 'pibot:queued_outbox';
export const KEY_OFFLINE_MANIFEST = 'pibot:offline_manifest';
export const KEY_OFFLINE_KEY_INDEX = 'pibot:offline_key_index';
export const KEY_OFFLINE_LEDGER = 'pibot:offline_ledger';
export const KEY_OFFLINE_UPLOADS = 'pibot:offline_uploads';
export const KEY_OFFLINE_PROMPT_PREFIX = 'pibot:offline_prompt:';
export const SECRET_OFFLINE_KEY_PREFIX = 'pibot_offline_key_';
export const KEY_NOTIFY_ENABLED = 'pibot:notify_enabled';
export const KEY_LANGUAGE_PREF = 'pibot:language_pref';
export const KEY_APPEARANCE_PREF = 'pibot:appearance_pref';
export const KEY_PHONE_PHOTOS_PREFIX = 'pibot:phone_photos:';
export const KEY_HISTORY_PREFIX = 'pibot:history:';
export const KEY_RECORDS_CACHE = 'pibot:records_cache';
export const KEY_RECORDS_SYNCED_AT = 'pibot:records_synced_at';
export const SECRET_CRED_PREFIX = 'pibot_cred_';
// Aligned with apps/mobile/src/features/chat/history-sync.ts & use-conversations.ts & conversation-sync.ts
export const HISTORY_PAGE = 50;
export const HISTORY_TAIL = 10;
export const MAX_CACHED_HISTORY = 100;
export const PREVIEW_PARALLEL = 4;
export const PREVIEW_LIMIT = 40;
export const PREFETCH_CONVS = 10;
