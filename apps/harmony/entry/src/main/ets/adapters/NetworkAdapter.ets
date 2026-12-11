import { webSocket, mdns } from '@kit.NetworkKit';
import { common } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

export interface DiscoveredLanEndpoint {
  desktopId: string;
  host: string;
  port: number;
}

export interface HarmonyWebSocketHandle {
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  onError(listener: (message: string) => void): () => void;
}

class HarmonyWebSocketImpl implements HarmonyWebSocketHandle {
  private readonly ws: webSocket.WebSocket;
  private readonly openListeners: Array<() => void> = [];
  private readonly messageListeners: Array<(data: string | Uint8Array) => void> = [];
  private readonly closeListeners: Array<(code: number, reason: string) => void> = [];
  private readonly errorListeners: Array<(message: string) => void> = [];
  private readonly sendQueue: Array<string | ArrayBuffer> = [];
  private sending: boolean = false;
  private closed: boolean = false;

  constructor(url: string) {
    this.ws = webSocket.createWebSocket();
    hilog.info(0x0000, 'PiBotLink', 'ws.init host=%{public}s', url.split('?')[0]);
    this.ws.on('open', () => {
      hilog.info(0x0000, 'PiBotLink', 'ws.open');
      for (const fn of this.openListeners) fn();
    });
    this.ws.on('message', (_err, value: string | ArrayBuffer) => {
      const payload: string | Uint8Array =
        typeof value === 'string' ? value : new Uint8Array(value);
      const len = typeof payload === 'string' ? payload.length : payload.byteLength;
      hilog.info(0x0000, 'PiBotLink', 'ws.recv type=%{public}s len=%{public}d', typeof payload, len);
      for (const fn of this.messageListeners) fn(payload);
    });
    this.ws.on('close', (_err, value: webSocket.CloseResult) => {
      this.closed = true;
      this.sendQueue.length = 0;
      hilog.info(0x0000, 'PiBotLink', 'ws.close code=%{public}d reason=%{public}s', value.code, value.reason);
      for (const fn of this.closeListeners) fn(value.code, value.reason);
    });
    this.ws.on('error', (err) => {
      const msg = err ? `${err.code ?? ''}:${err.message ?? ''}` : 'websocket_error';
      hilog.error(0x0000, 'PiBotLink', 'ws.error %{public}s', msg);
      for (const fn of this.errorListeners) fn(msg);
    });
    this.ws.connect(url).catch((err: Error) => {
      const msg = err?.message ?? 'ws_connect_failed';
      hilog.error(0x0000, 'PiBotLink', 'ws.connect.reject %{public}s', msg);
      for (const fn of this.errorListeners) fn(msg);
    });
  }

  private drainSendQueue(): void {
    if (this.sending || this.closed) return;
    const next = this.sendQueue.shift();
    if (next === undefined) return;
    this.sending = true;
    this.ws.send(next).then(() => {
      this.sending = false;
      this.drainSendQueue();
    }).catch((err: Error) => {
      this.sending = false;
      hilog.error(0x0000, 'PiBotLink', 'ws.send.reject %{public}s', err?.message ?? 'send_failed');
      this.drainSendQueue();
    });
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    if (this.closed) return;
    if (typeof data === 'string') {
      hilog.info(0x0000, 'PiBotLink', 'ws.send text len=%{public}d', data.length);
      this.sendQueue.push(data);
    } else if (data instanceof ArrayBuffer) {
      hilog.info(0x0000, 'PiBotLink', 'ws.send ab len=%{public}d', data.byteLength);
      this.sendQueue.push(data.slice(0));
    } else {
      const exact: ArrayBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      hilog.info(0x0000, 'PiBotLink', 'ws.send bin len=%{public}d', exact.byteLength);
      this.sendQueue.push(exact);
    }
    this.drainSendQueue();
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.sendQueue.length = 0;
    const opts: webSocket.WebSocketCloseOptions = {
      code: code ?? 1000,
      reason: reason ?? 'normal_closure',
    };
    this.ws.close(opts);
  }

  onOpen(listener: () => void): () => void {
    this.openListeners.push(listener);
    return () => {
      const idx = this.openListeners.indexOf(listener);
      if (idx >= 0) this.openListeners.splice(idx, 1);
    };
  }

  onMessage(listener: (data: string | Uint8Array) => void): () => void {
    this.messageListeners.push(listener);
    return () => {
      const idx = this.messageListeners.indexOf(listener);
      if (idx >= 0) this.messageListeners.splice(idx, 1);
    };
  }

  onClose(listener: (code: number, reason: string) => void): () => void {
    this.closeListeners.push(listener);
    return () => {
      const idx = this.closeListeners.indexOf(listener);
      if (idx >= 0) this.closeListeners.splice(idx, 1);
    };
  }

  onError(listener: (message: string) => void): () => void {
    this.errorListeners.push(listener);
    return () => {
      const idx = this.errorListeners.indexOf(listener);
      if (idx >= 0) this.errorListeners.splice(idx, 1);
    };
  }
}

/**
 * WebSocket (Relay + LAN) and mDNS local discovery via HarmonyOS NetworkKit.
 */
export class NetworkAdapter {
  private readonly context: common.UIAbilityContext;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  connectWebSocket(url: string): HarmonyWebSocketHandle {
    return new HarmonyWebSocketImpl(url);
  }

  discoverLan(timeoutMs: number): Promise<Array<DiscoveredLanEndpoint>> {
    return new Promise((resolve) => {
      const results: Array<DiscoveredLanEndpoint> = [];
      try {
        const discovery = mdns.createDiscoveryService(this.context, '_pibot._tcp');
        discovery.on('serviceFound', (info: mdns.LocalServiceInfo) => {
          mdns.resolveLocalService(this.context, info).then((resolved) => {
            const host = resolved.host?.address ?? '';
            const port = resolved.port ?? 0;
            if (host && port > 0) {
              results.push({
                desktopId: resolved.serviceName,
                host,
                port,
              });
            }
          }).catch(() => {
            // Ignore unresolvable LAN entries; relay remains available.
          });
        });
        discovery.startSearchingMDNS();
        setTimeout(() => {
          try {
            discovery.stopSearchingMDNS();
          } catch {
            // Best-effort stop.
          }
          resolve(results);
        }, timeoutMs);
      } catch {
        resolve(results);
      }
    });
  }
}
