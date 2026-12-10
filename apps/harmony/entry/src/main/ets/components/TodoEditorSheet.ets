import { ConfigurationConstant } from '@kit.AbilityKit';
import { PiBotStore } from '../core/PiBotStore';
import { TodoView } from '../core/model/ViewModels';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';
import { PiBotIcon } from '../components/PiBotIcon';
import {
  resolveTodoColorHex,
  TODO_COLORS,
  TODO_STICKERS,
  TodoStickerItem,
} from '../core/TodoPalette';
import { getLanguage, t } from '../core/I18n';

@Component
export struct TodoEditorSheet {
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
  @Prop editingTodo: TodoView | null = null;
  @Prop defaultDate: string = '';

  onClose?: () => void;
  onSavedDate?: (dateVal: string) => void;

  @State newTodoTitle: string = '';
  @State newTodoDate: string = '';
  @State newTodoTime: string = '';
  @State newTodoEndDate: string = '';
  @State newTodoColor: string = 'apricot';
  @State newTodoSticker: string = '';
  @State newTodoUndated: boolean = false;
  @State newTodoError: string = '';
  @State confirmingDeleteTodo: boolean = false;
  @State uiLang: 'zh' | 'en' = getLanguage();

  aboutToAppear(): void {
    this.uiLang = getLanguage();
    if (this.editingTodo) {
      this.newTodoTitle = this.editingTodo.title;
      this.newTodoDate = this.editingTodo.date;
      this.newTodoTime = this.editingTodo.time ?? '';
      this.newTodoEndDate = this.editingTodo.endDate ?? '';
      this.newTodoColor = this.editingTodo.color ?? 'apricot';
      this.newTodoSticker = this.editingTodo.sticker ?? '';
      this.newTodoUndated = !this.editingTodo.date;
    } else {
      this.newTodoTitle = '';
      this.newTodoDate = this.defaultDate || this.localTodayKey();
      this.newTodoTime = '';
      this.newTodoEndDate = '';
      this.newTodoColor = 'apricot';
      this.newTodoSticker = '';
      this.newTodoUndated = false;
    }
    this.newTodoError = '';
    this.confirmingDeleteTodo = false;
  }

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private tr(key: string): string {
    return t(key, this.uiLang);
  }

  private localTodayKey(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  private closeSheet(): void {
    if (this.onClose) {
      this.onClose();
    }
  }

  private openTodoDatePicker(target: 'start' | 'end'): void {
    const baseStr =
      target === 'end'
        ? (this.newTodoEndDate || this.newTodoDate || this.defaultDate)
        : (this.newTodoDate || this.defaultDate || this.localTodayKey());
    const parts = baseStr.split('-');
    const initial =
      parts.length === 3
        ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
        : new Date();
    DatePickerDialog.show({
      start: new Date('2020-01-01'),
      end: new Date('2035-12-31'),
      selected: initial,
      onDateAccept: (value: Date) => {
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, '0');
        const d = String(value.getDate()).padStart(2, '0');
        const picked = `${y}-${m}-${d}`;
        if (target === 'start') {
          this.newTodoDate = picked;
          this.newTodoUndated = false;
          if (this.newTodoEndDate && this.newTodoEndDate < picked) {
            this.newTodoEndDate = '';
          }
        } else {
          this.newTodoEndDate = picked;
        }
      },
    });
  }

  private openTodoTimePicker(): void {
    const initial = new Date();
    const m = /^(\d{1,2}):(\d{2})$/.exec(this.newTodoTime.trim());
    if (m) {
      initial.setHours(Number(m[1]), Number(m[2]), 0, 0);
    }
    TimePickerDialog.show({
      selected: initial,
      useMilitaryTime: true,
      onAccept: (value: TimePickerResult) => {
        const hh = String(value.hour).padStart(2, '0');
        const mm = String(value.minute).padStart(2, '0');
        this.newTodoTime = `${hh}:${mm}`;
      },
    });
  }

