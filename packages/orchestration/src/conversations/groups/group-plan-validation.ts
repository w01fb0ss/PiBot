import { flattenInputIssues, inputIssueFacts } from "@pibot/brain/orchestration-kit";
import {
  type Bot,
  GROUP_PLAN_MAX_CHARS,
  type GroupPlan,
  GroupPlanSchema,
} from "@pibot/protocol-base";
import type { z } from "zod";
import { planFieldHint } from "./group-plan-error-hints.ts";
import { repairGroupPlan } from "./group-plan-repairs.ts";
import { verdictOwnerIssues } from "./group-plan-verdict-owner.ts";
import { groupWorkflowBriefPrompts } from "./prompts/group-workflow-brief.ts";

export interface PlanIssue {
  code: string;
  path: (string | number)[];
  /** Schema type, bounds, a legal example of this very field, never the received value. */
  expected?: string;
  /** One sentence saying what to change, so a coordinator does not retry the same shape. */
  message?: string;
  kind?: string;
}

/**
 * Deterministic repairs run first (see `group-plan-repairs.ts`), then the schema decides.
 * A remaining schema error is reported alone, with words and one example: the model used to get a
 * list of "expected: custom" and gave up after three submissions.
 */
export function validateGroupPlan(
  value: unknown,
  members: readonly Bot[],
  /** Whether an agent member can take a step here; absent (re-checks) means it can. */
  agentReady?: (botId: string) => "ok" | "unconfirmed" | "unavailable",
  implementationAuthorBotId?: string | readonly string[],
):
  | {
      ok: true;
      plan: GroupPlan;
      owners: { stepId: string; botId: string }[];
      corrections: string[];
      droppedDependencies: number;
    }
  | { ok: false; issues: PlanIssue[] } {
  const repaired = repairGroupPlan(value);
  repairOwners(repaired.value, members, repaired.notes);
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(repaired.value);
  } catch {
    /* Non-JSON values fail closed below. */
  }
  if (!serialized || serialized.length > GROUP_PLAN_MAX_CHARS)
    return { ok: false, issues: [{ code: "plan_size_invalid", path: [] }] };
  const parsed = GroupPlanSchema.safeParse(repaired.value);
  if (!parsed.success) {
    const [first] = flattenInputIssues(parsed.error.issues);
    return {
      ok: false,
      issues: first
        ? [describeIssue(first, repaired.value)]
        : [{ code: "plan_schema_invalid", path: [] }],
    };
  }
  const issues: PlanIssue[] = [];
  const owners: { stepId: string; botId: string }[] = [];
  parsed.data.steps.forEach((step, index) => {
    const owner = step.owner;
    const candidates = members.filter(
      (bot) =>
        !bot.archivedAt &&
        ("botId" in owner ? bot.id === owner.botId : bot.role?.id === owner.role),
    );
    const bot = candidates.length === 1 ? candidates[0] : undefined;
    // Strict tool schemas make every field required on some providers, so models fill `images`
    // on every step with placeholders (acceptance 2026-12-03: six submissions refused on
    // `"prompts": ["unused"]`). Off an image member's step it means nothing; drop it.
    if (bot && bot.category !== "image" && step.images)
      delete (step as { images?: unknown }).images;
    if (!bot)
      issues.push({
        code: candidates.length > 1 ? "plan_owner_ambiguous" : "plan_owner_unavailable",
        path: ["steps", index, "owner"],
        expected: '{"botId": "<本群成员 id>"}',
        message:
          candidates.length > 1
            ? `第 ${index + 1} 步的 owner 对应多个成员：改成 {"botId":"<成员 id>"} / ${`step ${index + 1}`} owner matches several members: use {"botId":"<member id>"}`
            : `第 ${index + 1} 步的 owner 不是本群成员：从这些成员里选一个 / ${`step ${index + 1}`} owner is not a member of this group: pick one of these: ${memberList(members)}`,
      });
    else if (bot.category === "image") {
      const issue = imageStepIssue(parsed.data, index);
      if (issue) issues.push(issue);
      else owners.push({ stepId: step.id, botId: bot.id });
    } else if (bot.kind === "agent" && agentReady && agentReady(bot.id) !== "ok")
      // An agent Bot takes plan steps through its own ACP session (maintainers 2026-11-14), but
      // not one that cannot start here (Windows before the user confirmed it, no isolation).
      issues.push({
        code: "plan_agent_member_step",
        path: ["steps", index, "owner"],
        expected: '{"botId": "<本群可用成员 id>"}',
        message: `第 ${index + 1} 步的负责人是现在不能运行的外部 Agent（Windows 上需要用户先确认，或这台电脑不能隔离运行它）：交给其他成员 / ${`step ${index + 1}`} owner is an external agent that cannot run here yet (on Windows the user must confirm it first, or it cannot be isolated on this computer): give it to another member`,
      });
    else if (bot.kind === "agent" && "method" in step && step.method)
      // Pi Bot skill workflows run inside Pi Bot's model loop, which an external agent does not use.
      issues.push({
        code: "plan_agent_member_method",
        path: ["steps", index, "method"],
        expected: "no method for an external agent's step",
        message: `第 ${index + 1} 步交给外部 Agent 时不能指定方法（Pi Bot 技能工作流只在 Pi Bot 的模型里运行）：去掉 method / ${`step ${index + 1}`} is owned by an external agent, which cannot run a Pi Bot skill method: drop the method`,
      });
    else owners.push({ stepId: step.id, botId: bot.id });
  });
  if (!issues.length)
    issues.push(...verdictOwnerIssues(parsed.data, members, owners, implementationAuthorBotId));
  // Shape: one issue only, with an example, so the coordinator corrects instead of guessing.
  return issues.length
    ? { ok: false, issues: issues.slice(0, 1) }
    : {
        ok: true,
        plan: parsed.data,
        owners,
        corrections: repaired.notes,
        droppedDependencies: repaired.droppedDependencies,
      };
}

