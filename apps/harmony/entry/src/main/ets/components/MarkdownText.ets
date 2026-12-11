import { common, ConfigurationConstant, Want } from '@kit.AbilityKit';
import { PiBotColors, resolveColors } from '../core/ThemeTokens';

interface MdBlock {
  kind: 'paragraph' | 'heading' | 'code' | 'bullet' | 'quote' | 'hr' | 'table';
  level: number;
  text: string;
  lang: string;
  rows: Array<Array<string>>;
}

interface InlineRun {
  text: string;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  url: string;
}

function splitTableRow(line: string): Array<string> {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?[\s:|-]+\|?$/.test(trimmed);
}

function parseMarkdownBlocks(raw: string): Array<MdBlock> {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Array<MdBlock> = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: Array<string> = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', level: 0, text: codeLines.join('\n'), lang, rows: [] });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr', level: 0, text: '', lang: '', rows: [] });
      i++;
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const tableRows: Array<Array<string>> = [splitTableRow(trimmed)];
      i += 2;
      while (i < lines.length) {
        const rowTrim = lines[i].trim();
        if (rowTrim.length === 0 || !rowTrim.includes('|')) break;
        tableRows.push(splitTableRow(rowTrim));
        i++;
      }
      blocks.push({ kind: 'table', level: 0, text: '', lang: '', rows: tableRows });
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quoteLines: Array<string> = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ kind: 'quote', level: 0, text: quoteLines.join('\n'), lang: '', rows: [] });
      continue;
    }
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
        lang: '',
        rows: [],
      });
      i++;
      continue;
    }
    const bulletMatch = /^([-*+]|\d+\.)\s+(.*)$/.exec(trimmed);
    if (bulletMatch) {
      blocks.push({
        kind: 'bullet',
        level: 0,
        text: `${bulletMatch[1] === '-' || bulletMatch[1] === '*' || bulletMatch[1] === '+' ? '•' : bulletMatch[1]} ${bulletMatch[2]}`,
        lang: '',
        rows: [],
      });
      i++;
      continue;
    }
    const paraLines: Array<string> = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        next.length === 0 ||
        next.startsWith('```') ||
        next.startsWith('>') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        /^(#{1,4})\s+/.test(next) ||
        /^([-*+]|\d+\.)\s+/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ kind: 'paragraph', level: 0, text: paraLines.join('\n'), lang: '', rows: [] });
  }
  return blocks;
}

function parseInlineRuns(text: string): Array<InlineRun> {
  const runs: Array<InlineRun> = [];
  const regex =
    /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match = regex.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      runs.push({
        text: text.slice(lastIndex, match.index),
        bold: false,
        italic: false,
        strike: false,
        code: false,
        url: '',
      });
    }
    const token = match[0];
    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
    if (linkMatch) {
      runs.push({
        text: linkMatch[1],
        bold: false,
        italic: false,
        strike: false,
        code: false,
        url: linkMatch[2],
      });
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      runs.push({
        text: token,
        bold: false,
        italic: false,
        strike: false,
        code: false,
        url: token,
      });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({
        text: token.slice(2, -2),
        bold: true,
        italic: false,
        strike: false,
        code: false,
        url: '',
      });
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      runs.push({
        text: token.slice(2, -2),
        bold: false,
        italic: false,
        strike: true,
        code: false,
        url: '',
      });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({
        text: token.slice(1, -1),
        bold: false,
        italic: false,
        strike: false,
        code: true,
        url: '',
      });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      runs.push({
        text: token.slice(1, -1),
        bold: false,
        italic: true,
        strike: false,
        code: false,
        url: '',
      });
    } else {
      runs.push({ text: token, bold: false, italic: false, strike: false, code: false, url: '' });
    }
    lastIndex = match.index + token.length;
    match = regex.exec(text);
  }
  if (lastIndex < text.length) {
    runs.push({
      text: text.slice(lastIndex),
      bold: false,
      italic: false,
      strike: false,
      code: false,
      url: '',
    });
  }
  if (runs.length === 0) {
    runs.push({ text, bold: false, italic: false, strike: false, code: false, url: '' });
  }
  return runs;
}

/**
 * Lightweight native ArkTS Markdown renderer for assistant bubbles:
 * supports headings, paragraphs, bullet/ordered lists, blockquotes, horizontal rules,
 * tables, fenced code blocks, clickable links, **bold**, *italic*, ~~strike~~, and `inline code`.
 */
@Component
export struct MarkdownText {
  @Prop content: string = '';
  @Prop textColor: string = '#141414';
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;

  private colors(): PiBotColors {
    return resolveColors(this.colorMode);
  }

