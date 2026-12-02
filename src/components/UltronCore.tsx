"use client";

import { useEffect, useRef } from "react";
import type { AudioMetrics } from "@/lib/client/audio-player";

export type CoreVisualState =
  | "idle"
  | "wake_armed"
  | "listening"
  | "thinking"
  | "speaking"
  | "meeting";

interface UltronCoreProps {
  state: CoreVisualState;
  audioMetrics: AudioMetrics;
  onCoreClick?: () => void;
}

const STATE_LABELS: Record<
  CoreVisualState,
  { tag: string; colorClass: string }
> = {
  idle: { tag: "CORE // STANDBY", colorClass: "text-zinc-400 border-white/10" },
  wake_armed: {
    tag: 'WAKE // SAY "HEY ULTRON"',
    colorClass: "text-[#00e5ff] border-[#00e5ff]/35 bg-[#00e5ff]/5",
  },
  listening: {
    tag: "AUDIO // LISTENING",
    colorClass: "text-[#ff3046] border-[#ff3046]/50 bg-[#ff3046]/10",
  },
  thinking: {
    tag: "NEURAL // PROCESSING",
    colorClass: "text-[#00e5ff] border-[#00e5ff]/50 bg-[#00e5ff]/10",
  },
  speaking: {
    tag: "VOICE // TRANSMITTING",
    colorClass: "text-[#ff3046] border-[#ff3046]/60 bg-[#ff3046]/15",
  },
  meeting: {
    tag: "SENTINEL // MEETING MODE",
    colorClass: "text-amber-300 border-amber-400/45 bg-amber-500/10",
  },
};

