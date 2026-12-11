import { hilog } from '@kit.PerformanceAnalysisKit';
import { getLanguage, t, t1 } from '../I18n';
import {
  ApprovalResolveOptions,
  ApprovalView,
  GroupEvidenceItemView,
  HeldPlanView,
  LoginAccountOption,
  PhoneDraftReviewView,
  RoutineProposalView,
  RunReceiptView,
  TaskRunView,
} from '../model/ViewModels';
import {
  ApprovalResolveRpcParams,
  ApprovalsPendingParams,
  ComputerGrantResolveParams,
  CredentialsLoginResolveParams,
  DraftsResolveParams,
  GroupEvidenceListParams,
  GroupEvidenceThumbParams,
  GroupPlanChooseParam,
  GroupPlanProgressParam,
  GroupWorkflowResolveParams,
  InboxPlanListParam,
  PhoneReviewRpcParams,
  PhoneReviewRpcResult,
  RawComputerGrantInfo,
  RawGroupEvidenceCriterion,
  RawInboxPlanItem,
  RawLoginApprovalInfo,
  RawPendingApproval,
  RawPlanChooseResult,
  RawPlanProgressResult,
  RawRoutineProposal,
  RawRoutineRun,
  RawRoutineSummary,
  RawRunReceiptResult,
  RawThumbnailResult,
  RoutineProposalResolveParams,
  RoutineRunNowParams,
  RoutinesHistoryParams,
  RoutinesPauseAllParams,
  RunReceiptParam,
} from '../model/RpcTypes';
import { StoreContext } from './StoreContext';