  private openExternalUrl(url: string): void {
    if (!url) return;
    try {
      const ctx = getContext(this) as common.UIAbilityContext;
      const want: Want = {
        action: 'ohos.want.action.viewData',
        entities: ['entity.system.browsable'],
        uri: url,
      };
      ctx.startAbility(want).catch(() => {});
    } catch {
      // Ignore if unable to launch browser.
    }
  }

  @Builder
  private inlineRichText(rawText: string, fontSizeBase: number, colorOverride?: string) {
    Text() {
      ForEach(
        parseInlineRuns(rawText),
        (run: InlineRun) => {
          Span(run.text)
            .fontSize(run.code ? fontSizeBase - 1.5 : fontSizeBase)
            .fontWeight(run.bold ? FontWeight.Bold : FontWeight.Normal)
            .fontStyle(run.italic ? FontStyle.Italic : FontStyle.Normal)
            .decoration({
              type: run.url.length > 0
                ? TextDecorationType.Underline
                : run.strike
                  ? TextDecorationType.LineThrough
                  : TextDecorationType.None,
              color: run.url.length > 0 ? this.colors().accent : (colorOverride ?? this.textColor),
            })
            .fontFamily(run.code ? 'monospace' : 'HarmonyOS Sans')
            .fontColor(
              run.url.length > 0 || run.code
                ? this.colors().accent
                : (colorOverride ?? this.textColor),
            )
            .onClick(() => {
              if (run.url.length > 0) {
                this.openExternalUrl(run.url);
              }
            })
        },
        (run: InlineRun, idx: number) =>
          `${idx}_${run.text.length}_${run.bold}_${run.code}_${run.url.length}`,
      )
    }
    .lineHeight(fontSizeBase + 7)
    .width('100%')
    .copyOption(CopyOptions.LocalDevice)
  }

  build() {
    Column({ space: 6 }) {
      ForEach(
        parseMarkdownBlocks(this.content),
        (block: MdBlock) => {
          if (block.kind === 'code') {
            Column({ space: 4 }) {
              if (block.lang.length > 0) {
                Text(block.lang)
                  .fontSize(10.5)
                  .fontColor(this.colors().textSecondary)
                  .width('100%')
              }
              Text(block.text)
                .fontSize(12.5)
                .lineHeight(18)
                .fontFamily('monospace')
                .fontColor(this.colors().textPrimary)
                .width('100%')
                .copyOption(CopyOptions.LocalDevice)
            }
            .width('100%')
            .padding({ left: 10, right: 10, top: 8, bottom: 8 })
            .borderRadius(10)
            .backgroundColor(this.colors().bubble)
          } else if (block.kind === 'hr') {
            Divider()
              .color(this.colors().border)
              .margin({ top: 4, bottom: 4 })
          } else if (block.kind === 'quote') {
            Column() {
              this.inlineRichText(block.text, 14, this.colors().textSecondary)
            }
            .width('100%')
            .padding({ left: 10, right: 8, top: 6, bottom: 6 })
            .backgroundColor(this.colors().bubble)
            .borderRadius({ topRight: 8, bottomRight: 8 })
            .border({ width: { left: 3 }, color: this.colors().accent })
          } else if (block.kind === 'table') {
            Scroll() {
              Column() {
                ForEach(
                  block.rows,
                  (row: Array<string>, rIdx: number) => {
                    Row() {
                      ForEach(
                        row,
                        (cell: string) => {
                          Text(cell)
                            .fontSize(12.5)
                            .fontWeight(rIdx === 0 ? FontWeight.Bold : FontWeight.Normal)
                            .fontColor(this.colors().textPrimary)
                            .constraintSize({ minWidth: 72, maxWidth: 160 })
                            .padding({ left: 8, right: 8, top: 6, bottom: 6 })
                        },
                        (cell: string, cIdx: number) => `${rIdx}_${cIdx}_${cell.length}`,
                      )
                    }
                    .backgroundColor(rIdx === 0 ? this.colors().bubble : Color.Transparent)
                    .border({
                      width: { bottom: rIdx < block.rows.length - 1 ? 0.5 : 0 },
                      color: this.colors().border,
                    })
                  },
                  (row: Array<string>, rIdx: number) => `row_${rIdx}_${row.length}`,
                )
              }
              .border({ width: 0.5, color: this.colors().border })
              .borderRadius(8)
              .clip(true)
            }
            .scrollable(ScrollDirection.Horizontal)
            .scrollBar(BarState.Off)
            .width('100%')
          } else if (block.kind === 'heading') {
            Text(block.text)
              .fontSize(block.level <= 2 ? 16 : 15)
              .fontWeight(FontWeight.Bold)
              .lineHeight(22)
              .fontColor(this.textColor)
              .width('100%')
          } else {
            this.inlineRichText(block.text, 15)
          }
        },
        (block: MdBlock, idx: number) =>
          `${idx}_${block.kind}_${block.text.length}_${block.rows.length}`,
      )
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }
}