export function UltronCore({
  state,
  audioMetrics,
  onCoreClick,
}: UltronCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreVisualState>(state);
  const metricsRef = useRef<AudioMetrics>(audioMetrics);

  useEffect(() => {
    stateRef.current = state;
    metricsRef.current = audioMetrics;
  }, [state, audioMetrics]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let smoothedEnergy = 0;

    const render = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssSize = canvas.clientWidth || 280;
      const targetPx = Math.round(cssSize * dpr);
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = cssSize;
      const h = cssSize;
      const cx = w / 2;
      const cy = h / 2;
      const t = now * 0.001;
      const currentState = stateRef.current;
      const metrics = metricsRef.current;

      const targetEnergy =
        currentState === "speaking"
          ? Math.max(0.18, metrics.energy)
          : currentState === "listening"
          ? 0.42 + 0.25 * Math.sin(t * 6.5)
          : currentState === "thinking"
          ? 0.35 + 0.15 * Math.sin(t * 9)
          : currentState === "meeting"
          ? 0.28 + 0.12 * Math.sin(t * 2.5)
          : 0.12 + 0.08 * Math.sin(t * 2.1);

      smoothedEnergy += (targetEnergy - smoothedEnergy) * 0.22;

      ctx.clearRect(0, 0, w, h);

      const baseR = w * 0.21;
      const outerR = w * 0.41;

      // 1. Ambient atmospheric aura
      const auraGrad = ctx.createRadialGradient(
        cx,
        cy,
        baseR * 0.2,
        cx,
        cy,
        w * 0.49
      );
      const redAlpha = Math.min(0.68, 0.24 + smoothedEnergy * 0.48);
      auraGrad.addColorStop(0, `rgba(255, 48, 70, ${redAlpha})`);
      auraGrad.addColorStop(
        0.48,
        `rgba(255, 25, 60, ${0.11 + smoothedEnergy * 0.18})`
      );
      auraGrad.addColorStop(
        0.78,
        currentState === "wake_armed" || currentState === "thinking"
          ? "rgba(0, 229, 255, 0.10)"
          : "rgba(0, 229, 255, 0.04)"
      );
      auraGrad.addColorStop(1, "rgba(3, 3, 6, 0)");
      ctx.fillStyle = auraGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.49, 0, Math.PI * 2);
      ctx.fill();

      // 2. Listening sonar ripples
      if (currentState === "listening") {
        for (let i = 0; i < 3; i += 1) {
          const phase = (t * 1.15 + i * 0.33) % 1;
          const r = baseR + phase * (outerR - baseR + 12);
          ctx.strokeStyle =
            i % 2 === 0
              ? `rgba(255, 48, 70, ${(1 - phase) * 0.65})`
              : `rgba(0, 229, 255, ${(1 - phase) * 0.45})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // 3. Outer cyan segmented telemetry ring
      const rotSpeed =
        currentState === "thinking"
          ? 2.2
          : currentState === "speaking"
          ? 0.9
          : 0.28;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(t * rotSpeed);
      const segments = 6;
      const arcGap = 0.22;
      const step = (Math.PI * 2) / segments;
      ctx.strokeStyle =
        currentState === "meeting"
          ? "rgba(251, 191, 36, 0.55)"
          : currentState === "wake_armed" || currentState === "thinking"
          ? "rgba(0, 229, 255, 0.72)"
          : "rgba(0, 229, 255, 0.35)";
      ctx.lineWidth = currentState === "wake_armed" ? 2.2 : 1.5;
      for (let i = 0; i < segments; i += 1) {
        ctx.beginPath();
        ctx.arc(0, 0, outerR, i * step, (i + 1) * step - arcGap);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Counter-rotating crimson reticle ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-t * rotSpeed * 1.45);
      ctx.strokeStyle = `rgba(255, 48, 70, ${0.38 + smoothedEnergy * 0.5})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i += 1) {
        const a = i * (Math.PI / 2);
        ctx.beginPath();
        ctx.arc(0, 0, outerR * 0.83, a, a + Math.PI * 0.32);
        ctx.stroke();
      }
      ctx.restore();

      // 5. Radial audio-reactive spectrum bars
      const bars = 48;
      const barBaseR = baseR * 1.24 + smoothedEnergy * 6;
      for (let i = 0; i < bars; i += 1) {
        const angle = (i / bars) * Math.PI * 2 - Math.PI / 2;
        const bandVal =
          currentState === "speaking"
            ? metrics.bands[i % Math.max(1, metrics.bands.length)] ?? 0
            : currentState === "listening"
            ? 0.22 + 0.3 * Math.abs(Math.sin(t * 7 + i * 0.45))
            : currentState === "thinking"
            ? 0.2 + 0.2 * Math.sin(t * 10 - i * 0.35)
            : 0.06 + 0.04 * Math.sin(t * 2 + i * 0.5);

        const len = 4 + bandVal * (w * 0.11);
        const x1 = cx + Math.cos(angle) * barBaseR;
        const y1 = cy + Math.sin(angle) * barBaseR;
        const x2 = cx + Math.cos(angle) * (barBaseR + len);
        const y2 = cy + Math.sin(angle) * (barBaseR + len);

        ctx.strokeStyle =
          i % 4 === 0
            ? `rgba(0, 229, 255, ${0.45 + bandVal * 0.5})`
            : `rgba(255, 48, 70, ${0.45 + bandVal * 0.55})`;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // 6. Living organic plasma core
      const points = 72;
      const coreR = baseR * (0.94 + smoothedEnergy * 0.24);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= points; i += 1) {
        const angle = (i / points) * Math.PI * 2;
        const wave1 = Math.sin(angle * 4 + t * 3.4) * (2.5 + smoothedEnergy * 7);
        const wave2 = Math.cos(angle * 7 - t * 4.8) * (1.5 + smoothedEnergy * 5);
        const r = coreR + wave1 + wave2;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();

      const coreGrad = ctx.createRadialGradient(
        cx - coreR * 0.15,
        cy - coreR * 0.15,
        coreR * 0.08,
        cx,
        cy,
        coreR * 1.15
      );
      coreGrad.addColorStop(
        0,
        `rgba(255, 215, 222, ${0.78 + smoothedEnergy * 0.22})`
      );
      coreGrad.addColorStop(0.32, "#ff3046");
      coreGrad.addColorStop(0.76, "rgba(180, 12, 36, 0.92)");
      coreGrad.addColorStop(1, "rgba(85, 4, 18, 0.25)");

      ctx.shadowColor = "#ff3046";
      ctx.shadowBlur = 24 + smoothedEnergy * 28;
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.restore();

      // 7. Inner Ultron eye / neural core slit accent
      ctx.save();
      ctx.strokeStyle =
        currentState === "thinking"
          ? "rgba(0, 229, 255, 0.9)"
          : "rgba(255, 220, 226, 0.72)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 0.44, 0, Math.PI * 2);
      ctx.stroke();

      if (currentState === "thinking") {
        const beamAngle = t * 4.2;
        ctx.strokeStyle = "rgba(0, 229, 255, 0.85)";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(
          cx + Math.cos(beamAngle) * outerR * 0.88,
          cy + Math.sin(beamAngle) * outerR * 0.88
        );
        ctx.stroke();
      }
      ctx.restore();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const badge = STATE_LABELS[state];

  return (
    <div className="flex flex-col items-center justify-center select-none">
      <button
        type="button"
        onClick={onCoreClick}
        aria-label="Activate or interrupt Ultron Core"
        className="relative group focus:outline-none cursor-pointer"
      >
        <canvas
          ref={canvasRef}
          className="w-[230px] h-[230px] sm:w-[270px] sm:h-[270px] transition-transform duration-300 group-hover:scale-[1.02] group-active:scale-[0.98]"
        />
      </button>

      <div
        className={`-mt-2 px-3.5 py-1 rounded-full border font-mono text-[11px] tracking-[0.2em] uppercase transition-colors ${badge.colorClass}`}
      >
        {badge.tag}
      </div>
    </div>
  );
}
