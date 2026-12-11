import webrtc from '@ohos/webrtc';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { HarmonyRawDataChannel, HarmonyRawRtcPeer } from '../core/pibot_link_bundle';

class HarmonyDataChannelImpl implements HarmonyRawDataChannel {
  private readonly dc: webrtc.RTCDataChannel;
  private openListeners: Array<() => void> = [];
  private messageListeners: Array<(data: ArrayBuffer) => void> = [];
  private closeListeners: Array<() => void> = [];
  private errorListeners: Array<() => void> = [];
  private lowListeners: Array<() => void> = [];

  constructor(dc: webrtc.RTCDataChannel) {
    this.dc = dc;
    this.dc.binaryType = 'arraybuffer';
    this.dc.onopen = () => {
      hilog.info(0x0000, 'PiBotLink', 'webrtc.dc.open');
      for (const fn of [...this.openListeners]) fn();
    };
    this.dc.onmessage = (ev: webrtc.MessageEvent<ArrayBuffer>) => {
      if (ev.data instanceof ArrayBuffer) {
        for (const fn of [...this.messageListeners]) fn(ev.data);
      }
    };
    this.dc.onclose = () => {
      for (const fn of [...this.closeListeners]) fn();
    };
    this.dc.onerror = () => {
      for (const fn of [...this.errorListeners]) fn();
    };
    this.dc.onbufferedamountlow = () => {
      for (const fn of [...this.lowListeners]) fn();
    };
  }

  getReadyState(): string {
    return this.dc.readyState ?? 'closed';
  }

  getBufferedAmount(): number {
    return this.dc.bufferedAmount ?? 0;
  }

  setBufferedAmountLowThreshold(value: number): void {
    this.dc.bufferedAmountLowThreshold = value;
  }

  send(data: ArrayBuffer): void {
    this.dc.send(data);
  }

  close(): void {
    try {
      this.dc.close();
    } catch {
      // Ignore close error.
    }
  }

  onOpen(fn: () => void): () => void {
    this.openListeners.push(fn);
    return () => {
      const idx = this.openListeners.indexOf(fn);
      if (idx >= 0) this.openListeners.splice(idx, 1);
    };
  }

  onMessage(fn: (data: ArrayBuffer) => void): () => void {
    this.messageListeners.push(fn);
    return () => {
      const idx = this.messageListeners.indexOf(fn);
      if (idx >= 0) this.messageListeners.splice(idx, 1);
    };
  }

  onClose(fn: () => void): () => void {
    this.closeListeners.push(fn);
    return () => {
      const idx = this.closeListeners.indexOf(fn);
      if (idx >= 0) this.closeListeners.splice(idx, 1);
    };
  }

  onError(fn: () => void): () => void {
    this.errorListeners.push(fn);
    return () => {
      const idx = this.errorListeners.indexOf(fn);
      if (idx >= 0) this.errorListeners.splice(idx, 1);
    };
  }

  onBufferedAmountLow(fn: () => void): () => void {
    this.lowListeners.push(fn);
    return () => {
      const idx = this.lowListeners.indexOf(fn);
      if (idx >= 0) this.lowListeners.splice(idx, 1);
    };
  }
}

class HarmonyRtcPeerImpl implements HarmonyRawRtcPeer {
  private readonly pc: webrtc.RTCPeerConnection;
  private candidateListeners: Array<(json: string) => void> = [];
  private stateListeners: Array<(iceState: string, connState: string) => void> = [];

  constructor(factory: webrtc.PeerConnectionFactory, stunUrl?: string) {
    const config: webrtc.RTCConfiguration = {
      iceServers: stunUrl ? [{ urls: stunUrl }] : [],
      iceCandidatePoolSize: 0,
    };
    this.pc = factory.createPeerConnection(config);
    this.pc.onicecandidate = (ev) => {
      const json = ev.candidate ? JSON.stringify(ev.candidate.toJSON()) : '';
      for (const fn of [...this.candidateListeners]) fn(json);
    };
    const notifyState = () => {
      const ice = this.pc.iceConnectionState ?? 'new';
      const conn = this.pc.connectionState ?? 'new';
      hilog.info(0x0000, 'PiBotLink', 'webrtc.state ice=%{public}s conn=%{public}s', ice, conn);
      for (const fn of [...this.stateListeners]) fn(ice, conn);
    };
    this.pc.oniceconnectionstatechange = notifyState;
    this.pc.onconnectionstatechange = notifyState;
    this.pc.ondatachannel = (ev) => {
      try {
        ev.channel.close();
      } catch {
        // Unexpected incoming channel from responder.
      }
    };
  }

  createDataChannel(label: string): HarmonyRawDataChannel {
    const dc = this.pc.createDataChannel(label, { ordered: true });
    return new HarmonyDataChannelImpl(dc);
  }

  async createOfferSdp(): Promise<string> {
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    return this.pc.localDescription?.sdp ?? offer.sdp ?? '';
  }

  getLocalSdp(): string {
    return this.pc.localDescription?.sdp ?? '';
  }

  async setRemoteAnswerSdp(sdp: string): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  async addIceCandidateJson(candidateJson: string): Promise<void> {
    if (!candidateJson) {
      // End-of-candidates marker: no-op (avoids @ohos/webrtc NAPI rejecting undefined).
      return;
    }
    const parsed = JSON.parse(candidateJson) as webrtc.RTCIceCandidateInit;
    if (!parsed.candidate) {
      return;
    }
    await this.pc.addIceCandidate(parsed);
  }

  async getStatsEntries(): Promise<Array<Object>> {
    try {
      const report = await this.pc.getStats();
      const out: Array<Object> = [];
      if (report && report.stats) {
        report.stats.forEach((val: webrtc.RTCStats) => {
          out.push(val);
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  onIceCandidate(fn: (json: string) => void): () => void {
    this.candidateListeners.push(fn);
    return () => {
      const idx = this.candidateListeners.indexOf(fn);
      if (idx >= 0) this.candidateListeners.splice(idx, 1);
    };
  }

  onStateChange(fn: (iceState: string, connState: string) => void): () => void {
    this.stateListeners.push(fn);
    return () => {
      const idx = this.stateListeners.indexOf(fn);
      if (idx >= 0) this.stateListeners.splice(idx, 1);
    };
  }

  close(): void {
    this.candidateListeners = [];
    this.stateListeners = [];
    try {
      this.pc.close();
    } catch {
      // Ignore close error.
    }
  }
}

/**
 * Native HarmonyOS WebRTC DataChannel adapter backed by `@ohos/webrtc` (`libohos_webrtc.so`).
 */
export class WebRtcAdapter {
  private factory: webrtc.PeerConnectionFactory | null = null;

  private getFactory(): webrtc.PeerConnectionFactory {
    if (!this.factory) {
      this.factory = new webrtc.PeerConnectionFactory();
    }
    return this.factory;
  }

  createPeer(stunUrl?: string): HarmonyRawRtcPeer {
    hilog.info(0x0000, 'PiBotLink', 'webrtc.createPeer stun=%{public}s', stunUrl ?? 'none');
    return new HarmonyRtcPeerImpl(this.getFactory(), stunUrl);
  }
}
