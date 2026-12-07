import type { MobileNativePorts } from "../ports/native-ports.ts";
import { type CoreEvent, MobileCoreRuntime } from "../runtime/mobile-core-runtime.ts";
import type { TodoItem } from "../runtime/models.ts";

export interface BridgeRequest {
  id: string;
  method: string;
  params?: Record<string, unknown>;
}

export interface BridgeResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

/**
 * Bidirectional JSON-RPC bridge between the HarmonyOS ArkTS UI shell
 * and the platform-independent `@pibot/mobile-core` runtime.
 */
export class MobileCoreBridge {
  readonly runtime: MobileCoreRuntime;

  constructor(ports: MobileNativePorts, onEvent: (event: CoreEvent) => void) {
    this.runtime = new MobileCoreRuntime(ports);
    this.runtime.subscribe(onEvent);
  }

  async dispatch(request: BridgeRequest): Promise<BridgeResponse> {
    const params = request.params ?? {};
    try {
      const result = await this.handle(request.method, params);
      return { id: request.id, ok: true, result };
    } catch (error) {
      return {
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async handle(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "bootstrap":
        await this.runtime.initialize(params.language === "en" ? "en" : "zh");
        return {
          connection: this.runtime.getConnection(),
          computers: this.runtime.getComputers(),
          activeComputerId: this.runtime.getActiveComputerId(),
          conversations: this.runtime.getConversations(),
          approvals: this.runtime.getApprovals(),
          tasks: this.runtime.getTasks(),
          todos: this.runtime.getTodos(),
          offlineConfig: this.runtime.getOfflineConfig(),
        };
      case "pair.prepare":
        return this.runtime.preparePairing(String(params.payload ?? ""));
      case "pair.confirm":
        return await this.runtime.confirmPairing(String(params.safetyCode ?? ""));
      case "pair.cancel":
        this.runtime.cancelPairing();
        return { ok: true };
      case "devices.select":
        await this.runtime.selectComputer(String(params.computerId ?? ""));
        return { ok: true };
      case "devices.unpair":
        await this.runtime.unpairComputer(String(params.computerId ?? ""));
        return { ok: true };
      case "session.setForeground":
        await this.runtime.setForeground(Boolean(params.foreground));
        return { ok: true };
      case "chat.messages":
        return this.runtime.getMessages(String(params.conversationId ?? ""));
      case "chat.send":
        return await this.runtime.sendMessage(
          String(params.conversationId ?? ""),
          String(params.text ?? ""),
        );
      case "approvals.decide":
        return await this.runtime.decideApproval(
          String(params.approvalId ?? ""),
          params.decision as "allow" | "allow_remember" | "deny",
        );
      case "todos.upsert":
        return await this.runtime.upsertTodo(
          params.todo as Omit<TodoItem, "syncState" | "updatedAt">,
        );
      case "todos.toggle":
        await this.runtime.toggleTodo(String(params.todoId ?? ""));
        return { ok: true };
      case "todos.delete":
        await this.runtime.deleteTodo(String(params.todoId ?? ""));
        return { ok: true };
      case "phoneData.get":
        return await this.runtime.getPhoneDataSwitches(String(params.computerId ?? ""));
      case "phoneData.set":
        return await this.runtime.setPhoneDataSwitch(
          String(params.computerId ?? ""),
          params.kind === "sms" ? "sms" : "photos",
          Boolean(params.enabled),
        );
      case "dispose":
        await this.runtime.dispose();
        return { ok: true };
      default:
        throw new Error(`unknown_bridge_method:${method}`);
    }
  }
}