export class ApprovalTaskService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async refreshApprovals(): Promise<void> {
    if (!this.ctx.session) return;
    try {
      const params: ApprovalsPendingParams = { limit: 50 };
      const raw = await this.ctx.session.callJson('approvals.pending', JSON.stringify(params));
      const list = JSON.parse(raw) as Array<RawPendingApproval>;
      if (Array.isArray(list)) {
        this.ctx.approvals = list.map((a): ApprovalView => {
          const matchedBot = a.botId
            ? this.ctx.conversations.find((c) => c.kind === 'bot' && c.id === a.botId)
            : undefined;
          const factSummary = (a.facts ?? [])
            .map((f) => f.value ?? f.label ?? '')
            .filter((s) => s.length > 0)
            .join(' · ');
          const steps = (a.explanation ?? [])
            .map((s) => s.reason ?? s.text ?? s.code ?? '')
            .filter((s) => s.length > 0);
          const specialKind: 'computer' | 'login' | 'draft' | undefined = a.computer
            ? 'computer'
            : a.login
              ? 'login'
              : a.draft
                ? 'draft'
                : undefined;
          const compObj = typeof a.computer === 'object' && a.computer !== null
            ? (a.computer as RawComputerGrantInfo)
            : null;
          const loginObj = typeof a.login === 'object' && a.login !== null
            ? (a.login as RawLoginApprovalInfo)
            : null;
          const defaultCredId =
            loginObj && Array.isArray(loginObj.accounts) && loginObj.accounts.length > 0
              ? loginObj.accounts[0].id
              : undefined;
          const loginAccts: Array<LoginAccountOption> | undefined =
            loginObj && Array.isArray(loginObj.accounts)
              ? loginObj.accounts
                  .filter((acc) => Boolean(acc.id))
                  .map((acc): LoginAccountOption => ({
                    id: acc.id ?? '',
                    label: acc.label ?? acc.id ?? '',
                  }))
              : undefined;
          const titleText = a.localized?.title ?? a.title ?? a.toolName ?? t('actionRequestFallback');
          const summaryText = a.localized?.summary ?? a.summary ?? a.command ?? factSummary;
          return {
            id: a.id,
            botId: a.botId,
            botName: a.botName ?? matchedBot?.name ?? 'Pi',
            conversationId: a.conversationId,
            routineRunId: a.routineRunId,
            category: a.category,
            specialKind,
            actionTitle: titleText,
            summary: summaryText,
            directory: a.cwd,
            riskLevel: a.risk === 'danger' ? 'dangerous' : 'standard',
            rememberable: a.canRemember === true && a.rememberOnly !== true && a.risk !== 'danger',
            allowRunAvailable: a.canAllowRun === true,
            preauthorizeAvailable: a.canPreauthorize === true || Boolean(a.routineRunId),
            windowsConsentOffer: a.windowsConsentOffer === true,
            desktopOnly: false,
            computerApps: compObj?.apps,
            loginDefaultCredentialId: defaultCredId,
            loginAccounts: loginAccts,
            policySteps: steps,
            createdAt: a.createdAt ?? new Date().toISOString(),
          };
        });
      }
      this.ctx.notify();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'approvals.pending.failed %{public}s', String(err));
    }
  }


  async abortTaskRun(runId: string): Promise<boolean> {
    if (!this.ctx.session || !runId) return false;
    try {
      await this.ctx.session.callJson('chat.abort', JSON.stringify({ runId }));
      await this.ctx.refreshTasks();
      return true;
    } catch {
      return false;
    }
  }

  async refreshHeldPlans(): Promise<void> {
    if (!this.ctx.session) return;
    const session = this.ctx.session;
    try {
      const listParam: InboxPlanListParam = { kind: 'group_plan', limit: 20 };
      const raw = await session.callJson('inbox.list', JSON.stringify(listParam));
      const items = JSON.parse(raw) as Array<RawInboxPlanItem>;
      if (!Array.isArray(items)) return;
      const out: Array<HeldPlanView> = [];
      for (const item of items) {
        if (item.kind !== 'group_plan' || !item.groupId || !item.card?.id) continue;
        if (item.card.status !== 'started') continue;
        try {
          const p: GroupPlanProgressParam = {
            groupId: item.groupId,
            workflowRunId: item.card.id,
          };
          const progRaw = await session.callJson('groups.plan.progress', JSON.stringify(p));
          const prog = JSON.parse(progRaw) as RawPlanProgressResult;
          if (prog.choice && (prog.status === 'running' || prog.status === 'waiting')) {
            const grp = this.ctx.conversations.find((c) => c.id === item.groupId);
            out.push({
              groupId: item.groupId,
              groupName: item.groupName ?? grp?.name ?? t('groupChat'),
              workflowRunId: prog.workflowRunId ?? item.card.id,
              goal: item.card.goal ?? item.card.title ?? t('collabPlanFallback'),
              reason: prog.reason ?? t('heldPlanReasonFallback'),
              doneSteps: typeof prog.done === 'number' ? prog.done : 0,
              totalSteps: typeof prog.total === 'number' ? prog.total : 0,
            });
          }
        } catch {
          // Ignore individual progress read error.
        }
      }
      if (this.ctx.session === session) {
        this.ctx.heldPlans = out;
        this.ctx.notify();
      }
    } catch {
      // Optional on older desktops.
    }
  }

  async chooseHeldPlan(
    plan: HeldPlanView,
    choice: 'continue' | 'stop' | 'new_plan',
  ): Promise<string | null> {
    if (!this.ctx.session) return null;
    try {
      const p: GroupPlanChooseParam = {
        groupId: plan.groupId,
        workflowRunId: plan.workflowRunId,
        choice,
        confirmed: true,
      };
      const raw = await this.ctx.session.callJson('groups.plan.choose', JSON.stringify(p));
      const res = JSON.parse(raw) as RawPlanChooseResult;
      await this.refreshHeldPlans();
      return res?.newPlanGoal ?? '';
    } catch {
      return null;
    }
  }

  async readRunReceipt(runId: string): Promise<RunReceiptView | null> {
    if (!this.ctx.session || !runId) return null;
    try {
      const p: RunReceiptParam = { runId };
      const raw = await this.ctx.session.callJson('runs.receipt', JSON.stringify(p));
      const res = JSON.parse(raw) as RawRunReceiptResult;
      return {
        runId,
        status: res.status ?? 'done',
        durationMs: typeof res.durationMs === 'number' ? res.durationMs : 0,
        toolCount:
          typeof res.toolCount === 'number'
            ? res.toolCount
            : typeof res.toolsCount === 'number'
              ? res.toolsCount
              : 0,
        filesChanged: typeof res.filesChanged === 'number' ? res.filesChanged : 0,
        tokens: typeof res.totalTokens === 'number' ? res.totalTokens : 0,
        summary: res.summary ?? '',
      };
    } catch {
      return null;
    }
  }


  async refreshRoutineProposals(): Promise<void> {
    if (!this.ctx.session || !this.ctx.supportsRoutineProposals) return;
    try {
      const raw = await this.ctx.session.callJson('routines.proposals', JSON.stringify({}));
      const list = JSON.parse(raw) as Array<RawRoutineProposal>;
      if (Array.isArray(list)) {
        const openItems: Array<RoutineProposalView> = [];
        for (const item of list) {
          if (item.status && item.status !== 'open') continue;
          const bot = this.ctx.conversations.find((c) => c.kind === 'bot' && c.id === item.botId);
          const draft = item.payload?.draft;
          const missing = item.payload?.missingFields ?? [];
          const preauth = draft?.preauth ?? [];
          openItems.push({
            id: item.id,
            botId: item.botId,
            botName: bot?.name ?? 'Pi',
            messageId: item.messageId ?? '',
            title: draft?.name ?? draft?.title ?? t('routineTaskFallback'),
            scheduleText: draft?.scheduleText ?? draft?.cron ?? '',
            grantsPermissions: preauth.length > 0,
            needsComputer: missing.length > 0,
            status: item.status ?? 'open',
          });
        }
        this.ctx.routineProposals = openItems;
        this.ctx.notify();
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.proposals.failed %{public}s', String(err));
    }
  }

  async resolveRoutineProposal(proposal: RoutineProposalView, accept: boolean): Promise<boolean> {
    if (!this.ctx.session) return false;
    if (accept && proposal.needsComputer) return false;
    if (accept && proposal.grantsPermissions) {
      const auth = await this.ctx.userAuth.authenticate(t1('authAllowBotPrompt', 'bot', proposal.botName));
      if (!auth.verified) return false;
    }
    try {
      const params: RoutineProposalResolveParams = { proposalId: proposal.id, accept };
      await this.ctx.session.callJson('routines.proposal.resolve', JSON.stringify(params));
      this.ctx.routineProposals = this.ctx.routineProposals.filter((p) => p.id !== proposal.id);
      this.ctx.notify();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.proposal.resolve.failed %{public}s', String(err));
      return false;
    }
  }

  async listGroupEvidence(
    groupId: string,
    workflowRunId: string,
    stepId: string,
  ): Promise<Array<GroupEvidenceItemView>> {
    if (!this.ctx.session || !this.ctx.supportsGroupEvidence) return [];
    try {
      const params: GroupEvidenceListParams = { groupId, workflowRunId, stepId };
      const raw = await this.ctx.session.callJson('remote.groupEvidence.list', JSON.stringify(params));
      const rows = JSON.parse(raw) as Array<RawGroupEvidenceCriterion>;
      if (!Array.isArray(rows)) return [];
      return rows.map((r): GroupEvidenceItemView => {
        const st: 'pass' | 'fail' | 'unverified' =
          r.status === 'pass' ? 'pass' : r.status === 'fail' ? 'fail' : 'unverified';
        const shots = (r.screenshots ?? [])
          .filter((s) => s.available !== false)
          .map((s) => s.id);
        return {
          id: r.id,
          label: r.label ?? r.id,
          status: st,
          screenshotIds: shots,
        };
      });
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'groupEvidence.list.failed %{public}s', String(err));
      return [];
    }
  }


  async fetchApprovalPhoneReview(approvalId: string): Promise<PhoneDraftReviewView | null> {
    if (!this.ctx.session || !approvalId) return null;
    try {
      const params: PhoneReviewRpcParams = { id: approvalId };
      const raw = await this.ctx.session.callJson('approvals.phoneReview', JSON.stringify(params));
      const res = JSON.parse(raw) as PhoneReviewRpcResult;
      return {
        kind: res.kind ?? 'ready',
        target: res.target ?? '',
        content: res.content ?? '',
        contentDigest: res.contentDigest ?? '',
      };
    } catch {
      return null;
    }
  }

  async readGroupEvidenceThumbnail(
    groupId: string,
    workflowRunId: string,
    stepId: string,
    id: string,
  ): Promise<string | null> {
    if (!this.ctx.session) return null;
    try {
      const params: GroupEvidenceThumbParams = { groupId, workflowRunId, stepId, id };
      const raw = await this.ctx.session.callJson('remote.groupEvidence.thumbnail', JSON.stringify(params));
      const res = JSON.parse(raw) as RawThumbnailResult;
      if (res.data && res.data.length > 0) {
        const mime = res.mimeType ?? 'image/png';
        return res.data.startsWith('data:') ? res.data : `data:${mime};base64,${res.data}`;
      }
      return null;
    } catch {
      return null;
    }
  }

  async resolveGroupWorkflow(
    groupId: string,
    workflowRunId: string,
    stepId: string,
    action: 'retry' | 'skip' | 'accept',
  ): Promise<boolean> {
    if (!this.ctx.session) return false;
    try {
      const params: GroupWorkflowResolveParams = {
        groupId,
        workflowRunId,
        stepId,
        action,
        confirmed: true,
      };
      await this.ctx.session.callJson('groups.workflow.resolve', JSON.stringify(params));
      this.refreshHeldPlans();
      return true;
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'groups.workflow.resolve.failed %{public}s', String(err));
      return false;
    }
  }


  async decideApproval(
    approval: ApprovalView,
    decision: 'allow' | 'allow_remember' | 'deny',
    opts?: ApprovalResolveOptions,
  ): Promise<boolean> {
    if (approval.desktopOnly) return false;
    // Without a live session nothing reaches the computer: keep the card and report failure.
    if (!this.ctx.session) return false;
    const allow = decision !== 'deny';
    if (allow && (approval.riskLevel === 'dangerous' || Boolean(approval.specialKind))) {
      const auth = await this.ctx.userAuth.authenticate(t1('authAllowBotPrompt', 'bot', approval.botName));
      if (!auth.verified) return false;
    }
    try {
      if (approval.specialKind) {
        const reviewParams: PhoneReviewRpcParams = { id: approval.id };
        const reviewRaw = await this.ctx.session.callJson('approvals.phoneReview', JSON.stringify(reviewParams));
        const review = JSON.parse(reviewRaw) as PhoneReviewRpcResult;
        if (review.kind === 'desktop') {
          return false;
        }
        if (approval.specialKind === 'computer') {
          const cp: ComputerGrantResolveParams = {
            approvalId: approval.id,
            decision: allow ? 'allow' : 'deny',
            apps: allow ? (opts?.selectedApps ?? approval.computerApps ?? []) : undefined,
            duration: allow ? (opts?.duration ?? '15m') : undefined,
            foregroundAsk: allow ? (opts?.foregroundAsk ?? true) : undefined,
            allowCoordinates: allow ? false : undefined,
            preauthorize: allow && opts?.preauthorize ? true : undefined,
          };
          await this.ctx.session.callJson('computer.grant.resolve', JSON.stringify(cp));
        } else if (approval.specialKind === 'login') {
          const lp: CredentialsLoginResolveParams = {
            approvalId: approval.id,
            decision: allow ? 'allow' : 'deny',
            credentialId: allow ? (opts?.credentialId ?? approval.loginDefaultCredentialId) : undefined,
            remember: allow && decision === 'allow_remember' && !approval.routineRunId,
            preauthorize: allow && decision === 'allow_remember' && Boolean(approval.routineRunId) ? true : undefined,
          };
          await this.ctx.session.callJson('credentials.login.resolve', JSON.stringify(lp));
        } else if (approval.specialKind === 'draft') {
          const dp: DraftsResolveParams = {
            approvalId: approval.id,
            action: allow ? 'send' : 'discard',
            reviewedDigest: allow ? (opts?.reviewedDigest || review.contentDigest) : undefined,
          };
          await this.ctx.session.callJson('drafts.resolve', JSON.stringify(dp));
        }
      } else {
        const params: ApprovalResolveRpcParams = {
          id: approval.id,
          decision: allow ? 'allow' : 'deny',
          remember: decision === 'allow_remember',
          allowRun: allow && opts?.allowRun ? true : undefined,
          preauthorize: allow && opts?.preauthorize ? true : undefined,
          grantWindowsConsent: allow && opts?.grantWindowsConsent ? true : undefined,
          conversationId: approval.conversationId,
        };
        await this.ctx.session.callJson('approvals.resolve', JSON.stringify(params));
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'approvals.resolve.failed %{public}s', String(err));
      return false;
    }
    this.ctx.approvals = this.ctx.approvals.filter((a) => a.id !== approval.id);
    this.ctx.notify();
    return true;
  }
}