const IMAGE_FILE = /\.(?:png|jpe?g|webp)$/i;

/**
 * An image member owns a step only as "these prompts → these files": it bills per picture and
 * cannot read, write or check anything else, so the program saves each picture at its
 * deliverable path and the ordinary `exists` checks judge the step (owner 2026-12-03: the plan
 * should read 文案 → 小图 → 小影 instead of asking the image member outside the plan).
 */
function imageStepIssue(plan: GroupPlan, index: number): PlanIssue | undefined {
  const step = plan.steps[index] as GroupPlan["steps"][number];
  const at = (field: string, code: string, expected: string, zh: string, en: string) => ({
    code,
    path: ["steps", index, field],
    expected,
    message: `第 ${index + 1} 步（图像成员）${zh} / step ${index + 1} (image member) ${en}`,
  });
  if (step.method)
    return at(
      "method",
      "plan_image_step_method",
      "no method",
      "不能指定 method",
      "takes no method",
    );
  if (!step.images)
    return at(
      "images",
      "plan_image_step_images",
      '"images": {"ratio": "16:9", "prompts": ["…", "…"]}',
      "需要 images：ratio/size 可选，prompts 每张图一条（或从前一步的 .json 交付读取）",
      "needs images: optional ratio/size, one prompt per picture in prompts (or read from a dependency's .json deliverable)",
    );
  if (step.deliverables.some((item) => !IMAGE_FILE.test(item.path) || item.sections?.length))
    return at(
      "deliverables",
      "plan_image_step_deliverable",
      '{"id": "frame1", "path": "首帧-1.png", "kind": "any"}',
      "的交付只能是图片文件（.png/.jpg/.webp），每条提示词对应一张",
      "delivers only image files (.png/.jpg/.webp), one per prompt",
    );
  if (step.acceptance.some((item) => item.check !== "exists"))
    return at(
      "acceptance",
      "plan_image_step_acceptance",
      '{"id": "a1", "check": "exists", "deliverable": "frame1"}',
      "的检查只能是 exists（图片无法自查内容）",
      "can only use exists checks (it cannot review its pictures)",
    );
  const [input] = step.inputs;
  const source =
    step.inputs.length === 1 && input
      ? plan.steps
          .find((item) => item.id === input.stepId)
          ?.deliverables.find((item) => item.id === input.deliverableId)
      : undefined;
  const fromFile = !!source && /\.json$/i.test(source.path);
  // The upstream .json wins: models forced to fill `prompts` write a placeholder such as
  // "read the upstream JSON" there, which must never become a paid picture.
  if (fromFile) {
    delete step.images.prompts;
    return undefined;
  }
  const prompts = step.images.prompts;
  if (prompts)
    return prompts.length === step.deliverables.length
      ? undefined
      : at(
          "images",
          "plan_image_step_prompt_count",
          "prompts.length === deliverables.length",
          "的 prompts 数量要和图片交付数量一致",
          "needs exactly one prompt per image deliverable",
        );
  return at(
    "inputs",
    "plan_image_step_prompts_source",
    '"inputs": [{"stepId": "prompts", "deliverableId": "imagePrompts"}] → 首帧提示词.json (["…", "…"])',
    "没有写 prompts 时，inputs 只能有一项，指向前一步交付的 .json 文件（内容是提示词字符串数组）",
    "without prompts needs exactly one input: a dependency's .json deliverable holding an array of prompt strings",
  );
}

