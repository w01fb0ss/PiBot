export interface SmsOtpResult {
  supported: boolean;
  reason: 'unsupported_on_harmony';
}

/**
 * Per Pi Bot Hard Constraint #4:
 * HarmonyOS NEXT does not grant third-party apps SMS reading privileges.
 * Explicitly report unsupported rather than pretending or failing silently.
 */
export class SmsUnsupportedAdapter {
  readonly supported: boolean = false;

  async readLatestOtp(_maxAgeSeconds: number): Promise<SmsOtpResult> {
    return {
      supported: false,
      reason: 'unsupported_on_harmony',
    };
  }
}
