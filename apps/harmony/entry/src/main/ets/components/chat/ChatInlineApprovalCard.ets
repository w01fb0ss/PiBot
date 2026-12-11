import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotStore } from '../../core/PiBotStore';
import { ApprovalView } from '../../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { t } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';

@Component
export struct ChatInlineApprovalCard {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop approval: ApprovalView = {
    id: '',
    botId: '',
    botName: '',
    actionTitle: '',
    summary: '',
    riskLevel: 'standard',
    desktopOnly: false,
    rememberable: false,
    allowRunAvailable: false,
    preauthorizeAvailable: false,
    windowsConsentOffer: false,
    policySteps: [],
    createdAt: '',
  };

  onToast?: (msg: string) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  build() {
    Column({ space: 8 }) {
      Row({ space: 8 }) {
        PiBotIcon({
          name: 'shield',
          iconColor:
            this.approval.riskLevel === 'dangerous'
              ? this.colors().danger
              : this.colors().approvalsTint.ink,
          iconSize: 16,
          iconStrokeWidth: 2,
        })
        Text(this.approval.actionTitle)
          .fontSize(14.5)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.colors().textPrimary)
          .layoutWeight(1)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.approval.riskLevel === 'dangerous' ? t('highRiskBadge') : t('pendingApprovalBadge'))
          .fontSize(11)
          .fontWeight(FontWeight.Medium)
          .fontColor(
            this.approval.riskLevel === 'dangerous'
              ? this.colors().danger
              : this.colors().approvalsTint.ink,
          )
          .padding({ left: 7, right: 7, top: 2, bottom: 2 })
          .borderRadius(8)
          .backgroundColor(
            this.approval.riskLevel === 'dangerous'
              ? this.colors().dangerBg
              : this.colors().approvalsTint.washTop,
          )
      }
      .width('100%')

      if (this.approval.summary.length > 0) {
        Text(this.approval.summary)
          .fontSize(13)
          .lineHeight(18)
          .fontColor(this.colors().textSecondary)
          .width('100%')
      }

      if (this.approval.desktopOnly) {
        Text(t('desktopOnlyActionHint'))
          .fontSize(12)
          .fontColor(this.colors().textSecondary)
          .width('100%')
      } else {
        Row({ space: 8 }) {
          Button(t('denyBtn'))
            .layoutWeight(1)
            .height(34)
            .fontSize(13)
            .backgroundColor(this.colors().dangerBg)
            .fontColor(this.colors().danger)
            .borderRadius(17)
            .onClick(async () => {
              const ok = await PiBotStore.get().decideApproval(this.approval, 'deny');
              if (ok && this.onToast) this.onToast(t('toastDenied'));
            })
          Button(t('allowBtn'))
            .layoutWeight(1)
            .height(34)
            .fontSize(13)
            .backgroundColor(this.colors().ok)
            .fontColor(this.colors().onTone)
            .borderRadius(17)
            .onClick(async () => {
              const ok = await PiBotStore.get().decideApproval(this.approval, 'allow');
              if (ok && this.onToast) this.onToast(t('toastAllowed'));
            })
          if (this.approval.rememberable) {
            Button(t('alwaysAllowBtn'))
              .layoutWeight(1)
              .height(34)
              .fontSize(12.5)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(17)
              .onClick(async () => {
                const ok = await PiBotStore.get().decideApproval(this.approval, 'allow_remember');
                if (ok && this.onToast) this.onToast(t('toastAlwaysAllowed'));
              })
          }
        }
        .width('100%')
      }
    }
    .width('100%')
    .padding(14)
    .borderRadius(16)
    .backgroundColor(this.colors().card)
    .border({
      width: 1,
      color:
        this.approval.riskLevel === 'dangerous'
          ? this.colors().danger
          : this.colors().approvalsTint.fill,
    })
    .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 2 })
  }
}