function describeIssue(issue: z.core.$ZodIssue, input: unknown): PlanIssue {
  const hint = planFieldHint(issue, input);
  return {
    code:
      issue.code === "custom" && /^plan_[a-z_]+$/.test(issue.message)
        ? issue.message
        : "plan_schema_invalid",
    ...inputIssueFacts(issue),
    ...(hint ? { message: hint.message, expected: hint.example } : {}),
  };
}

/** Appended after the existing fixed text so its cacheable prefix stays byte-identical. */
export const GROUP_SHARED_WORK_INSTRUCTION =
  "所有多成员群的成果工作都按专长分工，不由统筹全做；上文可直接做只指只读查询和简单对话。交付后自动推进，由非作者核对来源、数字、准确性、完整性并给结论；不通过交原作者修复和同人复验。 / For artifact work in every multi-member group, distribute work by expertise rather than doing it all as coordinator. Direct work above means read-only queries and simple conversation. Advance automatically, require a non-author verdict checking sources, numbers, accuracy and completeness, and return failures to the author and the same verifier. 重规划只需交新增或未完成步骤，程序从存档保留已完成/跳过步骤，可引用其 id。 / Replans need only new or unfinished steps; the program retains archived completed/skipped steps, whose ids remain valid dependencies.";

// Keep the appended rule identical across full and compact planning profiles.
const GROUP_SCREENSHOT_INSTRUCTION =
  "电脑操作截图是本轮凭证，不是文件；用 Markdown 说明作交付，exists 验收的 text 以「截图凭证：」开头。 / Computer-use screenshots are recorded evidence, not files. Deliver a Markdown description with an exists criterion whose text starts 'Screenshot evidence:'.";

/** Built-in methods are references only; normal skill and tool permissions still apply. */
// Detailed scenario guidance belongs in skills: the fixed profile has a small byte budget.
export const GROUP_PLAN_COMPACT_INSTRUCTION =
  "If the user asks to review/confirm first, or you promise to wait, set requiresConfirmation:true; never execute before their Start. Use lightweight assign_task as the default for group work: dispatch only steps with the inputs they need, and let independent work run in parallel. Use group_plan for strict development workflows or when the user wants an explicit plan, with current owners, direct dependencies, outputs and program checks. method imports the owner's deliverables/checks; paths are relative to the step output folder. Program validation reports independent format attempts remaining (six initially); accepted plans allow two rewrites. At a limit wait for the user's program card: extend permits planning only; only solo permits coordinator execution. pending waits for Start/Modify; started means registered, never completed. Only the engine dispatches an admitted plan, never bypass via assign_task/ask_bot. Coordinator tool work does not complete plan steps. Replan with new or unfinished steps only; the program keeps passed steps, so do not resubmit them. Relaxed checks need explicit user confirmation, never YOLO. Declared human checks are confirmed together by the user at plan end, never by the coordinator. All permissions and original budgets remain. / 多人协作默认逐步用 assign_task 派活，输入到齐才派后续，独立步骤可并行。严格研发流程或用户要求计划时用 group_plan；上限等用户卡片，延长只能重提计划，自行完成须明确选择；程序派活，重规划只交新的或未完成的步骤（已完成的由程序保留）；人工项在末尾统一由用户核对，不越权或重置预算。" +
  "\n" +
  GROUP_SHARED_WORK_INSTRUCTION +
  "\n" +
  GROUP_SCREENSHOT_INSTRUCTION;
/**
 * Only groups that have an image member get this line, so other groups' planning instructions
 * stay unchanged. The rules match `imageStepIssue`.
 */
