import { hilog } from '@kit.PerformanceAnalysisKit';
import { TaskRunView } from '../model/ViewModels';
import {
  RawRoutineRun,
  RawRoutineSummary,
  RoutineRunNowParams,
  RoutinesHistoryParams,
  RoutinesPauseAllParams,
} from '../model/RpcTypes';
import { StoreContext } from './StoreContext';

export class TaskService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  private mapRoutineStatus(
    raw?: string,
  ): 'queued' | 'running' | 'paused' | 'waiting_approval' | 'completed' | 'failed' | 'stopped' {
    if (raw === 'queued') return 'queued';
    if (raw === 'running') return 'running';
    if (raw === 'waiting') return 'waiting_approval';
    if (raw === 'done' || raw === 'completed') return 'completed';
    if (raw === 'failed' || raw === 'error') return 'failed';
    if (raw === 'stopped' || raw === 'cancelled' || raw === 'aborted') return 'stopped';
    return 'completed';
  }

  async refreshTasks(): Promise<void> {
    if (!this.ctx.session) return;
    const fromIso = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    try {
      const histParams: RoutinesHistoryParams = { from: fromIso, limit: 100 };
      const histRaw = await this.ctx.session.callJson('routines.history', JSON.stringify(histParams));
      const rows = JSON.parse(histRaw) as Array<RawRoutineRun>;
      if (Array.isArray(rows)) {
        this.ctx.tasks = rows.map((r): TaskRunView => {
          const st = this.mapRoutineStatus(r.status);
          return {
            id: r.id,
            routineId: r.routineId,
            kind: 'routine',
            title: r.taskName ?? r.routineName ?? r.title ?? '',
            botName: r.bot?.name ?? r.botName ?? 'Pi',
            status: st,
            progressText: r.errorMessage ?? '',
            progressPercent: st === 'completed' ? 100 : st === 'running' ? 60 : 0,
            createdAt: r.startedAt ?? r.scheduledFor ?? r.createdAt ?? new Date().toISOString(),
            finishedAt: r.finishedAt,
          };
        });
      }
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.history.failed %{public}s', String(err));
    }

    try {
      const sumRaw = await this.ctx.session.callJson('routines.summary');
      const summary = JSON.parse(sumRaw) as RawRoutineSummary;
      this.ctx.routinesPausedUntil = summary.pausedUntil ?? null;
      this.ctx.nextRoutineName = summary.next?.name ?? '';
      this.ctx.nextRoutineAt = summary.next?.at ?? '';
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.summary.failed %{public}s', String(err));
    }

    hilog.info(
      0x0000,
      'PiBotLink',
      'tasks.refreshed runs=%{public}d paused=%{public}s',
      this.ctx.tasks.length,
      this.ctx.routinesPausedUntil ? 'yes' : 'no',
    );
    this.ctx.notify();
  }

  async runRoutineNow(routineId: string): Promise<void> {
    if (!this.ctx.session || !routineId) return;
    const params: RoutineRunNowParams = { id: routineId };
    try {
      await this.ctx.session.callJson('routines.runNow', JSON.stringify(params));
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.runNow.failed %{public}s', String(err));
    }
  }

  async pauseAllRoutines(hours: number): Promise<void> {
    if (!this.ctx.session) return;
    const until = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    const params: RoutinesPauseAllParams = { until };
    try {
      await this.ctx.session.callJson('routines.pauseAll', JSON.stringify(params));
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.pauseAll.failed %{public}s', String(err));
    }
  }

  async resumeAllRoutines(): Promise<void> {
    if (!this.ctx.session) return;
    try {
      await this.ctx.session.callJson('routines.resumeAll');
      await this.refreshTasks();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'routines.resumeAll.failed %{public}s', String(err));
    }
  }

}
