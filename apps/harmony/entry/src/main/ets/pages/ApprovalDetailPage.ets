import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ApprovalView,
  AvatarLookView,
  LoginAccountOption,
  PhoneDraftReviewView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { t } from '../core/I18n';
import { BotAvatarView } from '../components/PiBotAvatar';
import { PiBotIcon } from '../components/PiBotIcon';

interface ApprovalParams {
  approvalId: string;
}

@Entry
@Component
struct ApprovalDetailPage {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @StorageProp('statusBarHeightVp') statusBarHeight: number = 38;
  @State card: ApprovalView | null = null;
  @State botLook: AvatarLookView = {
    name: 'Pi',
    shape: 'blob',
    color: 'orange',
    eyes: 'round',
  };
  @State statusNotice: string = '';
  @State showSteps: boolean = false;
  @State selectedApps: Array<string> = [];
  @State grantDuration: string = '15m';
  @State foregroundAsk: boolean = true;
  @State selectedCredentialId: string = '';
  @State draftReview: PhoneDraftReviewView | null = null;
  @State loadingDraftReview: boolean = false;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  // Offline: nothing was sent, so say so instead of a generic permission error.
  private failureNotice(): string {
    const path = PiBotStore.get().connectionPath;
    const online = path === 'lan' || path === 'punched' || path === 'direct' || path === 'relay';
    return online ? t('denied') : t('approvalsOffline');
  }

