import { describe, expect, it } from "vitest";
import { looksLikeMissingProgram, missingProgramFromOutput } from "./missing-program.ts";

describe("looksLikeMissingProgram", () => {
  it("recognizes exit codes and Windows/Unix shell diagnostics", () => {
    expect(looksLikeMissingProgram("", 127, "linux")).toBe(true);
    expect(looksLikeMissingProgram("", 9009, "win32")).toBe(true);
    expect(looksLikeMissingProgram("", 9009, "linux")).toBe(false);
    expect(
      looksLikeMissingProgram(
        "CategoryInfo: ObjectNotFound: (jq:String) [], CommandNotFoundException",
        1,
        "win32",
      ),
    ).toBe(true);
    expect(looksLikeMissingProgram("无法将“jq”项识别为 cmdlet", 1, "win32")).toBe(true);
    expect(looksLikeMissingProgram("'jq' 不是内部或外部命令，也不是可运行的程序", 1, "win32")).toBe(
      true,
    );
    expect(looksLikeMissingProgram("/bin/sh: 1: jq: not found", 1, "linux")).toBe(true);
    expect(looksLikeMissingProgram("sh: jq: not found", 1, "linux")).toBe(true);
    expect(looksLikeMissingProgram("./deploy.sh: 14: helm: not found", 1, "linux")).toBe(true);
  });

  it("does not misclassify generic non-shell not-found messages", () => {
    expect(looksLikeMissingProgram("ssh: myhost: not found", 1, "linux")).toBe(false);
    expect(looksLikeMissingProgram("curl: 404: endpoint: not found", 1, "linux")).toBe(false);
    expect(looksLikeMissingProgram("sh: 1: not found", 1, "linux")).toBe(false);
    expect(looksLikeMissingProgram("./deploy.sh: 14: key: not found in table", 1, "linux")).toBe(
      false,
    );
  });
});

describe("missingProgramFromOutput", () => {
  it("extracts Windows PowerShell paths containing parentheses such as Program Files (x86)", () => {
    const out = [
      String.raw`无法将“C:\Program Files (x86)\GnuWin32\bin\jq.exe”项识别为 cmdlet、函数、脚本文件或可运行程序的名称。`,
      String.raw`CategoryInfo: ObjectNotFound: (C:\Program Files (x86)\GnuWin32\bin\jq.exe:String) [], CommandNotFoundException`,
      "FullyQualifiedErrorId: CommandNotFoundException",
    ].join("\n");
    expect(missingProgramFromOutput(out)).toBe("jq");

    const categoryOnly = String.raw`CategoryInfo: ObjectNotFound: (C:\Program Files (x86)\GnuWin32\bin\rg.exe:String) [], CommandNotFoundException`;
    expect(missingProgramFromOutput(categoryOnly)).toBe("rg");
  });

  it("strips surrounding quotes around cmd.exe, PowerShell, bash, and zsh program paths", () => {
    expect(
      missingProgramFromOutput(
        String.raw`'"C:\Program Files\ffmpeg\bin\ffmpeg.exe"' is not recognized as an internal or external command,`,
      ),
    ).toBe("ffmpeg");
    expect(
      missingProgramFromOutput(
        String.raw`  '"C:\Program Files\ffmpeg\bin\ffmpeg.exe"' 不是内部或外部命令，也不是可运行的程序`,
      ),
    ).toBe("ffmpeg");
    expect(
      missingProgramFromOutput(
        String.raw`CategoryInfo: ObjectNotFound: ("C:\Tools\gh.CMD":String) [], CommandNotFoundException`,
      ),
    ).toBe("gh");
    expect(missingProgramFromOutput('bash: line 1: "/opt/my tools/jq": command not found')).toBe(
      "jq",
    );
    expect(missingProgramFromOutput("zsh:1: command not found: 'yt-dlp'")).toBe("yt-dlp");
  });

  it("extracts missing programs from bash, zsh, and POSIX sh / dash output", () => {
    expect(missingProgramFromOutput("/bin/bash: jq: command not found")).toBe("jq");
    expect(missingProgramFromOutput("/bin/bash: -c: line 1: ffmpeg: command not found")).toBe(
      "ffmpeg",
    );
    expect(missingProgramFromOutput("zsh: command not found: gh")).toBe("gh");
    expect(missingProgramFromOutput("/bin/sh: 1: jq: not found")).toBe("jq");
    expect(missingProgramFromOutput("/usr/bin/dash: 2: /usr/local/bin/rg: not found")).toBe("rg");
    expect(missingProgramFromOutput("/bin/ksh: gh: not found")).toBe("gh");
    expect(missingProgramFromOutput("sh: ffmpeg: not found")).toBe("ffmpeg");
    expect(missingProgramFromOutput("./run.sh: 7: helm: not found")).toBe("helm");
  });

  it("skips non-identifier matches and falls through to later valid lines", () => {
    const out = [
      "bash: line 1: 123bad: command not found",
      "bash: line 2: jq: command not found",
    ].join("\n");
    expect(missingProgramFromOutput(out)).toBe("jq");
    expect(missingProgramFromOutput("ssh: myhost: not found")).toBeUndefined();
    expect(missingProgramFromOutput("sh: 1: not found")).toBeUndefined();
    expect(missingProgramFromOutput("./deploy.sh: 14: key: not found in table")).toBeUndefined();
  });
});
