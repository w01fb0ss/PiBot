import { AbilityConstant, Configuration, ConfigurationConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { PiBotStore } from '../core/PiBotStore';

/**
 * Main HarmonyOS Stage model EntryAbility.
 * Handles lifecycle, system dark/light theme sync, Share Kit incoming data,
 * and Push Kit notification route navigation.
 */
export default class EntryAbility extends UIAbility {
  private windowStage: window.WindowStage | null = null;

  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    const store = PiBotStore.init(this.context);
    const sysMode =
      this.context.config.colorMode ?? ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
    const sysLang = this.context.config.language ?? 'zh';
    AppStorage.setOrCreate<number>('systemColorMode', sysMode);
    AppStorage.setOrCreate<number>('colorMode', sysMode);
    AppStorage.setOrCreate<string>('systemLanguage', sysLang);
    this.captureIncomingShare(want, store);
    store.bootstrap();
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    const store = PiBotStore.get();
    if (this.captureIncomingShare(want, store) && this.windowStage) {
      this.windowStage.loadContent('pages/ShareReceivePage');
    }
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    this.windowStage = windowStage;
    AppStorage.setOrCreate<number>('statusBarHeightVp', 38);
    windowStage.getMainWindow().then((win: window.Window) => {
      const updateAvoid = (): void => {
        try {
          const area = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
          const topVp = Math.round(px2vp(area.topRect.height));
          if (topVp > 0) {
            AppStorage.setOrCreate<number>('statusBarHeightVp', topVp);
          }
        } catch {
          // Keep default fallback height.
        }
      };
      updateAvoid();
      win.on('avoidAreaChange', () => updateAvoid());
    }).catch(() => {});
    const store = PiBotStore.get();
    const initialPage = store.pendingShare ? 'pages/ShareReceivePage' : 'pages/Index';
    windowStage.loadContent(initialPage);
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    const store = PiBotStore.get();
    if (newConfig.colorMode !== undefined) {
      AppStorage.setOrCreate<number>('systemColorMode', newConfig.colorMode);
      if (store.appearancePref === 'system') {
        AppStorage.setOrCreate<number>('colorMode', newConfig.colorMode);
      }
    }
    if (newConfig.language !== undefined) {
      AppStorage.setOrCreate<string>('systemLanguage', newConfig.language);
      if (store.languagePref === 'system') {
        store.refreshSystemLanguage();
      }
    }
  }

  onForeground(): void {
    PiBotStore.get().onForeground();
  }

  onBackground(): void {
    PiBotStore.get().onBackground();
  }

  onDestroy(): void {
    PiBotStore.get().dispose();
  }

  private captureIncomingShare(want: Want, store: PiBotStore): boolean {
    if (want.action !== 'ohos.want.action.sendData') {
      return false;
    }
    const uris: Array<string> = [];
    if (want.uri) {
      uris.push(want.uri);
    }
    const textParam = want.parameters?.['ability.params.text'] as string | undefined;
    store.pendingShare = {
      text: textParam,
      uris,
    };
    return true;
  }
}
