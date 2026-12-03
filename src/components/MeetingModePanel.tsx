"use client";

import { useEffect, useState } from "react";
import { Loader2, Pause, Play, Radio, Square, X } from "lucide-react";

interface MeetingModePanelProps {
  active: boolean;
  paused: boolean;
  transcript: string;
  interim: string;
  summarizing: boolean;
  onTranscriptChange: (val: string) => void;
  onTogglePause: () => void;
  onCancel: () => void;
  onSummarize: (notes: string) => void;
}

export function MeetingModePanel({
  active,
  paused,
  transcript,
  interim,
  summarizing,
  onTranscriptChange,
  onTogglePause,
  onCancel,
  onSummarize,
}: MeetingModePanelProps) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    const timer = setInterval(() => {
      if (!paused && !summarizing) {
        setElapsedSeconds((prev) => prev + 1);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [paused, summarizing]);

  if (!active) return null;

  const mins = String(Math.floor(elapsedSeconds / 60)).padStart(2, "0");
  const secs = String(elapsedSeconds % 60).padStart(2, "0");

  return (
    <div className="w-full max-w-3xl mx-auto rounded-2xl border border-amber-400/40 bg-[#0d0d14]/95 p-4 shadow-2xl space-y-3 backdrop-blur-xl">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5">
            {!paused && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                paused ? "bg-zinc-500" : "bg-amber-400"
              }`}
            />
          </span>
          <span className="font-mono text-xs uppercase tracking-[0.18em] text-amber-300 flex items-center gap-1.5">
            <Radio className="h-3.5 w-3.5" />
            Meeting Sentinel {paused ? "(Paused)" : "Listening"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-zinc-300 bg-white/5 border border-white/10 rounded-md px-2 py-0.5">
            {mins}:{secs}
          </span>
          <button
            type="button"
            disabled={summarizing}
            onClick={onTogglePause}
            className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/10 transition cursor-pointer"
          >
            {paused ? (
              <>
                <Play className="h-3.5 w-3.5 text-emerald-400" /> Resume
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 text-amber-300" /> Pause
              </>
            )}
          </button>
          <button
            type="button"
            disabled={summarizing}
            onClick={onCancel}
            aria-label="Cancel Meeting Mode"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <p className="text-[11px] text-zinc-400">
        Put your call on speaker or keep your mic nearby. Ultron stays silent and
        logs everything until you finish.
      </p>

      <div className="space-y-1.5">
        <label className="text-[11px] font-mono uppercase text-zinc-400">
          Live Meeting Transcript (Editable)
        </label>
        <textarea
          rows={4}
          value={transcript}
          onChange={(e) => onTranscriptChange(e.target.value)}
          placeholder="Listening for speaker audio... (you can also paste or type transcript text here)"
          className="w-full rounded-xl border border-white/10 bg-black/60 p-3 text-xs text-zinc-100 leading-relaxed focus:border-amber-400/50 focus:outline-none"
        />
        {interim && (
          <p className="text-xs text-amber-200/80 italic px-1">
            Capturing: {interim}
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional quick context (e.g. Call with Rahul about Q1 launch)"
          className="flex-1 rounded-xl border border-white/10 bg-black/50 px-3 py-2 text-xs text-zinc-100 focus:border-[#00e5ff]/50 focus:outline-none"
        />
        <button
          type="button"
          disabled={
            summarizing ||
            (!transcript.trim() && !interim.trim() && !notes.trim())
          }
          onClick={() => onSummarize(notes)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#ff3046] to-amber-500 px-4 py-2 text-xs font-semibold text-white shadow-lg hover:brightness-110 disabled:opacity-50 transition cursor-pointer shrink-0"
        >
          {summarizing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Summarizing...
            </>
          ) : (
            <>
              <Square className="h-3.5 w-3.5 fill-current" /> End &amp; Save
              Summary
            </>
          )}
        </button>
      </div>
    </div>
  );
}
