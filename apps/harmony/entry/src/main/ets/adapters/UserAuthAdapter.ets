import { userAuth } from '@kit.UserAuthenticationKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';

export interface BiometricResult {
  verified: boolean;
  reason?: 'cancelled' | 'unavailable' | 'failed';
}

/**
 * Biometric / device PIN verification via HarmonyOS UserAuthenticationKit.
 * Gates dangerous Bot approvals, permission relaxations, and memory deletion.
 */
export class UserAuthAdapter {
  private readonly authTypes: Array<userAuth.UserAuthType> = [
    userAuth.UserAuthType.FACE,
    userAuth.UserAuthType.FINGERPRINT,
    userAuth.UserAuthType.PIN,
  ];

  async isAvailable(): Promise<boolean> {
    for (const type of this.authTypes) {
      try {
        userAuth.getAvailableStatus(type, userAuth.AuthTrustLevel.ATL2);
        return true;
      } catch {
        // Try the next authentication modality.
      }
    }
    return false;
  }

  authenticate(title: string): Promise<BiometricResult> {
    return new Promise((resolve) => {
      try {
        const challenge = cryptoFramework.createRandom().generateRandomSync(16).data;
        const authParam: userAuth.AuthParam = {
          challenge,
          authType: this.authTypes,
          authTrustLevel: userAuth.AuthTrustLevel.ATL2,
        };
        const widgetParam: userAuth.WidgetParam = { title };
        const instance = userAuth.getUserAuthInstance(authParam, widgetParam);
        instance.on('result', {
          onResult(result: userAuth.UserAuthResult) {
            if (result.result === userAuth.UserAuthResultCode.SUCCESS) {
              resolve({ verified: true });
            } else if (result.result === userAuth.UserAuthResultCode.CANCELED) {
              resolve({ verified: false, reason: 'cancelled' });
            } else {
              resolve({ verified: false, reason: 'failed' });
            }
          },
        });
        instance.start();
      } catch {
        resolve({ verified: false, reason: 'unavailable' });
      }
    });
  }
}
