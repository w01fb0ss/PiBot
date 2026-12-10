import { ConfigurationConstant } from '@kit.AbilityKit';
import { LengthMetricsUnit } from '@kit.ArkUI';
import {
  AvatarLookView,
} from '../core/model/ViewModels';
import { resolveColors } from '../core/ThemeTokens';

interface ShapeSpec {
  d: string;
  ey: number;
  ex: number;
}

interface EyePaths {
  fill: string;
  stroke: string;
  width: number;
}

function getShapeSpec(shape: string): ShapeSpec {
  switch (shape) {
    case 'pill':
      return {
        d: 'M50 6 C72 6 82 20 82 40 V62 C82 82 70 94 50 94 C30 94 18 82 18 62 V40 C18 20 28 6 50 6 Z',
        ey: 40,
        ex: 12,
      };
    case 'drop':
      return {
        d: 'M50 6 C64 26 88 44 88 64 C88 84 72 94 50 94 C28 94 12 84 12 64 C12 44 36 26 50 6 Z',
        ey: 60,
        ex: 13,
      };
    case 'pebble':
      return {
        d: 'M30 14 C46 4 78 6 88 26 C98 46 92 76 74 88 C56 98 22 94 12 76 C2 58 12 26 30 14 Z',
        ey: 44,
        ex: 14,
      };
    case 'flower':
      return {
        d: 'M50 6 A20 20 0 0 1 72 28 A20 20 0 0 1 94 50 A20 20 0 0 1 72 72 A20 20 0 0 1 50 94 A20 20 0 0 1 28 72 A20 20 0 0 1 6 50 A20 20 0 0 1 28 28 A20 20 0 0 1 50 6 Z',
        ey: 46,
        ex: 12,
      };
    case 'cloud':
      return {
        d: 'M28 84 C14 84 6 74 6 62 C6 50 15 42 26 42 C27 26 38 16 52 16 C66 16 76 26 78 38 C88 38 94 48 94 60 C94 74 84 84 72 84 Z',
        ey: 54,
        ex: 14,
      };
    case 'ghost':
      return {
        d: 'M14 50 C14 24 30 8 50 8 C70 8 86 24 86 50 V90 L76 82 L66 90 L56 82 L50 88 L44 82 L34 90 L24 82 L14 90 Z',
        ey: 42,
        ex: 13,
      };
    case 'cat':
      return {
        d: 'M14 30 L22 6 L40 22 H60 L78 6 L86 30 C92 44 92 60 88 72 C82 88 68 94 50 94 C32 94 18 88 12 72 C8 60 8 44 14 30 Z',
        ey: 52,
        ex: 14,
      };
    case 'hex':
      return {
        d: 'M50 6 L88 28 V72 L50 94 L12 72 V28 Z',
        ey: 46,
        ex: 13,
      };
    case 'circle':
      return {
        d: 'M50 6 A44 44 0 1 1 49.9 6 Z',
        ey: 44,
        ex: 14,
      };
    case 'bean':
      return {
        d: 'M10 46 C10 26 26 16 48 16 C72 16 92 24 92 46 C92 68 74 84 50 84 C26 84 10 66 10 46 Z',
        ey: 40,
        ex: 14,
      };
    case 'tri':
      return {
        d: 'M22 10 C30 6 40 8 48 14 L88 46 C96 52 96 62 88 68 L36 92 C26 96 14 90 14 78 L12 24 C12 18 16 12 22 10 Z',
        ey: 44,
        ex: 12,
      };
    default:
      return {
        d: 'M50 6 C80 6 94 20 94 50 C94 80 80 94 50 94 C20 94 6 80 6 50 C6 20 20 6 50 6 Z',
        ey: 42,
        ex: 13,
      };
  }
}

