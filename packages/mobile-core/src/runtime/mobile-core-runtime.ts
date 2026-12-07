import type { MobileNativePorts, NativeWebSocketHandle } from "../ports/native-ports.ts";
import {
  type ApprovalCardItem,
  type ChatMessageItem,
  type ConnectionSnapshot,
  type ConversationSummary,
  MAX_PAIRED_COMPUTERS,
  type OfflineReplyConfig,
  type PairedComputer,
  PairedComputerSchema,
  type PairingDraft,
  PairingDraftSchema,
  type PhoneDataSwitches,
  type TaskRunItem,
  type TodoItem,
} from "./models.ts";

const KEY_COMPUTERS = "pibot:computers";
const KEY_ACTIVE_COMPUTER = "pibot:active_computer";
const KEY_TODOS = "pibot:todos";
const KEY_OUTBOX_PREFIX = "pibot:outbox:";
const KEY_PHONE_DATA_PREFIX = "pibot:phone_data:";
const KEY_OFFLINE_CONFIG = "pibot:offline_config";
const SECRET_CREDENTIAL_PREFIX = "pibot_cred_";

export type CoreEvent =
  | { type: "connection.changed"; snapshot: ConnectionSnapshot }
  | { type: "computers.updated"; computers: PairedComputer[]; activeId: string | null }
  | { type: "conversations.updated"; conversations: ConversationSummary[] }
  | { type: "messages.updated"; conversationId: string; messages: ChatMessageItem[] }
  | { type: "approvals.updated"; approvals: ApprovalCardItem[] }
  | { type: "tasks.updated"; tasks: TaskRunItem[] }
  | { type: "todos.updated"; todos: TodoItem[] }
  | { type: "phoneData.updated"; switches: PhoneDataSwitches };

export type CoreEventListener = (event: CoreEvent) => void;

/**
 * Platform-independent mobile core runtime shared across mobile shells.
 * All OS interactions flow through injected `MobileNativePorts`.
 */
export class MobileCoreRuntime {
  private readonly ports: MobileNativePorts;
  private readonly listeners = new Set<CoreEventListener>();

  private computers: PairedComputer[] = [];
  private activeComputerId: string | null = null;
  private pendingPairDraft: PairingDraft | null = null;
  private socket: NativeWebSocketHandle | null = null;
  private socketCleanups: Array<() => void> = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private foreground = true;
  private language: "zh" | "en" = "zh";

  private connection: ConnectionSnapshot = {
    computerId: null,
    computerName: null,
    path: "offline",
    lastOnlineAt: null,
    reconnectAttempt: 0,
    error: null,
  };

  private conversations: ConversationSummary[] = [];
  private messagesByConversation = new Map<string, ChatMessageItem[]>();
  private approvals: ApprovalCardItem[] = [];
  private tasks: TaskRunItem[] = [];
  private todos: TodoItem[] = [];
  private offlineConfig: OfflineReplyConfig = {
    enabled: false,
    syncedModels: [],
    enabledBotIds: [],
    ledger: [],
  };

  constructor(ports: MobileNativePorts) {
    this.ports = ports;
  }

