import { deviceInfo } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { t } from '../I18n';
import {
  decodePairingCode,
  DecodedPairingInfo,
  pairWithDesktop,
  PairWithDesktopResult,
} from '../pibot_link_bundle';
import {
  ConversationView,
  OfflineLedgerEntry,
  PairedComputerView,
  TodoView,
} from '../model/ViewModels';
import { OfflineManifestData, PendingOfflineTurn, QueuedTodoOp } from '../model/RpcTypes';
import {
  KEY_ACTIVE_COMPUTER,
  KEY_APPEARANCE_PREF,
  KEY_COMPUTERS,
  KEY_CONVERSATIONS,
  KEY_HISTORY_PREFIX,
  KEY_LANGUAGE_PREF,
  KEY_NOTIFY_ENABLED,
  KEY_OFFLINE_LEDGER,
  KEY_OFFLINE_MANIFEST,
  KEY_OFFLINE_UPLOADS,
  KEY_OUTBOX,
  KEY_PHONE_PHOTOS_PREFIX,
  KEY_TODO_QUEUE,
  KEY_TODOS,
  SECRET_CRED_PREFIX,
} from '../model/StoreKeys';
import { StoreContext } from './StoreContext';

export class BootstrapPairingService {
  private readonly ctx: StoreContext;

  constructor(ctx: StoreContext) {
    this.ctx = ctx;
  }

  async bootstrap(): Promise<void> {
    await this.ctx.sqlite.open();
    const rawComputers = await this.ctx.sqlite.get(KEY_COMPUTERS);
    if (rawComputers) {
      try {
        this.ctx.computers = JSON.parse(rawComputers) as Array<PairedComputerView>;
      } catch {
        // A corrupted cache must not crash startup; the pairings can be redone.
        this.ctx.computers = [];
      }
    }
    const storedActive = await this.ctx.sqlite.get(KEY_ACTIVE_COMPUTER);
    this.ctx.activeComputerId = storedActive ?? (this.ctx.computers[0]?.id ?? null);

    const rawNotify = await this.ctx.sqlite.get(KEY_NOTIFY_ENABLED);
    this.ctx.notificationsEnabled = rawNotify === null ? true : rawNotify === '1';

    const rawLang = await this.ctx.sqlite.get(KEY_LANGUAGE_PREF);
    if (rawLang === 'zh' || rawLang === 'en' || rawLang === 'system') {
      this.ctx.languagePref = rawLang;
    }
    this.ctx.applyLanguagePref();

    const rawAppearance = await this.ctx.sqlite.get(KEY_APPEARANCE_PREF);
    if (rawAppearance === 'light' || rawAppearance === 'dark' || rawAppearance === 'system') {
      this.ctx.appearancePref = rawAppearance;
    }
    this.ctx.applyAppearancePref();
    await this.ctx.loadCachedLanguagePacks();

    const rawConvs = await this.ctx.sqlite.get(KEY_CONVERSATIONS);
    if (rawConvs) {
      try {
        this.ctx.conversations = JSON.parse(rawConvs) as Array<ConversationView>;
      } catch {
        // Ignore corrupted conversation cache.
      }
    }

    const rawTodos = await this.ctx.sqlite.get(KEY_TODOS);
    if (rawTodos) {
      try {
        this.ctx.todos = JSON.parse(rawTodos) as Array<TodoView>;
      } catch {
        // Corrupted local copy; the desktop list is fetched again on connect.
        this.ctx.todos = [];
      }
    }

    const rawOffline = await this.ctx.sqlite.get(KEY_OFFLINE_MANIFEST);
    if (rawOffline) {
      try {
        this.ctx.offlineManifest = JSON.parse(rawOffline) as OfflineManifestData;
      } catch {
        // Ignore corrupted offline manifest cache.
      }
    }

    const rawTodoQueue = await this.ctx.sqlite.get(KEY_TODO_QUEUE);
    if (rawTodoQueue) {
      try {
        const parsed = JSON.parse(rawTodoQueue) as Array<QueuedTodoOp>;
        if (Array.isArray(parsed)) this.ctx.todoQueue = parsed;
      } catch {
        this.ctx.todoQueue = [];
      }
    }

    const rawLedger = await this.ctx.sqlite.get(KEY_OFFLINE_LEDGER);
    if (rawLedger) {
      try {
        const parsed = JSON.parse(rawLedger) as Array<OfflineLedgerEntry>;
        if (Array.isArray(parsed)) this.ctx.offlineLedger = parsed;
      } catch {
        this.ctx.offlineLedger = [];
      }
    }

    const rawUploads = await this.ctx.sqlite.get(KEY_OFFLINE_UPLOADS);
    if (rawUploads) {
      try {
        const parsed = JSON.parse(rawUploads) as Array<PendingOfflineTurn>;
        if (Array.isArray(parsed)) this.ctx.pendingOfflineUploads = parsed;
      } catch {
        this.ctx.pendingOfflineUploads = [];
      }
    }

    this.ctx.notify();
    this.ctx.registerNetMonitor();
    // Probe Push Kit availability in the background so it never delays startup or WebSocket connect.
    this.ctx.pushLiveView.availability().then((avail) => {
      this.ctx.pushAvailability = avail;
      this.ctx.notify();
    });
    if (this.ctx.activeComputerId) {
      await this.ctx.connectActive();
    }
  }

