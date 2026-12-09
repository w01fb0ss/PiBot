import type { BrainRedactor } from "@pibot/brain/kit";
import { pinnedScriptFile, scriptPinnedScope } from "@pibot/policy";
import {
  type Approval,
  credentialSiteLabel,
  type LocalizedText,
  type RoutineHardLimitItem,
  type RoutineNonRememberableReason,
  type RoutinePreauthInput,
} from "@pibot/protocol";

const clip = (value: string, redactor: BrainRedactor, max = 180) =>
  redactor
    .redact(value)
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .slice(0, max);

/** Plain-language zh + en summary of a single routine pre-authorization entry. */
export function describePreauthOperation(
  op: RoutinePreauthInput,
  redactor: BrainRedactor,
): LocalizedText {
  const { category, scope } = op;
  if (scope.kind === "folder") {
    const path = clip(scope.path, redactor);
    if (category === "list_dir") {
      return {
        zh: `列出文件夹目录：${path}`,
        en: `List directory: ${path}`,
      };
    }
    return {
      zh: `读取文件夹内的文件：${path}`,
      en: `Read files in folder: ${path}`,
    };
  }
  if (scope.kind === "workplace") {
    const root = clip(scope.root, redactor);
    return {
      zh: `在文件夹内写入文件：${root}`,
      en: `Write files in folder: ${root}`,
    };
  }
  if (scope.kind === "programs") {
    const root = clip(scope.root, redactor);
    if (scriptPinnedScope(scope.programs)) {
      const file = clip(pinnedScriptFile(scope.programs) ?? "script", redactor, 120);
      return {
        zh: `在 ${root} 运行已按内容校验的脚本：${file}`,
        en: `Run content-verified script ${file} in ${root}`,
      };
    }
    const names = scope.programs
      .filter((item) => !item.startsWith("script-file:"))
      .map((item) => clip(item, redactor, 60))
      .slice(0, 8);
    return {
      zh: `在 ${root} 运行命令：${names.join("、")}`,
      en: `Run commands in ${root}: ${names.join(", ")}`,
    };
  }
  if (scope.kind === "domain") {
    const domain = clip(scope.domain, redactor, 160);
    return {
      zh: `访问网站：${domain}`,
      en: `Access website: ${domain}`,
    };
  }
  if (scope.kind === "submit") {
    const domain = clip(scope.domain, redactor, 160);
    return {
      zh: `在网站提交表单：${domain}`,
      en: `Submit forms on: ${domain}`,
    };
  }
  if (scope.kind === "login") {
    const site = clip(credentialSiteLabel(scope.site), redactor, 160);
    return {
      zh: `使用已保存账号自动登录：${site}`,
      en: `Sign in automatically on: ${site}`,
    };
  }
  if (scope.kind === "paid_image") {
    const model = clip(`${scope.provider} / ${scope.model}`, redactor, 160);
    return {
      zh: `使用 ${model} 付费生成图片`,
      en: `Generate paid images with ${model}`,
    };
  }
  if (scope.kind === "apps") {
    const apps = scope.apps.map((app) => clip(app, redactor, 80)).slice(0, 10);
    return {
      zh: `操作指定应用：${apps.join("、")}`,
      en: `Operate app(s): ${apps.join(", ")}`,
    };
  }
  if (scope.kind === "connector") {
    const id = clip(scope.connectorId, redactor, 120);
    return {
      zh: `使用已连接应用：${id}`,
      en: `Use connected app: ${id}`,
    };
  }
  if (scope.kind === "send_target") {
    const target = clip(scope.target, redactor, 120);
    const tool = clip(scope.tool, redactor, 80);
    return {
      zh: `通过 ${tool} 向 ${target} 发送内容`,
      en: `Send via ${tool} to ${target}`,
    };
  }
  return {
    zh: `已预授权的操作（${category}）`,
    en: `Pre-authorized operation (${category})`,
  };
}

