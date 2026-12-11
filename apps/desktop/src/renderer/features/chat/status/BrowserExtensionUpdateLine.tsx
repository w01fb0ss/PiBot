// The grey line when the user's browser extension cannot do one step: too old, or disabled by
// the browser until the user accepts its new permission. The step itself goes on with computer use.
import type { ChatNotice } from "@pibot/protocol";
import { useRpc, useT } from "@pibot/renderer-kit";
import { useEffect, useState } from "react";
import { browserExtensionStores } from "../../../app/browser-extension-store.ts";
import styles from "../chat.module.css";

export function BrowserExtensionUpdateLine({
  notice,
}: {
  notice: Extract<ChatNotice, { kind: "browser_extension" }>;
}) {
  const t = useT();
  const { peer } = useRpc();
  const [store, setStore] = useState<string>();
  useEffect(() => {
    if (!peer) return;
    const lifetime = new AbortController();
    void peer
      .call("browserExtension.status", {}, { signal: lifetime.signal, timeoutMs: 5000 })
      .then((status) => {
        const id = status.defaultBrowser?.id;
        if (!lifetime.signal.aborted) setStore(id ? browserExtensionStores[id] : undefined);
      })
      .catch(() => {
        // Without a status the line still explains the step; only the link is missing.
      });
    return () => lifetime.abort();
  }, [peer]);
  const approval = notice.reason === "needs_approval";
  return (
    <p className={styles.systemLine} role="note" data-notice-id={notice.id}>
      {t(approval ? "browserExtension.update.needsApproval" : "browserExtension.update.required")}
      {store && (
        <>
          {" "}
          <button
            type="button"
            className={styles.sandboxLink}
            // The store page offers the update, or names the extension to re-enable; the
            // browser's own extensions page cannot be opened from outside the browser.
            onClick={() => window.open(store, "_blank", "noopener,noreferrer")}
          >
            {t(approval ? "browserExtension.update.openPage" : "browserExtension.update.how")}
          </button>
        </>
      )}
    </p>
  );
}
