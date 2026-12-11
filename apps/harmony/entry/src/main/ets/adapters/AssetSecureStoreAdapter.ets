import { asset } from '@kit.AssetStoreKit';
import { util } from '@kit.ArkTS';

function encodeUtf8(value: string): Uint8Array {
  const encoder = new util.TextEncoder();
  return encoder.encodeInto(value);
}

function decodeUtf8(bytes: Uint8Array): string {
  const decoder = util.TextDecoder.create('utf-8');
  return decoder.decodeToString(bytes);
}

/**
 * Hardware-backed credential store using HarmonyOS Asset Store Kit (HUKS-protected).
 * Stores per-desktop pairing credentials and synced offline API keys; never logged.
 */
export class AssetSecureStoreAdapter {
  async get(key: string): Promise<string | null> {
    const query: asset.AssetMap = new Map();
    query.set(asset.Tag.ALIAS, encodeUtf8(key));
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    try {
      const results: Array<asset.AssetMap> = await asset.query(query);
      if (results.length === 0) {
        return null;
      }
      const secret = results[0].get(asset.Tag.SECRET) as Uint8Array | undefined;
      return secret ? decodeUtf8(secret) : null;
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    const attrs: asset.AssetMap = new Map();
    attrs.set(asset.Tag.ALIAS, encodeUtf8(key));
    attrs.set(asset.Tag.SECRET, encodeUtf8(value));
    attrs.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_FIRST_UNLOCKED);
    attrs.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
    await asset.add(attrs);
  }

  async remove(key: string): Promise<void> {
    const query: asset.AssetMap = new Map();
    query.set(asset.Tag.ALIAS, encodeUtf8(key));
    try {
      await asset.remove(query);
    } catch {
      // Removing a non-existent key is idempotent.
    }
  }
}
