import type React from 'react';
import type { VoiceTelemetryRef } from '../components/lia/LiaFocusParticles3D';

export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

export function downsampleFloat32ToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputSampleRate <= targetSampleRate || Math.abs(inputSampleRate - targetSampleRate) < 50) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Int16Array(newLength);

  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < newLength) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const avg = count > 0 ? accum / count : input[Math.min(offsetBuffer, input.length - 1)] || 0;
    const clamped = Math.max(-1, Math.min(1, avg));
    result[offsetResult] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

export function int16ArrayToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function decodePcm16Base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const clean = base64.includes(',') ? base64.split(',')[1] : base64;
  const bin = atob(clean);
  const byteLen = bin.length;
  const sampleCount = Math.floor(byteLen / 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(new ArrayBuffer(sampleCount * 2));
  const bytes = new Uint8Array(view.buffer);
  for (let i = 0; i < sampleCount * 2; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }
  return float32;
}

const WORKLET_PROCESSOR_CODE = `
class LiaPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._targetFrames = 2048;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const ch = input[0];
      for (let i = 0; i < ch.length; i++) {
        this._buffer.push(ch[i]);
      }
      if (this._buffer.length >= this._targetFrames) {
        const chunk = new Float32Array(this._buffer);
        this._buffer = [];
        this.port.postMessage(chunk, [chunk.buffer]);
      }
    }
    return true;
  }
}
registerProcessor('lia-pcm-capture', LiaPcmCaptureProcessor);
`;

export interface PlaybackTelemetry {
  playbackState: AudioContextState | 'unavailable';
  outputRms: number;
  routedViaMediaElement: boolean;
}

export interface LiveVoiceAudioEngineOptions {
  voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
  onMicPcmBase64: (base64: string, rms: number) => void;
  onPlaybackStateChange?: (playing: boolean) => void;
  onPlaybackTelemetry?: (telemetry: PlaybackTelemetry) => void;
  onBargeInDetected?: () => void;
}

export class LiveVoiceAudioEngine {
  private readonly voiceRef: React.MutableRefObject<VoiceTelemetryRef>;
  private readonly onMicPcmBase64: (base64: string, rms: number) => void;
  private readonly onPlaybackStateChange?: (playing: boolean) => void;
  private readonly onPlaybackTelemetry?: (telemetry: PlaybackTelemetry) => void;
  private readonly onBargeInDetected?: () => void;

  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private inputSource: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;

  private outputCtx: AudioContext | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private outputGain: GainNode | null = null;
  private outputCompressor: DynamicsCompressorNode | null = null;
  private mediaDestNode: MediaStreamAudioDestinationNode | null = null;
  private outputAudioEl: HTMLAudioElement | null = null;
  private outputBins: Uint8Array<ArrayBuffer> | null = null;
  private outputRafId: number | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private muted = false;
  private speakerMuted = false;
  private outputVolume = 1.35;
  private routedViaMediaElement = false;
  private selectedSinkId = '';
  private disposed = false;
  private isPlayingAudio = false;
  private bargeInStreak = 0;
  private lastBargeInAt = 0;
  private lastTelemetryAt = 0;

  constructor(opts: LiveVoiceAudioEngineOptions) {
    this.voiceRef = opts.voiceRef;
    this.onMicPcmBase64 = opts.onMicPcmBase64;
    this.onPlaybackStateChange = opts.onPlaybackStateChange;
    this.onPlaybackTelemetry = opts.onPlaybackTelemetry;
    this.onBargeInDetected = opts.onBargeInDetected;
  }