  decodeQrPreview(qr: string): DecodedPairingInfo {
    return decodePairingCode(qr);
  }

  private resolveDeviceName(): string {
    const raw = (deviceInfo.marketName || deviceInfo.productModel || '')
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
      .trim()
      .slice(0, 80);
    return raw || t('phone');
  }

  /**
   * Perform real `@pibot/link` Noise IKpsk2 pairing handshake against Pi Bot Desktop.
   */
  async performRealPairing(
    qr: string,
    onStage?: (stage: string) => void,
  ): Promise<PairWithDesktopResult> {
    return await pairWithDesktop(
      qr,
      this.resolveDeviceName(),
      (url: string) => this.ctx.network.connectWebSocket(url),
      (length: number) => this.ctx.crypto.randomBytes(length),
      onStage,
    );
  }

  async confirmPairing(
    computer: PairedComputerView,
    credentialJson: string,
  ): Promise<void> {
    await this.ctx.secureStore.set(`${SECRET_CRED_PREFIX}${computer.id}`, credentialJson);
    this.ctx.computers = this.ctx.computers.filter((c) => c.id !== computer.id);
    this.ctx.computers.push(computer);
    this.ctx.activeComputerId = computer.id;
    await this.ctx.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.ctx.computers));
    await this.ctx.sqlite.put(KEY_ACTIVE_COMPUTER, computer.id);
    this.ctx.notify();
    // Connect in background so PairingPage navigates to Index immediately (~30ms instead of blocking ~5s).
    this.ctx.connectActive();
  }


  async unpairComputer(computerId: string): Promise<void> {
    const wasActive = this.ctx.activeComputerId === computerId;
    if (wasActive && this.ctx.session) {
      this.ctx.session.close();
      this.ctx.session = null;
    }
    await this.ctx.secureStore.remove(`${SECRET_CRED_PREFIX}${computerId}`);
    await this.ctx.sqlite.remove(`${KEY_PHONE_PHOTOS_PREFIX}${computerId}`);
    await this.ctx.clearOfflineSecrets();
    if (wasActive) {
      // Everything cached below came from this computer.
      await this.ctx.sqlite.remove(KEY_CONVERSATIONS);
      await this.ctx.sqlite.remove(KEY_OUTBOX);
      await this.ctx.sqlite.remove(KEY_TODOS);
      await this.ctx.sqlite.remove(KEY_TODO_QUEUE);
      await this.ctx.sqlite.removePrefix(KEY_HISTORY_PREFIX);
      this.ctx.todoQueue = [];
      this.ctx.messagesByConv.clear();
      this.ctx.controlsByConv.clear();
      this.ctx.activeRunIdByConv.clear();
      this.ctx.todos = [];
      this.ctx.heldPlans = [];
      this.ctx.tasks = [];
    }
    await this.ctx.mediaFiles.clearCache();

    this.ctx.computers = this.ctx.computers.filter((c) => c.id !== computerId);
    await this.ctx.sqlite.put(KEY_COMPUTERS, JSON.stringify(this.ctx.computers));
    if (wasActive) {
      this.ctx.activeComputerId = this.ctx.computers[0]?.id ?? null;
      if (this.ctx.activeComputerId) {
        await this.ctx.sqlite.put(KEY_ACTIVE_COMPUTER, this.ctx.activeComputerId);
      } else {
        await this.ctx.sqlite.remove(KEY_ACTIVE_COMPUTER);
      }
      this.ctx.connectionPath = 'offline';
      this.ctx.conversations = [];
      this.ctx.approvals = [];
    }
    this.ctx.notify();
  }


}