  aboutToAppear(): void {
    const params = router.getParams() as ApprovalParams | undefined;
    if (params) {
      const store = PiBotStore.get();
      this.card = store.approvals.find((a) => a.id === params.approvalId) ?? null;
      if (this.card) {
        const matched = store.conversations.find(
          (c) =>
            c.kind === 'bot' &&
            (c.id === this.card?.botId || c.name === this.card?.botName),
        );
        if (matched && matched.looks.length > 0) {
          this.botLook = matched.looks[0];
        } else {
          this.botLook = {
            name: this.card.botName,
            shape: 'blob',
            color: 'orange',
            eyes: 'round',
          };
        }
        if (this.card.specialKind === 'computer') {
          this.selectedApps = [...(this.card.computerApps ?? [])];
        } else if (this.card.specialKind === 'login') {
          this.selectedCredentialId = this.card.loginDefaultCredentialId ?? '';
        } else if (this.card.specialKind === 'draft') {
          this.loadingDraftReview = true;
          store.fetchApprovalPhoneReview(this.card.id).then((review) => {
            this.draftReview = review;
            this.loadingDraftReview = false;
          });
        }
      }
    }
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Column()
        .width('100%')
        .height(140)
        .linearGradient({
          angle: 150,
          colors: [
            ['#38FFA826', 0.0],
            ['#00FFA826', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Column() {
        Row({ space: 10 }) {
          Stack({ alignContent: Alignment.Center }) {
            PiBotIcon({
              name: 'back',
              iconColor: this.colors().textPrimary,
              iconSize: 20,
              iconStrokeWidth: 2,
            })
          }
          .width(36)
          .height(36)
          .borderRadius(18)
          .backgroundColor(this.colors().glassBg)
          .onClick(() => router.back())

          Text(t('approvalBar'))
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
        }
        .width('100%')
        .padding({ left: 16, right: 16, top: this.statusBarHeight + 6, bottom: 10 })

        if (!this.card) {
          Column({ space: 10 }) {
            PiBotIcon({
              name: 'shield',
              iconColor: this.colors().textSecondary,
              iconSize: 36,
              iconStrokeWidth: 1.5,
            })
            Text(t('approvalGone'))
              .fontSize(14)
              .fontColor(this.colors().textSecondary)
          }
          .width('100%')
          .padding({ top: 64 })
          .alignItems(HorizontalAlign.Center)
        } else {
          Scroll() {
            Column({ space: 14 }) {
              Row({ space: 10 }) {
                BotAvatarView({
                  look: this.botLook,
                  avatarSize: 38,
                })
                Column({ space: 2 }) {
                  Text(this.card.botName)
                    .fontSize(15)
                    .fontWeight(FontWeight.Bold)
                    .fontColor(this.colors().textPrimary)
                  Text(
                    this.card.riskLevel === 'dangerous' ? t('dangerOp') : t('actionRequestFallback'),
                  )
                    .fontSize(12)
                    .fontColor(
                      this.card.riskLevel === 'dangerous'
                        ? this.colors().danger
                        : this.colors().approvalsTint.ink,
                    )
                }
                .alignItems(HorizontalAlign.Start)
                .layoutWeight(1)

                Row({ space: 4 }) {
                  PiBotIcon({
                    name: 'shield',
                    iconColor:
                      this.card.riskLevel === 'dangerous'
                        ? this.colors().danger
                        : this.colors().approvalsTint.ink,
                    iconSize: 13,
                    iconStrokeWidth: 2,
                  })
                  Text(this.card.riskLevel === 'dangerous' ? t('dangerOp') : t('pendingApprovalBadge'))
                    .fontSize(11.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(
                      this.card.riskLevel === 'dangerous'
                        ? this.colors().danger
                        : this.colors().approvalsTint.ink,
                    )
                }
                .padding({ left: 9, right: 9, top: 4, bottom: 4 })
                .borderRadius(10)
                .backgroundColor(
                  this.card.riskLevel === 'dangerous'
                    ? this.colors().dangerBg
                    : this.colors().approvalsTint.washTop,
                )
              }
              .width('100%')
              .padding(14)
              .borderRadius(18)
              .backgroundColor(this.colors().card)
              .border({ width: 0.5, color: this.colors().border })
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

              Column({ space: 10 }) {
                Text(this.card.actionTitle)
                  .fontSize(17.5)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.colors().textPrimary)
                  .width('100%')

                if (this.card.summary.length > 0) {
                  Text(this.card.summary)
                    .fontSize(14)
                    .lineHeight(20)
                    .fontColor(this.colors().textPrimary)
                    .width('100%')
                    .padding(12)
                    .backgroundColor(this.colors().bubble)
                    .borderRadius(12)
                    .copyOption(CopyOptions.LocalDevice)
                }

                if (this.card.directory) {
                  Row({ space: 6 }) {
                    PiBotIcon({
                      name: 'folder',
                      iconColor: this.colors().textSecondary,
                      iconSize: 14,
                      iconStrokeWidth: 1.7,
                    })
                    Text(this.card.directory)
                      .fontSize(12.5)
                      .fontColor(this.colors().textSecondary)
                      .layoutWeight(1)
                  }
                  .width('100%')
                }
              }
              .width('100%')
              .padding(16)
              .borderRadius(18)
              .backgroundColor(this.colors().card)
              .border({ width: 0.5, color: this.colors().border })
              .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })

              if (this.card.specialKind === 'computer') {
                Column({ space: 10 }) {
                  if ((this.card.computerApps ?? []).length > 0) {
                    Text(t('computerAppsTitle'))
                      .fontSize(13)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.colors().textSecondary)
                      .width('100%')
                    Flex({ wrap: FlexWrap.Wrap }) {
                      ForEach(this.card.computerApps ?? [], (appName: string) => {
                        Button(appName)
                          .height(30)
                          .fontSize(12.5)
                          .padding({ left: 10, right: 10 })
                          .margin({ right: 6, bottom: 6 })
                          .borderRadius(15)
                          .backgroundColor(
                            this.selectedApps.includes(appName)
                              ? this.colors().accent
                              : this.colors().bubble,
                          )
                          .fontColor(
                            this.selectedApps.includes(appName)
                              ? this.colors().onTone
                              : this.colors().textPrimary,
                          )
                          .onClick(() => {
                            if (this.selectedApps.includes(appName)) {
                              this.selectedApps = this.selectedApps.filter((a) => a !== appName);
                            } else {
                              this.selectedApps = [...this.selectedApps, appName];
                            }
                          })
                      })
                    }
                    .width('100%')
                  }

                  Text(t('computerDurationTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 8 }) {
                    ForEach(['15m', '1h', 'session'], (dur: string) => {
                      Button(
                        dur === '15m'
                          ? t('duration15m')
                          : dur === '1h'
                            ? t('duration1h')
                            : t('durationSession'),
                      )
                        .layoutWeight(1)
                        .height(34)
                        .fontSize(12.5)
                        .borderRadius(17)
                        .backgroundColor(
                          this.grantDuration === dur ? this.colors().accent : this.colors().bubble,
                        )
                        .fontColor(
                          this.grantDuration === dur
                            ? this.colors().onTone
                            : this.colors().textPrimary,
                        )
                        .onClick(() => {
                          this.grantDuration = dur;
                        })
                    })
                  }
                  .width('100%')

                  Row({ space: 10 }) {
                    Text(t('foregroundAskLabel'))
                      .fontSize(13)
                      .fontColor(this.colors().textPrimary)
                      .layoutWeight(1)
                    Toggle({ type: ToggleType.Switch, isOn: this.foregroundAsk })
                      .selectedColor(this.colors().accent)
                      .onChange((isOn: boolean) => {
                        this.foregroundAsk = isOn;
                      })
                  }
                  .width('100%')
                }
                .width('100%')
                .padding(14)
                .borderRadius(16)
                .backgroundColor(this.colors().card)
                .border({ width: 0.5, color: this.colors().border })
              }

              if (this.card.specialKind === 'login' && (this.card.loginAccounts ?? []).length > 0) {
                Column({ space: 8 }) {
                  Text(t('loginAccountTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  ForEach(
                    this.card.loginAccounts ?? [],
                    (acc: LoginAccountOption) => {
                      Row({ space: 10 }) {
                        Text(acc.label)
                          .fontSize(14)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (this.selectedCredentialId === acc.id) {
                          PiBotIcon({
                            name: 'check',
                            iconColor: this.colors().accent,
                            iconSize: 18,
                            iconStrokeWidth: 2.2,
                          })
                        }
                      }
                      .width('100%')
                      .padding(10)
                      .borderRadius(10)
                      .backgroundColor(
                        this.selectedCredentialId === acc.id
                          ? this.colors().accentBg
                          : this.colors().bubble,
                      )
                      .onClick(() => {
                        this.selectedCredentialId = acc.id;
                      })
                    },
                    (acc: LoginAccountOption) => acc.id,
                  )
                }
                .width('100%')
                .padding(14)
                .borderRadius(16)
                .backgroundColor(this.colors().card)
                .border({ width: 0.5, color: this.colors().border })
              }

              if (this.card.specialKind === 'draft') {
                Column({ space: 8 }) {
                  Text(t('draftPreviewTitle'))
                    .fontSize(13)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  if (this.loadingDraftReview) {
                    Text(t('draftLoadingPreview'))
                      .fontSize(13)
                      .fontColor(this.colors().textSecondary)
                  } else if (this.draftReview) {
                    if (this.draftReview.target.length > 0) {
                      Text(`${t('draftTargetLabel')}: ${this.draftReview.target}`)
                        .fontSize(12.5)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                    }
                    if (this.draftReview.content.length > 0) {
                      Text(this.draftReview.content)
                        .fontSize(13.5)
                        .lineHeight(20)
                        .fontColor(this.colors().textPrimary)
                        .width('100%')
                        .padding(10)
                        .borderRadius(10)
                        .backgroundColor(this.colors().bubble)
                        .copyOption(CopyOptions.LocalDevice)
                    }
                  }
                }
                .width('100%')
                .padding(14)
                .borderRadius(16)
                .backgroundColor(this.colors().card)
                .border({ width: 0.5, color: this.colors().border })
              }

              if (this.card.policySteps.length > 0) {
                Button(this.showSteps ? t('hideSteps') : t('showSteps'))
                  .height(34)
                  .fontSize(12.5)
                  .fontColor(this.colors().textSecondary)
                  .backgroundColor(this.colors().bubble)
                  .borderRadius(17)
                  .padding({ left: 14, right: 14 })
                  .onClick(() => {
                    this.showSteps = !this.showSteps;
                  })

                if (this.showSteps) {
                  Column({ space: 6 }) {
                    ForEach(this.card.policySteps, (step: string) => {
                      Text(`• ${step}`)
                        .fontSize(12.5)
                        .lineHeight(18)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')
                    })
                  }
                  .width('100%')
                  .padding(14)
                  .backgroundColor(this.colors().card)
                  .border({ width: 0.5, color: this.colors().border })
                  .borderRadius(14)
                  .alignItems(HorizontalAlign.Start)
                }
              }

              if (this.card.desktopOnly) {
                Text(t('desktopOnly'))
                  .fontSize(13)
                  .fontColor(this.colors().danger)
                  .backgroundColor(this.colors().dangerBg)
                  .padding(12)
                  .borderRadius(14)
                  .width('100%')
              } else {
                Row({ space: 10 }) {
                  Button(this.card.specialKind === 'draft' ? t('draftDiscardBtn') : t('deny'))
                    .layoutWeight(1)
                    .height(44)
                    .borderRadius(22)
                    .backgroundColor(this.colors().dangerBg)
                    .fontColor(this.colors().danger)
                    .onClick(async () => {
                      if (this.card) {
                        const ok = await PiBotStore.get().decideApproval(this.card, 'deny');
                        if (ok) {
                          router.back();
                        } else {
                          this.statusNotice = this.failureNotice();
                        }
                      }
                    })
                  Button(
                    this.card.specialKind === 'draft'
                      ? t('draftSendBtn')
                      : this.card.riskLevel === 'dangerous'
                        ? t('faceConfirm')
                        : t('allow'),
                  )
                    .layoutWeight(1)
                    .height(44)
                    .borderRadius(22)
                    .backgroundColor(
                      this.card.riskLevel === 'dangerous'
                        ? this.colors().danger
                        : this.colors().ok,
                    )
                    .fontColor(this.colors().onTone)
                    .onClick(async () => {
                      if (this.card) {
                        const ok = await PiBotStore.get().decideApproval(this.card, 'allow', {
                          selectedApps: this.card.specialKind === 'computer' ? this.selectedApps : undefined,
                          duration: this.card.specialKind === 'computer' ? this.grantDuration : undefined,
                          foregroundAsk: this.card.specialKind === 'computer' ? this.foregroundAsk : undefined,
                          credentialId: this.card.specialKind === 'login' ? this.selectedCredentialId : undefined,
                          reviewedDigest:
                            this.card.specialKind === 'draft' && this.draftReview
                              ? this.draftReview.contentDigest
                              : undefined,
                        });
                        if (ok) {
                          router.back();
                        } else {
                          this.statusNotice = this.failureNotice();
                        }
                      }
                    })
                }
                .width('100%')
                .margin({ top: 4 })

                if (this.card.rememberable && this.card.riskLevel !== 'dangerous') {
                  Button(t('remember'))
                    .width('100%')
                    .height(42)
                    .borderRadius(21)
                    .backgroundColor(this.colors().accentBg)
                    .fontColor(this.colors().accent)
                    .onClick(async () => {
                      if (this.card) {
                        const ok = await PiBotStore.get().decideApproval(this.card, 'allow_remember');
                        if (ok) {
                          router.back();
                        } else {
                          this.statusNotice = this.failureNotice();
                        }
                      }
                    })
                }

                if (this.card.allowRunAvailable && !this.card.specialKind) {
                  Button(t('allowRunBtn'))
                    .width('100%')
                    .height(42)
                    .borderRadius(21)
                    .backgroundColor(this.colors().bubble)
                    .fontColor(this.colors().textPrimary)
                    .onClick(async () => {
                      if (this.card) {
                        const ok = await PiBotStore.get().decideApproval(this.card, 'allow', {
                          allowRun: true,
                          grantWindowsConsent: this.card.windowsConsentOffer ? true : undefined,
                        });
                        if (ok) {
                          router.back();
                        } else {
                          this.statusNotice = this.failureNotice();
                        }
                      }
                    })
                }

                if (this.card.preauthorizeAvailable && this.card.riskLevel !== 'dangerous') {
                  Button(t('preauthorizeBtn'))
                    .width('100%')
                    .height(42)
                    .borderRadius(21)
                    .backgroundColor(this.colors().bubble)
                    .fontColor(this.colors().textPrimary)
                    .onClick(async () => {
                      if (this.card) {
                        const ok = await PiBotStore.get().decideApproval(this.card, 'allow', {
                          preauthorize: true,
                        });
                        if (ok) {
                          router.back();
                        } else {
                          this.statusNotice = this.failureNotice();
                        }
                      }
                    })
                }
              }

              if (this.statusNotice) {
                Text(this.statusNotice)
                  .fontSize(12.5)
                  .fontColor(this.colors().danger)
              }
            }
            .width('100%')
            .padding({ left: 16, right: 16, top: 4, bottom: 32 })
            .alignItems(HorizontalAlign.Start)
          }
          .layoutWeight(1)
        }
      }
      .width('100%')
      .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
  }
}