/** Hard limits that stay strictly enforced (never remembered and never auto-approved). */
export const ROUTINE_HARD_LIMITS: readonly RoutineHardLimitItem[] = Object.freeze([
  {
    code: "privilege_escalation",
    zh: "提权命令（如 sudo / su / doas 等）始终拦截，不能记住也不会自动批准。",
    en: "Privilege escalation (sudo / su / doas) is always blocked and can never be remembered or auto-approved.",
  },
  {
    code: "danger",
    zh: "危险命令和高风险操作始终需要确认，不能记住也不会自动批准。",
    en: "Dangerous commands and high-risk operations always require confirmation and are never remembered or auto-approved.",
  },
  {
    code: "pibot_self_data",
    zh: "读写或修改 Pi Bot 自身数据、密钥或其他 Bot 始终受保护，不会被自动批准。",
    en: "Accessing or modifying Pi Bot's own data, secrets, or other Bots stays protected and is never auto-approved.",
  },
  {
    code: "strict_sandbox",
    zh: "离开沙箱或违反严格沙箱边界的操作始终受限，不能记住也不会自动批准。",
    en: "Leaving the sandbox or violating strict sandbox boundaries stays enforced and is never remembered or auto-approved.",
  },
  {
    code: "unrestricted_computer",
    zh: "未按应用预授权的操作电脑（及截图坐标点击）照常询问；仅支持按具体应用预授权。",
    en: "Computer use outside pre-authorized apps (and coordinate clicks) continues to prompt; only specific apps can be pre-authorized.",
  },
  {
    code: "external_send_and_spend",
    zh: "需要确认的对外发送、付费生成和敏感设置改动仍需你本人确认。",
    en: "Confirmed outbound sends, paid generation, and sensitive setting changes still require your confirmation.",
  },
]);

const NON_REMEMBERABLE_TEXT: Record<RoutineNonRememberableReason, LocalizedText> = {
  privilege_escalation: {
    zh: "涉及管理员提权（如 sudo），不能记住。",
    en: "Privilege escalation (such as sudo) can never be remembered.",
  },
  danger: {
    zh: "属于危险或高风险操作，不能记住。",
    en: "Dangerous or high-risk operations can never be remembered.",
  },
  strict_sandbox: {
    zh: "需要离开沙箱或受严格沙箱边界限制，不能记住。",
    en: "Operations leaving the sandbox or blocked by strict sandbox rules can never be remembered.",
  },
  unrestricted_computer: {
    zh: "不限应用或截图坐标点击的操作电脑不能记住，仅支持按具体应用预授权。",
    en: "Unrestricted computer use or screenshot coordinate clicks cannot be remembered; only specific apps can be pre-authorized.",
  },
  must_ask: {
    zh: "这项操作每次都需要你本人确认，不能记住。",
    en: "This operation always requires explicit confirmation and cannot be remembered.",
  },
  workspace_unavailable: {
    zh: "工作文件夹不可用或为只读目录，不能记住。",
    en: "The working folder is unavailable or read-only, so this cannot be remembered.",
  },
  isolation_unavailable: {
    zh: "当前无法启用命令隔离，这类命令不能记住。",
    en: "Command isolation is unavailable, so this command cannot be remembered.",
  },
  policy_denied: {
    zh: "当前权限策略禁止这项操作。",
    en: "Current policy settings disallow this operation.",
  },
  unsupported_scope: {
    zh: "这项操作没有可收窄的固定范围，不能记住。",
    en: "This operation has no narrowable scope and cannot be remembered.",
  },
};

export function nonRememberableReasonText(reason: RoutineNonRememberableReason): LocalizedText {
  return NON_REMEMBERABLE_TEXT[reason];
}

export function buildAutoApproveConfirmation(
  platform: "darwin" | "win32" | "linux",
  isolation: Approval["isolation"],
) {
  const requiresWindowsWarning = platform === "win32" || isolation.reason === "windows_unisolated";
  return {
    requiresWindowsWarning,
    confirmation: {
      scope: {
        zh: "开启后，这个例行任务在沙箱内的常规文件读写、命令、公开网页和普通连接操作将直接执行，不再逐条弹审批卡。开启、关闭和每一次自动放行都会写入审计日志。",
        en: "While enabled, ordinary in-sandbox file, command, public website, and normal connection operations for this routine run without prompting. Enabling, disabling, and every auto-approved operation are written to the audit log.",
      },
      hardLimits: [...ROUTINE_HARD_LIMITS],
      windowsWarning: requiresWindowsWarning
        ? {
            zh: "Windows 特别警告：Windows 上目前没有命令沙箱隔离。开启自动批准后，这个任务的常规命令会直接在系统上运行而不再询问；提权命令、危险操作、工作文件夹外写入及 Pi Bot 自身数据保护仍会严格拦截。",
            en: "Windows warning: Windows does not have command sandboxing. While auto-approve is enabled, ordinary commands in this routine run directly on this computer without prompting; privilege escalation, dangerous operations, writes outside the workspace, and Pi Bot self-data protections stay strictly enforced.",
          }
        : null,
    },
  };
}
