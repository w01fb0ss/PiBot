import { hilog } from '@kit.PerformanceAnalysisKit';
import { TodoView } from '../model/ViewModels';
import {
  PersonalTodosCreateParams,
  PersonalTodosDeleteParams,
  PersonalTodosListParams,
  PersonalTodosStatusParams,
  PersonalTodosUpdateParams,
  QueuedTodoOp,
  RawPersonalTodo,
} from '../model/RpcTypes';
import { KEY_TODO_QUEUE, KEY_TODOS } from '../model/StoreKeys';
import { StoreContext } from './StoreContext';

export class TodoService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  private mapRawTodo(row: RawPersonalTodo): TodoView {
    const due = row.dueAt ?? '';
    let datePart = due.length >= 10 ? due.slice(0, 10) : '';
    let timePart: string | undefined = undefined;
    if (due.includes('T')) {
      const dt = new Date(due);
      if (Number.isFinite(dt.getTime())) {
        datePart = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        timePart = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      } else if (due.length >= 16) {
        timePart = due.slice(11, 16);
      }
    }
    return {
      id: row.id,
      title: row.title ?? '',
      date: datePart,
      time: timePart,
      endDate: row.endAt ?? undefined,
      color: row.color ?? undefined,
      sticker: row.sticker ?? undefined,
      completed: row.status === 'done',
      syncState: 'synced',
      updatedAt: row.updatedAt ?? row.createdAt,
    };
  }

  private buildDueAt(date: string, time?: string): string | null {
    const d = date.trim();
    if (!d) return null;
    const tm = (time ?? '').trim();
    const m = /^(\d{1,2}):(\d{2})$/.exec(tm);
    if (m) {
      const hh = m[1].padStart(2, '0');
      const mm = m[2];
      const offMin = -new Date().getTimezoneOffset();
      const sign = offMin >= 0 ? '+' : '-';
      const absMin = Math.abs(offMin);
      const offH = String(Math.floor(absMin / 60)).padStart(2, '0');
      const offM = String(absMin % 60).padStart(2, '0');
      return `${d}T${hh}:${mm}:00${sign}${offH}:${offM}`;
    }
    return d;
  }

  async refreshTodos(month?: string): Promise<void> {
    if (!this.ctx.session) return;
    const now = new Date();
    const targetMonth =
      month ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const byId: Map<string, TodoView> = new Map();
    try {
      const openParams: PersonalTodosListParams = { status: 'open', limit: 100 };
      const openRaw = await this.ctx.session.callJson('personalTodos.list', JSON.stringify(openParams));
      const openRows = JSON.parse(openRaw) as Array<RawPersonalTodo>;
      if (Array.isArray(openRows)) {
        for (const r of openRows) {
          byId.set(r.id, this.mapRawTodo(r));
        }
      }
      const doneParams: PersonalTodosListParams = {
        status: 'done',
        from: `${targetMonth}-01`,
        to: `${targetMonth}-31`,
        limit: 100,
      };
      const doneRaw = await this.ctx.session.callJson('personalTodos.list', JSON.stringify(doneParams));
      const doneRows = JSON.parse(doneRaw) as Array<RawPersonalTodo>;
      if (Array.isArray(doneRows)) {
        for (const r of doneRows) {
          byId.set(r.id, this.mapRawTodo(r));
        }
      }
      try {
        const undatedRaw = await this.ctx.session.callJson('personalTodos.undatedCount');
        const countVal = JSON.parse(undatedRaw) as number;
        if (typeof countVal === 'number') {
          this.ctx.todosUndatedCount = countVal;
        }
      } catch {
        // Optional on older desktops.
      }
      // Keep any local pending_sync items that haven't landed yet.
      for (const local of this.ctx.todos) {
        if (local.syncState === 'pending_sync' && !byId.has(local.id)) {
          byId.set(local.id, local);
        }
      }
      this.ctx.todos = Array.from(byId.values());
      this.ctx.todosSyncedAt = new Date().toISOString();
      await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
      hilog.info(
        0x0000,
        'PiBotLink',
        'todos.refreshed count=%{public}d undated=%{public}d',
        this.ctx.todos.length,
        this.ctx.todosUndatedCount,
      );
      this.ctx.notify();
    } catch (err) {
      hilog.warn(0x0000, 'PiBotLink', 'todos.refresh.failed %{public}s', String(err));
    }
  }

  private async enqueueTodoOp(op: QueuedTodoOp): Promise<void> {
    if (op.op === 'delete') {
      const hadUnsyncedCreate = this.ctx.todoQueue.some((q) => q.op === 'create' && q.id === op.id);
      this.ctx.todoQueue = this.ctx.todoQueue.filter((q) => q.id !== op.id);
      if (!hadUnsyncedCreate) {
        this.ctx.todoQueue.push(op);
      }
    } else if (op.op === 'update') {
      const existingCreate = this.ctx.todoQueue.find((q) => q.op === 'create' && q.id === op.id);
      if (existingCreate) {
        existingCreate.title = op.title;
        existingCreate.dueAt = op.dueAt;
        existingCreate.endAt = op.endAt;
        existingCreate.color = op.color;
        existingCreate.sticker = op.sticker;
      } else {
        this.ctx.todoQueue = this.ctx.todoQueue.filter((q) => !(q.op === 'update' && q.id === op.id));
        this.ctx.todoQueue.push(op);
      }
    } else if (op.op === 'setStatus') {
      this.ctx.todoQueue = this.ctx.todoQueue.filter((q) => !(q.op === 'setStatus' && q.id === op.id));
      this.ctx.todoQueue.push(op);
    } else {
      this.ctx.todoQueue.push(op);
    }
    await this.ctx.sqlite.put(KEY_TODO_QUEUE, JSON.stringify(this.ctx.todoQueue));
  }

  async drainQueuedTodos(): Promise<void> {
    if (!this.ctx.session || this.ctx.todoQueue.length === 0) return;
    const session = this.ctx.session;
    const remaining: Array<QueuedTodoOp> = [];
    const idMap: Map<string, string> = new Map();
    for (let i = 0; i < this.ctx.todoQueue.length; i++) {
      if (this.ctx.session !== session) {
        for (let j = i; j < this.ctx.todoQueue.length; j++) remaining.push(this.ctx.todoQueue[j]);
        break;
      }
      const item = this.ctx.todoQueue[i];
      const resolvedId = idMap.get(item.id) ?? item.id;
      try {
        if (item.op === 'create') {
          const params: PersonalTodosCreateParams = {
            requestId: item.id,
            title: item.title ?? '',
            dueAt: item.dueAt ?? null,
            endAt: item.endAt ?? null,
            color: item.color ?? 'apricot',
            sticker: item.sticker ?? null,
          };
          const raw = await session.callJson('personalTodos.create', JSON.stringify(params));
          const created = JSON.parse(raw) as RawPersonalTodo;
          if (created && created.id) {
            idMap.set(item.id, created.id);
            const mapped = this.mapRawTodo(created);
            this.ctx.todos = this.ctx.todos.map((t) => (t.id === item.id ? mapped : t));
          }
        } else if (item.op === 'update') {
          const params: PersonalTodosUpdateParams = {
            id: resolvedId,
            title: item.title ?? '',
            dueAt: item.dueAt ?? null,
            endAt: item.endAt ?? null,
            color: item.color ?? 'apricot',
            sticker: item.sticker ?? null,
          };
          const raw = await session.callJson('personalTodos.update', JSON.stringify(params));
          const updated = JSON.parse(raw) as RawPersonalTodo;
          if (updated && updated.id) {
            const mapped = this.mapRawTodo(updated);
            this.ctx.todos = this.ctx.todos.map((t) => (t.id === resolvedId ? mapped : t));
          }
        } else if (item.op === 'setStatus') {
          const params: PersonalTodosStatusParams = {
            id: resolvedId,
            status: item.status ?? 'open',
          };
          await session.callJson('personalTodos.setStatus', JSON.stringify(params));
        } else if (item.op === 'delete') {
          const params: PersonalTodosDeleteParams = { id: resolvedId, confirmed: true };
          await session.callJson('personalTodos.delete', JSON.stringify(params));
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.drain.failed op=%{public}s err=%{public}s', item.op, String(err));
        remaining.push(item);
      }
    }
    this.ctx.todoQueue = remaining;
    await this.ctx.sqlite.put(KEY_TODO_QUEUE, JSON.stringify(this.ctx.todoQueue));
    await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
    this.ctx.notify();
  }

  async addTodo(
    title: string,
    date: string,
    time?: string,
    endDate?: string,
    color?: string,
    sticker?: string,
  ): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    const reqId = this.ctx.crypto.randomUuid();
    const cleanDate = date.trim();
    const cleanEnd = cleanDate && endDate && endDate.trim() >= cleanDate ? endDate.trim() : '';
    const dueAt = this.buildDueAt(cleanDate, time);
    const endAt = cleanEnd ? cleanEnd : null;
    const finalColor = color || 'apricot';
    const finalSticker = sticker ? sticker : null;
    const item: TodoView = {
      id: reqId,
      title: trimmed,
      date: cleanDate,
      time: cleanDate ? (time?.trim() || undefined) : undefined,
      endDate: cleanEnd || undefined,
      color: finalColor,
      sticker: finalSticker || undefined,
      completed: false,
      syncState: 'pending_sync',
      updatedAt: new Date().toISOString(),
    };
    this.ctx.todos = [item, ...this.ctx.todos];
    await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
    this.ctx.notify();

    if (this.ctx.session) {
      const params: PersonalTodosCreateParams = {
        requestId: reqId,
        title: trimmed,
        dueAt,
        endAt,
        color: finalColor,
        sticker: finalSticker,
      };
      try {
        const raw = await this.ctx.session.callJson('personalTodos.create', JSON.stringify(params));
        const created = JSON.parse(raw) as RawPersonalTodo;
        if (created && created.id) {
          const synced = this.mapRawTodo(created);
          this.ctx.todos = this.ctx.todos.map((t) => (t.id === reqId ? synced : t));
          this.ctx.todosSyncedAt = new Date().toISOString();
          await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
          this.ctx.notify();
          return;
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.create.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({
      op: 'create',
      id: reqId,
      title: trimmed,
      dueAt,
      endAt,
      color: finalColor,
      sticker: finalSticker,
    });
  }

  async updateTodo(
    id: string,
    title: string,
    date: string,
    time?: string,
    endDate?: string,
    color?: string,
    sticker?: string,
  ): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    const cleanDate = date.trim();
    const cleanEnd = cleanDate && endDate && endDate.trim() >= cleanDate ? endDate.trim() : '';
    const dueAt = this.buildDueAt(cleanDate, time);
    const endAt = cleanEnd ? cleanEnd : null;
    const finalColor = color || 'apricot';
    const finalSticker = sticker ? sticker : null;
    this.ctx.todos = this.ctx.todos.map((t) =>
      t.id === id
        ? {
            id: t.id,
            title: trimmed,
            date: cleanDate,
            time: cleanDate ? (time?.trim() || undefined) : undefined,
            endDate: cleanEnd || undefined,
            color: color || t.color || 'apricot',
            sticker: sticker !== undefined ? (sticker || undefined) : t.sticker,
            completed: t.completed,
            syncState: this.ctx.session ? 'synced' : 'pending_sync',
            updatedAt: new Date().toISOString(),
          }
        : t,
    );
    await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
    this.ctx.notify();

    if (this.ctx.session) {
      const params: PersonalTodosUpdateParams = {
        id,
        title: trimmed,
        dueAt,
        endAt,
        color: finalColor,
        sticker: finalSticker,
      };
      try {
        const raw = await this.ctx.session.callJson('personalTodos.update', JSON.stringify(params));
        const updated = JSON.parse(raw) as RawPersonalTodo;
        if (updated && updated.id) {
          const mapped = this.mapRawTodo(updated);
          this.ctx.todos = this.ctx.todos.map((t) => (t.id === id ? mapped : t));
          this.ctx.todosSyncedAt = new Date().toISOString();
          await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
          this.ctx.notify();
          return;
        }
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.update.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({
      op: 'update',
      id,
      title: trimmed,
      dueAt,
      endAt,
      color: finalColor,
      sticker: finalSticker,
    });
  }

  async toggleTodo(id: string): Promise<void> {
    const target = this.ctx.todos.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.completed;
    const nextStatus: 'open' | 'done' = nextCompleted ? 'done' : 'open';
    this.ctx.todos = this.ctx.todos.map((t) =>
      t.id === id
        ? {
            id: t.id,
            title: t.title,
            date: t.date,
            time: t.time,
            endDate: t.endDate,
            color: t.color,
            sticker: t.sticker,
            completed: nextCompleted,
            syncState: this.ctx.session ? 'synced' : 'pending_sync',
            updatedAt: new Date().toISOString(),
          }
        : t,
    );
    await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
    this.ctx.notify();

    if (this.ctx.session) {
      const params: PersonalTodosStatusParams = {
        id,
        status: nextStatus,
      };
      try {
        await this.ctx.session.callJson('personalTodos.setStatus', JSON.stringify(params));
        this.ctx.todosSyncedAt = new Date().toISOString();
        this.ctx.notify();
        return;
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.setStatus.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({ op: 'setStatus', id, status: nextStatus });
  }

  async deleteTodo(id: string): Promise<void> {
    this.ctx.todos = this.ctx.todos.filter((t) => t.id !== id);
    await this.ctx.sqlite.put(KEY_TODOS, JSON.stringify(this.ctx.todos));
    this.ctx.notify();

    if (this.ctx.session) {
      const params: PersonalTodosDeleteParams = { id, confirmed: true };
      try {
        await this.ctx.session.callJson('personalTodos.delete', JSON.stringify(params));
        this.ctx.todosSyncedAt = new Date().toISOString();
        this.ctx.notify();
        return;
      } catch (err) {
        hilog.warn(0x0000, 'PiBotLink', 'todos.delete.failed %{public}s', String(err));
      }
    }
    await this.enqueueTodoOp({ op: 'delete', id });
  }

}
