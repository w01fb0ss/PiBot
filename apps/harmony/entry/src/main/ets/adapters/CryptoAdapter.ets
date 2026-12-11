import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import { util } from '@kit.ArkTS';

/**
 * CSPRNG adapter backed by HarmonyOS CryptoArchitectureKit.
 */
export class CryptoAdapter {
  randomBytes(length: number): Uint8Array {
    const rand = cryptoFramework.createRandom();
    const blob = rand.generateRandomSync(length);
    return blob.data;
  }

  randomUuid(): string {
    return util.generateRandomUUID(true);
  }
}
