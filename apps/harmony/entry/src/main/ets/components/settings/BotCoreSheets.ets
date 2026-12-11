import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotColors, resolveColors } from '../../core/ThemeTokens';
import { getLanguage, t } from '../../core/I18n';
import { PiBotIcon } from '../PiBotIcon';
import {
  RawMemoryEntry,
  RawModelEntry,
  RawRoutineEntry,
  RawSkillEntry,
} from './BotSettingsTypes';

@Component
export struct BotCoreSheets {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop activeSheet: string = 'none';
  @Prop uiLang: 'zh' | 'en' = getLanguage();
  @Prop busy: boolean = false;
  @Prop currentModelId: string = '';
  @Prop models: Array<RawModelEntry> = [];
  @Prop skills: Array<RawSkillEntry> = [];
  @Prop routines: Array<RawRoutineEntry> = [];
  @Prop memories: Array<RawMemoryEntry> = [];
  @Link textDraft: string;

  onClose?: () => void;
  onSaveName?: () => void;
  onSaveDesc?: () => void;
  onSelectModel?: (modelId: string) => void;
  onToggleRoutine?: (r: RawRoutineEntry, enabled: boolean) => void;
  onRunRoutineNow?: (r: RawRoutineEntry) => void;
  onDeleteMemory?: (item: RawMemoryEntry) => void;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private close(): void {
    if (this.onClose) this.onClose();
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor(this.colors().scrim)
        .onClick(() => this.close())

      Column({ space: 12 }) {
        Column()
          .width(38)
          .height(4)
          .borderRadius(2)
          .backgroundColor(this.colors().border)

        if (this.activeSheet === 'rename' || this.activeSheet === 'desc') {
          Text(this.activeSheet === 'rename' ? this.tr('editNameTitle') : this.tr('editDescTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          TextArea({
            placeholder: this.activeSheet === 'rename' ? this.tr('inputNamePlaceholder') : this.tr('inputDescPlaceholder'),
            text: this.textDraft,
          })
            .constraintSize({ minHeight: this.activeSheet === 'rename' ? 44 : 88, maxHeight: 160 })
            .borderRadius(12)
            .backgroundColor(this.colors().bubble)
            .fontColor(this.colors().textPrimary)
            .padding(12)
            .onChange((val: string) => {
              this.textDraft = val;
            })
          Row({ space: 10 }) {
            Button(this.tr('cancel'))
              .layoutWeight(1)
              .height(42)
              .backgroundColor(this.colors().bubble)
              .fontColor(this.colors().textPrimary)
              .borderRadius(21)
              .onClick(() => this.close())
            Button(this.tr('saveBtn'))
              .layoutWeight(1)
              .height(42)
              .enabled(!this.busy && (this.activeSheet === 'desc' || this.textDraft.trim().length > 0))
              .backgroundColor(this.colors().brand)
              .fontColor(this.colors().onTone)
              .borderRadius(21)
              .onClick(() => {
                if (this.activeSheet === 'rename') {
                  if (this.onSaveName) this.onSaveName();
                } else {
                  if (this.onSaveDesc) this.onSaveDesc();
                }
              })
          }
          .width('100%')
        } else if (this.activeSheet === 'model') {
          Text(this.tr('selectModelTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.models.length === 0) {
            Text(this.tr('noModelsAvailable'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.models,
                  (m: RawModelEntry) => {
                    Row({ space: 10 }) {
                      Column({ space: 2 }) {
                        Text(m.name ?? m.id)
                          .fontSize(14.5)
                          .fontWeight(FontWeight.Medium)
                          .fontColor(this.colors().textPrimary)
                        if (m.provider) {
                          Text(m.provider)
                            .fontSize(12)
                            .fontColor(this.colors().textSecondary)
                        }
                      }
                      .alignItems(HorizontalAlign.Start)
                      .layoutWeight(1)
                      if (this.currentModelId === m.id) {
                        PiBotIcon({
                          name: 'check',
                          iconColor: this.colors().brand,
                          iconSize: 18,
                          iconStrokeWidth: 2.2,
                        })
                      }
                    }
                    .width('100%')
                    .padding({ left: 12, right: 12, top: 10, bottom: 10 })
                    .borderRadius(12)
                    .backgroundColor(
                      this.currentModelId === m.id ? this.colors().bubble : Color.Transparent,
                    )
                    .onClick(() => {
                      if (this.onSelectModel) this.onSelectModel(m.id);
                    })
                  },
                  (m: RawModelEntry) => `${m.id}_${this.currentModelId === m.id}`,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'skills') {
          Text(this.tr('configuredSkillsTitle'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.skills.length === 0) {
            Text(this.tr('noBotSkills'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 6 }) {
                ForEach(
                  this.skills,
                  (sk: RawSkillEntry) => {
                    Column({ space: 3 }) {
                      Text(sk.name ?? sk.skillId ?? sk.id ?? 'Skill')
                        .fontSize(14.5)
                        .fontWeight(FontWeight.Medium)
                        .fontColor(this.colors().textPrimary)
                        .width('100%')
                      if (sk.description) {
                        Text(sk.description)
                          .fontSize(12.5)
                          .fontColor(this.colors().textSecondary)
                          .maxLines(2)
                          .textOverflow({ overflow: TextOverflow.Ellipsis })
                          .width('100%')
                      }
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (sk: RawSkillEntry, idx: number) => `${sk.id ?? sk.skillId ?? idx}`,
                )
              }
            }
            .constraintSize({ maxHeight: 320 })
            .width('100%')
          }
        } else if (this.activeSheet === 'routines') {
          Text(this.tr('routinesLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.routines.length === 0) {
            Text(this.tr('noBotRoutines'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.routines,
                  (r: RawRoutineEntry) => {
                    Column({ space: 8 }) {
                      Row({ space: 10 }) {
                        Column({ space: 2 }) {
                          Text(r.name ?? r.title ?? this.tr('routineTaskFallback'))
                            .fontSize(14.5)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.colors().textPrimary)
                          if (r.schedule || r.cron) {
                            Text(r.schedule ?? r.cron ?? '')
                              .fontSize(12)
                              .fontColor(this.colors().textSecondary)
                          }
                        }
                        .alignItems(HorizontalAlign.Start)
                        .layoutWeight(1)
                        Toggle({ type: ToggleType.Switch, isOn: r.enabled !== false })
                          .onChange((isOn: boolean) => {
                            if (isOn !== (r.enabled !== false) && this.onToggleRoutine) {
                              this.onToggleRoutine(r, isOn);
                            }
                          })
                      }
                      .width('100%')

                      Button(this.tr('runNow'))
                        .height(32)
                        .fontSize(12.5)
                        .backgroundColor(this.colors().card)
                        .fontColor(this.colors().brand)
                        .border({ width: 1, color: this.colors().brand })
                        .borderRadius(16)
                        .padding({ left: 14, right: 14 })
                        .alignSelf(ItemAlign.Start)
                        .onClick(() => {
                          if (this.onRunRoutineNow) this.onRunRoutineNow(r);
                        })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (r: RawRoutineEntry) => `${r.id}_${r.enabled}`,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        } else if (this.activeSheet === 'memory') {
          Text(this.tr('memoryLabel'))
            .fontSize(17)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .width('100%')
          if (this.memories.length === 0) {
            Text(this.tr('noBotMemories'))
              .fontSize(13.5)
              .fontColor(this.colors().textSecondary)
              .padding({ top: 14, bottom: 14 })
          } else {
            Scroll() {
              Column({ space: 8 }) {
                ForEach(
                  this.memories,
                  (item: RawMemoryEntry) => {
                    Row({ space: 10 }) {
                      Text(item.summary || item.content || '')
                        .fontSize(13.5)
                        .lineHeight(19)
                        .fontColor(this.colors().textPrimary)
                        .layoutWeight(1)
                      Button({ type: ButtonType.Circle }) {
                        PiBotIcon({
                          name: 'trash',
                          iconColor: this.colors().danger,
                          iconSize: 16,
                          iconStrokeWidth: 1.8,
                        })
                      }
                      .width(32)
                      .height(32)
                      .backgroundColor(this.colors().dangerBg)
                      .onClick(() => {
                        if (this.onDeleteMemory) this.onDeleteMemory(item);
                      })
                    }
                    .width('100%')
                    .padding(12)
                    .borderRadius(12)
                    .backgroundColor(this.colors().bubble)
                  },
                  (item: RawMemoryEntry) => item.id,
                )
              }
            }
            .constraintSize({ maxHeight: 340 })
            .width('100%')
          }
        }
      }
      .width('100%')
      .padding({ left: 18, right: 18, top: 10, bottom: 28 })
      .borderRadius({ topLeft: 22, topRight: 22 })
      .backgroundColor(this.colors().card)
    }
    .width('100%')
    .height('100%')
  }
}