function resolveAvatarHex(name: string): string {
  switch (name) {
    case 'amber':
      return '#FFA826';
    case 'blue':
      return '#1084FE';
    case 'brown':
      return '#97683D';
    case 'gray':
      return '#D9D9D9';
    case 'green':
      return '#00A85F';
    case 'ink':
      return '#141414';
    case 'orange':
      return '#FF6700';
    case 'pink':
      return '#FF309B';
    case 'teal':
      return '#00A693';
    default:
      return '#9159FE';
  }
}

function buildEyePaths(eyes: string, ey: number, ex: number): EyePaths {
  let fill = '';
  let stroke = '';
  let width = 7;
  const xs: Array<number> = [50 - ex, 50 + ex];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (eyes === 'marks') {
      const tilt = i === 0 ? -2 : 2;
      stroke += `M${x + tilt} ${ey - 7} L${x - tilt} ${ey + 5} `;
    } else if (eyes === 'sleepy') {
      width = 5;
      stroke += `M${x - 6} ${ey} Q${x} ${ey + 5} ${x + 6} ${ey} `;
    } else if (eyes === 'pixel') {
      fill += `M${x - 4.5} ${ey - 4.5} h9 v9 h-9 Z `;
    } else {
      const rx = eyes === 'oval' ? 4.5 : 5.5;
      const ry = eyes === 'oval' ? 7 : 5.5;
      fill += `M${x - rx} ${ey} a${rx} ${ry} 0 1 0 ${2 * rx} 0 a${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z `;
    }
  }
  return { fill, stroke, width };
}

@Component
export struct BotAvatarView {
  @Prop @Watch('redraw') look: AvatarLookView = {
    name: 'Pi',
    shape: 'blob',
    color: 'violet',
    eyes: 'round',
  };
  @Prop @Watch('redraw') avatarSize: number = 46;
  @StorageProp('colorMode') @Watch('redraw') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;

  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private ctx: CanvasRenderingContext2D = new CanvasRenderingContext2D(
    this.settings,
    LengthMetricsUnit.PX,
  );
  private ready: boolean = false;

  private redraw(): void {
    if (!this.ready || (this.look.image && this.look.image.length > 0)) return;
    const w = this.ctx.width;
    const h = this.ctx.height;
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(w, h) / 100;
    const spec = getShapeSpec(this.look.shape);
    const fillHex = resolveAvatarHex(this.look.color);
    const eyeHex = this.look.color === 'gray' ? '#141414' : '#FFFFFF';
    const eyes = buildEyePaths(this.look.eyes, spec.ey, spec.ex);

    this.ctx.clearRect(0, 0, w, h);
    this.ctx.save();
    this.ctx.scale(scale, scale);

    const bodyPath = new Path2D(spec.d);
    if (
      this.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK &&
      this.look.color === 'ink'
    ) {
      this.ctx.strokeStyle = '#9CA3AF';
      this.ctx.lineWidth = 12;
      this.ctx.lineJoin = 'round';
      this.ctx.stroke(bodyPath);
    }

    this.ctx.fillStyle = fillHex;
    this.ctx.strokeStyle = fillHex;
    this.ctx.lineWidth = 6;
    this.ctx.lineJoin = 'round';
    this.ctx.fill(bodyPath);
    this.ctx.stroke(bodyPath);

    if (eyes.fill.length > 0) {
      this.ctx.fillStyle = eyeHex;
      this.ctx.fill(new Path2D(eyes.fill));
    }
    if (eyes.stroke.length > 0) {
      this.ctx.strokeStyle = eyeHex;
      this.ctx.lineWidth = eyes.width;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.stroke(new Path2D(eyes.stroke));
    }

    this.ctx.restore();
  }

  build() {
    if (this.look.image && this.look.image.length > 0) {
      Image(this.look.image)
        .width(this.avatarSize)
        .height(this.avatarSize)
        .borderRadius(Math.round(this.avatarSize * 0.28))
        .objectFit(ImageFit.Cover)
    } else {
      Canvas(this.ctx)
        .width(this.avatarSize)
        .height(this.avatarSize)
        .onReady(() => {
          this.ready = true;
          this.redraw();
        })
    }
  }
}

