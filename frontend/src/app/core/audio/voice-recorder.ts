import { signal } from '@angular/core';

/**
 * Records from the microphone, only between `start()` and `stop()`/`cancel()`. The microphone is
 * released right after, so the browser's "recording" indicator goes away. Stops by itself after
 * `maxSeconds` by calling `onLimit` (which should call `stop()`).
 */
export class VoiceRecorder {
  private stream?: MediaStream;
  private recorder?: MediaRecorder;
  private chunks: Blob[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private readonly active = signal(false);
  private readonly elapsed = signal(0);

  /** True while the microphone is recording. */
  readonly recording = this.active.asReadonly();
  /** Whole seconds recorded so far. */
  readonly seconds = this.elapsed.asReadonly();

  constructor(
    private readonly maxSeconds: number,
    private readonly onLimit: () => void,
  ) {}

  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.getUserMedia &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  /** Asks for the microphone (the browser may show a prompt) and starts recording. */
  async start(): Promise<void> {
    if (this.active()) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    try {
      const recorder = new MediaRecorder(stream);
      this.stream = stream;
      this.recorder = recorder;
      this.chunks = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) this.chunks.push(event.data);
      };
      recorder.start(1000);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw error;
    }
    const startedAt = Date.now();
    this.elapsed.set(0);
    this.active.set(true);
    this.timer = setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      this.elapsed.set(Math.min(seconds, this.maxSeconds));
      if (seconds >= this.maxSeconds) this.onLimit();
    }, 250);
  }

  /** Stops and returns the recording, in the browser's own format. */
  stop(): Promise<Blob> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === 'inactive') {
      this.release();
      return Promise.reject(new Error('Not recording'));
    }
    this.stopTimer();
    return new Promise((resolve, reject) => {
      recorder.onstop = () => {
        const type = recorder.mimeType || this.chunks[0]?.type || 'audio/webm';
        const blob = new Blob(this.chunks, { type });
        this.release();
        resolve(blob);
      };
      recorder.onerror = (event) => {
        this.release();
        reject(event);
      };
      recorder.stop();
    });
  }

  /** Stops and throws the recording away. */
  cancel(): void {
    const recorder = this.recorder;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.stop();
    }
    this.release();
  }

  private stopTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private release(): void {
    this.stopTimer();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.recorder = undefined;
    this.chunks = [];
    this.active.set(false);
  }
}

/** The browser refused the microphone (the user said no, or it's blocked in the settings). */
export function isMicPermissionError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError';
}