  subscribe(listener: CoreEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: CoreEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  async initialize(language: "zh" | "en" = "zh"): Promise<void> {
    this.language = language;
    const rawComputers = await this.ports.sqlite.get(KEY_COMPUTERS);
    if (rawComputers) {
      const parsed = JSON.parse(rawComputers) as unknown[];
      this.computers = parsed
        .map((entry) => PairedComputerSchema.safeParse(entry))
        .filter((res): res is { success: true; data: PairedComputer } => res.success)
        .map((res) => res.data);
    }

    const storedActive = await this.ports.sqlite.get(KEY_ACTIVE_COMPUTER);
    if (storedActive && this.computers.some((c) => c.id === storedActive)) {
      this.activeComputerId = storedActive;
    } else {
      this.activeComputerId = this.computers[0]?.id ?? null;
    }

    const rawTodos = await this.ports.sqlite.get(KEY_TODOS);
    if (rawTodos) {
      this.todos = JSON.parse(rawTodos) as TodoItem[];
    }

    const rawOffline = await this.ports.sqlite.get(KEY_OFFLINE_CONFIG);
    if (rawOffline) {
      this.offlineConfig = JSON.parse(rawOffline) as OfflineReplyConfig;
    }

    this.emit({
      type: "computers.updated",
      computers: [...this.computers],
      activeId: this.activeComputerId,
    });
    this.emit({ type: "todos.updated", todos: [...this.todos] });

    if (this.activeComputerId) {
      await this.connectActive();
    }
  }

  getConnection(): ConnectionSnapshot {
    return { ...this.connection };
  }

  getComputers(): PairedComputer[] {
    return [...this.computers];
  }

  getActiveComputerId(): string | null {
    return this.activeComputerId;
  }

  getConversations(): ConversationSummary[] {
    return [...this.conversations];
  }

  getMessages(conversationId: string): ChatMessageItem[] {
    return [...(this.messagesByConversation.get(conversationId) ?? [])];
  }

  getApprovals(): ApprovalCardItem[] {
    return [...this.approvals];
  }

  getTasks(): TaskRunItem[] {
    return [...this.tasks];
  }

  getTodos(): TodoItem[] {
    return [...this.todos];
  }

  getOfflineConfig(): OfflineReplyConfig {
    return {
      ...this.offlineConfig,
      syncedModels: [...this.offlineConfig.syncedModels],
      enabledBotIds: [...this.offlineConfig.enabledBotIds],
      ledger: [...this.offlineConfig.ledger],
    };
  }

  /**
   * Parse QR or pasted pairing code into an in-memory draft.
   * Per security rules, credentials are never persisted until the 6-digit safety code is confirmed.
   */
  preparePairing(rawPayload: string): { computerName: string; safetyCode: string; relay: string } {
    let decoded: unknown;
    try {
      decoded = JSON.parse(rawPayload);
    } catch {
      throw new Error("invalid_pairing_payload");
    }
    const parsed = PairingDraftSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new Error("invalid_pairing_payload");
    }
    if (
      this.computers.length >= MAX_PAIRED_COMPUTERS &&
      !this.computers.some((c) => c.id === parsed.data.computerId)
    ) {
      throw new Error("max_paired_computers_reached");
    }
    this.pendingPairDraft = parsed.data;
    return {
      computerName: parsed.data.computerName,
      safetyCode: parsed.data.safetyCode,
      relay: parsed.data.relay,
    };
  }

  cancelPairing(): void {
    this.pendingPairDraft = null;
  }