@Component
export struct ConversationAvatarView {
  @Prop kind: 'bot' | 'group' = 'bot';
  @Prop looks: Array<AvatarLookView> = [];
  @Prop memberCount: number = 1;
  @Prop isMain: boolean = false;
  @Prop avatarSize: number = 46;
  @StorageProp('colorMode') colorMode: ConfigurationConstant.ColorMode =
    ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;

  private cellSize(): number {
    const count = Math.min(Math.max(this.memberCount, this.looks.length), 4);
    return count <= 1 ? this.avatarSize : Math.round(this.avatarSize * 0.59);
  }

  private slotX(slot: number, count: number, cell: number): number {
    if (slot === 0) return 0;
    if (slot === 1) return this.avatarSize - cell;
    if (slot === 2) return count === 3 ? (this.avatarSize - cell) / 2 : 0;
    return this.avatarSize - cell;
  }

  private slotY(slot: number, count: number, cell: number): number {
    if (slot === 0) return 0;
    if (slot === 1) return count === 2 ? this.avatarSize - cell : 0;
    return this.avatarSize - cell;
  }

  build() {
    Stack({ alignContent: Alignment.BottomEnd }) {
      if (this.kind === 'group' && this.looks.length > 0) {
        Stack({ alignContent: Alignment.TopStart }) {
          ForEach(
            this.looks.slice(0, this.memberCount > 4 ? 3 : 4),
            (member: AvatarLookView, slot: number) => {
              Column() {
                BotAvatarView({ look: member, avatarSize: this.cellSize() })
              }
              .position({
                x: this.slotX(
                  slot,
                  Math.min(Math.max(this.memberCount, this.looks.length), 4),
                  this.cellSize(),
                ),
                y: this.slotY(
                  slot,
                  Math.min(Math.max(this.memberCount, this.looks.length), 4),
                  this.cellSize(),
                ),
              })
            },
            (member: AvatarLookView, slot: number) =>
              `${slot}_${member.shape}_${member.color}_${member.eyes}`,
          )
          if (this.memberCount > 4) {
            Column() {
              Text(`+${this.memberCount - 3}`)
                .fontSize(Math.max(9, Math.round(this.avatarSize * 0.22)))
                .fontWeight(FontWeight.Medium)
                .fontColor(resolveColors(this.colorMode).textSecondary)
            }
            .width(this.cellSize())
            .height(this.cellSize())
            .borderRadius(this.cellSize() / 2)
            .backgroundColor(resolveColors(this.colorMode).bubble)
            .border({ width: 1, color: resolveColors(this.colorMode).border })
            .justifyContent(FlexAlign.Center)
            .position({
              x: this.avatarSize - this.cellSize(),
              y: this.avatarSize - this.cellSize(),
            })
          }
        }
        .width(this.avatarSize)
        .height(this.avatarSize)
      } else {
        BotAvatarView({
          look: this.looks[0] ?? {
            name: 'Pi',
            shape: 'blob',
            color: this.kind === 'group' ? 'pink' : 'violet',
            eyes: 'round',
          },
          avatarSize: this.avatarSize,
        })
      }

      if (this.kind === 'bot' && this.isMain) {
        Stack({ alignContent: Alignment.Center }) {
          Column()
            .width(20)
            .height(20)
            .borderRadius(10)
            .backgroundColor(resolveColors(this.colorMode).brand)
            .border({ width: 2, color: resolveColors(this.colorMode).bg })
          SymbolGlyph($r('sys.symbol.star_fill'))
            .fontSize(10)
            .fontColor(['#FFFFFF'])
        }
        .offset({ x: 2, y: 2 })
      }
    }
    .width(this.avatarSize)
    .height(this.avatarSize)
  }
}
