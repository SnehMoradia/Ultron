"use client";

export interface AudioMetrics {
  energy: number; // 0..1
  bands: number[]; // 32 normalized bins 0..1
}

class UltronAudioPlayer {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private rafId: number | null = null;
  private currentAbort: AbortController | null = null;
  private currentObjectUrl: string | null = null;
  private onMetricsCb: ((metrics: AudioMetrics) => void) | null = null;
  private onStateCb: ((speaking: boolean) => void) | null = null;
  private freqBuffer = new Uint8Array(64);

  private ensureAudioGraph() {
    if (typeof window === "undefined") return;

    if (!this.audioEl) {
      const el = document.createElement("audio");
      el.preload = "auto";
      el.setAttribute("playsinline", "true");
      this.audioEl = el;
    }

    if (!this.audioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        this.audioCtx = new AudioCtx();
      }
    }

    if (this.audioCtx && this.audioEl && !this.sourceNode) {
      try {
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 128;
        this.analyser.smoothingTimeConstant = 0.72;
        this.freqBuffer = new Uint8Array(this.analyser.frequencyBinCount);
        this.sourceNode = this.audioCtx.createMediaElementSource(this.audioEl);
        this.sourceNode.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);
      } catch (err) {
        console.warn("Audio analyser graph fallback:", err);
      }
    }
  }

  /**
   * Call inside a user gesture handler (mic click / send / brief tap) so mobile
   * Safari and Chrome allow async ElevenLabs playback after Gemini responds.
   */
  public unlock(): void {
    this.ensureAudioGraph();
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      this.audioCtx.resume().catch(() => {});
    }
  }

  public playTone(kind: "wake" | "stop" | "error"): void {
    try {
      this.ensureAudioGraph();
      if (!this.audioCtx) return;
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
      const ctx = this.audioCtx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      if (kind === "wake") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(980, now + 0.14);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.11, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      } else if (kind === "stop") {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(640, now);
        osc.frequency.exponentialRampToValueAtTime(340, now + 0.12);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      } else {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.linearRampToValueAtTime(160, now + 0.2);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      }

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch {
      // Ignore tone errors
    }
  }

  public stop(): void {
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.removeAttribute("src");
      this.audioEl.load();
    }
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    this.stopVisualizerLoop();
    this.onStateCb?.(false);
  }

  private startVisualizerLoop() {
    this.stopVisualizerLoop();
    const tick = () => {
      if (!this.audioEl || this.audioEl.paused || this.audioEl.ended) {
        this.onMetricsCb?.({ energy: 0, bands: new Array(32).fill(0) });
        return;
      }

      if (this.analyser) {
        this.analyser.getByteFrequencyData(this.freqBuffer);
        const bands: number[] = [];
        let sum = 0;
        const count = Math.min(32, this.freqBuffer.length);
        for (let i = 0; i < count; i += 1) {
          const v = this.freqBuffer[i] / 255;
          bands.push(v);
          sum += v;
        }
        const energy = count > 0 ? Math.min(1, (sum / count) * 1.45) : 0;
        this.onMetricsCb?.({ energy, bands });
      } else {
        // Gentle fallback pulse if Web Audio AnalyserNode isn't attached
        const t = performance.now() * 0.008;
        const pulse = 0.35 + 0.25 * Math.sin(t);
        this.onMetricsCb?.({
          energy: pulse,
          bands: Array.from({ length: 32 }, (_, i) =>
            Math.max(0.1, pulse * (0.6 + 0.4 * Math.sin(t + i * 0.4)))
          ),
        });
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopVisualizerLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.onMetricsCb?.({ energy: 0, bands: new Array(32).fill(0) });
  }

  public async speak(
    text: string,
    callbacks?: {
      onStateChange?: (speaking: boolean) => void;
      onMetrics?: (metrics: AudioMetrics) => void;
      onError?: (message: string) => void;
    }
  ): Promise<void> {
    this.stop();
    this.onStateCb = callbacks?.onStateChange || null;
    this.onMetricsCb = callbacks?.onMetrics || null;
    this.ensureAudioGraph();

    if (this.audioCtx && this.audioCtx.state === "suspended") {
      await this.audioCtx.resume().catch(() => {});
    }

    const abort = new AbortController();
    this.currentAbort = abort;

    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: abort.signal,
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(
          errPayload.error || `ElevenLabs TTS failed (${res.status})`
        );
      }

      if (!res.body) {
        throw new Error("Empty audio stream from /api/tts");
      }

      const canStreamMse =
        typeof MediaSource !== "undefined" &&
        MediaSource.isTypeSupported("audio/mpeg");

      if (canStreamMse) {
        await this.playViaMediaSource(res.body, abort.signal);
      } else {
        const blob = await res.blob();
        if (abort.signal.aborted) return;
        await this.playBlob(blob, abort.signal);
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      const msg = err instanceof Error ? err.message : "Voice playback failed";
      const usedFallback = await this.speakWithBrowserFallback(
        text,
        abort.signal
      );
      if (usedFallback) {
        callbacks?.onError?.(`${msg} (Playing device voice fallback for now.)`);
      } else {
        callbacks?.onError?.(msg);
      }
      this.onStateCb?.(false);
      this.stopVisualizerLoop();
    }
  }

  private speakWithBrowserFallback(
    text: string,
    signal: AbortSignal
  ): Promise<boolean> {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      signal.aborted
    ) {
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        const voices = window.speechSynthesis.getVoices();
        const preferred =
          voices.find((v) => /en[-_]?in/i.test(v.lang)) ||
          voices.find((v) => /en/i.test(v.lang));
        if (preferred) utterance.voice = preferred;
        utterance.rate = 1.0;
        utterance.pitch = 0.85;

        let animRaf: number | null = null;
        const animateFallback = () => {
          if (signal.aborted) return;
          const t = performance.now() * 0.01;
          const energy = 0.35 + 0.28 * Math.abs(Math.sin(t));
          this.onMetricsCb?.({
            energy,
            bands: Array.from({ length: 32 }, (_, i) =>
              Math.max(0.1, energy * (0.55 + 0.45 * Math.sin(t * 1.3 + i * 0.5)))
            ),
          });
          animRaf = requestAnimationFrame(animateFallback);
        };

        const cleanup = (ok: boolean) => {
          if (animRaf !== null) cancelAnimationFrame(animRaf);
          this.onMetricsCb?.({ energy: 0, bands: new Array(32).fill(0) });
          this.onStateCb?.(false);
          resolve(ok);
        };

        utterance.onstart = () => {
          this.onStateCb?.(true);
          animRaf = requestAnimationFrame(animateFallback);
        };
        utterance.onend = () => cleanup(true);
        utterance.onerror = () => cleanup(false);

        if (signal.aborted) {
          cleanup(false);
          return;
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        resolve(false);
      }
    });
  }

  private async playBlob(blob: Blob, signal: AbortSignal): Promise<void> {
    if (!this.audioEl || signal.aborted) return;
    const url = URL.createObjectURL(blob);
    this.currentObjectUrl = url;
    this.audioEl.src = url;

    return new Promise((resolve, reject) => {
      const audio = this.audioEl!;
      const cleanup = () => {
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
        if (this.currentObjectUrl === url) {
          URL.revokeObjectURL(url);
          this.currentObjectUrl = null;
        }
        this.stopVisualizerLoop();
        this.onStateCb?.(false);
      };

      audio.onplay = () => {
        this.onStateCb?.(true);
        this.startVisualizerLoop();
      };
      audio.onended = () => {
        cleanup();
        resolve();
      };
      audio.onerror = () => {
        cleanup();
        reject(new Error("Audio element failed to play ElevenLabs audio."));
      };

      audio.play().catch((err) => {
        cleanup();
        reject(err);
      });
    });
  }

  private async playViaMediaSource(
    stream: ReadableStream<Uint8Array>,
    signal: AbortSignal
  ): Promise<void> {
    if (!this.audioEl || signal.aborted) return;

    const mediaSource = new MediaSource();
    const url = URL.createObjectURL(mediaSource);
    this.currentObjectUrl = url;
    this.audioEl.src = url;

    return new Promise<void>((resolve, reject) => {
      const audio = this.audioEl!;
      let settled = false;

      const finish = (err?: unknown) => {
        if (settled) return;
        settled = true;
        audio.onplay = null;
        audio.onended = null;
        audio.onerror = null;
        signal.removeEventListener("abort", onAbort);
        if (this.currentObjectUrl === url) {
          URL.revokeObjectURL(url);
          this.currentObjectUrl = null;
        }
        this.stopVisualizerLoop();
        this.onStateCb?.(false);
        if (err && !signal.aborted) reject(err);
        else resolve();
      };

      const onAbort = () => finish();
      if (signal.aborted) {
        finish();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });

      audio.onplay = () => {
        this.onStateCb?.(true);
        this.startVisualizerLoop();
      };
      audio.onended = () => finish();
      audio.onerror = () => finish(new Error("Streamed audio playback error."));
      mediaSource.addEventListener(
        "error",
        () => finish(new Error("MediaSource stream error.")),
        { once: true }
      );

      mediaSource.addEventListener(
        "sourceopen",
        async () => {
          const reader = stream.getReader();
          try {
            const sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");
            let startedPlayback = false;
            let playbackError: unknown = null;

            const waitForBuffer = () =>
              new Promise<void>((res) => {
                if (!sourceBuffer.updating) {
                  res();
                  return;
                }
                const onEnd = () => {
                  sourceBuffer.removeEventListener("updateend", onEnd);
                  res();
                };
                sourceBuffer.addEventListener("updateend", onEnd);
              });

            const startPlayback = async () => {
              if (startedPlayback || signal.aborted) return;
              startedPlayback = true;
              try {
                if (this.audioCtx && this.audioCtx.state === "suspended") {
                  await this.audioCtx.resume().catch(() => {});
                }
                await audio.play();
              } catch (err) {
                playbackError = err;
                await reader.cancel().catch(() => {});
                finish(err);
              }
            };

            while (!settled) {
              if (signal.aborted) {
                await reader.cancel().catch(() => {});
                break;
              }
              const { done, value } = await reader.read();
              if (done || settled) break;
              if (value && value.byteLength > 0) {
                await waitForBuffer();
                if (signal.aborted || settled || mediaSource.readyState !== "open") {
                  break;
                }
                const copy = new Uint8Array(value.byteLength);
                copy.set(value);
                sourceBuffer.appendBuffer(copy);
                await waitForBuffer();
                if (!startedPlayback && !signal.aborted && !settled) {
                  void startPlayback();
                }
              }
            }

            if (playbackError || settled) return;

            if (!signal.aborted && mediaSource.readyState === "open") {
              await waitForBuffer();
              if (mediaSource.readyState === "open") {
                mediaSource.endOfStream();
              }
              if (!startedPlayback) {
                await startPlayback();
              }
            } else if (!startedPlayback && !signal.aborted) {
              finish(new Error("Audio stream closed before playback started."));
            }
          } catch (err) {
            await reader.cancel().catch(() => {});
            finish(err);
          }
        },
        { once: true }
      );
    });
  }
}

export const ultronAudio = new UltronAudioPlayer();
