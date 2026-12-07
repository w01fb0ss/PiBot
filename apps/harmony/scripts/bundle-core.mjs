import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const jsvmEntry = resolve(root, "../../packages/mobile-core/src/bridge/jsvm-entry.ts");
const jsvmOut = resolve(root, "entry/src/main/resources/rawfile/pibot-mobile-core.js");

const linkEntry = resolve(root, "../../packages/mobile-core/src/link/harmony-link-engine.ts");
const linkOut = resolve(root, "entry/src/main/ets/core/pibot_link_bundle.js");

const i18nEntry = resolve(root, "scripts/i18n-entry.ts");
const i18nOut = resolve(root, "entry/src/main/ets/core/pibot_i18n_bundle.js");

const iconsEntry = resolve(root, "scripts/icons-entry.ts");
const iconsOut = resolve(root, "entry/src/main/ets/core/pibot_icons_bundle.js");

mkdirSync(dirname(jsvmOut), { recursive: true });
mkdirSync(dirname(linkOut), { recursive: true });
mkdirSync(dirname(i18nOut), { recursive: true });
mkdirSync(dirname(iconsOut), { recursive: true });

await Promise.all([
  build({
    entryPoints: [jsvmEntry],
    outfile: jsvmOut,
    bundle: true,
    format: "iife",
    platform: "neutral",
    target: ["es2022"],
    mainFields: ["module", "main"],
    conditions: ["import", "default"],
    sourcemap: false,
    minify: true,
    legalComments: "none",
  }),
  build({
    entryPoints: [linkEntry],
    outfile: linkOut,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    mainFields: ["module", "main"],
    conditions: ["import", "default"],
    sourcemap: false,
    minify: false,
    legalComments: "none",
  }),
  build({
    entryPoints: [i18nEntry],
    outfile: i18nOut,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    mainFields: ["module", "main"],
    conditions: ["import", "default"],
    sourcemap: false,
    minify: false,
    legalComments: "none",
  }),
  build({
    entryPoints: [iconsEntry],
    outfile: iconsOut,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2022"],
    mainFields: ["module", "main"],
    conditions: ["import", "default"],
    sourcemap: false,
    minify: false,
    legalComments: "none",
  }),
]);

console.log(`Bundled @pibot/mobile-core -> ${jsvmOut}`);
console.log(`Bundled @pibot/link ArkTS ESM bridge -> ${linkOut}`);
console.log(`Bundled shared mobile i18n catalog -> ${i18nOut}`);
console.log(`Bundled shared @pibot/ui icon paths -> ${iconsOut}`);
