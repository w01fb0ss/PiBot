import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { en as mobileAllEn } from "../../apps/mobile/src/i18n/messages.ts";
import { en, enSections } from "../../packages/i18n/src/en.ts";
import { MOBILE_MESSAGES_EN } from "../../packages/i18n/src/mobile-en.ts";
import { zhSections } from "../../packages/i18n/src/zh.ts";
import {
  isLockedMobileSecurityKey,
  isLockedSecurityKey,
} from "../../packages/protocol-base/src/app/language-security.ts";

let issues = 0;
for (const [language, sections] of Object.entries({ zh: zhSections, en: enSections })) {
  const seen = new Map<string, string>();
  for (const [section, translations] of Object.entries(sections)) {
    for (const key of Object.keys(translations)) {
      const previous = seen.get(key);
      if (previous !== undefined) {
        console.error(`i18n ${language}: duplicate key "${key}" in ${previous} and ${section}`);
        issues++;
      } else {
        seen.set(key, section);
      }
    }
  }
}

// Keep unlocked mobile English template mirror aligned with apps/mobile/src/i18n/messages.ts.
const expectedMobileUnlocked = Object.fromEntries(
  Object.entries(mobileAllEn)
    .filter(([key]) => !isLockedMobileSecurityKey(key))
    .sort(([a], [b]) => a.localeCompare(b)),
);
if (JSON.stringify(MOBILE_MESSAGES_EN) !== JSON.stringify(expectedMobileUnlocked)) {
  console.error(
    "i18n mobile-en drift: packages/i18n/src/mobile-en.ts differs from unlocked apps/mobile/src/i18n/messages.ts",
  );
  issues++;
}

// What the approval cards say may not be replaced by a language pack. Generic words are harmless:
// a misleading "Cancel" still cancels.
const APPROVAL_CARDS = [
  "apps/desktop/src/renderer/features/chat/tools/ApprovalCard.tsx",
  "apps/desktop/src/renderer/features/chat/tools/ConnectorApprovalScope.tsx",
  "packages/computer-use/src/ui/components/approval/ComputerApprovalCard.tsx",
];
const HARMLESS =
  /^(common|chat|tool\.group|models|folders\.picking|search\.changeService|computerUse\.(error|picker|listSeparator))\b/;
for (const file of APPROVAL_CARDS) {
  const source = readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), "utf8");
  const keys = new Set(
    [...source.matchAll(/"([a-zA-Z]+(?:\.\w+)+)"/g)].map((match) => match[1] ?? ""),
  );
  for (const key of keys) {
    if (!Object.hasOwn(en, key) || isLockedSecurityKey(key) || HARMLESS.test(key)) continue;
    console.error(`i18n: "${key}" in ${file} must be locked in language-security.ts`);
    issues++;
  }
}

if (issues > 0) process.exitCode = 1;
