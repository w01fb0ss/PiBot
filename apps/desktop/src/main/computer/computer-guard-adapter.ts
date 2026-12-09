import { createComputerGuard as createGuard } from "@pibot/computer-use/host";
import { globalShortcut } from "electron";

export function createComputerGuard(
  options: Pick<
    Parameters<typeof createGuard>[0],
    "logger" | "outputDir" | "platform" | "createWindow" | "visibilityChanged"
  >,
) {
  return createGuard({
    ...options,
    globalShortcut,
  });
}
