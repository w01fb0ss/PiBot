import type { TranslationKey } from "@pibot/i18n";
import { RpcErrorCodes } from "@pibot/protocol";
import { hostPlatform } from "../host/platform.ts";

const KEYCHAIN_ERROR_MESSAGES = new Set([
  "remote_identity_unavailable",
  "secrets_unavailable",
  "secure_storage_timeout",
  "secure_storage_session_pending",
  "secure_storage_busy",
  "secure_storage_closed",
  "secure_storage_insecure_backend",
]);

const KEYCHAIN_ERROR_KEYS = new Set<string>([
  "models.noSecretStore",
  "models.secretStoreTemporary",
  "models.secretStoreTimeout",
  "errors.secrets_unavailable",
  "connectors.keychainUnavailable",
  "connectors.secrets.unavailable",
  "connectors.secrets.error.unavailable",
  "credentials.storageUnavailable",
  "credentials.error.storage",
  "execution.questionSecrets",
  "chatgpt.error.secrets_unavailable",
]);

/** True when an RPC or native error came from OS keychain / safeStorage access failure. */
export function isKeychainError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const item = error as { code?: unknown; message?: unknown };
  if (item.code === RpcErrorCodes.secretsUnavailable) return true;
  return typeof item.message === "string" && KEYCHAIN_ERROR_MESSAGES.has(item.message);
}

/** True when OS secret storage timed out, e.g. while waiting for a first-time keyring password. */
export function isKeychainTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { message?: unknown }).message === "secure_storage_timeout";
}

/** True when a translated UI error key represents an OS keychain / secret-store failure. */
export function isKeychainErrorKey(key: string | undefined): boolean {
  return !!key && KEYCHAIN_ERROR_KEYS.has(key);
}

/** True when a translated UI error key specifically indicates a keyring wait/timeout. */
export function isKeychainTimeoutKey(key: string | undefined): boolean {
  return key === "models.secretStoreTimeout";
}

export type KeychainPlatform = "darwin" | "win32" | "linux" | "other";

export function keychainPlatform(platform = hostPlatform()): KeychainPlatform {
  if (platform === "darwin" || platform === "win32" || platform === "linux") return platform;
  return "other";
}

export function keychainShortKey(platform = hostPlatform()): TranslationKey {
  return `keychain.error.short.${keychainPlatform(platform)}`;
}
