import type { ChatPeer } from "@pibot/client-core";
import { useContext, useEffect, useRef, useState } from "react";
import { OfficePreviewContext } from "../../office/preview-context.tsx";
import { GroupFileBrowser } from "../resources/files.ts";

/**
 * Opens a delivered file the way the group's file list does: through `groups.files.open`, which
 * checks the path against the group folder and hands it to the host's openPath (the system's
 * default app). Only a runner's folder, whose file is not on this computer, comes back as a
 * built-in preview.
 */
export function useOpenFile(peer: ChatPeer, groupId: string) {
  const preview = useContext(OfficePreviewContext);
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState(false);
  const pending = useRef<(() => void) | undefined>(undefined);
  useEffect(
    () => () => {
      pending.current?.();
      pending.current = undefined;
    },
    [],
  );
  const open = async (target: { folderId: string; path: string }) => {
    if (pending.current) return;
    setBusy(target.path);
    setFailed(false);
    const parent = target.path.split("/").slice(0, -1).join("/");
    const browser = new GroupFileBrowser(
      peer,
      groupId,
      parent,
      target.folderId,
      (name, groupFile) => preview?.({ name, source: { groupFile } }),
    );
    const stop = browser.start();
    pending.current = stop;
    try {
      const opened = await browser.openDeliverable(target.path);
      if (pending.current === stop) setFailed(!opened);
    } finally {
      if (pending.current === stop) {
        stop();
        pending.current = undefined;
        setBusy(undefined);
      }
    }
  };
  return { open, busy, failed };
}