  async confirmPairing(expectedSafetyCode: string): Promise<PairedComputer> {
    const draft = this.pendingPairDraft;
    if (!draft) throw new Error("no_pending_pairing");
    if (draft.safetyCode !== expectedSafetyCode) {
      this.pendingPairDraft = null;
      throw new Error("safety_code_mismatch");
    }

    const computer: PairedComputer = PairedComputerSchema.parse({
      id: draft.computerId,
      name: draft.computerName,
      relay: draft.relay,
      publicKey: draft.publicKey,
      safetyCode: draft.safetyCode,
      pairedAt: new Date().toISOString(),
    });

    // Persist secret credential to hardware-backed store before recording metadata.
    await this.ports.secureStore.set(`${SECRET_CREDENTIAL_PREFIX}${computer.id}`, draft.credential);
    this.pendingPairDraft = null;

    this.computers = [...this.computers.filter((c) => c.id !== computer.id), computer];
    this.activeComputerId = computer.id;
    await this.ports.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.computers));
    await this.ports.sqlite.put(KEY_ACTIVE_COMPUTER, computer.id);

    this.emit({
      type: "computers.updated",
      computers: [...this.computers],
      activeId: this.activeComputerId,
    });
    await this.connectActive();
    return computer;
  }

  async selectComputer(computerId: string): Promise<void> {
    if (!this.computers.some((c) => c.id === computerId)) {
      throw new Error("computer_not_found");
    }
    this.activeComputerId = computerId;
    await this.ports.sqlite.put(KEY_ACTIVE_COMPUTER, computerId);
    this.emit({
      type: "computers.updated",
      computers: [...this.computers],
      activeId: this.activeComputerId,
    });
    await this.connectActive();
  }

  async unpairComputer(computerId: string): Promise<void> {
    if (this.activeComputerId === computerId) {
      this.disconnectSocket();
    }
    await this.ports.secureStore.remove(`${SECRET_CREDENTIAL_PREFIX}${computerId}`);
    await this.ports.sqlite.removePrefix(`${KEY_OUTBOX_PREFIX}${computerId}:`);
    await this.ports.sqlite.remove(`${KEY_PHONE_DATA_PREFIX}${computerId}`);
    await this.ports.files.clearCache();

    this.computers = this.computers.filter((c) => c.id !== computerId);
    await this.ports.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.computers));

    if (this.activeComputerId === computerId) {
      this.activeComputerId = this.computers[0]?.id ?? null;
      if (this.activeComputerId) {
        await this.ports.sqlite.put(KEY_ACTIVE_COMPUTER, this.activeComputerId);
      } else {
        await this.ports.sqlite.remove(KEY_ACTIVE_COMPUTER);
      }
      this.updateConnection({
        computerId: this.activeComputerId,
        computerName: this.computers.find((c) => c.id === this.activeComputerId)?.name ?? null,
        path: "offline",
        error: null,
      });
    }

    this.emit({
      type: "computers.updated",
      computers: [...this.computers],
      activeId: this.activeComputerId,
    });
  }

  async setForeground(foreground: boolean): Promise<void> {
    this.foreground = foreground;
    if (foreground && this.activeComputerId && this.connection.path === "offline") {
      await this.connectActive();
    } else if (!foreground) {
      // Leave relay room cleanly on background so desktop is not stuck waiting on a frozen socket.
      this.disconnectSocket();
    }
  }

  async connectActive(): Promise<void> {
    this.disconnectSocket();
    const computer = this.computers.find((c) => c.id === this.activeComputerId);
    if (!computer) {
      this.updateConnection({
        computerId: null,
        computerName: null,
        path: "offline",
        reconnectAttempt: 0,
        error: null,
      });
      return;
    }

    const credential = await this.ports.secureStore.get(
      `${SECRET_CREDENTIAL_PREFIX}${computer.id}`,
    );
    if (!credential) {
      this.updateConnection({
        computerId: computer.id,
        computerName: computer.name,
        path: "offline",
        error: "missing_credential",
      });
      return;
    }

    this.updateConnection({
      computerId: computer.id,
      computerName: computer.name,
      path: "connecting",
      error: null,
    });

    // 1. Prefer LAN direct connection when desktop is discovered on the same local network.
    let targetUrl = computer.relay;
    let chosenPath: "lan" | "relay" = "relay";
    try {
      const endpoints = await this.ports.mdns.discover(1_500);
      const match = endpoints.find((ep) => ep.desktopId === computer.id);
      if (match) {
        targetUrl = `ws://${match.host}:${match.port}/lan`;
        chosenPath = "lan";
      }
    } catch {
      // Fall back to relay when mDNS is unavailable or timed out.
    }

    const ws = this.ports.webSocket.connect(targetUrl);
    this.socket = ws;
    this.socketCleanups = [
      ws.onOpen(() => {
        const now = new Date().toISOString();
        this.updateConnection({
          computerId: computer.id,
          computerName: computer.name,
          path: chosenPath,
          lastOnlineAt: now,
          reconnectAttempt: 0,
          error: null,
        });
        void this.registerPushTokenIfAvailable();
        void this.flushOutbox(computer.id);
      }),
      ws.onMessage((raw) => {
        this.handleIncomingFrame(raw);
      }),
      ws.onClose(() => {
        this.updateConnection({ path: "offline" });
        if (this.foreground && this.activeComputerId === computer.id) {
          this.scheduleReconnect();
        }
      }),
      ws.onError((message) => {
        this.updateConnection({ path: "offline", error: message });
      }),
    ];
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const attempt = this.connection.reconnectAttempt + 1;
    const delayMs = Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6));
    this.updateConnection({ reconnectAttempt: attempt });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectActive();
    }, delayMs);
  }

  private disconnectSocket(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const cleanup of this.socketCleanups) cleanup();
    this.socketCleanups = [];
    if (this.socket) {
      this.socket.close(1000, "client_disconnect");
      this.socket = null;
    }
  }

  private async registerPushTokenIfAvailable(): Promise<void> {
    if (!this.socket) return;
    const status = await this.ports.push.availability();
    if (status !== "ready") return;
    const token = await this.ports.push.getPushToken();
    if (!token) return;
    this.socket.send(
      JSON.stringify({
        method: "remote.session.update",
        params: {
          foreground: this.foreground,
          pushToken: token,
          language: this.language,
          directSkip: this.ports.webRtc?.supported ? null : "lan_only",
        },
      }),
    );
  }

  async sendMessage(conversationId: string, text: string): Promise<ChatMessageItem> {
    const trimmed = text.trim();
    if (!trimmed) throw new Error("empty_message");

    const clientId = this.ports.crypto.randomUuid();
    const message: ChatMessageItem = {
      id: clientId,
      clientId,
      conversationId,
      role: "user",
      senderName: this.language === "zh" ? "我" : "Me",
      text: trimmed,
      createdAt: new Date().toISOString(),
      status:
        this.connection.path === "lan" || this.connection.path === "relay" ? "sent" : "queued",
    };

    const list = [...(this.messagesByConversation.get(conversationId) ?? []), message];
    this.messagesByConversation.set(conversationId, list);
    this.emit({ type: "messages.updated", conversationId, messages: list });

    if (this.socket && (this.connection.path === "lan" || this.connection.path === "relay")) {
      this.socket.send(
        JSON.stringify({
          method: "chat.send",
          params: { conversationId, clientMessageId: clientId, text: trimmed },
        }),
      );
    } else if (this.activeComputerId) {
      await this.ports.sqlite.put(
        `${KEY_OUTBOX_PREFIX}${this.activeComputerId}:${clientId}`,
        JSON.stringify(message),
      );
    }
    return message;
  }

  private async flushOutbox(computerId: string): Promise<void> {
    if (!this.socket) return;
    const queued = await this.ports.sqlite.listPrefix(`${KEY_OUTBOX_PREFIX}${computerId}:`);
    for (const item of queued) {
      const msg = JSON.parse(item.value) as ChatMessageItem;
      this.socket.send(
        JSON.stringify({
          method: "chat.send",
          params: {
            conversationId: msg.conversationId,
            clientMessageId: msg.clientId ?? msg.id,
            text: msg.text,
          },
        }),
      );
      await this.ports.sqlite.remove(item.key);
    }
  }

  /**
   * Decide on an approval card.
   * - Offline approvals are rejected immediately (never queued).
   * - Desktop-only cards (login / outbound drafts) are rejected with explicit guidance.
   * - Dangerous or non-rememberable approvals require native biometric/PIN unlock first.
   */
  async decideApproval(
    approvalId: string,
    decision: "allow" | "allow_remember" | "deny",
  ): Promise<{ ok: boolean; error?: string }> {
    if (this.connection.path !== "lan" && this.connection.path !== "relay") {
      return { ok: false, error: "offline_approval_not_supported" };
    }
    const card = this.approvals.find((a) => a.id === approvalId);
    if (!card) return { ok: false, error: "approval_not_found" };
    if (card.desktopOnly) return { ok: false, error: "desktop_only_approval" };
    if (decision === "allow_remember" && (!card.rememberable || card.riskLevel === "dangerous")) {
      return { ok: false, error: "dangerous_action_cannot_be_remembered" };
    }

    if (decision !== "deny" && card.riskLevel === "dangerous") {
      const prompt =
        this.language === "zh"
          ? `验证身份以允许 ${card.botName} 执行危险操作`
          : `Authenticate to allow ${card.botName} to run a dangerous action`;
      const auth = await this.ports.biometric.authenticate(prompt);
      if (!auth.verified) {
        return { ok: false, error: auth.reason ?? "biometric_failed" };
      }
    }

    this.socket?.send(
      JSON.stringify({
        method: "approvals.decide",
        params: { approvalId, decision },
      }),
    );
    this.approvals = this.approvals.filter((a) => a.id !== approvalId);
    this.emit({ type: "approvals.updated", approvals: [...this.approvals] });
    return { ok: true };
  }

  async upsertTodo(input: Omit<TodoItem, "syncState" | "updatedAt">): Promise<TodoItem> {
    const online = this.connection.path === "lan" || this.connection.path === "relay";
    const todo: TodoItem = {
      ...input,
      syncState: online ? "synced" : "pending_sync",
      updatedAt: new Date().toISOString(),
    };
    this.todos = [...this.todos.filter((t) => t.id !== todo.id), todo];
    await this.ports.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.emit({ type: "todos.updated", todos: [...this.todos] });
    if (online && this.socket) {
      this.socket.send(JSON.stringify({ method: "todos.upsert", params: todo }));
    }
    return todo;
  }

  async toggleTodo(todoId: string): Promise<void> {
    const target = this.todos.find((t) => t.id === todoId);
    if (!target) return;
    await this.upsertTodo({ ...target, completed: !target.completed });
  }

  async deleteTodo(todoId: string): Promise<void> {
    this.todos = this.todos.filter((t) => t.id !== todoId);
    await this.ports.sqlite.put(KEY_TODOS, JSON.stringify(this.todos));
    this.emit({ type: "todos.updated", todos: [...this.todos] });
    if (this.socket && (this.connection.path === "lan" || this.connection.path === "relay")) {
      this.socket.send(JSON.stringify({ method: "todos.delete", params: { id: todoId } }));
    }
  }

  async getPhoneDataSwitches(computerId: string): Promise<PhoneDataSwitches> {
    const raw = await this.ports.sqlite.get(`${KEY_PHONE_DATA_PREFIX}${computerId}`);
    const saved = raw ? (JSON.parse(raw) as Partial<PhoneDataSwitches>) : {};
    return {
      computerId,
      photosEnabled: Boolean(saved.photosEnabled),
      // HarmonyOS NEXT does not expose SMS reading to third-party apps.
      smsOtpEnabled: this.ports.sms.supported ? Boolean(saved.smsOtpEnabled) : false,
      smsOtpSupported: this.ports.sms.supported,
      recentReads: Array.isArray(saved.recentReads) ? saved.recentReads : [],
    };
  }

  async setPhoneDataSwitch(
    computerId: string,
    kind: "photos" | "sms",
    enabled: boolean,
  ): Promise<PhoneDataSwitches> {
    if (kind === "sms" && !this.ports.sms.supported) {
      throw new Error("unsupported_on_harmony");
    }
    const current = await this.getPhoneDataSwitches(computerId);
    const next: PhoneDataSwitches = {
      ...current,
      photosEnabled: kind === "photos" ? enabled : current.photosEnabled,
      smsOtpEnabled: kind === "sms" ? enabled : current.smsOtpEnabled,
    };
    await this.ports.sqlite.put(`${KEY_PHONE_DATA_PREFIX}${computerId}`, JSON.stringify(next));
    this.emit({ type: "phoneData.updated", switches: next });
    return next;
  }

  /**
   * Privacy-safe local notification trigger: never puts chat or approval body in OS notifications.
   */
  async notifyEvent(
    kind: "approval" | "run_done" | "run_failed",
    botName: string,
    route: string,
  ): Promise<void> {
    const bodyMap = {
      approval: this.language === "zh" ? "有操作需要你审批" : "Approval requested",
      run_done: this.language === "zh" ? "任务已完成" : "Task completed",
      run_failed: this.language === "zh" ? "任务未完成" : "Task failed",
    } as const;
    await this.ports.push.showLocalNotice({
      id: this.ports.crypto.randomUuid(),
      title: botName || "Pi Bot",
      body: bodyMap[kind],
      channel: kind === "approval" ? "approvals" : "tasks",
      route,
    });
  }

  private handleIncomingFrame(raw: string | Uint8Array): void {
    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    let frame: { event?: string; payload?: unknown };
    try {
      frame = JSON.parse(text) as { event?: string; payload?: unknown };
    } catch {
      return;
    }
    if (frame.event === "conversations.snapshot" && Array.isArray(frame.payload)) {
      this.conversations = frame.payload as ConversationSummary[];
      this.emit({ type: "conversations.updated", conversations: [...this.conversations] });
    } else if (frame.event === "approvals.snapshot" && Array.isArray(frame.payload)) {
      this.approvals = frame.payload as ApprovalCardItem[];
      this.emit({ type: "approvals.updated", approvals: [...this.approvals] });
    } else if (frame.event === "tasks.snapshot" && Array.isArray(frame.payload)) {
      this.tasks = frame.payload as TaskRunItem[];
      this.emit({ type: "tasks.updated", tasks: [...this.tasks] });
      const active = this.tasks.find(
        (t) => t.status === "running" || t.status === "waiting_approval",
      );
      if (active && this.ports.push.updateLiveView) {
        void this.ports.push.updateLiveView({
          taskId: active.id,
          title: active.title,
          subtitle: `${active.botName} · ${active.progressText}`,
          progress: active.progressPercent,
          status: active.status === "waiting_approval" ? "waiting_approval" : "running",
        });
      }
    }
  }

  private updateConnection(patch: Partial<ConnectionSnapshot>): void {
    this.connection = { ...this.connection, ...patch };
    this.emit({ type: "connection.changed", snapshot: { ...this.connection } });
  }

  async dispose(): Promise<void> {
    this.disconnectSocket();
    await this.ports.sqlite.close();
  }
}
