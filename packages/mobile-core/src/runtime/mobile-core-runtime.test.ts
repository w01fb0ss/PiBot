import { describe, expect, it } from "vitest";
import type { MobileNativePorts } from "../ports/native-ports.ts";
import { MobileCoreRuntime } from "./mobile-core-runtime.ts";

function createTestPorts(overrides?: Partial<MobileNativePorts>): MobileNativePorts {
  const kv = new Map<string, string>();
  const secrets = new Map<string, string>();
  let uuidSeq = 1;
  return {
    platform: "harmony",
    appVersion: "0.1.3",
    secureStore: {
      async get(key) {
        return secrets.get(key) ?? null;
      },
      async set(key, value) {
        secrets.set(key, value);
      },
      async remove(key) {
        secrets.delete(key);
      },
    },
    sqlite: {
      async get(key) {
        return kv.get(key) ?? null;
      },
      async put(key, value) {
        kv.set(key, value);
      },
      async remove(key) {
        kv.delete(key);
      },
      async removePrefix(prefix) {
        for (const k of kv.keys()) {
          if (k.startsWith(prefix)) kv.delete(k);
        }
      },
      async listPrefix(prefix) {
        return [...kv.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, value]) => ({ key, value }));
      },
      async close() {},
    },
    crypto: {
      randomBytes(length) {
        return new Uint8Array(length);
      },
      randomUuid() {
        return `uuid-${uuidSeq++}`;
      },
    },
    biometric: {
      async isAvailable() {
        return true;
      },
      async authenticate() {
        return { verified: true };
      },
    },
    webSocket: {
      connect() {
        return {
          send() {},
          close() {},
          onOpen() {
            return () => {};
          },
          onMessage() {
            return () => {};
          },
          onClose() {
            return () => {};
          },
          onError() {
            return () => {};
          },
        };
      },
    },
    mdns: {
      async discover() {
        return [];
      },
    },
    media: {
      async pickMedia() {
        return [];
      },
      async listRecentForDesktop() {
        return [];
      },
      async readThumbnailBase64() {
        return null;
      },
    },
    files: {
      async pickDocuments() {
        return [];
      },
      async readChunkBase64() {
        return "";
      },
      async deleteCachedFile() {},
      async clearCache() {},
    },
    sms: {
      supported: false,
      async readLatestOtp() {
        return { supported: false, reason: "unsupported_on_harmony" };
      },
    },
    push: {
      async availability() {
        return "ready";
      },
      async getPushToken() {
        return "HarmonyPushToken[demo-token-123]";
      },
      async showLocalNotice() {},
    },
    ...overrides,
  };
}

describe("MobileCoreRuntime (HarmonyOS)", () => {
  it("persists credentials only after matching 6-digit safety code confirmation", async () => {
    const ports = createTestPorts();
    const runtime = new MobileCoreRuntime(ports);
    await runtime.initialize("zh");

    const draft = runtime.preparePairing(
      JSON.stringify({
        computerId: "pc-1",
        computerName: "MacBook Pro",
        relay: "wss://relay.pibot.space",
        publicKey: "pk_test_123",
        safetyCode: "482910",
        credential: "secret-room-credential",
      }),
    );
    expect(draft.safetyCode).toBe("482910");
    expect(await ports.secureStore.get("pibot_cred_pc-1")).toBeNull();

    await expect(runtime.confirmPairing("000000")).rejects.toThrow("safety_code_mismatch");
    expect(await ports.secureStore.get("pibot_cred_pc-1")).toBeNull();

    runtime.preparePairing(
      JSON.stringify({
        computerId: "pc-1",
        computerName: "MacBook Pro",
        relay: "wss://relay.pibot.space",
        publicKey: "pk_test_123",
        safetyCode: "482910",
        credential: "secret-room-credential",
      }),
    );
    const paired = await runtime.confirmPairing("482910");
    expect(paired.id).toBe("pc-1");
    expect(await ports.secureStore.get("pibot_cred_pc-1")).toBe("secret-room-credential");
  });

  it("explicitly rejects SMS OTP switch on HarmonyOS NEXT", async () => {
    const ports = createTestPorts();
    const runtime = new MobileCoreRuntime(ports);
    await runtime.initialize("zh");

    const switches = await runtime.getPhoneDataSwitches("pc-1");
    expect(switches.smsOtpSupported).toBe(false);
    expect(switches.smsOtpEnabled).toBe(false);

    await expect(runtime.setPhoneDataSwitch("pc-1", "sms", true)).rejects.toThrow(
      "unsupported_on_harmony",
    );
  });

  it("queues messages locally when desktop is offline", async () => {
    const ports = createTestPorts();
    const runtime = new MobileCoreRuntime(ports);
    await runtime.initialize("zh");

    const msg = await runtime.sendMessage("bot-pi", "Hello offline");
    expect(msg.status).toBe("queued");
    expect(runtime.getMessages("bot-pi")).toHaveLength(1);
  });
});