export const GROUP_IMAGE_ON_DEMAND_INSTRUCTION =
  "When a plan needs pictures, give the image member its own step: images:{ratio?,size?,prompts?}, deliverables = one image file (.png) per prompt, exists checks only, no method; the program saves each picture at its path and later steps take them through inputs. Prompts are inline, or written by an earlier step as a .json array of strings that is the image step's only input (e.g. the writer delivers 分镜提示词.md plus 首帧提示词.json). Outside a plan use ask_bot with imageGeneration. When the person asks for one film of a total length (e.g. 8 seconds) made of several clips, the video step also delivers the joined film (e.g. 成片-8秒.mp4) besides each clip: the member saves each clip with generate_video path set to its deliverable, waits until every clip file exists (video jobs finish minutes later; check with run_command, sleeping between checks, up to 15 minutes), then joins them in shot order with ffmpeg through run_command (concat, stream copy) and checks the joined length; if ffmpeg is missing it says so in its reply. / 计划需要图片时，给图像成员单独一步：images:{ratio?,size?,prompts?}，交付是每条提示词一张图片文件（.png），只用 exists 检查，不写 method；程序把图存到交付路径，后续步骤用 inputs 取图。提示词写在 prompts 里，或由前一步交付一个字符串数组 .json 作为这一步唯一的 input（例如文案交付 分镜提示词.md 和 首帧提示词.json）。计划外用 ask_bot 加 imageGeneration。用户要的是一条总时长的成片（如 8 秒）而拆成多段生成时，视频这一步除了每段，还要交付合成后的成片（如 成片-8秒.mp4）：成员用 generate_video 的 path 把每段存到交付路径，等每段文件都出现（视频要几分钟才完成；用 run_command 间隔休眠检查，最多 15 分钟），再按镜头顺序用 ffmpeg 拼接（concat，不重新编码）并核对成片时长；电脑上没有 ffmpeg 就在回复里说明。";
export const GROUP_IMAGE_ON_DEMAND_COMPACT =
  "图片由图像成员的计划步骤生成（images + 图片交付）；多段视频要成片时，视频这一步再交付拼接后的成片。 / Pictures come from an image member's plan step (images + image deliverables); when several clips make one film, the video step also delivers the joined film.";
/** One member's usable method keys, named the way the group prompt already names it. */
export interface GroupPlanMethodOwner {
  /** Bot name, the fallback label when the Bot was not created from a built-in role. */
  name: string;
  /** Role mark; the program validates a method against this owner, so it leads the label. */
  roleId?: string;
  keys: readonly string[];
}

/**
 * The hint lists the keys the group's members have right now, not every key their roles
 * might ship. A removed member, a group-local skill store or a disabled skill therefore never leaves
 * the prompt naming a method nobody can run; the program still validates each key against its owner.
 */
export function groupPlanInstruction(
  owners: readonly GroupPlanMethodOwner[],
  language?: "zh" | "en",
): string {
  const listed = owners.map((owner) => {
    const label = owner.roleId ?? owner.name;
    return `${owner.keys.join(", ")} (${label})`;
  });
  return [
    "By default use assign_task to dispatch one ready step at a time, in parallel when independent. Advance using the program's hand-back facts. Use group_plan for strict development pipelines with formal dependencies and acceptance checks, or when the user requests a plan. Work you can finish alone needs no plan. Do not implement plan steps outside their assigned runs; actual coordinator tool work is recorded separately and does not complete the plan. It takes {plan:{name,estimatedCostUsd,requiresConfirmation?,steps:[{id,title,owner:{botId}|{role},task,method?,dependsOn,inputs:[{stepId,deliverableId}],deliverables:[{id,path,kind,sections?}],acceptance:[{id,check,deliverable?,text?}],maxFixRounds,images?}]}}; images only on an image member's step.",
    "Use at most 20 steps, current member UUIDs or uniquely mapped role ids, no cycles. inputs reference direct dependencies' deliverables. Every output needs a program check: exists, sections, citations, minCitations (only it has min:1..200), sectionsSourced, tableColumns (only it has columns:1..20 names), hasChart, fileNaming (any kind), gbt7714 (md/docx only), verdict (md only; standalone Verdict: PASS/FAIL); manual is supplementary. sectionsSourced requires sections and md/docx; minCitations requires md/docx; tableColumns requires md/xlsx; hasChart requires md/docx/xlsx. Cite only fetched URLs, input files or passed upstream outputs from this run. Estimate cost honestly; estimates do not raise budgets.",
    `Built-in method keys: ${listed.length ? listed.join(", ") : "none"}. Use keys without role prefixes / 方法键不带角色前缀. The user never picks one; you choose. Set method to the owner's method key (or own skill name) and the program adds its deliverables and acceptance to the step (deliverables/acceptance may then be omitted; initial plans only tighten same ids: extra sections, higher min, more columns; on plan_output_collision give that deliverable id a distinct path). Read installed skills through normal authorized paths; methods grant no permissions. For PDF batches list sources first, assign <=20 papers per step, split larger collections and retain partial-read coverage in each card.`,
    "When the program requests replanning, keep every passed step exactly unchanged, including its id, owner, dependencies and deliverables. Never replay completed side effects. Revise unfinished steps only, then submit group_plan again. On replanning you may remove a method or explicitly relax checks, but the program lists the changes and requires the user to choose Start anyway; YOLO and automatic starts cannot confirm them. Complex replacements also need a new confirmation. The whole run permits at most two replans and retains its original limits.",
    "On validation errors correct only from the fixed issue codes/paths and use the independent format-correction allowance reported by the program. At the limit, explain the block and wait for the user card; never execute the work yourself. pending means wait for the user's Start / Modify card. started means registered, not completed. Do not call assign_task to bypass pending/rejected plans. If the engine is unavailable, explain the block and stop.",
    "群里默认按依赖逐步用 assign_task 派活，能独立推进的可并行。严格研发流水线或用户明确要求计划时才用 group_plan；步骤可用 method 引用负责人的方法，程序自动带上它的交付物与验收；验收、依赖和负责人由程序校验，格式修正使用程序反馈的独立剩余次数。达到上限后只说明阻塞并等待用户卡片选择，不得自行执行。显式人工核对项在计划末尾统一请用户确认，不可自行声称已确认。复杂计划必须等用户点开始 / 修改。不要在步骤运行之外自行代做；统筹主话题工具事实不会让计划变成已完成。模板和计划都不授予权限；不要绕过卡片自行分派。",
    "选成员、轻微格式偏差、重试与顺序由统筹根据程序回执决定。只有改变范围、安全、权限或不可撤销结果才问用户；权限卡、预算、独立复核与验收仍照原规则。 / Use program hand-backs to choose members, handle minor format differences, retry, and sequence work. Ask a person only about scope, safety, permissions or irreversible outcomes. Keep approval, budget, independent review and acceptance gates.",
    // Coordinators read the engine's parallelism and still chain steps; a dependency is a
    // real input relation, not a habit of listing the previous step.
    "每条 dependsOn 都要对应实际输入或同一工作区的写入先后。独立验收只等待自己要验的实现；只有检查整合快照的步骤才等待所有相关实现。 / Each dependsOn edge must supply an input or order overlapping writes. Independent verification waits for its own implementation. Only checks of the integrated snapshot wait for all relevant implementations.",
    GROUP_SHARED_WORK_INSTRUCTION,
    groupWorkflowBriefPrompts.developmentPlanning,
    language === "zh"
      ? "界面语言为中文。研发交接说明和报告默认使用中文文件名、标题和正文，每项交付一份。保留用户指定的名称和语言以及已约定的文件名。"
      : language === "en"
        ? "The interface language is English. By default, give development handoff notes and reports English filenames, headings, and prose. Produce one file per deliverable. Follow the user's filename or language requirements and preserve existing plan filenames."
        : undefined,
    GROUP_SCREENSHOT_INSTRUCTION,
  ]
    .filter(Boolean)
    .join("\n");
}

