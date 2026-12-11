// The built-in language packs: the panel under Connections and its row in Settings.
export const languagePacksZh = {
  "languagePacks.title": "语言包",
  "languagePacks.builtinBadge": "内置",
  "languagePacks.manage": "打开",
  "languagePacks.openPlugin": "管理语言包",
  "languagePacks.settingsSummaryEmpty": "用中文、English 以外的语言显示 Pi Bot",
  "languagePacks.settingsSummaryCount": "已导入 {count} 种语言",
  "languagePacks.note":
    "语言包是一份翻译文件，只换界面上的文字。审批、权限和密钥相关的提示不会被替换，还没翻译的显示英文。",
  "languagePacks.exportTemplate": "导出英文原文",
  "languagePacks.exported": "已导出 {filename}。翻译好以后（也可以让 Bot 翻译），在这里导入。",
  "languagePacks.importFile": "导入语言包",
  "languagePacks.importing": "正在导入…",
  "languagePacks.importSuccess": "已导入「{name}」。",
  "languagePacks.confirmTitle": "导入「{name}」？",
  "languagePacks.confirmSummary": "翻译了约 {coverage}% 的界面文字，其余显示英文。",
  "languagePacks.confirmBlocked": "其中 {count} 条想替换审批、权限或密钥相关的提示，不会生效。",
  "languagePacks.confirmInvalid": "其中 {count} 条和原文对不上，会显示英文。",
  "languagePacks.confirmAction": "导入",
  "languagePacks.installedHeading": "已导入的语言",
  "languagePacks.noImported": "还没有导入其他语言。先导出英文原文，翻译好再导入。",
  "languagePacks.remove": "移除",
  "languagePacks.removing": "正在移除…",
  "languagePacks.use": "使用",
  "languagePacks.active": "使用中",
  "languagePacks.coverage": "已翻译 {percent}%",
  "languagePacks.lockNotice": "为了安全，这里的文字不会被语言包替换。",
  "languagePacks.error.format":
    "这个文件不能用作语言包。请确认它是从「导出英文原文」翻译来的，并且已把 locale 改成语言代码（比如日语是 ja，不能是 zh 或 en）。",
  "languagePacks.error.invalidJson": "打不开这个文件，内容可能不完整。请选翻译好的 JSON 文件。",
  "languagePacks.error.too_large": "这个文件超过 4 MB，不能导入。",
  "languagePacks.error.export": "没能导出，请重试。",
  "languagePacks.error.import": "没能导入，请重试。",
  "languagePacks.error.use": "没能切换语言，请重试。",
  "languagePacks.error.remove": "没能移除，请重试。",
} as const;

export const languagePacksEn: Record<keyof typeof languagePacksZh, string> = {
  "languagePacks.title": "Language packs",
  "languagePacks.builtinBadge": "Built in",
  "languagePacks.manage": "Open",
  "languagePacks.openPlugin": "Manage language packs",
  "languagePacks.settingsSummaryEmpty": "Show Pi Bot in a language other than 中文 or English",
  "languagePacks.settingsSummaryCount": "Languages imported: {count}",
  "languagePacks.note":
    "A language pack is a translation file that only changes the text you see. Wording about approvals, permissions and keys is never replaced, and anything not translated yet stays in English.",
  "languagePacks.exportTemplate": "Export English text",
  "languagePacks.exported":
    "Exported {filename}. Once it is translated (a Bot can do it), import it here.",
  "languagePacks.importFile": "Import language pack",
  "languagePacks.importing": "Importing…",
  "languagePacks.importSuccess": "Imported “{name}”.",
  "languagePacks.confirmTitle": "Import “{name}”?",
  "languagePacks.confirmSummary":
    "It translates about {coverage}% of the interface. The rest stays in English.",
  "languagePacks.confirmBlocked":
    "Lines that try to replace approval, permission or key wording: {count}. They have no effect.",
  "languagePacks.confirmInvalid":
    "Lines that don't match the original: {count}. They stay in English.",
  "languagePacks.confirmAction": "Import",
  "languagePacks.installedHeading": "Imported languages",
  "languagePacks.noImported":
    "No other languages yet. Export the English text, translate it, then import it.",
  "languagePacks.remove": "Remove",
  "languagePacks.removing": "Removing…",
  "languagePacks.use": "Use",
  "languagePacks.active": "In use",
  "languagePacks.coverage": "{percent}% translated",
  "languagePacks.lockNotice": "For your safety, language packs can't change the wording here.",
  "languagePacks.error.format":
    "This file can't be used as a language pack. Check that it is a translation of the exported English text and that locale is set to the language's code (ja for Japanese, for example; not zh or en).",
  "languagePacks.error.invalidJson":
    "Couldn't open this file; it may be incomplete. Choose the translated JSON file.",
  "languagePacks.error.too_large": "This file is over 4 MB and can't be imported.",
  "languagePacks.error.export": "Couldn't export. Try again.",
  "languagePacks.error.import": "Couldn't import. Try again.",
  "languagePacks.error.use": "Couldn't switch languages. Try again.",
  "languagePacks.error.remove": "Couldn't remove it. Try again.",
};
