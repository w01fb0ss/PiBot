import { workplacePrompts } from "./prompts/workplace.ts";
/** Quoted paths remain runtime data even when folder names contain newlines or markup. */
export function workplacePrompt(
  language: "zh" | "en",
  primaryPath: string,
  cwd: string,
  writeRoots: readonly string[] = [primaryPath],
  /** Local work only: a runner's folders are not the person's own. */
  userFolders?: { home: string; desktop: string; documents: string; downloads: string },
) {
  const paths = JSON.stringify({
    primaryPath,
    cwd,
    writeRoots,
    ...(userFolders ? { userFolders } : {}),
  });
  return language === "zh"
    ? workplacePrompts.workplacePrompt.zh({ paths })
    : workplacePrompts.workplacePrompt.en({ paths });
}
