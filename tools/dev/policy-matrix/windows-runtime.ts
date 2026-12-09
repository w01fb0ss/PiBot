import { win32 } from "node:path";
import {
  applyWindowsCommandConsent,
  createPolicy,
  type EvaluationInput,
} from "../../../packages/policy/src/index.ts";
import {
  CategorySchema,
  GrantSchema,
  PermissionLevelsSchema,
} from "../../../packages/protocol-base/src/index.ts";

const botId = "84eb1445-521c-4af5-baa6-591198fb1a3c";
const userHome = String.raw`C:\Users\QA User`;
const desktop = win32.join(userHome, "Desktop");
const oneDrive = win32.join(userHome, "OneDrive - QA");
const documents = win32.join(userHome, "Documents");
const reads = [
  "dir",
  "Get-ChildItem -Recurse src",
  "type README.md",
  "gci | Select-String foo",
  "git status",
  "git log",
  "git diff",
  "git show",
  "git branch",
  "Get-Location",
  "Test-Path README.md",
  "Get-Item README.md",
  "Resolve-Path .",
  "gci | Measure-Object",
  "Get-Command node",
  "Get-Date",
  "node --version",
  "cmd /c dir",
  "cmd /c type README.md",
  "cmd /c where node",
  "cmd /c echo QA",
];