/** No skills port (or a group with no methods): the same instruction without invented keys. */
export const GROUP_PLAN_INSTRUCTION = groupPlanInstruction([]);

/** Member names and ids, so a retry can copy the id instead of guessing it again. */
function memberList(members: readonly Bot[]) {
  return members
    .filter((bot) => !bot.archivedAt)
    .map((bot) => `${JSON.stringify(bot.name)} = {"botId":"${bot.id}"}`)
    .join("; ");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Two owner slips seen with a real model (acceptance 2026-12-09): a member id copied with one
 * segment missing, and the member's name put in `role`. Either one names exactly one member, so
 * it is mapped to that member's id; anything that could mean two members is left for the check.
 */
function repairOwners(plan: unknown, members: readonly Bot[], notes: string[]) {
  const steps = (plan as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps)) return;
  const active = members.filter((bot) => !bot.archivedAt);
  steps.forEach((step: unknown, index) => {
    const owner = (step as { owner?: unknown } | null)?.owner as
      | { botId?: unknown; role?: unknown }
      | undefined;
    if (!owner || typeof owner !== "object") return;
    let match: Bot | undefined;
    if (typeof owner.botId === "string" && !active.some((bot) => bot.id === owner.botId)) {
      const id = owner.botId.toLowerCase();
      const head = id.slice(0, 8);
      const tail = id.slice(-12);
      const found = active.filter(
        (bot) => UUID.test(bot.id) && bot.id.startsWith(head) && bot.id.endsWith(tail),
      );
      if (head.length === 8 && tail.length === 12 && found.length === 1) match = found[0];
    } else if (
      typeof owner.role === "string" &&
      !active.some((bot) => bot.role?.id === owner.role)
    ) {
      const found = active.filter((bot) => bot.name === owner.role);
      if (found.length === 1) match = found[0];
    }
    if (!match) return;
    (step as { owner: unknown }).owner = { botId: match.id };
    notes.push(
      `第 ${index + 1} 步的负责人按成员「${match.name}」处理 / step ${index + 1} owner read as member "${match.name}"`,
    );
  });
}
