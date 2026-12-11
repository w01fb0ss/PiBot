import { LengthMetricsUnit } from '@kit.ArkUI';
import { getIconPath } from '../core/pibot_icons_bundle';

/**
 * Shared Pi Bot 24x24 stroke icon renderer backed by `@pibot/ui/icon-paths` + mobile phone-only marks.
 * Uses antialiased CanvasRenderingContext2D in LengthMetricsUnit.PX so Path2D coordinates and
 * strokeWidth match desktop / iOS / Android SVG rendering pixel-for-pixel.
 */
@Component
export struct PiBotIcon {
  @Prop @Watch('redraw') name: string = 'message';
  @Prop @Watch('redraw') iconColor: string = '#141414';
  @Prop @Watch('redraw') iconSize: number = 22;
  @Prop @Watch('redraw') iconStrokeWidth: number = 1.7;

  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private ctx: CanvasRenderingContext2D = new CanvasRenderingContext2D(
    this.settings,
    LengthMetricsUnit.PX,
  );
  private ready: boolean = false;

  private redraw(): void {
    if (!this.ready) return;
    const w = this.ctx.width;
    const h = this.ctx.height;
    if (w <= 0 || h <= 0) return;
    const d = getIconPath(this.name);
    this.ctx.clearRect(0, 0, w, h);
    if (!d) return;

    const scale = Math.min(w, h) / 24;
    this.ctx.save();
    this.ctx.scale(scale, scale);
    this.ctx.strokeStyle = this.iconColor;
    this.ctx.lineWidth = this.iconStrokeWidth;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.stroke(new Path2D(d));
    this.ctx.restore();
  }

  build() {
    Canvas(this.ctx)
      .width(this.iconSize)
      .height(this.iconSize)
      .onReady(() => {
        this.ready = true;
        this.redraw();
      })
  }
}
