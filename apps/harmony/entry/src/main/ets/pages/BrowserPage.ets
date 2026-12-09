import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { getLanguage, t } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';

interface BrowserPageParams {
  botId: string;
  botName?: string;
  topicId?: string;
}

interface BrowserFrameRpcParams {
  botId: string;
  after: number;
}

interface BrowserFrameResult {
  seq?: number;
  tabId?: string;
  url?: string;
  title?: string;
  data?: string;
  image?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  takeover?: boolean;
  none?: boolean;
}

interface BrowserTakeoverParams {
  botId: string;
  on: boolean;
  conversationId?: string;
}

interface BrowserNavigateParams {
  botId: string;
  tabId: string;
  action: 'url' | 'back' | 'forward' | 'reload';
  url?: string;
}

interface BrowserClickEvent {
  type: 'click';
  x: number;
  y: number;
}

interface BrowserScrollEvent {
  type: 'scroll';
  dx: number;
  dy: number;
}

interface BrowserTextEvent {
  type: 'text';
  text: string;
}

interface BrowserInputRpcParams {
  botId: string;
  tabId: string;
  seq: number;
  event: BrowserClickEvent | BrowserScrollEvent | BrowserTextEvent;
}

interface BrowserStopParams {
  botId: string;
}

@Entry
@Component
struct BrowserPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State botId: string = '';
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State botName: string = t('browserDefaultTitle');
  @State topicId: string = '';
  @State tabId: string = '';
  @State frameSeq: number = 0;
  @State frameUrl: string = '';
  @State frameDataUrl: string = '';
  @State frameWidth: number = 1280;
  @State frameHeight: number = 800;
  @State takenOver: boolean = false;
  @State urlDraft: string = '';
  @State inputDraft: string = '';
  @State busy: boolean = false;
  @State statusText: string = t('browserLoading');

  private alive: boolean = false;
  private viewWidth: number = 360;
  private viewHeight: number = 480;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    this.botName = this.tr('browserDefaultTitle');
    this.statusText = this.tr('browserLoading');
    const params = router.getParams() as BrowserPageParams | undefined;
    if (params) {
      this.botId = params.botId;
      if (params.botName) this.botName = `${params.botName} · ${this.tr('browserDefaultTitle')}`;
      if (params.topicId) this.topicId = params.topicId;
    }
    this.alive = true;
    this.pollFrames();
  }

  aboutToDisappear(): void {
    this.alive = false;
    if (this.botId) {
      const stopParams: BrowserStopParams = { botId: this.botId };
      PiBotStore.get().callRpcJson('remote.browser.stop', JSON.stringify(stopParams)).catch(() => {});
    }
  }

  private async pollFrames(): Promise<void> {
    const store = PiBotStore.get();
    while (this.alive && this.botId) {
      try {
        const params: BrowserFrameRpcParams = { botId: this.botId, after: this.frameSeq };
        const raw = await store.callRpcJson('remote.browser.frame', JSON.stringify(params));
        if (!this.alive) break;
        if (!raw) {
          this.statusText = this.tr('offline');
          await new Promise<void>((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        const res = JSON.parse(raw) as BrowserFrameResult;
        if (typeof res.seq === 'number' && res.seq > this.frameSeq) {
          this.frameSeq = res.seq;
        }
        if (res.tabId) this.tabId = res.tabId;
        if (typeof res.takeover === 'boolean') this.takenOver = res.takeover;
        if (res.url && res.url !== this.frameUrl) {
          this.frameUrl = res.url;
          if (!this.takenOver) this.urlDraft = res.url;
        }
        if (typeof res.width === 'number' && res.width > 0) this.frameWidth = res.width;
        if (typeof res.height === 'number' && res.height > 0) this.frameHeight = res.height;
        const b64 = res.data ?? res.image ?? '';
        if (b64.length > 0) {
          const mime = res.mimeType ?? 'image/jpeg';
          this.frameDataUrl = b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`;
          this.statusText = '';
        } else if (res.none && !this.frameDataUrl) {
          this.statusText = this.tr('browserWaitingFrame');
        }
      } catch {
        if (!this.alive) break;
        this.statusText = this.tr('browserWaitingRefresh');
        await new Promise<void>((resolve) => setTimeout(resolve, 1200));
      }
    }
  }

  private async toggleTakeover(): Promise<void> {
    if (this.busy || !this.botId) return;
    this.busy = true;
    const nextOn = !this.takenOver;
    try {
      const params: BrowserTakeoverParams = {
        botId: this.botId,
        on: nextOn,
        conversationId: this.topicId || undefined,
      };
      await PiBotStore.get().callRpcJson('remote.browser.takeover', JSON.stringify(params));
      this.takenOver = nextOn;
      if (nextOn) this.urlDraft = this.frameUrl;
    } finally {
      this.busy = false;
    }
  }

  private async doNavigate(action: 'url' | 'back' | 'forward' | 'reload', url?: string): Promise<void> {
    if (!this.takenOver || !this.tabId || this.busy) return;
    this.busy = true;
    try {
      const params: BrowserNavigateParams = {
        botId: this.botId,
        tabId: this.tabId,
        action,
        url,
      };
      await PiBotStore.get().callRpcJson('remote.browser.navigate', JSON.stringify(params));
    } finally {
      this.busy = false;
    }
  }

  private async sendClick(localX: number, localY: number): Promise<void> {
    if (
      !this.takenOver ||
      !this.tabId ||
      this.viewWidth <= 0 ||
      this.viewHeight <= 0 ||
      this.frameWidth <= 0 ||
      this.frameHeight <= 0
    ) {
      return;
    }
    // Image uses ImageFit.Contain: subtract centered letterbox bars before mapping to frame coords.
    const scale = Math.min(this.viewWidth / this.frameWidth, this.viewHeight / this.frameHeight);
    const drawW = this.frameWidth * scale;
    const drawH = this.frameHeight * scale;
    const offsetX = (this.viewWidth - drawW) / 2;
    const offsetY = (this.viewHeight - drawH) / 2;
    if (
      localX < offsetX ||
      localX > offsetX + drawW ||
      localY < offsetY ||
      localY > offsetY + drawH
    ) {
      return;
    }
    const x = Math.max(0, Math.min(this.frameWidth, Math.round((localX - offsetX) / scale)));
    const y = Math.max(0, Math.min(this.frameHeight, Math.round((localY - offsetY) / scale)));
    const params: BrowserInputRpcParams = {
      botId: this.botId,
      tabId: this.tabId,
      seq: this.frameSeq,
      event: { type: 'click', x, y },
    };
    PiBotStore.get().callRpcJson('remote.browser.input', JSON.stringify(params)).catch(() => {});
  }

  private async sendScroll(dy: number): Promise<void> {
    if (!this.takenOver || !this.tabId) return;
    const params: BrowserInputRpcParams = {
      botId: this.botId,
      tabId: this.tabId,
      seq: this.frameSeq,
      event: { type: 'scroll', dx: 0, dy },
    };
    PiBotStore.get().callRpcJson('remote.browser.input', JSON.stringify(params)).catch(() => {});
  }

  private async sendText(): Promise<void> {
    const text = this.inputDraft;
    if (!this.takenOver || !this.tabId || !text) return;
    this.inputDraft = '';
    const params: BrowserInputRpcParams = {
      botId: this.botId,
      tabId: this.tabId,
      seq: this.frameSeq,
      event: { type: 'text', text },
    };
    PiBotStore.get().callRpcJson('remote.browser.input', JSON.stringify(params)).catch(() => {});
  }

  build() {
    Column() {
      // NavBar
      Row({ space: 10 }) {
        Button({ type: ButtonType.Circle }) {
          PiBotIcon({
            name: 'back',
            iconColor: this.colors().textPrimary,
            iconSize: 20,
            iconStrokeWidth: 2,
          })
        }
        .width(36)
        .height(36)
        .backgroundColor(Color.Transparent)
        .onClick(() => {
          router.back();
        })

        Text(this.botName)
          .fontSize(17)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .layoutWeight(1)

        Button(this.takenOver ? this.tr('browserRelease') : this.tr('browserTakeover'))
          .height(32)
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .enabled(!this.busy)
          .backgroundColor(
            this.takenOver ? this.colors().approvalsTint.fill : this.colors().accent,
          )
          .fontColor(this.colors().onTone)
          .borderRadius(16)
          .padding({ left: 12, right: 12 })
          .onClick(() => {
            this.toggleTakeover();
          })
      }
      .width('100%')
      .padding({ left: 10, right: 14, top: this.statusBarHeight + 6, bottom: 10 })
      .backgroundColor(this.colors().card)
      .border({ width: { bottom: 0.5 }, color: this.colors().border })

      // Address bar
      Row({ space: 6 }) {
        if (this.takenOver) {
          Button({ type: ButtonType.Circle }) {
            PiBotIcon({ name: 'back', iconColor: this.colors().textPrimary, iconSize: 16, iconStrokeWidth: 2 })
          }
          .width(32)
          .height(32)
          .backgroundColor(this.colors().bubble)
          .onClick(() => this.doNavigate('back'))

          Button({ type: ButtonType.Circle }) {
            PiBotIcon({ name: 'refresh', iconColor: this.colors().textPrimary, iconSize: 15, iconStrokeWidth: 2 })
          }
          .width(32)
          .height(32)
          .backgroundColor(this.colors().bubble)
          .onClick(() => this.doNavigate('reload'))
        }

        TextInput({
          placeholder: this.tr('browserAddressPlaceholder'),
          text: this.takenOver ? this.urlDraft : this.frameUrl,
        })
          .height(36)
          .fontSize(13)
          .enabled(this.takenOver)
          .fontColor(this.colors().textPrimary)
          .placeholderColor(this.colors().textSecondary)
          .backgroundColor(this.colors().bubble)
          .borderRadius(18)
          .padding({ left: 12, right: 12 })
          .layoutWeight(1)
          .onChange((val: string) => {
            if (this.takenOver) this.urlDraft = val;
          })
          .onSubmit(() => {
            if (this.takenOver && this.urlDraft.trim()) {
              this.doNavigate('url', this.urlDraft.trim());
            }
          })
      }
      .width('100%')
      .padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .backgroundColor(this.colors().card)

      // Live frame area
      Stack({ alignContent: Alignment.Center }) {
        if (this.frameDataUrl.length > 0) {
          Image(this.frameDataUrl)
            .width('100%')
            .height('100%')
            .objectFit(ImageFit.Contain)
            .onAreaChange((_oldVal, newVal) => {
              this.viewWidth = Number(newVal.width) || 360;
              this.viewHeight = Number(newVal.height) || 480;
            })
            .onClick((event: ClickEvent) => {
              this.sendClick(event.x, event.y);
            })
        } else {
          Column({ space: 10 }) {
            PiBotIcon({
              name: 'globe',
              iconColor: this.colors().textSecondary,
              iconSize: 36,
              iconStrokeWidth: 1.5,
            })
            Text(this.statusText)
              .fontSize(14)
              .fontColor(this.colors().textSecondary)
          }
        }
      }
      .width('100%')
      .layoutWeight(1)
      .backgroundColor(this.colors().canvasBg)

      // Takeover input & scroll bar
      if (this.takenOver) {
        Row({ space: 8 }) {
          Button('↑')
            .width(34)
            .height(34)
            .fontSize(14)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(17)
            .onClick(() => this.sendScroll(-320))
          Button('↓')
            .width(34)
            .height(34)
            .fontSize(14)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(17)
            .onClick(() => this.sendScroll(320))
          TextInput({ placeholder: this.tr('browserInputPlaceholder'), text: this.inputDraft })
            .height(36)
            .fontSize(14)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .borderRadius(18)
            .padding({ left: 12, right: 12 })
            .layoutWeight(1)
            .onChange((val: string) => {
              this.inputDraft = val;
            })
          Button(this.tr('browserSend'))
            .height(36)
            .fontSize(13)
            .backgroundColor(this.colors().accent)
            .fontColor(this.colors().onTone)
            .borderRadius(18)
            .padding({ left: 14, right: 14 })
            .onClick(() => this.sendText())
        }
        .width('100%')
        .padding({ left: 12, right: 12, top: 8, bottom: 22 })
        .backgroundColor(this.colors().card)
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
