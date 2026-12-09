// TODO: move this catalog into @pibot/i18n / remote-contract once shared ownership lands.
// Approval facts, tool names and next-step suggestions use the shared @pibot/i18n translator.
import { approvalsEn, approvalsZh } from "./sections/approvals.ts";
import { baseEn, baseZh } from "./sections/base.ts";
import { browserEn, browserZh } from "./sections/browser.ts";
import { chatEn, chatZh } from "./sections/chat.ts";
import { composeEn, composeZh } from "./sections/compose.ts";
import { controlsEn, controlsZh } from "./sections/controls.ts";
import { devicesEn, devicesZh } from "./sections/devices.ts";
import { endpointsEn, endpointsZh } from "./sections/endpoints.ts";
import { filesEn, filesZh } from "./sections/files.ts";
import { groupPlanEn, groupPlanZh } from "./sections/group-plan.ts";
import { offlineEn, offlineZh } from "./sections/offline.ts";
import { phoneDataEn, phoneDataZh } from "./sections/phone-data.ts";
import { recordsEn, recordsZh } from "./sections/records.ts";
import { redesignEn, redesignZh } from "./sections/redesign.ts";
import { routineProposalsEn, routineProposalsZh } from "./sections/routine-proposals.ts";
import { settingsEn, settingsZh } from "./sections/settings.ts";
import { tasksEn, tasksZh } from "./sections/tasks.ts";
import { todosEn, todosZh } from "./sections/todos.ts";

const permissionText = {
  en: {
    localNetwork: "Connect directly to your paired computer on the same Wi-Fi",
    camera: "Scan your computer's pairing code and take photos to send to your Bots",
    unlock:
      "Confirm with Face ID before allowing a risky action, such as approving a dangerous step or loosening a Bot's permissions",
    photosAdd: "Save images from your conversations to Photos",
    // iOS uses the same permission text for the photo picker and for Bot reads.
    photos:
      "Pick photos to send to your Bots, and let Bots on your paired computer view photos you allow when you turn this on",
  },
  zh: {
    localNetwork: "与同一 Wi-Fi 下已配对的电脑直接连接",
    camera: "扫描电脑上的配对码，拍照发给 Bot",
    unlock: "放行有风险的操作前用面容 ID 确认，例如批准危险步骤或放宽 Bot 的权限",
    photosAdd: "把对话里的图片存到相册",
    photos: "选照片发给 Bot；在你打开开关后，让已配对电脑上的 Bot 查看你允许的照片",
  },
};
const bilingualPermission = (key: keyof typeof permissionText.en) =>
  `${permissionText.en[key]} / ${permissionText.zh[key]}`;
export const nativePermissions = {
  localNetwork: bilingualPermission("localNetwork"),
  camera: bilingualPermission("camera"),
  unlock: bilingualPermission("unlock"),
  photosAdd: bilingualPermission("photosAdd"),
  photos: bilingualPermission("photos"),
};

function iosPermissionLocale(language: keyof typeof permissionText) {
  const text = permissionText[language];
  return {
    ios: {
      NSLocalNetworkUsageDescription: text.localNetwork,
      NSCameraUsageDescription: text.camera,
      NSFaceIDUsageDescription: text.unlock,
      NSPhotoLibraryAddUsageDescription: text.photosAdd,
      NSPhotoLibraryUsageDescription: text.photos,
    },
  };
}
export const nativePermissionLocales = {
  en: iosPermissionLocale("en"),
  "zh-Hans": iosPermissionLocale("zh"),
};
export const zh = {
  ...baseZh,
  ...chatZh,
  ...controlsZh,
  ...groupPlanZh,
  ...tasksZh,
  ...approvalsZh,
  ...routineProposalsZh,
  ...devicesZh,
  ...endpointsZh,
  ...filesZh,
  ...browserZh,
  ...settingsZh,
  ...phoneDataZh,
  ...recordsZh,
  ...composeZh,
  ...offlineZh,
  ...redesignZh,
  ...todosZh,
};
export type MobileKey = keyof typeof zh;
export const en: Record<MobileKey, string> = {
  ...baseEn,
  ...chatEn,
  ...controlsEn,
  ...groupPlanEn,
  ...tasksEn,
  ...approvalsEn,
  ...routineProposalsEn,
  ...devicesEn,
  ...endpointsEn,
  ...filesEn,
  ...browserEn,
  ...settingsEn,
  ...phoneDataEn,
  ...recordsEn,
  ...composeEn,
  ...offlineEn,
  ...redesignEn,
  ...todosEn,
};
export type TextVars = Record<string, string | number>;
export function formatText(text: string, vars?: TextVars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}
