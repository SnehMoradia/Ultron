"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Brain,
  Check,
  Database,
  Edit3,
  Loader2,
  Pin,
  Plus,
  Search,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { loadLocalStore, saveLocalStore } from "@/lib/client/local-store";
import type { MemoryCategory, MemoryItem, StorageMode } from "@/lib/types";

const CATEGORIES: Array<{ id: "all" | MemoryCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "identity", label: "Identity" },
  { id: "goal", label: "Goals" },
  { id: "preference", label: "Preferences" },
  { id: "person", label: "People" },
  { id: "task", label: "Tasks" },
  { id: "meeting", label: "Meetings" },
  { id: "watchlist", label: "Watchlist Notes" },
];

const CATEGORY_BADGE: Record<MemoryCategory, string> = {
  identity: "border-[#ff3046]/40 bg-[#ff3046]/10 text-[#ff3046]",
  goal: "border-[#00e5ff]/40 bg-[#00e5ff]/10 text-[#00e5ff]",
  preference: "border-purple-400/40 bg-purple-500/10 text-purple-300",
  person: "border-emerald-400/40 bg-emerald-500/10 text-emerald-300",
  task: "border-amber-400/40 bg-amber-500/10 text-amber-300",
  meeting: "border-orange-400/40 bg-orange-500/10 text-orange-300",
  watchlist: "border-sky-400/40 bg-sky-500/10 text-sky-300",
};

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [storageMode, setStorageMode] = useState<StorageMode>("file");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filterCategory, setFilterCategory] = useState<"all" | MemoryCategory>(
    "all"
  );
  const [search, setSearch] = useState("");

  // New memory form
  const [newCategory, setNewCategory] = useState<MemoryCategory>("preference");
  const [newContent, setNewContent] = useState("");
  const [newPinned, setNewPinned] = useState(false);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editCategory, setEditCategory] =
    useState<MemoryCategory>("preference");
  const [editPinned, setEditPinned] = useState(false);

  // Watchlist ticker add
  const [newTicker, setNewTicker] = useState("");

  const applyStore = useCallback(
    (
      nextMemories: MemoryItem[],
      nextWatchlist: string[],
      mode?: StorageMode,
      updatedAt?: string
    ) => {
      setMemories(nextMemories);
      setWatchlist(nextWatchlist);
      if (mode) setStorageMode(mode);
      saveLocalStore({
        memories: nextMemories,
        watchlist: nextWatchlist,
        updatedAt,
      });
    },
    []
  );

  useLayoutEffect(() => {
    return () => {
      setEditingId(null);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const local = loadLocalStore();
      await Promise.resolve();
      if (cancelled) return;
      setMemories(local.memories);
      setWatchlist(local.watchlist);

      try {
        const res = await fetch("/api/memories", { cache: "no-store" });
        const data = (await res.json()) as {
          memories: MemoryItem[];
          watchlist: string[];
          storageMode: StorageMode;
          updatedAt: string;
        };
        if (cancelled) return;
        if (res.ok) {
          const localIsNewerInEphemeral =
            data.storageMode === "ephemeral" &&
            local.updatedAt &&
            (!data.updatedAt || local.updatedAt > data.updatedAt);

          if (
            localIsNewerInEphemeral ||
            (data.memories.length === 0 && local.memories.length > 0)
          ) {
            const syncRes = await fetch("/api/memories", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "sync",
                force: Boolean(localIsNewerInEphemeral),
                store: local,
              }),
            });
            if (syncRes.ok && !cancelled) {
              const synced = (await syncRes.json()) as typeof data;
              applyStore(
                synced.memories,
                synced.watchlist,
                synced.storageMode,
                synced.updatedAt
              );
              setLoading(false);
              return;
            }
          }
          applyStore(
            data.memories,
            data.watchlist,
            data.storageMode,
            data.updatedAt
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load memories."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyStore]);

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          category: newCategory,
          content: newContent.trim(),
          pinned: newPinned,
          clientMemories: memories,
          clientWatchlist: watchlist,
        }),
      });
      const data = (await res.json()) as {
        memories?: MemoryItem[];
        watchlist?: string[];
        storageMode?: StorageMode;
        updatedAt?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Could not save memory.");
      applyStore(
        data.memories || memories,
        data.watchlist || watchlist,
        data.storageMode,
        data.updatedAt
      );
      setNewContent("");
      setNewPinned(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditContent(item.content);
    setEditCategory(item.category);
    setEditPinned(Boolean(item.pinned));
  };

  const handleSaveEdit = async (id: string) => {
    if (!editContent.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/memories", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          category: editCategory,
          content: editContent.trim(),
          pinned: editPinned,
          clientMemories: memories,
          clientWatchlist: watchlist,
        }),
      });
      const data = (await res.json()) as {
        memories?: MemoryItem[];
        watchlist?: string[];
        storageMode?: StorageMode;
        updatedAt?: string;
        error?: string;
      };
      if (!res.ok) {
        // Fallback update locally if ephemeral instance reset
        const next = memories.map((m) =>
          m.id === id
            ? {
                ...m,
                category: editCategory,
                content: editContent.trim(),
                pinned: editPinned,
                updatedAt: new Date().toISOString(),
              }
            : m
        );
        applyStore(next, watchlist);
      } else {
        applyStore(
          data.memories || memories,
          data.watchlist || watchlist,
          data.storageMode,
          data.updatedAt
        );
      }
      setEditingId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    const optimistic = memories.filter((m) => m.id !== id);
    applyStore(optimistic, watchlist);
    try {
      await fetch(`/api/memories?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientMemories: memories,
          clientWatchlist: watchlist,
        }),
      });
    } catch {
      // Optimistic local state already updated
    }
  };

  const updateWatchlist = async (nextList: string[]) => {
    setError(null);
    applyStore(memories, nextList);
    try {
      const res = await fetch("/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "watchlist",
          watchlist: nextList,
          clientMemories: memories,
          clientWatchlist: nextList,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          memories: MemoryItem[];
          watchlist: string[];
          storageMode: StorageMode;
          updatedAt: string;
        };
        applyStore(
          data.memories,
          data.watchlist,
          data.storageMode,
          data.updatedAt
        );
      }
    } catch {
      // Keep local list
    }
  };

  const handleAddTicker = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTicker
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9.\-^]/g, "");
    if (!cleaned) return;
    if (!watchlist.includes(cleaned)) {
      updateWatchlist([...watchlist, cleaned]);
    }
    setNewTicker("");
  };

  const filteredMemories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      if (filterCategory !== "all" && m.category !== filterCategory) {
        return false;
      }
      if (q && !m.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [memories, filterCategory, search]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#030306]/85 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-xs font-mono text-zinc-200 hover:border-[#00e5ff]/50 transition"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Core
            </Link>
            <div>
              <h1 className="font-display text-sm sm:text-base font-bold tracking-[0.2em] text-white flex items-center gap-2">
                <Brain className="h-4 w-4 text-[#ff3046]" />
                ULTRON // MEMORY VAULT
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[10px] font-mono text-zinc-300">
            <Database className="h-3 w-3 text-[#00e5ff]" />
            <span>
              {storageMode === "upstash"
                ? "UPSTASH REDIS"
                : storageMode === "file"
                ? "LOCAL FILE STORE"
                : "BROWSER + EPHEMERAL"}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* Watchlist Manager for Morning Brief */}
        <section className="hud-panel rounded-2xl p-4 sm:p-5 space-y-3 border-[#00e5ff]/25">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#ff3046]" />
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-[#00e5ff]">
                Morning Brief Stock Watchlist
              </h2>
            </div>
            <span className="text-[11px] text-zinc-400">
              Used by Gemini + Google Search grounding in Morning Brief
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {watchlist.map((ticker) => (
              <span
                key={ticker}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#00e5ff]/35 bg-[#00e5ff]/10 px-3 py-1 text-xs font-mono text-white"
              >
                {ticker}
                <button
                  type="button"
                  onClick={() =>
                    updateWatchlist(watchlist.filter((t) => t !== ticker))
                  }
                  aria-label={`Remove ${ticker}`}
                  className="text-zinc-400 hover:text-[#ff3046] cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>

          <form onSubmit={handleAddTicker} className="flex gap-2 max-w-sm">
            <input
              type="text"
              value={newTicker}
              onChange={(e) => setNewTicker(e.target.value)}
              placeholder="Add ticker (e.g. TCS.NS, NVDA, INFY)"
              className="flex-1 rounded-xl border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-mono text-white focus:border-[#00e5ff]/50 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-[#00e5ff]/20 border border-[#00e5ff]/45 px-3 py-1.5 text-xs font-semibold text-[#00e5ff] hover:bg-[#00e5ff]/30 transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </form>
        </section>

        {/* Add Memory Manually */}
        <section className="hud-panel rounded-2xl p-4 sm:p-5 space-y-3 border-[#ff3046]/25">
          <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-[#ff3046]">
            Store New Fact About Boss
          </h2>
          <form
            onSubmit={handleAddMemory}
            className="grid sm:grid-cols-[160px_1fr_auto_auto] gap-2.5 items-center"
          >
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
              className="rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-xs text-zinc-100 focus:border-[#ff3046]/60 focus:outline-none"
            >
              {CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                <option key={c.id} value={c.id} className="bg-[#090a10]">
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="e.g. My name is Aarav, I publish tech videos every Tuesday"
              className="rounded-xl border border-white/15 bg-black/60 px-3.5 py-2 text-xs text-white focus:border-[#ff3046]/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setNewPinned((v) => !v)}
              className={`inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-2 text-xs transition cursor-pointer ${
                newPinned
                  ? "border-[#ff3046]/60 bg-[#ff3046]/20 text-white"
                  : "border-white/15 bg-white/[0.03] text-zinc-400"
              }`}
            >
              <Pin className="h-3.5 w-3.5" /> Pin
            </button>
            <button
              type="submit"
              disabled={!newContent.trim() || saving}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#ff3046] px-4 py-2 text-xs font-semibold text-white hover:bg-[#ff465a] disabled:opacity-50 transition cursor-pointer"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Save
            </button>
          </form>
        </section>

        {/* Filter + Search + Memory List */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilterCategory(cat.id)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-mono transition cursor-pointer ${
                    filterCategory === cat.id
                      ? "border-[#ff3046] bg-[#ff3046]/20 text-white"
                      : "border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="relative sm:w-64">
              <Search className="h-3.5 w-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search memories..."
                className="w-full rounded-xl border border-white/15 bg-black/50 pl-8 pr-3 py-1.5 text-xs text-white focus:border-[#00e5ff]/50 focus:outline-none"
              />
            </div>
          </div>

          {loading ? (
            <div className="hud-panel rounded-2xl p-8 text-center text-xs font-mono text-zinc-400 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#ff3046]" />
              LOADING MEMORY MATRIX...
            </div>
          ) : filteredMemories.length === 0 ? (
            <div className="hud-panel rounded-2xl p-8 text-center text-xs text-zinc-400">
              No memories match this filter yet. Chat with Ultron or add a fact
              above.
            </div>
          ) : (
            <div className="grid gap-2.5">
              {filteredMemories.map((item) => {
                const isEditing = editingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="hud-panel rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5"
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap gap-2 items-center">
                          <select
                            value={editCategory}
                            onChange={(e) =>
                              setEditCategory(e.target.value as MemoryCategory)
                            }
                            className="rounded-lg border border-white/15 bg-black/60 px-2.5 py-1 text-xs text-white"
                          >
                            {CATEGORIES.filter((c) => c.id !== "all").map(
                              (c) => (
                                <option
                                  key={c.id}
                                  value={c.id}
                                  className="bg-[#090a10]"
                                >
                                  {c.label}
                                </option>
                              )
                            )}
                          </select>
                          <button
                            type="button"
                            onClick={() => setEditPinned((v) => !v)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs cursor-pointer ${
                              editPinned
                                ? "border-[#ff3046] bg-[#ff3046]/20 text-white"
                                : "border-white/15 text-zinc-400"
                            }`}
                          >
                            <Pin className="h-3 w-3" /> Pinned
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          className="w-full rounded-xl border border-[#00e5ff]/40 bg-black/70 p-2.5 text-xs text-white focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-white/15 px-3 py-1 text-xs text-zinc-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(item.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#00e5ff]/20 border border-[#00e5ff]/50 px-3 py-1 text-xs font-semibold text-[#00e5ff] cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" /> Save Changes
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-mono uppercase ${
                                CATEGORY_BADGE[item.category]
                              }`}
                            >
                              {item.category}
                            </span>
                            {item.pinned && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-[#ff3046]">
                                <Pin className="h-2.5 w-2.5" /> PINNED
                              </span>
                            )}
                            {item.source && (
                              <span className="text-[10px] font-mono text-zinc-500">
                                via {item.source}
                              </span>
                            )}
                            <span className="text-[10px] font-mono text-zinc-500">
                              {new Date(item.updatedAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-sm text-zinc-100 leading-relaxed break-words">
                            {item.content}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(item)}
                            aria-label="Edit memory"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-[#00e5ff] hover:bg-white/5 transition cursor-pointer"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item.id)}
                            aria-label="Delete memory"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-[#ff3046] hover:bg-white/5 transition cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