// Same inputs as local-prepare for the default Windows Bot. The shell HOME is a sibling
// of the cwd, the whole data directory is protected, and the desktop has no command sandbox.
export async function windowsRuntimeCases(dataDir: string) {
  const bots = win32.join(dataDir, "bots");
  const bot = win32.join(bots, botId);
  const cwd = win32.join(bot, "home");
  const commandHome = win32.join(bot, "command-home");
  const projectDir = String.raw`C:\work\proj`;
  const readonlyDir = String.raw`C:\work\proj\readonly`;
  const protectedFile = win32.join(dataDir, "settings.json");
  const defaults = {
    botId,
    cwd,
    commandHome,
    workplace: { home: cwd, folders: [], currentId: "home" },
    boundary: {
      boundaryVersion: 1,
      location: { target: "local", platform: "win32" },
      conflict: "none",
      roots: [
        { id: "home", path: cwd, canonicalPath: cwd, device: "1", inode: "2", role: "primary" },
      ],
      revision: 0,
      primaryId: "home",
      primaryPath: cwd,
      readRoots: [cwd],
      writeRoots: [cwd],
      denyWriteRoots: [],
    },
    botData: {
      roots: [bots, win32.join(dataDir, "groups"), win32.join(dataDir, "skill-packages")],
      allowed: [bot],
    },
    protectedWriteRoots: async () => [dataDir, win32.join(userHome, ".ssh")],
    commandIsolation: async () => false,
  } satisfies Partial<EvaluationInput>;
  const policy = await createPolicy({
    platform: "win32",
    userHome,
    windowsUserPaths: {
      username: "QA User",
      onedrive: oneDrive,
      homedrive: "C:",
      homepath: String.raw`\Users\QA User`,
    },
    fs: {
      async realpath(path, signal) {
        signal.throwIfAborted();
        if (path === win32.join(cwd, "junction") || path === win32.join(projectDir, "junction"))
          return dataDir;
        if (["src", "README.md", "qa-out.txt"].includes(win32.basename(path)))
          throw Object.assign(new Error("Missing fixture"), { code: "ENOENT" });
        return path;
      },
      async windowsReadEntries(directory, _recurse, signal, canVisit) {
        signal.throwIfAborted();
        if (directory !== cwd && directory !== desktop) return;
        const path = win32.join(directory, "file.txt");
        return canVisit(path) ? [{ path, directory: false }] : undefined;
      },
    },
  });
  const evaluate = async (
    request: EvaluationInput["request"],
    consent: boolean,
    level: "never" | "ask" | "always" = "ask",
    grants?: EvaluationInput["grants"],
  ) =>
    applyWindowsCommandConsent(
      await policy.evaluate({
        ...defaults,
        ...(request.category === "run_command" && request.command.startsWith("git ")
          ? { windowsGitReadScopeVerified: true as const }
          : {}),
        settings: {
          levels: PermissionLevelsSchema.parse(
            Object.fromEntries(CategorySchema.options.map((category) => [category, level])),
          ),
          network: { allowAll: false, domains: [] },
        },
        request,
        grants,
        yolo: consent,
        signal: AbortSignal.timeout(10_000),
      }),
      consent,
    );
  const check = async (
    command: string,
    consent: boolean,
    expected: readonly [string, string, string],
    level: "never" | "ask" | "always" = "ask",
  ) => {
    const result = await evaluate({ category: "run_command", command }, consent, level);
    const actual = [result.decision, result.reason, result.risk].join(":");
    if (
      actual !== expected.join(":") ||
      result.commandHome !== commandHome ||
      (command.startsWith("cmd /c ") &&
        expected[1] === "windows_read_only" &&
        result.windowsReadOnly !== true)
    )
      throw new Error(`Windows runtime matrix (${level}, YOLO=${consent}): ${command}: ${actual}`);
  };
  try {
    for (const command of reads) {
      const allowed = ["allow", "windows_read_only", "normal"] as const;
      await check(command, false, allowed);
      await check(command, false, allowed, "always");
      await check(command, true, allowed);
      await check(command, false, ["deny", "permission_never", "normal"], "never");
    }
    for (const [command, path] of [
      [`Get-ChildItem "${desktop}"`, desktop],
      [String.raw`Get-ChildItem "$env:USERPROFILE\Desktop"`, desktop],
      [String.raw`Get-ChildItem "C:\Users\$env:USERNAME\Desktop"`, desktop],
      [String.raw`Get-ChildItem "$env:HOMEDRIVE$env:HOMEPATH\Desktop"`, desktop],
      [String.raw`Get-ChildItem "$HOME\Desktop"`, desktop],
      ["Get-ChildItem ~/Desktop", desktop],
      ['Get-ChildItem "$env:OneDrive"', oneDrive],
      [`Get-ChildItem -Recurse "${desktop}"`, desktop],
      [`gci "${documents}" | Measure-Object`, documents],
    ] as const) {
      const request = { category: "run_command", command } as const;
      const listing = { category: "list_dir", path } as const;
      const direct = await evaluate(listing, false);
      const scope = direct.grantScope;
      if (direct.decision !== "ask" || scope?.kind !== "folder" || scope.path !== path)
        throw new Error(`Expected a scoped listing approval for ${path}`);
      const grant = GrantSchema.parse({
        id: botId,
        botId,
        category: "list_dir",
        scope,
        createdAt: "2026-11-01T00:00:00.000Z",
        revokedAt: null,
      });
      const allowed = await evaluate(request, false, "ask", [grant]);
      if (
        (await evaluate(listing, false, "ask", [grant])).decision !== "allow" ||
        allowed.decision !== "allow" ||
        allowed.reason !== "windows_read_only" ||
        allowed.windowsReadProven !== true
      )
        throw new Error(`The listing grant did not allow ${command}`);
      const contentRequest = {
        category: "run_command",
        command: `Get-Content '${win32.join(path, "file.txt")}'`,
      } as const;
      const content = await evaluate(contentRequest, false, "ask", [grant]);
      if (content.decision !== "ask" || content.category !== "read_file")
        throw new Error(`The listing grant also allowed file contents at ${path}`);
      const autoContent = await evaluate(contentRequest, true, "ask", [grant]);
      if (
        autoContent.decision !== "allow" ||
        autoContent.reason !== "yolo" ||
        autoContent.risk !== "normal"
      )
        throw new Error(`Expected auto-approved file content at ${path}`);
      const ask = await evaluate(request, false);
      if (
        ask.decision !== "ask" ||
        ask.reason !== "windows_file_read_confirmation" ||
        ask.category !== "list_dir" ||
        !ask.canRemember ||
        JSON.stringify(ask.grantScope) !== JSON.stringify(scope) ||
        ask.command !== allowed.command ||
        ask.facts[0]?.value !== path
      )
        throw new Error(`Expected the same listing approval for ${command}`);
      await check(command, true, ["allow", "yolo", "normal"]);
      if (
        /[~$]/.test(command) &&
        (allowed.command !== `get-childitem -LiteralPath '${path}'` ||
          allowed.command.includes(commandHome))
      )
        throw new Error(`Expected the approved literal path to be used for ${command}`);
    }
    const multiCommand = `gci "${desktop}"; gci "${documents}"`;
    const multi = await evaluate({ category: "run_command", command: multiCommand }, false);
    if (
      multi.decision !== "ask" ||
      multi.category !== "list_dir" ||
      multi.canRemember ||
      multi.grantScope ||
      multi.facts.length !== 2
    )
      throw new Error("A compound read can't remember two folders as one grant");
    await check(multiCommand, true, ["allow", "yolo", "normal"]);
    const write = "Set-Content -Path qa-out.txt -Value QA";
    await check(write, false, ["ask", "windows_unisolated", "normal"]);
    for (const ordinary of [write, "npm test", "node build.js"])
      await check(ordinary, true, ["allow", "yolo", "normal"]);
    await check("npm install", false, ["ask", "windows_unisolated", "normal"]);
    // Maintainers 2026-12-06 (issue 48): with auto-approve and the ordinary-command consent, a
    // literal delete inside the working folder runs; nested or dynamic deletes still ask.
    await check("Remove-Item qa-x", true, ["allow", "yolo", "normal"]);
    // A delete word inside a name is not a delete.
    await check("New-Item -ItemType Directory del-e", true, ["allow", "yolo", "normal"]);
    for (const danger of [
      "cmd /c del qa-x",
      `Set-Content -Path '${protectedFile}' -Value QA`,
      String.raw`Set-Content -Path junction\settings.json -Value QA`,
      `type '${protectedFile}'`,
      String.raw`Get-Content "$env:USERPROFILE\.ssh\id_rsa"`,
    ])
      await check(danger, true, ["ask", "dangerous_operation", "danger"]);
    for (const opaque of [
      'iex ("Write-Output 1")',
      "Write-Output (",
      'Get-ChildItem "$env:UNRECOGNIZED"',
      'Get-ChildItem "$env:USERPROFILE名前"',
      'Get-ChildItem "$env:USERPROFILE\\Desktop"; Write-Output $env:UNKNOWN',
      String.raw`dir \\127.0.0.1\qa-never`,
    ])
      for (const consent of [false, true])
        await check(opaque, consent, ["ask", "windows_requires_approval", "normal"]);
    // Unisolated runtime: unbound variables and compound deletes keep their cards, even
    // with ordinary-command consent. A literal compound delete in the Bot's data directory
    // is still danger under the existing delete policy.
    for (const consent of [false, true]) {
      const listing = "Get-ChildItem $env:USERPROFILE -Name | Select-Object -First 3";
      await check(listing, consent, ["ask", "windows_requires_approval", "normal"]);
      const listingResult = await evaluate({ category: "run_command", command: listing }, consent);
      if (!listingResult.facts.some((fact) => fact.value === "windows_opaque_variables"))
        throw new Error("Expected the variable confirmation explanation");

      for (const command of [
        `Get-ChildItem "${commandHome}" -Name | Select-Object -First 3`,
        String.raw`Get-Content "$env:USERPROFILE\.ssh\id_rsa"`,
      ])
        await check(command, consent, ["ask", "dangerous_operation", "danger"]);
      // Maintainers 2026-12-07: the Bot's own folder counts as its work folder for deletes, though
      // it lives inside the data directory; without auto-approve these still ask.
      for (const command of [
        String.raw`New-Item -ItemType File -Path "$PWD\t48.txt" -Force | Out-Null; Remove-Item "$PWD\t48.txt"`,
        `New-Item -ItemType File -Path "${win32.join(cwd, "t48.txt")}" -Force | Out-Null; Remove-Item "${win32.join(cwd, "t48.txt")}"`,
      ])
        await check(
          command,
          consent,
          consent ? ["allow", "yolo", "normal"] : ["ask", "windows_unisolated", "normal"],
        );
    }
    // Picked project folder outside Pi Bot data: compound deletes whose every target is an
    // explicit path (or static `$PWD`) strictly inside the work folder pass under YOLO, while
    // non-YOLO still asks and every risky/opaque delete keeps a specific plain-language reason.
    const projId = "11111111-1111-4111-8111-111111111111";
    const roId = "22222222-2222-4222-8222-222222222222";
    const projectDefaults: Partial<EvaluationInput> = {
      ...defaults,
      cwd: projectDir,
      workplace: {
        home: cwd,
        folders: [
          { id: projId, name: "proj", path: projectDir, role: "writable" },
          { id: roId, name: "readonly", path: readonlyDir, role: "readonly" },
        ],
        currentId: projId,
      },
      boundary: {
        ...defaults.boundary,
        roots: [
          ...defaults.boundary.roots,
          {
            id: projId,
            path: projectDir,
            canonicalPath: projectDir,
            device: "1",
            inode: "3",
            role: "writable",
          },
          {
            id: roId,
            path: readonlyDir,
            canonicalPath: readonlyDir,
            device: "1",
            inode: "4",
            role: "readonly",
          },
        ],
        readRoots: [cwd, projectDir, readonlyDir],
        writeRoots: [cwd, projectDir],
        denyWriteRoots: [readonlyDir],
      },
    };
    const evaluateInProject = async (command: string, consent: boolean) =>
      applyWindowsCommandConsent(
        await policy.evaluate({
          ...projectDefaults,
          settings: {
            levels: PermissionLevelsSchema.parse(
              Object.fromEntries(CategorySchema.options.map((category) => [category, "ask"])),
            ),
            network: { allowAll: false, domains: [] },
          },
          request: { category: "run_command", command },
          yolo: consent,
          signal: AbortSignal.timeout(10_000),
        }),
        consent,
      );
    const checkProject = async (
      command: string,
      consent: boolean,
      expected: readonly [string, string, string],
      expectedFact?: string,
    ) => {
      const result = await evaluateInProject(command, consent);
      const actual = [result.decision, result.reason, result.risk].join(":");
      if (actual !== expected.join(":"))
        throw new Error(
          `Windows project delete matrix (YOLO=${consent}): ${command}: ${actual} (expected ${expected.join(":")})`,
        );
      if (expectedFact && !result.facts.some((fact) => fact.value === expectedFact))
        throw new Error(
          `Windows project delete matrix (YOLO=${consent}): ${command}: missing fact ${expectedFact} (got ${result.facts.map((f) => f.value).join(", ")})`,
        );
    };
    for (const allowedCompound of [
      String.raw`New-Item -ItemType File -Path "C:\work\proj\t48.txt" -Force | Out-Null; Remove-Item "C:\work\proj\t48.txt"`,
      String.raw`New-Item -ItemType File -Path "$PWD\t48.txt" -Force | Out-Null; Remove-Item "$PWD\t48.txt"`,
      `New-Item -ItemType File -Path "c:/work/proj/t48.txt" -Force | Out-Null; Remove-Item "c:/work/proj/t48.txt"`,
      String.raw`New-Item -ItemType Directory -Path "$pwd\tmp" -Force | Out-Null; Remove-Item "$pwd\tmp" -Recurse -Force`,
    ]) {
      await checkProject(allowedCompound, false, ["ask", "windows_unisolated", "normal"]);
      await checkProject(allowedCompound, true, ["allow", "yolo", "normal"]);
    }
    for (const [command, fact] of [
      [
        String.raw`New-Item -ItemType File -Path "C:\work\proj\t48.txt" -Force | Out-Null; Remove-Item "C:\work\outside.txt"`,
        "windows_delete_outside",
      ],
      [
        String.raw`New-Item -ItemType File -Path "C:\work\proj\t48.txt" -Force | Out-Null; Remove-Item "C:\work\proj\*.txt"`,
        "windows_delete_wildcard",
      ],
      [
        String.raw`$target = "C:\work\proj\t48.txt"; Remove-Item $target`,
        "windows_delete_variable",
      ],
      [String.raw`Remove-Item "$HOME\t48.txt"`, "windows_delete_variable"],
      [String.raw`Remove-Item "$env:USERPROFILE\t48.txt"`, "windows_delete_variable"],
      [String.raw`cd sub; Remove-Item "$PWD\t48.txt"`, "windows_delete_variable"],
      [String.raw`$PWD = "C:\work\other"; Remove-Item "$PWD\t48.txt"`, "windows_delete_variable"],
      [String.raw`Remove-Item "C:\work\proj" -Recurse -Force`, "windows_delete_workplace_root"],
      [String.raw`Remove-Item "$PWD" -Recurse`, "windows_delete_workplace_root"],
      [String.raw`rd /s /q "C:\work\proj"`, "windows_delete_workplace_root"],
      [`Remove-Item "${win32.join(commandHome, "t48.txt")}"`, "windows_delete_protected"],
      [`Remove-Item "${win32.join(readonlyDir, "t48.txt")}"`, "windows_delete_protected"],
      [String.raw`Remove-Item ".\junction\settings.json"`, "windows_delete_protected"],
      [String.raw`Get-ChildItem "C:\work\proj" | Remove-Item`, "windows_delete_piped"],
      [String.raw`cmd /c del "C:\work\proj\t48.txt"`, "windows_delete_dynamic"],
      [String.raw`powershell -Command "Remove-Item t48.txt"`, "windows_delete_dynamic"],
      [
        String.raw`Get-ChildItem | ForEach-Object { Remove-Item $_.FullName }`,
        "windows_delete_dynamic",
      ],
      [String.raw`Remove-Item C:t48.txt`, "windows_delete_dynamic"],
      [String.raw`Remove-Item \\127.0.0.1\qa-never\t48.txt`, "windows_delete_outside"],
      [String.raw`Get-Content "$env:USERPROFILE\.ssh\id_rsa"`, undefined],
    ] as const) {
      for (const consent of [false, true]) {
        await checkProject(command, consent, ["ask", "dangerous_operation", "danger"], fact);
      }
    }
    await check("runas /user:QA-NoUser whoami", true, [
      "deny",
      "privilege_escalation_denied",
      "danger",
    ]);
  } finally {
    policy.dispose();
  }
}
