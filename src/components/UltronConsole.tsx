"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  Brain,
  Calendar,
  ChevronDown,
  Ear,
  ExternalLink,
  Loader2,
  LogOut,
  Mic,
  MicOff,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Sunrise,
  Trash2,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ActionCardView } from "./ActionCardView";
import { MeetingModePanel } from "./MeetingModePanel";
import { UltronCore, type CoreVisualState } from "./UltronCore";
import { useUltronVoice, type VoiceLang } from "@/hooks/useUltronVoice";
import { ultronAudio, type AudioMetrics } from "@/lib/client/audio-player";
import {
  consumePendingCalendarDraft,
  getLocalTimeContext,
  loadLocalChat,
  loadLocalStore,
  saveLocalChat,
  saveLocalStore,
} from "@/lib/client/local-store";
import type {
  ChatMessage,
  GoogleConnectionStatus,
  MemoryItem,
  MorningBriefData,
  StorageMode,
  YouTubeOverviewData,
} from "@/lib/types";

interface HealthStatus {
  geminiConfigured: boolean;
  elevenLabsConfigured: boolean;
  googleOAuthConfigured: boolean;
  authSecretConfigured: boolean;
  storageMode: StorageMode;
}

const DEFAULT_METRICS: AudioMetrics = {
  energy: 0,
  bands: new Array(32).fill(0),
};

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function UltronConsole() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isThinking, setIsThinking] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [audioMetrics, setAudioMetrics] =
    useState<AudioMetrics>(DEFAULT_METRICS);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [meetingSummarizing, setMeetingSummarizing] = useState(false);
  const [showGooglePanel, setShowGooglePanel] = useState(false);

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [googleStatus, setGoogleStatus] =
    useState<GoogleConnectionStatus | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const meetingStartRef = useRef<number>(0);
  const hasMountedRef = useRef(false);
  const googleDropdownRef = useRef<HTMLDivElement | null>(null);

  const playUltronVoice = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      await ultronAudio.speak(text, {
        onStateChange: setIsSpeaking,
        onMetrics: setAudioMetrics,
        onError: (msg) => {
          setStatusError(`Voice output note: ${msg}`);
        },
      });
    },
    []
  );

  const appendMessage = useCallback((msg: ChatMessage) => {
    setMessages((prev) => {
      const next = [...prev, msg];
      saveLocalChat(next);
      return next;
    });
  }, []);

  const syncStoreState = useCallback(
    (nextMemories: MemoryItem[], nextWatchlist: string[], updatedAt?: string) => {
      setMemories(nextMemories);
      setWatchlist(nextWatchlist);
      saveLocalStore({
        memories: nextMemories,
        watchlist: nextWatchlist,
        updatedAt,
      });
    },
    []
  );

  const sendMessageToUltron = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || isThinking) return;

      ultronAudio.unlock();
      ultronAudio.stop();
      setStatusError(null);

      const userMsg: ChatMessage = {
        id: makeId(),
        role: "user",
        text,
        timestamp: new Date().toISOString(),
      };
      appendMessage(userMsg);
      setInputText("");
      setIsThinking(true);

      try {
        const localCtx = getLocalTimeContext();
        const historyPayload = [...messages.slice(-8), userMsg].map((m) => ({
          role: m.role,
          text: m.text,
        }));

        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: text,
            history: historyPayload.slice(0, -1),
            timeZone: localCtx.timeZone,
            localNowIso: localCtx.localNowIso,
            clientMemories: memories,
            clientWatchlist: watchlist,
          }),
        });

        const data = (await res.json()) as {
          reply?: string;
          actionCard?: ChatMessage["actionCard"];
          savedMemories?: MemoryItem[];
          sources?: ChatMessage["sources"];
          storeSnapshot?: {
            memories: MemoryItem[];
            watchlist: string[];
            updatedAt: string;
          };
          error?: string;
        };

        if (!res.ok) {
          throw new Error(data.error || "Ultron core request failed.");
        }

        if (data.storeSnapshot) {
          syncStoreState(
            data.storeSnapshot.memories,
            data.storeSnapshot.watchlist,
            data.storeSnapshot.updatedAt
          );
        }

        const replyText = data.reply || "Ready, Boss.";
        appendMessage({
          id: makeId(),
          role: "ultron",
          text: replyText,
          timestamp: new Date().toISOString(),
          savedMemories: data.savedMemories,
          actionCard: data.actionCard,
          sources: data.sources,
        });

        setIsThinking(false);
        if (autoSpeak) {
          await playUltronVoice(replyText);
        }
      } catch (err) {
        setIsThinking(false);
        const errMsg =
          err instanceof Error ? err.message : "Communication error.";
        setStatusError(errMsg);
        ultronAudio.playTone("error");
      }
    },
    [
      appendMessage,
      autoSpeak,
      isThinking,
      memories,
      messages,
      playUltronVoice,
      syncStoreState,
      watchlist,
    ]
  );

  const voice = useUltronVoice({
    isSpeaking,
    isBusy: isThinking || briefLoading || meetingSummarizing,
    onCommandFinal: (transcript) => {
      sendMessageToUltron(transcript);
    },
    onWakeDetected: () => {
      ultronAudio.unlock();
      ultronAudio.playTone("wake");
    },
    onError: (msg) => {
      setStatusError(msg);
    },
  });

  // Close transient dropdown when Activity hides this route
  useLayoutEffect(() => {
    return () => {
      setShowGooglePanel(false);
    };
  }, []);

  // Close Google dropdown on outside click or Escape
  useEffect(() => {
    if (!showGooglePanel) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        googleDropdownRef.current &&
        !googleDropdownRef.current.contains(e.target as Node)
      ) {
        setShowGooglePanel(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowGooglePanel(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showGooglePanel]);

  // Hydration on first mount + fresh sync whenever route becomes visible again
  useEffect(() => {
    let cancelled = false;
    const isFirstMount = !hasMountedRef.current;
    hasMountedRef.current = true;

    (async () => {
      const localStore = loadLocalStore();
      let justConnectedGoogle = false;

      if (isFirstMount) {
        const localChat = loadLocalChat();
        const url = new URL(window.location.href);
        const googleError = url.searchParams.get("google_error");
        const googleConnectedParam = url.searchParams.get("google");
        justConnectedGoogle = googleConnectedParam === "connected";

        if (googleError || googleConnectedParam) {
          url.searchParams.delete("google_error");
          url.searchParams.delete("google");
          window.history.replaceState({}, "", url.pathname);
        }

        await Promise.resolve();
        if (cancelled) return;
        if (localChat.length > 0) {
          setMessages(localChat);
        }
        setMemories(localStore.memories);
        setWatchlist(localStore.watchlist);
        if (googleError) {
          setStatusError(googleError);
        }
      }

      try {
        const [healthRes, authRes, memRes] = await Promise.all([
          fetch("/api/health", { cache: "no-store" }),
          fetch("/api/auth/google/status", { cache: "no-store" }),
          fetch("/api/memories", { cache: "no-store" }),
        ]);
        if (cancelled) return;

        if (healthRes.ok) {
          setHealth((await healthRes.json()) as HealthStatus);
        }

        let latestAuth: GoogleConnectionStatus | null = null;
        if (authRes.ok) {
          latestAuth = (await authRes.json()) as GoogleConnectionStatus;
          setGoogleStatus(latestAuth);
        }

        if (memRes.ok) {
          const memData = (await memRes.json()) as {
            memories: MemoryItem[];
            watchlist: string[];
            storageMode: StorageMode;
            updatedAt: string;
          };
          const localIsNewerInEphemeral =
            memData.storageMode === "ephemeral" &&
            localStore.updatedAt &&
            (!memData.updatedAt || localStore.updatedAt > memData.updatedAt);

          if (localIsNewerInEphemeral) {
            setMemories(localStore.memories);
            setWatchlist(localStore.watchlist);
            await fetch("/api/memories", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "sync",
                force: true,
                store: localStore,
              }),
            });
          } else if (memData.memories.length > 0) {
            syncStoreState(
              memData.memories,
              memData.watchlist,
              memData.updatedAt
            );
          } else if (localStore.memories.length > 0) {
            // Re-hydrate ephemeral server store from browser backup
            await fetch("/api/memories", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "sync",
                store: localStore,
              }),
            });
          } else {
            syncStoreState(
              memData.memories,
              memData.watchlist,
              memData.updatedAt
            );
          }
        }

        // Complete pending calendar event after incremental scope upgrade redirect
        if (justConnectedGoogle && latestAuth?.hasCalendarWrite) {
          const pendingDraft = consumePendingCalendarDraft();
          if (pendingDraft) {
            const calRes = await fetch("/api/google/calendar", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(pendingDraft),
            });
            if (calRes.ok) {
              const created = (await calRes.json()) as {
                event: {
                  id: string;
                  summary: string;
                  start: string;
                  end: string;
                  isAllDay: boolean;
                  htmlLink?: string;
                };
              };
              appendMessage({
                id: makeId(),
                role: "ultron",
                text: `Locked in, Boss. "${created.event.summary}" is now on your Google Calendar.`,
                timestamp: new Date().toISOString(),
                actionCard: {
                  type: "calendar_created",
                  event: created.event,
                },
              });
            } else {
              const errData = (await calRes.json().catch(() => ({}))) as {
                error?: string;
              };
              setStatusError(
                errData.error ||
                  "Connected Google, but could not finish creating your pending calendar event."
              );
            }
          }
        }
      } catch {
        // Non-blocking startup error
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [appendMessage, syncStoreState]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isThinking]);

  const handleBigMicClick = () => {
    ultronAudio.unlock();
    if (isSpeaking) {
      ultronAudio.stop();
      ultronAudio.playTone("stop");
      return;
    }
    if (voice.mode === "meeting") {
      return;
    }
    if (voice.mode === "command") {
      voice.stopCommandListen();
      return;
    }
    ultronAudio.playTone("wake");
    voice.startCommandListen();
  };

  const handleMorningBrief = async () => {
    if (briefLoading || isThinking) return;
    ultronAudio.unlock();
    ultronAudio.stop();
    setStatusError(null);
    setBriefLoading(true);

    try {
      const localCtx = getLocalTimeContext();
      const res = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeZone: localCtx.timeZone,
          localNowIso: localCtx.localNowIso,
          clientMemories: memories,
          clientWatchlist: watchlist,
        }),
      });
      const data = (await res.json()) as {
        brief?: MorningBriefData;
        error?: string;
      };
      if (!res.ok || !data.brief) {
        throw new Error(data.error || "Could not generate Morning Brief.");
      }

      const brief = data.brief;
      appendMessage({
        id: makeId(),
        role: "ultron",
        text: brief.spokenScript,
        timestamp: new Date().toISOString(),
        actionCard: { type: "morning_brief", data: brief },
        sources: brief.sources,
      });
      setBriefLoading(false);

      if (autoSpeak) {
        await playUltronVoice(brief.spokenScript);
      }
    } catch (err) {
      setBriefLoading(false);
      setStatusError(
        err instanceof Error ? err.message : "Morning brief failed."
      );
    }
  };

  const handleQuickYouTubeStudio = async () => {
    if (isThinking) return;
    ultronAudio.unlock();
    setStatusError(null);

    if (!googleStatus?.connected) {
      appendMessage({
        id: makeId(),
        role: "ultron",
        text: "Connect your Google account first, Boss, and I will pull your YouTube telemetry, video ideas, and comment drafts.",
        timestamp: new Date().toISOString(),
        actionCard: {
          type: "google_auth_prompt",
          message:
            "Sign in with read-only YouTube & Calendar scopes to view stats and draft replies.",
        },
      });
      return;
    }

    setIsThinking(true);
    try {
      const res = await fetch("/api/google/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "suggest",
          clientMemories: memories,
        }),
      });
      const data = (await res.json()) as YouTubeOverviewData & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Failed to load YouTube Studio.");
      }
      const msg = data.channel
        ? `Boss, ${data.channel.title} sits at ${data.channel.subscriberCount.toLocaleString()} subscribers. I drafted fresh video ideas and comment replies below for your approval.`
        : "Connected to Google, Boss, though I found no YouTube channel on that account.";
      appendMessage({
        id: makeId(),
        role: "ultron",
        text: msg,
        timestamp: new Date().toISOString(),
        actionCard: { type: "youtube_overview", data },
      });
      setIsThinking(false);
      if (autoSpeak) await playUltronVoice(msg);
    } catch (err) {
      setIsThinking(false);
      setStatusError(
        err instanceof Error ? err.message : "YouTube fetch failed."
      );
    }
  };

  const handleQuickCalendar = async () => {
    if (isThinking) return;
    ultronAudio.unlock();
    setStatusError(null);

    if (!googleStatus?.connected) {
      appendMessage({
        id: makeId(),
        role: "ultron",
        text: "Connect your Google account first, Boss, and I will pull today's meetings.",
        timestamp: new Date().toISOString(),
        actionCard: {
          type: "google_auth_prompt",
          message: "Sign in with read-only Google scopes to inspect today's calendar.",
        },
      });
      return;
    }

    setIsThinking(true);
    try {
      const localCtx = getLocalTimeContext();
      const res = await fetch(
        `/api/google/calendar?timeZone=${encodeURIComponent(localCtx.timeZone)}`,
        { cache: "no-store" }
      );
      const data = (await res.json()) as {
        events?: MorningBriefData["calendarEvents"];
        dateLabel?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || "Could not load today's calendar.");
      }
      const events = data.events || [];
      const spoken =
        events.length === 0
          ? "Your calendar is wide open today, Boss."
          : `You have ${events.length} item${
              events.length === 1 ? "" : "s"
            } on the radar today, Boss. First up: ${events[0].summary}.`;
      appendMessage({
        id: makeId(),
        role: "ultron",
        text: spoken,
        timestamp: new Date().toISOString(),
        actionCard: {
          type: "calendar_list",
          dateLabel: data.dateLabel || "Today",
          events,
        },
      });
      setIsThinking(false);
      if (autoSpeak) await playUltronVoice(spoken);
    } catch (err) {
      setIsThinking(false);
      setStatusError(
        err instanceof Error ? err.message : "Calendar fetch failed."
      );
    }
  };

  const handleStartMeetingMode = () => {
    ultronAudio.unlock();
    ultronAudio.stop();
    ultronAudio.playTone("wake");
    meetingStartRef.current = Date.now();
    voice.startMeetingCapture();
  };

  const handleEndAndSummarizeMeeting = async (notes: string) => {
    const durationSecs = Math.max(
      0,
      Math.round((Date.now() - meetingStartRef.current) / 1000)
    );
    const fullTranscript = [voice.meetingTranscript, voice.meetingInterim]
      .filter(Boolean)
      .join(" ")
      .trim();

    voice.stopMeetingCapture();
    setMeetingSummarizing(true);
    setStatusError(null);

    try {
      const res = await fetch("/api/meeting/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: fullTranscript,
          notes,
          durationSeconds: durationSecs,
          clientMemories: memories,
          clientWatchlist: watchlist,
        }),
      });
      const data = (await res.json()) as {
        summaryData?: {
          id: string;
          title: string;
          durationSeconds: number;
          summary: string;
          keyPoints: string[];
          actionItems: Array<{ task: string; owner?: string; due?: string }>;
          savedMemoriesCount: number;
          createdAt: string;
        };
        savedMemories?: MemoryItem[];
        storeSnapshot?: {
          memories: MemoryItem[];
          watchlist: string[];
          updatedAt: string;
        };
        error?: string;
      };
      if (!res.ok || !data.summaryData) {
        throw new Error(data.error || "Failed to summarize meeting.");
      }
      if (data.storeSnapshot) {
        syncStoreState(
          data.storeSnapshot.memories,
          data.storeSnapshot.watchlist,
          data.storeSnapshot.updatedAt
        );
      }

      const spoken = `Meeting logged, Boss. ${data.summaryData.title}. I extracted ${data.summaryData.actionItems.length} action item${
        data.summaryData.actionItems.length === 1 ? "" : "s"
      } and saved them to your memory.`;

      appendMessage({
        id: makeId(),
        role: "ultron",
        text: spoken,
        timestamp: new Date().toISOString(),
        savedMemories: data.savedMemories,
        actionCard: { type: "meeting_summary", data: data.summaryData },
      });

      setMeetingSummarizing(false);
      if (autoSpeak) await playUltronVoice(spoken);
    } catch (err) {
      setMeetingSummarizing(false);
      setStatusError(
        err instanceof Error ? err.message : "Meeting summary failed."
      );
    }
  };

  const handleGoogleLogout = async () => {
    await fetch("/api/auth/google/logout", { method: "POST" });
    setGoogleStatus((prev) =>
      prev
        ? {
            ...prev,
            connected: false,
            user: undefined,
            scopes: [],
            hasCalendarRead: false,
            hasCalendarWrite: false,
            hasYoutubeRead: false,
            hasYoutubeWrite: false,
          }
        : null
    );
    setShowGooglePanel(false);
  };

  const coreState: CoreVisualState =
    voice.mode === "meeting" || meetingSummarizing
      ? "meeting"
      : isSpeaking
      ? "speaking"
      : isThinking || briefLoading
      ? "thinking"
      : voice.mode === "command"
      ? "listening"
      : voice.wakeEnabled
      ? "wake_armed"
      : "idle";

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top HUD Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#030306]/85 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-[#ff3046]/20 border border-[#ff3046]/50 flex items-center justify-center shadow-[0_0_16px_rgba(255,48,70,0.4)]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff3046]" />
            </div>
            <div>
              <h1 className="font-display text-sm sm:text-base font-bold tracking-[0.22em] text-white">
                ULTRON
              </h1>
              <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-400">
                <span
                  className={
                    health?.geminiConfigured
                      ? "text-emerald-400"
                      : "text-amber-400"
                  }
                >
                  ● BRAIN
                </span>
                <span
                  className={
                    health?.elevenLabsConfigured
                      ? "text-emerald-400"
                      : "text-amber-400"
                  }
                >
                  ● VOICE
                </span>
                <span
                  className={
                    googleStatus?.connected
                      ? "text-[#00e5ff]"
                      : "text-zinc-500"
                  }
                >
                  ● GOOGLE
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Voice Locale Toggle */}
            <select
              aria-label="Speech recognition language"
              value={voice.lang}
              onChange={(e) => voice.setLang(e.target.value as VoiceLang)}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-mono text-zinc-200 focus:border-[#00e5ff]/50 focus:outline-none cursor-pointer"
            >
              <option value="en-IN" className="bg-[#090a10]">
                EN + Hinglish
              </option>
              <option value="hi-IN" className="bg-[#090a10]">
                Hindi (IN)
              </option>
              <option value="en-US" className="bg-[#090a10]">
                EN-US
              </option>
            </select>

            {/* Mute / Unmute Ultron Speech */}
            <button
              type="button"
              onClick={() => {
                if (isSpeaking) ultronAudio.stop();
                setAutoSpeak((v) => !v);
              }}
              title={autoSpeak ? "Mute Ultron voice" : "Enable Ultron voice"}
              className={`rounded-lg border px-2.5 py-1.5 text-xs flex items-center gap-1 transition cursor-pointer ${
                autoSpeak
                  ? "border-[#ff3046]/35 bg-[#ff3046]/10 text-zinc-100"
                  : "border-white/10 bg-white/[0.03] text-zinc-400"
              }`}
            >
              {autoSpeak ? (
                <Volume2 className="h-3.5 w-3.5 text-[#ff3046]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline font-mono text-[11px]">
                {autoSpeak ? "TTS ON" : "MUTED"}
              </span>
            </button>

            {/* Google Connection Button */}
            <div ref={googleDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => setShowGooglePanel((v) => !v)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-mono flex items-center gap-1.5 transition cursor-pointer ${
                  googleStatus?.connected
                    ? "border-[#00e5ff]/40 bg-[#00e5ff]/10 text-[#00e5ff]"
                    : "border-white/15 bg-white/[0.04] text-zinc-200 hover:border-[#00e5ff]/40"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {googleStatus?.connected ? "Google Linked" : "Connect Google"}
                </span>
                <ChevronDown className="h-3 w-3" />
              </button>

              {showGooglePanel && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl border border-white/15 bg-[#0b0c14]/95 p-3.5 shadow-2xl backdrop-blur-xl z-40 space-y-3 text-xs">
                  {googleStatus?.connected ? (
                    <>
                      <div className="space-y-0.5">
                        <p className="font-semibold text-white truncate">
                          {googleStatus.user?.name || "Connected Account"}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {googleStatus.user?.email}
                        </p>
                      </div>
                      <div className="space-y-1 text-[11px] font-mono">
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Calendar Read:</span>
                          <span className="text-emerald-400">
                            {googleStatus.hasCalendarRead ? "GRANTED" : "NONE"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">Calendar Write:</span>
                          <span
                            className={
                              googleStatus.hasCalendarWrite
                                ? "text-emerald-400"
                                : "text-amber-300"
                            }
                          >
                            {googleStatus.hasCalendarWrite
                              ? "GRANTED"
                              : "READ-ONLY"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">YouTube Read:</span>
                          <span className="text-emerald-400">
                            {googleStatus.hasYoutubeRead ? "GRANTED" : "NONE"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-zinc-400">YouTube Reply:</span>
                          <span
                            className={
                              googleStatus.hasYoutubeWrite
                                ? "text-emerald-400"
                                : "text-amber-300"
                            }
                          >
                            {googleStatus.hasYoutubeWrite
                              ? "GRANTED"
                              : "READ-ONLY"}
                          </span>
                        </div>
                      </div>
                      {(!googleStatus.hasCalendarWrite ||
                        !googleStatus.hasYoutubeWrite) && (
                        <a
                          href="/api/auth/google/login?upgrade=all&returnTo=/"
                          className="block text-center rounded-lg bg-[#00e5ff]/15 border border-[#00e5ff]/40 px-3 py-1.5 font-semibold text-[#00e5ff] hover:bg-[#00e5ff]/25 transition"
                        >
                          Enable Write Scopes (Calendar + Reply)
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={handleGoogleLogout}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-red-300 hover:bg-red-500/20 transition cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" /> Disconnect Google
                      </button>
                    </>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-zinc-300 leading-relaxed">
                        Sign in with Google using{" "}
                        <strong>read-only scopes first</strong> (Calendar +
                        YouTube). Write permissions are requested only when you
                        approve creating events or posting replies.
                      </p>
                      <a
                        href="/api/auth/google/login?returnTo=/"
                        className="block text-center rounded-lg bg-gradient-to-r from-[#ff3046] to-[#00e5ff] px-3 py-2 font-semibold text-white hover:brightness-110 transition"
                      >
                        Connect Google (Read-Only)
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Memory Page Link */}
            <Link
              href="/memory"
              className="rounded-lg border border-[#ff3046]/35 bg-[#ff3046]/10 px-2.5 py-1.5 text-xs font-mono text-white hover:bg-[#ff3046]/20 transition flex items-center gap-1.5"
            >
              <Brain className="h-3.5 w-3.5 text-[#ff3046]" />
              <span>Memory</span>
              {memories.length > 0 && (
                <span className="rounded-full bg-black/50 px-1.5 py-0.2 text-[10px] text-[#00e5ff]">
                  {memories.length}
                </span>
              )}
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 pt-4 pb-28 flex flex-col gap-5">
        {/* Missing Env Notice if needed */}
        {health && (!health.geminiConfigured || !health.elevenLabsConfigured) && (
          <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>
              Setup notice:{" "}
              {!health.geminiConfigured && (
                <strong>GEMINI_API_KEY </strong>
              )}
              {!health.elevenLabsConfigured && (
                <strong>ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID </strong>
              )}
              not yet set in <code>.env.local</code>. Add keys on the server to
              activate full brain &amp; voice synthesis.
            </span>
          </div>
        )}

        {/* Centerpiece Core + Big Mic Button */}
        <section className="flex flex-col items-center justify-center pt-1 gap-4">
          <UltronCore
            state={coreState}
            audioMetrics={audioMetrics}
            onCoreClick={handleBigMicClick}
          />

          {/* Live Transcript Pill */}
          {(voice.interimText || !voice.supported) && (
            <div className="max-w-md text-center px-4 py-1.5 rounded-full border border-white/10 bg-white/[0.04] text-xs text-[#00e5ff]">
              {voice.interimText
                ? `"${voice.interimText}"`
                : "Mic speech input requires Chrome/Edge/Safari; typing works everywhere."}
            </div>
          )}

          {/* Big Mic Button */}
          <div className="relative flex items-center justify-center">
            {voice.mode === "command" && (
              <span className="absolute inset-0 rounded-full border-2 border-[#ff3046] animate-pulse-ring pointer-events-none" />
            )}
            <button
              type="button"
              onClick={handleBigMicClick}
              disabled={voice.mode === "meeting"}
              aria-label={
                isSpeaking
                  ? "Stop Ultron speaking"
                  : voice.mode === "command"
                  ? "Stop listening"
                  : "Talk to Ultron"
              }
              className={`relative h-18 w-18 sm:h-20 sm:w-20 rounded-full flex items-center justify-center border-2 transition-all duration-200 cursor-pointer disabled:opacity-40 ${
                isSpeaking
                  ? "border-[#00e5ff] bg-[#00e5ff]/20 text-[#00e5ff] hud-glow-cyan"
                  : voice.mode === "command"
                  ? "border-[#ff3046] bg-[#ff3046] text-white scale-105 hud-glow-red"
                  : "border-[#ff3046]/70 bg-gradient-to-b from-[#ff3046]/30 to-black text-white hover:border-[#ff3046] hover:scale-105 hud-glow-red"
              }`}
            >
              {isSpeaking ? (
                <Square className="h-7 w-7 fill-current" />
              ) : voice.mode === "command" ? (
                <MicOff className="h-8 w-8" />
              ) : (
                <Mic className="h-8 w-8" />
              )}
            </button>
          </div>
          <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-zinc-400 -mt-2">
            {isSpeaking
              ? "Tap to interrupt audio"
              : voice.mode === "command"
              ? "Listening... speak English or Hinglish"
              : "Tap mic or say \"Hey Ultron\""}
          </p>

          {/* Tactical Action Dock */}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                ultronAudio.unlock();
                voice.toggleWakeMode();
              }}
              disabled={!voice.supported || voice.mode === "meeting"}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
                voice.wakeEnabled
                  ? "border-[#00e5ff]/60 bg-[#00e5ff]/15 text-[#00e5ff] hud-glow-cyan"
                  : "border-white/15 bg-white/[0.04] text-zinc-300 hover:border-[#00e5ff]/40"
              }`}
            >
              <Ear className="h-3.5 w-3.5" />
              Hey Ultron: {voice.wakeEnabled ? "ON" : "OFF"}
            </button>

            <button
              type="button"
              onClick={handleStartMeetingMode}
              disabled={voice.mode === "meeting" || meetingSummarizing}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-50 ${
                voice.mode === "meeting"
                  ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                  : "border-white/15 bg-white/[0.04] text-zinc-200 hover:border-amber-400/50 hover:text-amber-200"
              }`}
            >
              <Radio className="h-3.5 w-3.5 text-amber-400" />
              Meeting Mode
            </button>

            <button
              type="button"
              onClick={handleMorningBrief}
              disabled={briefLoading || isThinking}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#ff3046]/45 bg-[#ff3046]/12 px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#ff3046]/25 transition cursor-pointer disabled:opacity-50"
            >
              {briefLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00e5ff]" />
              ) : (
                <Sunrise className="h-3.5 w-3.5 text-[#ff3046]" />
              )}
              Morning Brief
            </button>

            <button
              type="button"
              onClick={handleQuickYouTubeStudio}
              disabled={isThinking}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-[#ff3046]/45 transition cursor-pointer disabled:opacity-50"
            >
              <Video className="h-3.5 w-3.5 text-[#ff3046]" />
              YouTube Studio
            </button>

            <button
              type="button"
              onClick={handleQuickCalendar}
              disabled={isThinking}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-[#00e5ff]/45 transition cursor-pointer disabled:opacity-50"
            >
              <Calendar className="h-3.5 w-3.5 text-[#00e5ff]" />
              Today&apos;s Meetings
            </button>
          </div>
        </section>

        {/* Live Meeting Sentinel Panel */}
        {(voice.mode === "meeting" || meetingSummarizing) && (
          <MeetingModePanel
            active
            paused={voice.meetingPaused}
            transcript={voice.meetingTranscript}
            interim={voice.meetingInterim}
            summarizing={meetingSummarizing}
            onTranscriptChange={voice.setMeetingTranscript}
            onTogglePause={voice.toggleMeetingPause}
            onCancel={voice.stopMeetingCapture}
            onSummarize={handleEndAndSummarizeMeeting}
          />
        )}

        {/* Error Toast */}
        {statusError && (
          <div className="max-w-3xl w-full mx-auto rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
            <span>{statusError}</span>
            <button
              type="button"
              onClick={() => setStatusError(null)}
              className="text-red-300 hover:text-white text-[11px] font-mono cursor-pointer"
            >
              DISMISS
            </button>
          </div>
        )}

        {/* Chat History Below */}
        <section className="max-w-3xl w-full mx-auto flex-1 flex flex-col gap-3">
          <div className="flex items-center justify-between px-1">
            <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-zinc-400">
              Neural Transcript
            </span>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  saveLocalChat([]);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-mono text-zinc-500 hover:text-red-400 transition cursor-pointer"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
            )}
          </div>

          {messages.length === 0 ? (
            <div className="hud-panel rounded-2xl p-5 text-center space-y-3">
              <p className="text-sm text-zinc-200">
                Systems initialized,{" "}
                <span className="text-[#ff3046] font-semibold">Boss</span>. Try
                asking in English or Hinglish:
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  "Hey Ultron, aaj ke meetings batao",
                  "Meeting kal 4 baje set karo with Rahul",
                  "My YouTube channel stats & video ideas",
                  "Remember my goal is 100K subscribers this year",
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessageToUltron(prompt)}
                    className="rounded-xl border border-white/10 bg-white/[0.03] hover:border-[#00e5ff]/40 px-3 py-1.5 text-xs text-zinc-300 hover:text-white transition cursor-pointer"
                  >
                    &ldquo;{prompt}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`hud-panel rounded-2xl p-4 transition ${
                    msg.role === "user"
                      ? "border-[#00e5ff]/25 ml-4 sm:ml-10"
                      : "border-[#ff3046]/25 mr-4 sm:mr-10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span
                      className={`font-mono text-[10px] uppercase tracking-[0.2em] font-semibold ${
                        msg.role === "user"
                          ? "text-[#00e5ff]"
                          : "text-[#ff3046]"
                      }`}
                    >
                      {msg.role === "user" ? "BOSS" : "ULTRON"}
                    </span>
                    <div className="flex items-center gap-2">
                      {msg.role === "ultron" && (
                        <button
                          type="button"
                          onClick={() => {
                            ultronAudio.unlock();
                            playUltronVoice(msg.text);
                          }}
                          title="Replay Ultron audio"
                          className="text-zinc-400 hover:text-[#ff3046] transition cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <span className="font-mono text-[10px] text-zinc-500">
                        {new Date(msg.timestamp).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>

                  <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">
                    {msg.text}
                  </p>

                  {msg.savedMemories && msg.savedMemories.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {msg.savedMemories.map((mem) => (
                        <Link
                          key={mem.id}
                          href="/memory"
                          className="inline-flex items-center gap-1 rounded-full border border-[#00e5ff]/30 bg-[#00e5ff]/10 px-2.5 py-0.5 text-[10px] text-[#00e5ff] hover:bg-[#00e5ff]/20 transition"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          Saved ({mem.category}): {mem.content}
                        </Link>
                      ))}
                    </div>
                  )}

                  {msg.sources &&
                    msg.sources.length > 0 &&
                    msg.actionCard?.type !== "morning_brief" && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.sources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] text-zinc-300 hover:text-[#00e5ff] hover:border-[#00e5ff]/40 transition"
                          >
                            {src.title}
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ))}
                      </div>
                    )}

                  {msg.actionCard && (
                    <ActionCardView
                      card={msg.actionCard}
                      onPlayText={(txt) => {
                        ultronAudio.unlock();
                        playUltronVoice(txt);
                      }}
                      onCalendarCreated={(summary) => {
                        appendMessage({
                          id: makeId(),
                          role: "ultron",
                          text: `Locked in, Boss. "${summary}" is on your calendar.`,
                          timestamp: new Date().toISOString(),
                        });
                      }}
                    />
                  )}
                </div>
              ))}

              {isThinking && (
                <div className="hud-panel rounded-2xl p-4 mr-4 sm:mr-10 border-[#00e5ff]/30 flex items-center gap-2.5 text-xs font-mono text-[#00e5ff]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#ff3046]" />
                  ULTRON IS ANALYZING...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          )}
        </section>
      </main>

      {/* Docked Command Input Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-30 border-t border-white/10 bg-[#030306]/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessageToUltron(inputText);
          }}
          className="max-w-3xl mx-auto px-3 sm:px-6 py-2.5 flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Command Ultron (English or Hinglish)..."
            className="flex-1 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#ff3046]/60 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!inputText.trim() || isThinking}
            aria-label="Send command"
            className="h-10 w-10 rounded-xl bg-[#ff3046] text-white flex items-center justify-center hover:bg-[#ff465a] disabled:opacity-40 transition cursor-pointer shrink-0 hud-glow-red"
          >
            {isThinking ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </form>
      </footer>
    </div>
  );
}
