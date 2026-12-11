import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PickedAttachment } from '../adapters/MediaFileShareAdapter';
import { getLanguage } from '../core/I18n';
import { PiBotStore } from '../core/PiBotStore';
import {
  ConversationView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

@Entry
@Component
struct ShareReceivePage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State uiLang: 'zh' | 'en' = getLanguage();
  @State conversations: Array<ConversationView> = [];
  @State shareText: string = '';
  @State attachments: Array<PickedAttachment> = [];
  @State sending: boolean = false;
  @State notice: string = '';

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private l(zh: string, en: string): string {
    return this.uiLang === 'en' ? en : zh;
  }

  private isOnline(): boolean {
    const path = PiBotStore.get().connectionPath;
    return path === 'lan' || path === 'punched' || path === 'direct' || path === 'relay';
  }

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    const store = PiBotStore.get();
    this.conversations = [...store.conversations];
    const incoming = store.pendingShare;
    if (incoming) {
      this.shareText = incoming.text ?? '';
      this.attachments = store.mediaFiles.attachmentsFromUris(incoming.uris, 'share').slice(0, 5);
    }
  }

  private leave(): void {
    PiBotStore.get().pendingShare = null;
    router.replaceUrl({ url: 'pages/Index' });
  }

  private async sendTo(conv: ConversationView): Promise<void> {
    if (this.sending) return;
    // Files can only be uploaded over a live link; never drop them silently.
    if (this.attachments.length > 0 && !this.isOnline()) {
      this.notice = this.l(
        '电脑未连接，附件暂时无法发送。请连上电脑后再分享。',
        'The computer is not connected, so attachments cannot be sent yet. Share again once connected.',
      );
      return;
    }
    if (!this.shareText.trim() && this.attachments.length === 0) {
      this.leave();
      return;
    }
    this.sending = true;
    try {
      await PiBotStore.get().sendMessage(conv.id, this.shareText, this.attachments);
      this.leave();
    } finally {
      this.sending = false;
    }
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 12 }) {
        Button(this.l('取消', 'Cancel'))
          .fontSize(13)
          .backgroundColor(this.colors().bubble)
          .fontColor(this.colors().textPrimary)
          .onClick(() => this.leave())
        Text(this.l('分享到 Pi Bot', 'Share to Pi Bot'))
          .fontSize(18)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
      }
      .width('100%')
      .padding(14)

      if (this.shareText.length > 0 || this.attachments.length > 0) {
        Column({ space: 6 }) {
          if (this.shareText.length > 0) {
            Text(this.shareText)
              .fontSize(13)
              .maxLines(6)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(this.colors().textSecondary)
              .width('100%')
          }
          ForEach(this.attachments, (att: PickedAttachment) => {
            Text(`📎 ${att.name}`)
              .fontSize(12.5)
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
              .fontColor(this.colors().textPrimary)
              .width('100%')
          }, (att: PickedAttachment) => att.id)
        }
        .padding(12)
        .backgroundColor(this.colors().card)
        .borderRadius(10)
        .margin({ left: 16, right: 16 })
      }

      if (this.notice.length > 0) {
        Text(this.notice)
          .fontSize(12.5)
          .fontColor(this.colors().danger)
          .padding({ left: 16, right: 16 })
          .width('100%')
      }

      Text(this.l('选择要发送的 Bot 或群', 'Choose a Bot or group'))
        .fontSize(14)
        .fontColor(this.colors().textSecondary)
        .padding({ left: 16, right: 16 })

      List({ space: 8 }) {
        ForEach(this.conversations, (conv: ConversationView) => {
          ListItem() {
            Row() {
              Text(conv.name)
                .fontSize(15)
                .fontColor(this.colors().textPrimary)
              Blank()
              Button(this.sending ? this.l('发送中…', 'Sending…') : this.l('发送', 'Send'))
                .fontSize(12)
                .enabled(!this.sending)
                .backgroundColor(this.colors().brand)
                .fontColor(this.colors().onTone)
                .onClick(() => {
                  this.sendTo(conv);
                })
            }
            .width('100%')
            .padding(14)
            .backgroundColor(this.colors().card)
            .borderRadius(12)
          }
        }, (conv: ConversationView) => conv.id)
      }
      .padding({ left: 16, right: 16 })
      .layoutWeight(1)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