  private getAudioCtxConstructor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      null
    );
  }

  private emitTelemetry(outputRms = 0) {
    const state: PlaybackTelemetry['playbackState'] = this.outputCtx
      ? this.outputCtx.state
      : 'unavailable';
    this.onPlaybackTelemetry?.({
      playbackState: state,
      outputRms,
      routedViaMediaElement: this.routedViaMediaElement,
    });
  }

  private applyEffectiveGain() {
    if (!this.outputGain || !this.outputCtx) return;
    const effective = this.speakerMuted ? 0 : Math.max(0, Math.min(2, this.outputVolume));
    try {
      this.outputGain.gain.setValueAtTime(effective, this.outputCtx.currentTime);
    } catch {
      this.outputGain.gain.value = effective;
    }
    if (this.outputAudioEl) {
      this.outputAudioEl.muted = this.speakerMuted;
      this.outputAudioEl.volume = Math.min(1, effective);
    }
  }

  private reconnectOutputDestination() {
    if (!this.outputCtx || !this.outputCompressor) return;
    try {
      this.outputCompressor.disconnect();
    } catch {
      // Ignore disconnect errors
    }

    if (this.routedViaMediaElement && this.mediaDestNode && this.outputAudioEl) {
      this.outputCompressor.connect(this.mediaDestNode);
      if (this.outputAudioEl.paused) {
        this.outputAudioEl.play().catch(() => {});
      }
    } else {
      this.outputCompressor.connect(this.outputCtx.destination);
    }
  }

  private ensureOutputPipeline(): AudioContext | null {
    if (this.disposed) return null;
    const AudioCtx = this.getAudioCtxConstructor();
    if (!AudioCtx) return null;

    if (!this.outputCtx || this.outputCtx.state === 'closed') {
      try {
        this.outputCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.outputCtx = new AudioCtx();
      }
      this.outputCtx.onstatechange = () => {
        if (!this.disposed) this.emitTelemetry(0);
      };

      this.outputGain = this.outputCtx.createGain();
      this.outputGain.gain.value = this.speakerMuted ? 0 : this.outputVolume;

      this.outputAnalyser = this.outputCtx.createAnalyser();
      this.outputAnalyser.fftSize = 128;

      this.outputCompressor = this.outputCtx.createDynamicsCompressor();
      this.outputCompressor.threshold.value = -16;
      this.outputCompressor.knee.value = 18;
      this.outputCompressor.ratio.value = 4;
      this.outputCompressor.attack.value = 0.004;
      this.outputCompressor.release.value = 0.12;

      this.outputGain.connect(this.outputAnalyser);
      this.outputAnalyser.connect(this.outputCompressor);

      if (typeof this.outputCtx.createMediaStreamDestination === 'function' && typeof Audio !== 'undefined') {
        try {
          this.mediaDestNode = this.outputCtx.createMediaStreamDestination();
          const el = new Audio();
          el.autoplay = true;
          el.setAttribute('playsinline', 'true');
          el.style.display = 'none';
          el.srcObject = this.mediaDestNode.stream;
          el.volume = Math.min(1, this.outputVolume);
          el.muted = this.speakerMuted;
          if (typeof document !== 'undefined' && document.body) {
            document.body.appendChild(el);
          }
          this.outputAudioEl = el;
        } catch {
          this.mediaDestNode = null;
          this.outputAudioEl = null;
        }
      }

      this.reconnectOutputDestination();
      this.outputBins = new Uint8Array(new ArrayBuffer(this.outputAnalyser.frequencyBinCount));
      this.emitTelemetry(0);
    }

    if (this.outputCtx.state === 'suspended') {
      this.outputCtx
        .resume()
        .then(() => {
          if (!this.disposed) this.emitTelemetry(0);
        })
        .catch(() => {});
    }
    return this.outputCtx;
  }

  async unlockAudioPlayback(): Promise<boolean> {
    if (this.disposed) return false;
    const ctx = this.ensureOutputPipeline();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      // Play a tiny silent tick to force Android / Chrome WebView to unlock hardware audio output
      const silent = ctx.createBuffer(1, 128, ctx.sampleRate || 24000);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start();
      if (this.routedViaMediaElement && this.outputAudioEl && this.outputAudioEl.paused) {
        await this.outputAudioEl.play().catch(() => {});
      }
      this.emitTelemetry(0);
      return ctx.state === 'running';
    } catch {
      this.emitTelemetry(0);
      return false;
    }
  }

  setOutputVolume(volume: number) {
    this.outputVolume = Math.max(0, Math.min(2.0, volume));
    this.applyEffectiveGain();
  }

  setOutputMuted(muted: boolean) {
    this.speakerMuted = muted;
    this.applyEffectiveGain();
  }

  async setOutputRoute(useMediaElement: boolean, sinkId = ''): Promise<void> {
    if (this.disposed) return;
    const ctx = this.ensureOutputPipeline();
    if (!ctx) return;

    const wantMediaElement = Boolean((useMediaElement || sinkId) && this.mediaDestNode && this.outputAudioEl);
    this.routedViaMediaElement = wantMediaElement;
    this.selectedSinkId = sinkId;

    if (wantMediaElement && this.outputAudioEl) {
      const audioWithSink = this.outputAudioEl as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (sinkId && typeof audioWithSink.setSinkId === 'function') {
        try {
          await audioWithSink.setSinkId(sinkId);
        } catch {
          // Keep default device if setSinkId is unsupported
        }
      }
      await this.outputAudioEl.play().catch(() => {});
    }
    this.reconnectOutputDestination();
    this.emitTelemetry(0);
  }

  getPlaybackState(): AudioContextState | 'unavailable' {
    return this.outputCtx ? this.outputCtx.state : 'unavailable';
  }

  private startOutputAnalyserLoop() {
    if (this.outputRafId !== null || this.disposed) return;
    const sample = () => {
      if (this.disposed) {
        this.outputRafId = null;
        return;
      }
      if (!this.isPlayingAudio || !this.outputAnalyser || !this.outputBins) {
        this.outputRafId = null;
        this.emitTelemetry(0);
        return;
      }
      this.outputAnalyser.getByteFrequencyData(this.outputBins);
      let bassSum = 0;
      let midSum = 0;
      let highSum = 0;
      const len = this.outputBins.length;
      for (let i = 0; i < len; i++) {
        const val = this.outputBins[i] / 255;
        if (i < len * 0.25) bassSum += val;
        else if (i < len * 0.65) midSum += val;
        else highSum += val;
      }
      const bass = Math.min(1, (bassSum / Math.max(1, Math.floor(len * 0.25))) * 1.55);
      const mid = Math.min(1, (midSum / Math.max(1, Math.floor(len * 0.4))) * 1.7);
      const high = Math.min(1, (highSum / Math.max(1, Math.floor(len * 0.35))) * 1.85);
      const level = Math.min(1, Math.max(bass, mid) * 1.08);
      this.voiceRef.current = {
        level,
        bass,
        mid,
        high,
      };
      const now = performance.now();
      if (now - this.lastTelemetryAt > 90) {
        this.lastTelemetryAt = now;
        this.emitTelemetry(level);
      }
      this.outputRafId = requestAnimationFrame(sample);
    };
    this.outputRafId = requestAnimationFrame(sample);
  }

  private handleCapturedFloat32(samples: Float32Array, inputRate: number) {
    if (this.disposed || this.muted) return;
    const rms = computeRmsLevel(samples);

    if (this.isPlayingAudio) {
      if (rms > 0.068) {
        this.bargeInStreak += 1;
        const now = Date.now();
        if (this.bargeInStreak >= 2 && now - this.lastBargeInAt > 750) {
          this.lastBargeInAt = now;
          this.bargeInStreak = 0;
          this.interruptPlayback();
          this.onBargeInDetected?.();
        }
      } else {
        this.bargeInStreak = 0;
      }
    } else {
      this.bargeInStreak = 0;
      const boosted = Math.min(1, rms * 4.2);
      if (boosted > 0.03) {
        this.voiceRef.current = {
          level: boosted,
          bass: boosted * 0.7,
          mid: boosted * 0.95,
          high: boosted * 0.5,
        };
      } else if (this.voiceRef.current.level > 0.02) {
        this.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
      }
    }

    const pcm16 = downsampleFloat32ToInt16(samples, inputRate, 16000);
    if (pcm16.length > 0) {
      const b64 = int16ArrayToBase64(pcm16);
      this.onMicPcmBase64(b64, rms);
    }
  }

  async startMic(): Promise<void> {
    if (this.disposed) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Votre navigateur ne prend pas en charge l’accès au microphone.');
    }

    this.ensureOutputPipeline();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    if (this.disposed) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.micStream = stream;

    const AudioCtx = this.getAudioCtxConstructor();
    if (!AudioCtx) {
      throw new Error('AudioContext indisponible sur cet appareil.');
    }

    try {
      this.inputCtx = new AudioCtx({ sampleRate: 16000 });
    } catch {
      this.inputCtx = new AudioCtx();
    }
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume().catch(() => {});
    }

    this.inputSource = this.inputCtx.createMediaStreamSource(stream);
    const inputRate = this.inputCtx.sampleRate || 16000;

    let workletOk = false;
    if (this.inputCtx.audioWorklet && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await this.inputCtx.audioWorklet.addModule(url);
        } finally {
          URL.revokeObjectURL(url);
        }
        if (this.disposed || !this.inputCtx || !this.inputSource) return;
        const node = new AudioWorkletNode(this.inputCtx, 'lia-pcm-capture');
        node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          if (ev.data) {
            this.handleCapturedFloat32(ev.data, inputRate);
          }
        };
        this.inputSource.connect(node);
        this.workletNode = node;
        workletOk = true;
      } catch {
        workletOk = false;
      }
    }

    if (!workletOk && this.inputCtx && this.inputSource) {
      const processor = this.inputCtx.createScriptProcessor(2048, 1, 1);
      const zeroGain = this.inputCtx.createGain();
      zeroGain.gain.value = 0;
      processor.onaudioprocess = (ev) => {
        const ch = ev.inputBuffer.getChannelData(0);
        this.handleCapturedFloat32(new Float32Array(ch), inputRate);
      };
      this.inputSource.connect(processor);
      processor.connect(zeroGain);
      zeroGain.connect(this.inputCtx.destination);
      this.scriptNode = processor;
      this.silentGain = zeroGain;
    }
  }

  enqueueOutputPcm(base64: string, sampleRate = 24000) {
    if (this.disposed || !base64) return;
    const ctx = this.ensureOutputPipeline();
    if (!ctx || !this.outputGain) return;

    const float32 = decodePcm16Base64ToFloat32(base64);
    if (float32.length === 0) return;

    const scheduleChunk = () => {
      if (this.disposed || !this.outputCtx || !this.outputGain) return;
      const audioBuffer = this.outputCtx.createBuffer(1, float32.length, sampleRate);
      audioBuffer.copyToChannel(float32, 0);

      const source = this.outputCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.outputGain);

      const now = this.outputCtx.currentTime;
      const startAt = Math.max(now + 0.015, this.nextStartTime);
      this.nextStartTime = startAt + audioBuffer.duration;

      this.activeSources.add(source);
      if (!this.isPlayingAudio) {
        this.isPlayingAudio = true;
        this.onPlaybackStateChange?.(true);
        this.startOutputAnalyserLoop();
      }

      source.onended = () => {
        this.activeSources.delete(source);
        if (this.activeSources.size === 0 && !this.disposed) {
          this.nextStartTime = 0;
          this.isPlayingAudio = false;
          this.onPlaybackStateChange?.(false);
          this.emitTelemetry(0);
          this.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
        }
      };

      try {
        source.start(startAt);
        if (this.routedViaMediaElement && this.outputAudioEl && this.outputAudioEl.paused) {
          this.outputAudioEl.play().catch(() => {});
        }
      } catch {
        this.activeSources.delete(source);
      }
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          scheduleChunk();
        })
        .catch(() => {
          scheduleChunk();
        });
      return;
    }

    scheduleChunk();
  }

  interruptPlayback() {
    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped source
      }
    });
    this.activeSources.clear();
    this.nextStartTime = 0;
    if (this.isPlayingAudio) {
      this.isPlayingAudio = false;
      this.onPlaybackStateChange?.(false);
      this.emitTelemetry(0);
    }
    this.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.micStream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
    if (muted && !this.isPlayingAudio) {
      this.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.interruptPlayback();

    if (this.outputRafId !== null) {
      cancelAnimationFrame(this.outputRafId);
      this.outputRafId = null;
    }

    try {
      this.workletNode?.disconnect();
      this.scriptNode?.disconnect();
      this.silentGain?.disconnect();
      this.inputSource?.disconnect();
      this.outputCompressor?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.workletNode = null;
    this.scriptNode = null;
    this.silentGain = null;
    this.inputSource = null;
    this.outputCompressor = null;

    if (this.outputAudioEl) {
      try {
        this.outputAudioEl.pause();
        this.outputAudioEl.srcObject = null;
        if (this.outputAudioEl.parentNode) {
          this.outputAudioEl.parentNode.removeChild(this.outputAudioEl);
        }
      } catch {
        // Ignore
      }
      this.outputAudioEl = null;
    }
    this.mediaDestNode = null;

    this.micStream?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore
      }
    });
    this.micStream = null;

    if (this.inputCtx && this.inputCtx.state !== 'closed') {
      this.inputCtx.close().catch(() => {});
    }
    this.inputCtx = null;

    if (this.outputCtx && this.outputCtx.state !== 'closed') {
      this.outputCtx.close().catch(() => {});
    }
    this.outputCtx = null;
    this.outputAnalyser = null;
    this.outputGain = null;
    this.voiceRef.current = { level: 0, bass: 0, mid: 0, high: 0 };
  }
}
