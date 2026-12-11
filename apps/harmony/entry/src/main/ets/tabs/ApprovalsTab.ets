import { ConfigurationConstant } from '@kit.AbilityKit';
import { router } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';
import {
  ApprovalView,
  HeldPlanView,
  RoutineProposalView,
} from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import { formatListTime, getLanguage, t, t1 } from '../core/I18n';

@Component
export struct ApprovalsTab {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @State isRefreshing: boolean = false;
  @State connectionPath: string = 'offline';
  @State approvals: Array<ApprovalView> = [];
  @State routineProposals: Array<RoutineProposalView> = [];
  @State heldPlans: Array<HeldPlanView> = [];
  @State uiLang: 'zh' | 'en' = getLanguage();

  private unsubscribe: (() => void) | null = null;

  aboutToAppear(): void {
    const store = PiBotStore.get();
    this.syncFromStore(store);
    this.unsubscribe = store.subscribe(() => this.syncFromStore(store));
  }

  aboutToDisappear(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  private syncFromStore(store: PiBotStore): void {
    this.connectionPath = store.connectionPath;
    this.approvals = store.approvals.slice();
    this.routineProposals = store.routineProposals.slice();
    this.heldPlans = store.heldPlans.slice();
    this.uiLang = getLanguage();
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private tr1(key: string, varName: string, value: string | number): string {
    return t1(key, varName, value, this.uiLang);
  }

  private isOnline(): boolean {
    return (
      this.connectionPath === 'lan' ||
      this.connectionPath === 'direct' ||
      this.connectionPath === 'punched' ||
      this.connectionPath === 'relay'
    );
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Column()
        .width('100%')
        .height(178)
        .linearGradient({
          angle: 150,
          colors: [
            ['#38FFA826', 0.0],
            ['#00FFA826', 1.0],
          ],
        })
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])

      Refresh({ refreshing: $$this.isRefreshing }) {
        Scroll() {
          Column({ space: 12 }) {
            Column({ space: 4 }) {
              Text(this.tr('approvals'))
                .fontSize(26)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.colors().textPrimary)
              Text(
                this.approvals.length + this.heldPlans.length + this.routineProposals.length > 0
                  ? this.tr1(
                      'approvalsWaitingLine',
                      'count',
                      this.approvals.length + this.heldPlans.length + this.routineProposals.length,
                    )
                  : this.tr('approvalsNone'),
              )
                .fontSize(13.5)
                .fontColor(this.colors().textSecondary)
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)

            if (!this.isOnline()) {
              Text(this.tr('approvalsOffline'))
                .fontSize(12.5)
                .lineHeight(18)
                .fontColor(this.colors().textSecondary)
                .width('100%')
                .padding({ left: 14, right: 14, top: 10, bottom: 10 })
                .backgroundColor(this.colors().cardTranslucent)
                .borderRadius(14)
            }

            if (this.heldPlans.length > 0) {
              Column({ space: 10 }) {
                Text(this.tr('heldPlansTitle'))
                  .fontSize(13.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                ForEach(
                  this.heldPlans,
                  (plan: HeldPlanView) => {
                    Column({ space: 8 }) {
                      Row({ space: 6 }) {
                        Text(plan.groupName)
                          .fontSize(15)
                          .fontWeight(FontWeight.Bold)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (plan.totalSteps > 0) {
                          Text(`${plan.doneSteps}/${plan.totalSteps}`)
                            .fontSize(11.5)
                            .fontColor(this.colors().approvalsTint.ink)
                            .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                            .borderRadius(8)
                            .backgroundColor(this.colors().approvalsTint.washTop)
                        }
                        Button(this.tr('viewEvidenceBtn'))
                          .height(26)
                          .fontSize(11.5)
                          .backgroundColor(this.colors().bubble)
                          .fontColor(this.colors().textPrimary)
                          .borderRadius(13)
                          .padding({ left: 8, right: 8 })
                          .onClick(() => {
                            router.pushUrl({
                              url: 'pages/GroupEvidencePage',
                              params: {
                                groupId: plan.groupId,
                                groupName: plan.groupName,
                                workflowRunId: plan.workflowRunId,
                              },
                            });
                          })
                      }
                      .width('100%')

                      Text(plan.goal)
                        .fontSize(14)
                        .lineHeight(20)
                        .fontColor(this.colors().textPrimary)
                        .width('100%')

                      Text(plan.reason)
                        .fontSize(12.5)
                        .fontColor(this.colors().textSecondary)
                        .width('100%')

                      Row({ space: 8 }) {
                        Button(this.tr('planContinue'))
                          .layoutWeight(1)
                          .height(34)
                          .fontSize(13)
                          .backgroundColor(this.colors().ok)
                          .fontColor('#FFFFFF')
                          .borderRadius(17)
                          .onClick(() => {
                            PiBotStore.get().chooseHeldPlan(plan, 'continue');
                          })
                        Button(this.tr('planStartNew'))
                          .layoutWeight(1)
                          .height(34)
                          .fontSize(13)
                          .backgroundColor(this.colors().bubble)
                          .fontColor(this.colors().textPrimary)
                          .borderRadius(17)
                          .onClick(async () => {
                            const goal = await PiBotStore.get().chooseHeldPlan(plan, 'new_plan');
                            router.pushUrl({
                              url: 'pages/ConversationPage',
                              params: {
                                conversationId: plan.groupId,
                                name: plan.groupName,
                                kind: 'group',
                                draft: goal || plan.goal,
                              },
                            });
                          })
                        Button(this.tr('planStop'))
                          .layoutWeight(1)
                          .height(34)
                          .fontSize(13)
                          .backgroundColor(this.colors().dangerBg)
                          .fontColor(this.colors().danger)
                          .borderRadius(17)
                          .onClick(() => {
                            PiBotStore.get().chooseHeldPlan(plan, 'stop');
                          })
                      }
                      .width('100%')
                    }
                    .width('100%')
                    .padding(14)
                    .borderRadius(18)
                    .backgroundColor(this.colors().card)
                    .border({ width: 1, color: this.colors().approvalsTint.fill })
                    .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                  },
                  (plan: HeldPlanView) => plan.workflowRunId,
                )
              }
              .width('100%')
            }

            if (this.routineProposals.length > 0) {
              Column({ space: 10 }) {
                Text(this.tr('routineProposalsTitle'))
                  .fontSize(13.5)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')

                ForEach(
                  this.routineProposals,
                  (prop: RoutineProposalView) => {
                    Column({ space: 8 }) {
                      Row({ space: 6 }) {
                        Text(prop.botName)
                          .fontSize(15)
                          .fontWeight(FontWeight.Bold)
                          .fontColor(this.colors().textPrimary)
                          .layoutWeight(1)
                        if (prop.scheduleText.length > 0) {
                          Text(prop.scheduleText)
                            .fontSize(11.5)
                            .fontColor(this.colors().approvalsTint.ink)
                            .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                            .borderRadius(8)
                            .backgroundColor(this.colors().approvalsTint.washTop)
                        }
                      }
                      .width('100%')

                      Text(prop.title)
                        .fontSize(14)
                        .lineHeight(20)
                        .fontColor(this.colors().textPrimary)
                        .width('100%')

                      if (prop.needsComputer) {
                        Text(this.tr('proposalNeedsComputer'))
                          .fontSize(12.5)
                          .fontColor(this.colors().textSecondary)
                          .width('100%')
                      } else {
                        Row({ space: 8 }) {
                          Button(this.tr('proposalAcceptBtn'))
                            .layoutWeight(1)
                            .height(34)
                            .fontSize(13)
                            .backgroundColor(this.colors().ok)
                            .fontColor(this.colors().onTone)
                            .borderRadius(17)
                            .onClick(() => {
                              PiBotStore.get().resolveRoutineProposal(prop, true);
                            })
                          Button(this.tr('proposalDeclineBtn'))
                            .layoutWeight(1)
                            .height(34)
                            .fontSize(13)
                            .backgroundColor(this.colors().dangerBg)
                            .fontColor(this.colors().danger)
                            .borderRadius(17)
                            .onClick(() => {
                              PiBotStore.get().resolveRoutineProposal(prop, false);
                            })
                        }
                        .width('100%')
                      }
                    }
                    .width('100%')
                    .padding(14)
                    .borderRadius(18)
                    .backgroundColor(this.colors().card)
                    .border({ width: 1, color: this.colors().approvalsTint.fill })
                    .shadow({ radius: 8, color: this.colors().shadowColor, offsetY: 1 })
                  },
                  (prop: RoutineProposalView) => prop.id,
                )
              }
              .width('100%')
            }

            if (this.approvals.length === 0 && this.heldPlans.length === 0 && this.routineProposals.length === 0) {
              Column({ space: 12 }) {
                PiBotIcon({
                  name: 'inbox',
                  iconColor: this.colors().textSecondary,
                  iconSize: 44,
                  iconStrokeWidth: 1.5,
                })
                Text(this.tr('approvalsEmpty'))
                  .fontSize(17)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.colors().textPrimary)
                Text(this.tr('approvalsEmptyHint'))
                  .fontSize(13.5)
                  .fontColor(this.colors().textSecondary)
                  .textAlign(TextAlign.Center)
                  .lineHeight(20)
              }
              .width('100%')
              .padding({ left: 28, right: 28, top: 108 })
              .alignItems(HorizontalAlign.Center)
            } else {
              Column({ space: 10 }) {
                ForEach(this.approvals, (card: ApprovalView) => {
                  Column({ space: 8 }) {
                    Row({ space: 6 }) {
                      Text(card.botName)
                        .fontSize(15)
                        .fontWeight(FontWeight.Bold)
                        .fontColor(this.colors().textPrimary)
                      if (card.riskLevel === 'dangerous') {
                        Text(this.tr('danger'))
                          .fontSize(11)
                          .fontColor(this.colors().danger)
                          .backgroundColor(this.colors().dangerBg)
                          .padding({ left: 7, right: 7, top: 2, bottom: 2 })
                          .borderRadius(8)
                      }
                      Blank()
                      Text(formatListTime(card.createdAt))
                        .fontSize(12)
                        .fontColor(this.colors().textSecondary)
                    }
                    .width('100%')

                    Text(card.actionTitle)
                      .fontSize(14.5)
                      .fontWeight(FontWeight.Medium)
                      .fontColor(this.colors().textPrimary)
                      .width('100%')

                    if (card.summary.length > 0) {
                      Text(card.summary)
                        .fontSize(13)
                        .lineHeight(18)
                        .fontColor(this.colors().textSecondary)
                        .maxLines(2)
                        .textOverflow({ overflow: TextOverflow.Ellipsis })
                        .width('100%')
                    }

                    Row({ space: 8 }) {
                      if (card.desktopOnly) {
                        Text(this.tr('desktopOnly'))
                          .fontSize(12)
                          .fontColor(this.colors().textSecondary)
                          .layoutWeight(1)
                      } else {
                        Button(this.tr('deny'))
                          .height(34)
                          .fontSize(13)
                          .fontColor(this.colors().danger)
                          .backgroundColor(this.colors().dangerBg)
                          .borderRadius(17)
                          .padding({ left: 14, right: 14 })
                          .onClick(() => PiBotStore.get().decideApproval(card, 'deny'))
                        Button(card.riskLevel === 'dangerous' ? this.tr('approvalReview') : this.tr('allow'))
                          .height(34)
                          .fontSize(13)
                          .fontColor('#FFFFFF')
                          .backgroundColor(
                            card.riskLevel === 'dangerous'
                              ? this.colors().danger
                              : this.colors().brand,
                          )
                          .borderRadius(17)
                          .padding({ left: 14, right: 14 })
                          .onClick(() => PiBotStore.get().decideApproval(card, 'allow'))
                        Blank()
                      }
                      Button(this.tr('approvalOpen'))
                        .height(34)
                        .fontSize(12.5)
                        .fontColor(this.colors().textSecondary)
                        .backgroundColor(this.colors().bubble)
                        .borderRadius(17)
                        .padding({ left: 12, right: 12 })
                        .onClick(() =>
                          router.pushUrl({
                            url: 'pages/ApprovalDetailPage',
                            params: { approvalId: card.id },
                          }),
                        )
                    }
                    .width('100%')
                    .padding({ top: 4 })
                  }
                  .width('100%')
                  .padding(16)
                  .backgroundColor(this.colors().card)
                  .borderRadius(20)
                  .shadow({ radius: 10, color: this.colors().shadowColor, offsetY: 1 })
                }, (card: ApprovalView) => card.id)

                Text(this.tr('approvalsFootChat'))
                  .fontSize(12)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
                  .padding({ left: 4, right: 4, top: 4 })
              }
              .width('100%')
            }
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 14, bottom: 118 })
        }
        .width('100%')
        .height('100%')
        .align(Alignment.Top)
        .scrollBar(BarState.Off)
      }
      .onRefreshing(async () => {
        try {
          await Promise.all([
            PiBotStore.get().refreshApprovals(),
            PiBotStore.get().refreshHeldPlans(),
          ]);
        } finally {
          this.isRefreshing = false;
        }
      })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colors().bg)
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])
  }
}
