import { scanBarcode, scanCore } from '@kit.ScanKit';
import { common } from '@kit.AbilityKit';

/**
 * System QR scanner via HarmonyOS Scan Kit for desktop pairing.
 */
export class ScanAdapter {
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async scanPairingQr(): Promise<string | null> {
    const options: scanBarcode.ScanOptions = {
      scanTypes: [scanCore.ScanType.QR_CODE],
      enableMultiMode: false,
      enableAlbum: true,
    };
    try {
      const result: scanBarcode.ScanResult = await scanBarcode.startScanForResult(
        this.context,
        options,
      );
      return result.originalValue ?? null;
    } catch {
      return null;
    }
  }
}
