import { type ConfigPlugin, withInfoPlist } from "expo/config-plugins";

/**
 * expo-task-manager always declares the "fetch" background mode, but the iOS app registers no
 * background task: the push wake task runs on Android only (src/push/wake-task.ts). App Review
 * expects every declared background mode to be used, so iOS declares none of its own.
 */
export const withIosForegroundOnly: ConfigPlugin = (config) =>
  withInfoPlist(config, (next) => {
    const modes = next.modResults.UIBackgroundModes;
    if (!Array.isArray(modes)) return next;
    const kept = modes.filter((mode) => mode !== "fetch");
    if (kept.length) next.modResults.UIBackgroundModes = kept;
    else delete next.modResults.UIBackgroundModes;
    return next;
  });
