"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionResultList {
  length: number;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type VoiceMode = "idle" | "wake_armed" | "command" | "meeting";

export type VoiceLang = "en-IN" | "hi-IN" | "en-US";

const WAKE_PHRASE_REGEX =
  /\b(?:hey|hi|ok|okay|yo)\s*(?:ultron|altron|electron|ultorn|ultran)\b|\bultron\b|(?:हे|ए|ओके)?\s*(?:अल्ट्रॉन|अल्ट्रान|उल्ट्रॉन|उल्ट्रान)/i;

function getSpeechConstructor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const subscribeNoop = () => () => {};

export function useUltronVoice(options: {
  isSpeaking: boolean;
  isBusy: boolean;
  onCommandFinal: (transcript: string) => void;
  onWakeDetected: () => void;
  onError?: (msg: string) => void;
}) {
  const supported = useSyncExternalStore(
    subscribeNoop,
    () => Boolean(getSpeechConstructor()),
    () => false
  );
  const [mode, setMode] = useState<VoiceMode>("idle");
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const [lang, setLang] = useState<VoiceLang>("en-IN");
  const [interimText, setInterimText] = useState("");
  const [meetingTranscript, setMeetingTranscript] = useState("");
  const [meetingInterim, setMeetingInterim] = useState("");
  const [meetingPaused, setMeetingPaused] = useState(false);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const modeRef = useRef<VoiceMode>("idle");
  const wakeEnabledRef = useRef(false);
  const isSpeakingRef = useRef(options.isSpeaking);
  const isBusyRef = useRef(options.isBusy);
  const meetingPausedRef = useRef(false);
  const meetingInterimRef = useRef("");
  const langRef = useRef<VoiceLang>(lang);
  const lastCommandTextRef = useRef("");
  const wakeTriggeredInSessionRef = useRef(false);
  const wakeSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWakeAfterRef = useRef("");
  const startSessionRef = useRef<
    (targetMode: "wake_armed" | "command" | "meeting") => void
  >(() => {});

  const callbacksRef = useRef(options);

  useEffect(() => {
    callbacksRef.current = options;
  });

  useEffect(() => {
    isSpeakingRef.current = options.isSpeaking;
  }, [options.isSpeaking]);

  useEffect(() => {
    isBusyRef.current = options.isBusy;
  }, [options.isBusy]);

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    meetingPausedRef.current = meetingPaused;
  }, [meetingPaused]);

  const clearWakeTimer = useCallback(() => {
    if (wakeSilenceTimerRef.current) {
      clearTimeout(wakeSilenceTimerRef.current);
      wakeSilenceTimerRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearWakeTimer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
  }, [clearWakeTimer]);

  const startSession = useCallback(
    (targetMode: "wake_armed" | "command" | "meeting") => {
      const SpeechCtor = getSpeechConstructor();
      if (!SpeechCtor) {
        callbacksRef.current.onError?.(
          "Web Speech API is unavailable in this browser. Try Chrome, Edge, or Safari, or type your message."
        );
        return;
      }

      stopRecognition();
      modeRef.current = targetMode;
      setMode(targetMode);
      lastCommandTextRef.current = "";
      wakeTriggeredInSessionRef.current = false;
      pendingWakeAfterRef.current = "";

      if (targetMode === "command") {
        setInterimText("");
      }

      const rec = new SpeechCtor();
      rec.lang = langRef.current;
      rec.interimResults = true;
      rec.continuous = targetMode === "wake_armed" || targetMode === "meeting";

      const triggerWakeAction = (afterWake: string) => {
        if (wakeTriggeredInSessionRef.current) return;
        clearWakeTimer();
        wakeTriggeredInSessionRef.current = true;
        callbacksRef.current.onWakeDetected();
        if (afterWake.length >= 2) {
          stopRecognition();
          modeRef.current = "idle";
          setMode("idle");
          callbacksRef.current.onCommandFinal(afterWake);
        } else {
          startSessionRef.current("command");
        }
      };

      rec.onresult = (event: SpeechRecognitionEvent) => {
        if (modeRef.current === "meeting") {
          if (meetingPausedRef.current) return;
          let addedFinal = "";
          let currentInterim = "";
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const txt = res[0]?.transcript || "";
            if (res.isFinal) {
              addedFinal += `${txt.trim()} `;
            } else {
              currentInterim += txt;
            }
          }
          if (addedFinal.trim()) {
            setMeetingTranscript((prev) =>
              prev ? `${prev.trim()} ${addedFinal.trim()}` : addedFinal.trim()
            );
          }
          const trimmedInterim = currentInterim.trim();
          meetingInterimRef.current = trimmedInterim;
          setMeetingInterim(trimmedInterim);
          return;
        }

        if (modeRef.current === "command") {
          let finalStr = "";
          let interimStr = "";
          for (let i = 0; i < event.results.length; i += 1) {
            const res = event.results[i];
            const txt = res[0]?.transcript || "";
            if (res.isFinal) finalStr += `${txt} `;
            else interimStr += txt;
          }
          const combined = (finalStr + interimStr).trim();
          lastCommandTextRef.current = combined;
          setInterimText(combined);

          if (finalStr.trim()) {
            const toSend = finalStr.trim();
            lastCommandTextRef.current = "";
            setInterimText("");
            stopRecognition();
            modeRef.current = "idle";
            setMode("idle");
            callbacksRef.current.onCommandFinal(toSend);
          }
          return;
        }

        if (modeRef.current === "wake_armed") {
          if (isSpeakingRef.current || isBusyRef.current) return;
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const txt = (res[0]?.transcript || "").trim();
            if (!txt) continue;

            const match = txt.match(WAKE_PHRASE_REGEX);
            if (match && !wakeTriggeredInSessionRef.current) {
              const afterWake = txt
                .slice((match.index || 0) + match[0].length)
                .replace(/^[,.\s:;-]+/, "")
                .trim();

              if (res.isFinal) {
                triggerWakeAction(afterWake);
                return;
              }

              // Wait briefly on interim so "Hey Ultron <command>" in one breath is not cut off mid-sentence
              pendingWakeAfterRef.current = afterWake;
              clearWakeTimer();
              wakeSilenceTimerRef.current = setTimeout(() => {
                if (
                  modeRef.current === "wake_armed" &&
                  !wakeTriggeredInSessionRef.current
                ) {
                  triggerWakeAction(pendingWakeAfterRef.current);
                }
              }, 950);
            }
          }
        }
      };

      rec.onerror = (ev: SpeechRecognitionErrorEvent) => {
        if (ev.error === "aborted" || ev.error === "no-speech") {
          return;
        }
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          wakeEnabledRef.current = false;
          setWakeEnabled(false);
          modeRef.current = "idle";
          setMode("idle");
          stopRecognition();
          callbacksRef.current.onError?.(
            "Microphone permission was denied. Enable mic access in browser settings."
          );
          return;
        }
        callbacksRef.current.onError?.(`Voice input error: ${ev.error}`);
      };

      rec.onend = () => {
        clearWakeTimer();
        if (modeRef.current === "command") {
          const fallback = lastCommandTextRef.current.trim();
          lastCommandTextRef.current = "";
          setInterimText("");
          modeRef.current = "idle";
          setMode("idle");
          if (fallback) {
            callbacksRef.current.onCommandFinal(fallback);
          } else if (
            wakeEnabledRef.current &&
            !isSpeakingRef.current &&
            !isBusyRef.current
          ) {
            setTimeout(() => {
              if (
                wakeEnabledRef.current &&
                modeRef.current === "idle" &&
                !isSpeakingRef.current &&
                !isBusyRef.current
              ) {
                startSessionRef.current("wake_armed");
              }
            }, 250);
          }
          return;
        }

        if (
          modeRef.current === "wake_armed" &&
          wakeEnabledRef.current &&
          !isSpeakingRef.current &&
          !isBusyRef.current
        ) {
          setTimeout(() => {
            if (
              wakeEnabledRef.current &&
              modeRef.current === "wake_armed" &&
              !isSpeakingRef.current &&
              !isBusyRef.current
            ) {
              startSessionRef.current("wake_armed");
            }
          }, 300);
        }

        if (modeRef.current === "meeting") {
          const leftover = meetingInterimRef.current.trim();
          if (leftover) {
            meetingInterimRef.current = "";
            setMeetingInterim("");
            setMeetingTranscript((prev) =>
              prev ? `${prev.trim()} ${leftover}` : leftover
            );
          }
          if (!meetingPausedRef.current) {
            setTimeout(() => {
              if (modeRef.current === "meeting" && !meetingPausedRef.current) {
                startSessionRef.current("meeting");
              }
            }, 250);
          }
        }
      };

      recognitionRef.current = rec;
      try {
        rec.start();
      } catch {
        if (targetMode === "wake_armed" || targetMode === "meeting") {
          setTimeout(() => {
            if (modeRef.current === targetMode) {
              startSessionRef.current(targetMode);
            }
          }, 400);
        }
      }
    },
    [clearWakeTimer, stopRecognition]
  );

  useEffect(() => {
    startSessionRef.current = startSession;
  }, [startSession]);

  // Pause wake-word while Ultron speaks or thinks, resume when idle
  useEffect(() => {
    if (!wakeEnabled) return;
    if (mode === "meeting" || mode === "command") return;

    if (options.isSpeaking || options.isBusy) {
      if (modeRef.current === "wake_armed") {
        stopRecognition();
        modeRef.current = "idle";
        setMode("idle");
      }
    } else if (modeRef.current === "idle") {
      const timer = setTimeout(() => {
        if (
          wakeEnabledRef.current &&
          modeRef.current === "idle" &&
          !isSpeakingRef.current &&
          !isBusyRef.current
        ) {
          startSession("wake_armed");
        }
      }, 320);
      return () => clearTimeout(timer);
    }
  }, [
    wakeEnabled,
    mode,
    options.isSpeaking,
    options.isBusy,
    startSession,
    stopRecognition,
  ]);

  useEffect(() => {
    return () => {
      stopRecognition();
    };
  }, [stopRecognition]);

  const startCommandListen = useCallback(() => {
    startSession("command");
  }, [startSession]);

  const stopCommandListen = useCallback(() => {
    if (modeRef.current === "command") {
      try {
        recognitionRef.current?.stop();
      } catch {
        stopRecognition();
        modeRef.current = "idle";
        setMode("idle");
      }
    }
  }, [stopRecognition]);

  const toggleWakeMode = useCallback(() => {
    if (wakeEnabledRef.current) {
      wakeEnabledRef.current = false;
      setWakeEnabled(false);
      if (modeRef.current === "wake_armed") {
        stopRecognition();
        modeRef.current = "idle";
        setMode("idle");
      }
    } else {
      wakeEnabledRef.current = true;
      setWakeEnabled(true);
      if (modeRef.current === "idle" && !isSpeakingRef.current && !isBusyRef.current) {
        startSession("wake_armed");
      }
    }
  }, [startSession, stopRecognition]);

  const startMeetingCapture = useCallback(() => {
    setMeetingTranscript("");
    meetingInterimRef.current = "";
    setMeetingInterim("");
    setMeetingPaused(false);
    meetingPausedRef.current = false;
    startSession("meeting");
  }, [startSession]);

  const toggleMeetingPause = useCallback(() => {
    if (modeRef.current !== "meeting") return;
    if (meetingPausedRef.current) {
      meetingPausedRef.current = false;
      setMeetingPaused(false);
      startSession("meeting");
    } else {
      meetingPausedRef.current = true;
      setMeetingPaused(true);
      stopRecognition();
    }
  }, [startSession, stopRecognition]);

  const stopMeetingCapture = useCallback(() => {
    stopRecognition();
    modeRef.current = "idle";
    setMode("idle");
    setMeetingPaused(false);
    meetingPausedRef.current = false;
    meetingInterimRef.current = "";
    setMeetingInterim("");
  }, [stopRecognition]);

  return {
    supported,
    mode,
    wakeEnabled,
    lang,
    setLang,
    interimText,
    meetingTranscript,
    setMeetingTranscript,
    meetingInterim,
    meetingPaused,
    startCommandListen,
    stopCommandListen,
    toggleWakeMode,
    startMeetingCapture,
    toggleMeetingPause,
    stopMeetingCapture,
  };
}
