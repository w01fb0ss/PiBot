/** Animated phone ↔ computer link wire and breathing status dot used by the devices tab. */

@Component
export struct AnimatedLinkWire {
  @Prop @Watch('syncAnim') live: boolean = false;
  @Prop wireColor: string = '#00673A';
  @State shiftX: number = -24;

  aboutToAppear(): void {
    this.syncAnim();
  }

  private syncAnim(): void {
    if (this.live) {
      this.shiftX = -24;
      setTimeout(() => {
        if (!this.live) return;
        animateTo(
          {
            duration: 1000,
            curve: Curve.Linear,
            iterations: -1,
            playMode: PlayMode.Normal,
          },
          () => {
            this.shiftX = 0;
          },
        );
      }, 30);
    } else {
      animateTo({ duration: 150, iterations: 1 }, () => {
        this.shiftX = 0;
      });
    }
  }

  build() {
    Stack({ alignContent: Alignment.Start }) {
      Line()
        .width(420)
        .height(4)
        .startPoint([0, 2])
        .endPoint([420, 2])
        .stroke(this.wireColor)
        .strokeWidth(4)
        .strokeDashArray([10, 14])
        .translate({ x: this.shiftX })
    }
    .width('100%')
    .height(4)
    .borderRadius(2)
    .clip(true)
  }
}

@Component
export struct BreathingStatusDot {
  @Prop @Watch('syncAnim') live: boolean = false;
  @Prop dotColor: string = '#00673A';
  @State dotScale: number = 1.0;
  @State dotOpacity: number = 1.0;

  aboutToAppear(): void {
    this.syncAnim();
  }

  private syncAnim(): void {
    if (this.live) {
      this.dotScale = 1.0;
      this.dotOpacity = 1.0;
      setTimeout(() => {
        if (!this.live) return;
        animateTo(
          {
            duration: 800,
            curve: Curve.EaseInOut,
            iterations: -1,
            playMode: PlayMode.Alternate,
          },
          () => {
            this.dotScale = 1.3;
            this.dotOpacity = 0.55;
          },
        );
      }, 30);
    } else {
      animateTo({ duration: 150, iterations: 1 }, () => {
        this.dotScale = 1.0;
        this.dotOpacity = 1.0;
      });
    }
  }

  build() {
    Column()
      .width(8)
      .height(8)
      .borderRadius(4)
      .backgroundColor(this.dotColor)
      .scale({ x: this.dotScale, y: this.dotScale })
      .opacity(this.dotOpacity)
  }
}
