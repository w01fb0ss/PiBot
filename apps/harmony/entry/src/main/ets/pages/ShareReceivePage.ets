import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { ConversationView, PiBotStore } from '../core/PiBotStore';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

@Entry
@Component
struct ShareReceivePage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State conversations: Array<ConversationView> = [];
  @State sharePreview: string = '';

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  aboutToAppear(): void {
    const store = PiBotStore.get();
    this.conversations = [...store.conversations];
    const incoming = store.pendingShare;
    if (incoming) {
      const parts: Array<string> = [];
      if (incoming.text) parts.push(incoming.text);
      if (incoming.uris.length > 0) parts.push(`附件 ${incoming.uris.length} 个`);
      this.sharePreview = parts.join('\n');
    }
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 12 }) {
        Button('取消')
          .fontSize(13)
          .backgroundColor(this.colors().bubble)
          .fontColor(this.colors().textPrimary)
          .onClick(() => {
            PiBotStore.get().pendingShare = null;
            router.replaceUrl({ url: 'pages/Index' });
          })
        Text('分享到 Pi Bot')
          .fontSize(18)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
      }
      .width('100%')
      .padding(14)

      if (this.sharePreview) {
        Text(this.sharePreview)
          .fontSize(13)
          .fontColor(this.colors().textSecondary)
          .padding(12)
          .backgroundColor(this.colors().card)
          .borderRadius(10)
          .margin({ left: 16, right: 16 })
      }

      Text('选择要发送的 Bot 或群')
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
              Button('发送')
                .fontSize(12)
                .backgroundColor(this.colors().brand)
                .fontColor(this.colors().onTone)
                .onClick(async () => {
                  const store = PiBotStore.get();
                  if (store.pendingShare?.text) {
                    await store.sendMessage(conv.id, store.pendingShare.text);
                  }
                  store.pendingShare = null;
                  router.replaceUrl({ url: 'pages/Index' });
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