  private saveTodoEditor(): void {
    const title = this.newTodoTitle.trim();
    if (!title) {
      this.newTodoError = this.uiLang === 'en' ? 'Please enter a to-do title' : '请输入待办内容';
      return;
    }
    const dateVal = this.newTodoUndated ? '' : this.newTodoDate;
    const endVal = dateVal && this.newTodoEndDate ? this.newTodoEndDate : '';
    if (endVal && endVal < dateVal) {
      this.newTodoError =
        this.uiLang === 'en' ? 'End date cannot be before start date' : '结束日期不能早于开始日期';
      return;
    }
    this.newTodoError = '';
    const timeVal = dateVal ? this.newTodoTime.trim() : '';
    if (this.editingTodo) {
      PiBotStore.get().updateTodo(
        this.editingTodo.id,
        title,
        dateVal,
        timeVal,
        endVal,
        this.newTodoColor,
        this.newTodoSticker,
      );
    } else {
      PiBotStore.get().addTodo(
        title,
        dateVal,
        timeVal,
        endVal,
        this.newTodoColor,
        this.newTodoSticker,
      );
      if (dateVal && this.onSavedDate) {
        this.onSavedDate(dateVal);
      }
    }
    this.closeSheet();
  }

  build() {
    Stack({ alignContent: Alignment.Bottom }) {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#66000000')
        .onClick(() => this.closeSheet())

      Column({ space: 14 }) {
        Row() {
          Column()
            .width(36)
            .height(4)
            .borderRadius(2)
            .backgroundColor(this.colors().border)
        }
        .width('100%')
        .justifyContent(FlexAlign.Center)

        Row() {
          Text(
            this.editingTodo
              ? (this.uiLang === 'en' ? 'Edit to-do' : '编辑待办')
              : (this.uiLang === 'en' ? 'New to-do' : '新建待办'),
          )
            .fontSize(18)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.colors().textPrimary)
            .layoutWeight(1)

          Stack({ alignContent: Alignment.Center }) {
            PiBotIcon({
              name: 'close',
              iconColor: this.colors().textSecondary,
              iconSize: 16,
              iconStrokeWidth: 2,
            })
          }
          .width(30)
          .height(30)
          .borderRadius(15)
          .backgroundColor(this.colors().bubble)
          .onClick(() => this.closeSheet())
        }
        .width('100%')

        Scroll() {
          Column({ space: 14 }) {
            TextInput({
              placeholder: this.uiLang === 'en' ? 'What needs to be done?' : '输入待办标题…',
              text: this.newTodoTitle,
            })
              .height(44)
              .fontSize(15)
              .fontColor(this.colors().textPrimary)
              .placeholderColor(this.colors().textSecondary)
              .backgroundColor(this.colors().bubble)
              .borderRadius(14)
              .padding({ left: 14, right: 14 })
              .enterKeyType(EnterKeyType.Done)
              .onChange((val: string) => {
                this.newTodoTitle = val;
                if (this.newTodoError && val.trim().length > 0) {
                  this.newTodoError = '';
                }
              })
              .onSubmit(() => this.saveTodoEditor())

            Column({ space: 6 }) {
              Text(this.uiLang === 'en' ? 'Date' : '日期')
                .fontSize(12.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              Row({ space: 8 }) {
                Row({ space: 6 }) {
                  PiBotIcon({
                    name: 'calendar',
                    iconColor: !this.newTodoUndated
                      ? this.colors().todosTint.ink
                      : this.colors().textSecondary,
                    iconSize: 15,
                    iconStrokeWidth: 1.8,
                  })
                  Text(
                    this.newTodoUndated
                      ? this.tr('todoNoDate')
                      : (this.newTodoDate || this.defaultDate),
                  )
                    .fontSize(13.5)
                    .fontColor(
                      !this.newTodoUndated
                        ? this.colors().todosTint.ink
                        : this.colors().textSecondary,
                    )
                }
                .height(36)
                .padding({ left: 12, right: 14 })
                .backgroundColor(
                  !this.newTodoUndated ? this.colors().accentBg : this.colors().bubble,
                )
                .borderRadius(18)
                .onClick(() => this.openTodoDatePicker('start'))

                if (!this.newTodoUndated) {
                  Row({ space: 4 }) {
                    PiBotIcon({
                      name: 'close',
                      iconColor: this.colors().textSecondary,
                      iconSize: 13,
                      iconStrokeWidth: 2,
                    })
                    Text(this.uiLang === 'en' ? 'Clear' : '不定日期')
                      .fontSize(12.5)
                      .fontColor(this.colors().textSecondary)
                  }
                  .height(36)
                  .padding({ left: 10, right: 12 })
                  .backgroundColor(this.colors().bubble)
                  .borderRadius(18)
                  .onClick(() => {
                    this.newTodoUndated = true;
                    this.newTodoTime = '';
                    this.newTodoEndDate = '';
                  })
                }
              }
              .width('100%')
            }
            .width('100%')

            if (!this.newTodoUndated) {
              Row({ space: 12 }) {
                Column({ space: 6 }) {
                  Text(this.uiLang === 'en' ? 'Time (optional)' : '时间（选填）')
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 6 }) {
                    Row({ space: 6 }) {
                      PiBotIcon({
                        name: 'clock',
                        iconColor: this.newTodoTime
                          ? this.colors().todosTint.ink
                          : this.colors().textSecondary,
                        iconSize: 14,
                        iconStrokeWidth: 1.8,
                      })
                      Text(
                        this.newTodoTime
                          ? this.newTodoTime
                          : (this.uiLang === 'en' ? 'Pick time' : '选择时间'),
                      )
                        .fontSize(13)
                        .fontColor(
                          this.newTodoTime
                            ? this.colors().todosTint.ink
                            : this.colors().textSecondary,
                        )
                    }
                    .height(36)
                    .padding({ left: 12, right: 12 })
                    .backgroundColor(
                      this.newTodoTime ? this.colors().accentBg : this.colors().bubble,
                    )
                    .borderRadius(18)
                    .onClick(() => this.openTodoTimePicker())

                    if (this.newTodoTime.length > 0) {
                      Stack({ alignContent: Alignment.Center }) {
                        PiBotIcon({
                          name: 'close',
                          iconColor: this.colors().textSecondary,
                          iconSize: 12,
                          iconStrokeWidth: 2,
                        })
                      }
                      .width(28)
                      .height(28)
                      .borderRadius(14)
                      .backgroundColor(this.colors().bubble)
                      .onClick(() => {
                        this.newTodoTime = '';
                      })
                    }
                  }
                }
                .alignItems(HorizontalAlign.Start)
                .layoutWeight(1)

                Column({ space: 6 }) {
                  Text(this.uiLang === 'en' ? 'End date (optional)' : '结束日期（选填）')
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 6 }) {
                    Row({ space: 6 }) {
                      PiBotIcon({
                        name: 'calendar',
                        iconColor: this.newTodoEndDate
                          ? this.colors().todosTint.ink
                          : this.colors().textSecondary,
                        iconSize: 14,
                        iconStrokeWidth: 1.8,
                      })
                      Text(
                        this.newTodoEndDate
                          ? this.newTodoEndDate
                          : (this.uiLang === 'en' ? 'Single day' : '仅当天'),
                      )
                        .fontSize(13)
                        .fontColor(
                          this.newTodoEndDate
                            ? this.colors().todosTint.ink
                            : this.colors().textSecondary,
                        )
                    }
                    .height(36)
                    .padding({ left: 12, right: 12 })
                    .backgroundColor(
                      this.newTodoEndDate ? this.colors().accentBg : this.colors().bubble,
                    )
                    .borderRadius(18)
                    .onClick(() => this.openTodoDatePicker('end'))

                    if (this.newTodoEndDate.length > 0) {
                      Stack({ alignContent: Alignment.Center }) {
                        PiBotIcon({
                          name: 'close',
                          iconColor: this.colors().textSecondary,
                          iconSize: 12,
                          iconStrokeWidth: 2,
                        })
                      }
                      .width(28)
                      .height(28)
                      .borderRadius(14)
                      .backgroundColor(this.colors().bubble)
                      .onClick(() => {
                        this.newTodoEndDate = '';
                      })
                    }
                  }
                }
                .alignItems(HorizontalAlign.Start)
                .layoutWeight(1)
              }
              .width('100%')
            }

            Column({ space: 8 }) {
              Text(this.uiLang === 'en' ? 'Color' : '颜色')
                .fontSize(12.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              Row({ space: 12 }) {
                ForEach(
                  TODO_COLORS,
                  (cKey: string) => {
                    Stack({ alignContent: Alignment.Center }) {
                      Column()
                        .width(28)
                        .height(28)
                        .borderRadius(14)
                        .backgroundColor(resolveTodoColorHex(cKey))
                        .border({
                          width: this.newTodoColor === cKey ? 2.5 : 0,
                          color: this.colors().textPrimary,
                        })
                    }
                    .width(32)
                    .height(32)
                    .onClick(() => {
                      this.newTodoColor = cKey;
                    })
                  },
                  (cKey: string) => `${cKey}_${this.newTodoColor === cKey}`,
                )
              }
              .width('100%')
            }
            .width('100%')

            Column({ space: 8 }) {
              Text(this.uiLang === 'en' ? 'Sticker' : '贴纸')
                .fontSize(12.5)
                .fontWeight(FontWeight.Medium)
                .fontColor(this.colors().textSecondary)
                .width('100%')
              Flex({
                wrap: FlexWrap.Wrap,
                space: { main: { value: 8, unit: 1 }, cross: { value: 8, unit: 1 } },
              }) {
                Button(this.uiLang === 'en' ? 'None' : '无')
                  .fontSize(12.5)
                  .fontColor(
                    this.newTodoSticker === ''
                      ? this.colors().todosTint.ink
                      : this.colors().textSecondary,
                  )
                  .height(38)
                  .padding({ left: 14, right: 14 })
                  .backgroundColor(
                    this.newTodoSticker === ''
                      ? this.colors().accentBg
                      : this.colors().bubble,
                  )
                  .border({
                    width: this.newTodoSticker === '' ? 2 : 0,
                    color: this.colors().todosTint.fill,
                  })
                  .borderRadius(19)
                  .onClick(() => {
                    this.newTodoSticker = '';
                  })

                ForEach(
                  TODO_STICKERS,
                  (st: TodoStickerItem) => {
                    Button({ type: ButtonType.Circle }) {
                      Text(st.emoji).fontSize(19)
                    }
                    .width(38)
                    .height(38)
                    .backgroundColor(
                      this.newTodoSticker === st.key
                        ? this.colors().accentBg
                        : this.colors().bubble,
                    )
                    .border({
                      width: this.newTodoSticker === st.key ? 2 : 0,
                      color: this.colors().todosTint.fill,
                    })
                    .onClick(() => {
                      this.newTodoSticker = this.newTodoSticker === st.key ? '' : st.key;
                    })
                  },
                  (st: TodoStickerItem) => st.key,
                )
              }
              .width('100%')
            }
            .width('100%')

            if (this.newTodoError.length > 0) {
              Text(this.newTodoError)
                .fontSize(12.5)
                .fontColor(this.colors().danger)
                .width('100%')
            }

            Button(this.uiLang === 'en' ? 'Save' : '保存')
              .width('100%')
              .height(46)
              .fontSize(15)
              .fontWeight(FontWeight.Medium)
              .fontColor('#FFFFFF')
              .backgroundColor(this.colors().todosTint.fill)
              .borderRadius(23)
              .margin({ top: 4 })
              .onClick(() => this.saveTodoEditor())

            if (this.editingTodo) {
              if (this.confirmingDeleteTodo) {
                Column({ space: 8 }) {
                  Text(this.uiLang === 'en' ? 'Delete this to-do?' : '确定删除这条待办吗？')
                    .fontSize(13)
                    .fontColor(this.colors().textSecondary)
                    .width('100%')
                  Row({ space: 10 }) {
                    Button(this.tr('cancel'))
                      .layoutWeight(1)
                      .height(42)
                      .fontSize(14)
                      .fontColor(this.colors().textPrimary)
                      .backgroundColor(this.colors().bubble)
                      .borderRadius(21)
                      .onClick(() => {
                        this.confirmingDeleteTodo = false;
                      })
                    Button(this.uiLang === 'en' ? 'Delete' : '确认删除')
                      .layoutWeight(1)
                      .height(42)
                      .fontSize(14)
                      .fontColor('#FFFFFF')
                      .backgroundColor(this.colors().danger)
                      .borderRadius(21)
                      .onClick(() => {
                        if (this.editingTodo) {
                          PiBotStore.get().deleteTodo(this.editingTodo.id);
                        }
                        this.closeSheet();
                      })
                  }
                  .width('100%')
                }
                .width('100%')
              } else {
                Button(this.uiLang === 'en' ? 'Delete' : '删除待办')
                  .width('100%')
                  .height(44)
                  .fontSize(14.5)
                  .fontColor(this.colors().danger)
                  .backgroundColor(this.colors().dangerBg)
                  .borderRadius(22)
                  .onClick(() => {
                    this.confirmingDeleteTodo = true;
                  })
              }
            }
          }
          .width('100%')
          .padding({ bottom: 8 })
        }
        .constraintSize({ maxHeight: '72%' })
        .scrollBar(BarState.Off)
      }
      .width('100%')
      .padding({ left: 20, right: 20, top: 10, bottom: 28 })
      .backgroundColor(this.colors().card)
      .borderRadius({ topLeft: 24, topRight: 24 })
      .shadow({ radius: 24, color: '#26000000', offsetY: -4 })
    }
    .width('100%')
    .height('100%')
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
  }
}
