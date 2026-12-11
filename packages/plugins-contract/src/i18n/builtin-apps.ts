// Translatable names and descriptions for built-in application cards in Connections › Apps.
// Mirrors apps/plugins/*/pibot.json so language packs can translate them; other apps use { zh, en }.
export const BUILTIN_APP_I18N_IDS = [
  "calendar",
  "contacts",
  "douyin",
  "gmail",
  "image-inspiration",
  "media-desk",
  "language-packs",
] as const;

export type BuiltinAppI18nId = (typeof BUILTIN_APP_I18N_IDS)[number];

export const builtinAppsZh = {
  "builtinApps.calendar.name": "本机日历",
  "builtinApps.calendar.description": "读取和创建日程",
  "builtinApps.contacts.name": "本机通讯录",
  "builtinApps.contacts.description": "查找联系人",
  "builtinApps.douyin.name": "抖音",
  "builtinApps.douyin.description": "用抖音官方程序读取你的作品、作品文本和收藏",
  "builtinApps.gmail.name": "Gmail",
  "builtinApps.gmail.description": "读取、搜索和发送 Gmail 邮件",
  "builtinApps.image-inspiration.name": "生图灵感库",
  "builtinApps.image-inspiration.description": "在本地查找 MIT 图像风格与版式提示词模板",
  "builtinApps.media-desk.name": "自媒体工作台",
  "builtinApps.media-desk.description":
    "从一句话灵感生成口播脚本或文章、标题、封面与配图提示词、分镜脚本，并从样稿提炼写作风格",
  "builtinApps.language-packs.name": "语言包",
  "builtinApps.language-packs.description": "用中文、English 以外的语言显示 Pi Bot",
} as const;

export const builtinAppsEn: Record<keyof typeof builtinAppsZh, string> = {
  "builtinApps.calendar.name": "Local calendar",
  "builtinApps.calendar.description": "Read and create calendar events",
  "builtinApps.contacts.name": "Local contacts",
  "builtinApps.contacts.description": "Find contacts",
  "builtinApps.douyin.name": "Douyin",
  "builtinApps.douyin.description":
    "Read your Douyin videos, their text and your favourites with Douyin's official program",
  "builtinApps.gmail.name": "Gmail",
  "builtinApps.gmail.description": "Read, search, draft, and send Gmail messages",
  "builtinApps.image-inspiration.name": "Image Inspiration Library",
  "builtinApps.image-inspiration.description":
    "Search bundled MIT-licensed image style and layout prompt templates",
  "builtinApps.media-desk.name": "Media Desk",
  "builtinApps.media-desk.description":
    "Turn one idea into a voiceover script or article, titles, cover and illustration prompts, a storyboard, and an extracted writing style",
  "builtinApps.language-packs.name": "Language packs",
  "builtinApps.language-packs.description": "Show Pi Bot in a language other than 中文 or English",
};
