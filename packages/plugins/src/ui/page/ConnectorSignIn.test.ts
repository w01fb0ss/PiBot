import { RpcError, RpcErrorCodes } from "@pibot/plugins-contract/full";
import { describe, expect, it } from "vitest";
import { normalizePluginSignInStatus, signInFailureCode } from "./ConnectorSignIn.tsx";

describe("ConnectorSignIn helpers", () => {
  it("maps RPC and DOM timeouts to REQUEST_TIMEOUT and other failures to unknown", () => {
    expect(signInFailureCode(new RpcError(RpcErrorCodes.timeout, "RPC timed out"))).toBe(
      "REQUEST_TIMEOUT",
    );
    expect(signInFailureCode(new DOMException("Timed out", "TimeoutError"))).toBe(
      "REQUEST_TIMEOUT",
    );
    expect(signInFailureCode(new Error("boom"))).toBe("unknown");
  });

  it("converts pending_qr or scanned responses without qrDataUrl into an explicit error state", () => {
    expect(normalizePluginSignInStatus({ state: "pending_qr", runtimeInstalled: true })).toEqual({
      state: "error",
      errorCode: "INVALID_RESPONSE",
      runtimeInstalled: true,
    });
    expect(normalizePluginSignInStatus({ state: "scanned", qrDataUrl: "" })).toEqual({
      state: "error",
      errorCode: "INVALID_RESPONSE",
      runtimeInstalled: true,
    });
    const valid = {
      state: "pending_qr" as const,
      qrDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      runtimeInstalled: true,
    };
    expect(normalizePluginSignInStatus(valid)).toEqual(valid);
  });
});
