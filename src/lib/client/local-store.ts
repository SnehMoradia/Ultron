"use client";

import {
  DEFAULT_WATCHLIST,
  type CalendarDraftEvent,
  type ChatMessage,
  type MemoryItem,
  type UltronStoreData,
} from "@/lib/types";

const STORE_KEY = "ultron_store_v1";
const CHAT_KEY = "ultron_chat_v1";
const PENDING_CALENDAR_KEY = "ultron_pending_calendar_draft";

export function loadLocalStore(): UltronStoreData {
  if (typeof window === "undefined") {
    return {
      memories: [],
      watchlist: [...DEFAULT_WATCHLIST],
      updatedAt: "",
    };
  }
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) {
      return {
        memories: [],
        watchlist: [...DEFAULT_WATCHLIST],
        updatedAt: "",
      };
    }
    const parsed = JSON.parse(raw) as Partial<UltronStoreData>;
    return {
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      watchlist:
        Array.isArray(parsed.watchlist) && parsed.watchlist.length > 0
          ? parsed.watchlist
          : [...DEFAULT_WATCHLIST],
      updatedAt: parsed.updatedAt || "",
    };
  } catch {
    return {
      memories: [],
      watchlist: [...DEFAULT_WATCHLIST],
      updatedAt: "",
    };
  }
}

export function saveLocalStore(store: {
  memories: MemoryItem[];
  watchlist: string[];
  updatedAt?: string;
}): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      STORE_KEY,
      JSON.stringify({
        memories: store.memories,
        watchlist: store.watchlist,
        updatedAt: store.updatedAt || new Date().toISOString(),
      })
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function loadLocalChat(): ChatMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CHAT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalChat(messages: ChatMessage[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-40)));
  } catch {
    // Ignore quota issues
  }
}

export function savePendingCalendarDraft(draft: CalendarDraftEvent): void {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(PENDING_CALENDAR_KEY, JSON.stringify(draft));
}

export function consumePendingCalendarDraft(): CalendarDraftEvent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(PENDING_CALENDAR_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_CALENDAR_KEY);
    return JSON.parse(raw) as CalendarDraftEvent;
  } catch {
    return null;
  }
}

export function getLocalTimeContext(): {
  timeZone: string;
  localNowIso: string;
} {
  const timeZone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
  const now = new Date();
  const offsetMinutes = -now.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMinutes);
  const hh = String(Math.floor(absMin / 60)).padStart(2, "0");
  const mm = String(absMin % 60).padStart(2, "0");

  const pad = (n: number) => String(n).padStart(2, "0");
  const localNowIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
    now.getDate()
  )}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(
    now.getSeconds()
  )}${sign}${hh}:${mm}`;

  return { timeZone, localNowIso };
}
