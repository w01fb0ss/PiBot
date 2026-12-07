import type { MobileNativePorts } from "../ports/native-ports.ts";
import type { CoreEvent } from "../runtime/mobile-core-runtime.ts";
import { type BridgeRequest, type BridgeResponse, MobileCoreBridge } from "./core-bridge.ts";

/**
 * Entry point bundled into `apps/harmony/entry/src/main/resources/rawfile/pibot-mobile-core.js`
 * for execution inside HarmonyOS JSVM-API / ArkTS Worker.
 */
export interface HarmonyJsvmGlobal {
  __pibotCreateCoreBridge?: (
    ports: MobileNativePorts,
    onEvent: (eventJson: string) => void,
  ) => {
    dispatchJson(requestJson: string): Promise<string>;
  };
}

export function installHarmonyJsvmEntry(
  target: HarmonyJsvmGlobal = globalThis as HarmonyJsvmGlobal,
) {
  target.__pibotCreateCoreBridge = (
    ports: MobileNativePorts,
    onEvent: (eventJson: string) => void,
  ) => {
    const bridge = new MobileCoreBridge(ports, (event: CoreEvent) => {
      onEvent(JSON.stringify(event));
    });
    return {
      async dispatchJson(requestJson: string): Promise<string> {
        const request = JSON.parse(requestJson) as BridgeRequest;
        const response: BridgeResponse = await bridge.dispatch(request);
        return JSON.stringify(response);
      },
    };
  };
}

installHarmonyJsvmEntry();
