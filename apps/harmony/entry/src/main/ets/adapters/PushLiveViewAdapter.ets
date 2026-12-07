import { pushService } from '@kit.PushKit';
import { notificationManager } from '@kit.NotificationKit';
import { liveViewManager } from '@kit.LiveViewKit';

export interface LocalNoticePayload {
  id: string;
  title: string;
  body: string;
  channel: 'approvals' | 'tasks';
  route: string;
}

export interface LiveViewPayload {
  taskId: string;
  title: string;
  subtitle: string;
  progress: number;
  status: 'running' | 'waiting_approval' | 'completed' | 'failed';
}

/**
 * Push Kit token registration, privacy-safe local notifications, and
 * Live View Kit (实况窗) task progress cards mirroring Pi Bot Desktop Live Island.
 */
export class PushLiveViewAdapter {
  private activeLiveViewId: number | null = null;

  async availability(): Promise<'ready' | 'unconfigured' | 'unsupported'> {
    try {
      const token = await pushService.getToken();
      return token && token.length > 0 ? 'ready' : 'unconfigured';
    } catch {
      return 'unconfigured';
    }
  }

  async getPushToken(): Promise<string | null> {
    try {
      const raw = await pushService.getToken();
      if (!raw || raw.length === 0) {
        return null;
      }
      // Wrapped so Pi Bot Relay unambiguously routes to Huawei Push Kit.
      return `HarmonyPushToken[${raw}]`;
    } catch {
      return null;
    }
  }

  async showLocalNotice(payload: LocalNoticePayload): Promise<void> {
    const request: notificationManager.NotificationRequest = {
      id: Math.abs(this.hashString(payload.id)),
      notificationSlotType: notificationManager.SlotType.SOCIAL_COMMUNICATION,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: {
          title: payload.title,
          text: payload.body,
        },
      },
      extraInfo: {
        route: payload.route,
        channel: payload.channel,
      },
    };
    await notificationManager.publish(request);
  }

  async updateLiveView(payload: LiveViewPayload): Promise<void> {
    try {
      const enabled = await liveViewManager.isLiveViewEnabled();
      if (!enabled) {
        return;
      }
      const viewId = Math.abs(this.hashString(payload.taskId));
      const liveView: liveViewManager.LiveView = {
        id: viewId,
        event: 'PICK_UP',
        liveViewData: {
          primary: {
            title: payload.title,
            content: [{ text: payload.subtitle }],
            keepTime: 15,
            layoutData: {
              layoutType: liveViewManager.LayoutType.LAYOUT_TYPE_PROGRESS,
              progress: Math.max(0, Math.min(100, Math.round(payload.progress))),
              color: '#9159FE',
              backgroundColor: '#EEEEEE',
              indicatorType: liveViewManager.IndicatorType.INDICATOR_TYPE_OVERLAY,
            },
          },
        },
      };
      if (this.activeLiveViewId === viewId) {
        await liveViewManager.updateLiveView(liveView);
      } else {
        await liveViewManager.startLiveView(liveView);
        this.activeLiveViewId = viewId;
      }
    } catch {
      // Live View is best-effort; never fail task updates if unavailable.
    }
  }

  async endLiveView(taskId: string): Promise<void> {
    try {
      const viewId = Math.abs(this.hashString(taskId));
      await liveViewManager.stopLiveView({
        id: viewId,
        event: 'PICK_UP',
        liveViewData: {
          primary: {
            title: 'Pi Bot',
            content: [{ text: 'Done' }],
          },
        },
      });
      if (this.activeLiveViewId === viewId) {
        this.activeLiveViewId = null;
      }
    } catch {
      // Ignore if already stopped.
    }
  }

  private hashString(input: string): number {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0;
    }
    return hash || 1;
  }
}
