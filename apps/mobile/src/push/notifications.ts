import Constants from "expo-constants";
import { isDevice } from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { pibotAndroid } from "../../modules/pibot-android/index.ts";
import { nativeWait } from "../runtime/native-wait.ts";

/**
 * Expo remote push. Only ready when the build carries an EAS project id
 * (app.config.ts, docs/push-setup.md) and runs on a real device; otherwise the phone skips
 * registration and relies on in-app notifications while linked. Android also needs the Firebase
 * config (GOOGLE_SERVICES_JSON at build time).
 */
export type PushAvailability = "ready" | "unconfigured" | "unsupported" | "apple_account";
function projectId() {
  const value: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value
    : undefined;
}
export function pushAvailability(): PushAvailability {
  if (Platform.OS === "ios") {
    if (!isDevice) return "unsupported";
    // A Personal Team build has no APNs entitlement, even when no Expo project was set.
    if (Constants.expoConfig?.extra?.apns !== true) return "apple_account";
  }
  // Android tokens come from Firebase: a build without google-services.json has none to ask for.
  const fcm = Constants.expoConfig?.extra?.fcm === true;
  if (!projectId() || (Platform.OS === "android" && !fcm)) return "unconfigured";
  return isDevice ? "ready" : "unsupported";
}
/** Needs notification permission already granted (local.ts asks for it). */
export async function expoPushToken() {
  const id = projectId();
  if (!id || pushAvailability() !== "ready") throw new Error("push_unavailable");
  if (Platform.OS === "android" && pibotAndroid && !(await pibotAndroid.googleServicesAvailable()))
    throw new Error("push_unavailable");
  const token = await nativeWait(
    Notifications.getExpoPushTokenAsync({ projectId: id }),
    new AbortController().signal,
    30_000,
  );
  return token.data;
}
