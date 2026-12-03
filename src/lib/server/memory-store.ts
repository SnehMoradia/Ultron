import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_WATCHLIST,
  type MemoryCategory,
  type MemoryItem,
  type StorageMode,
  type UltronStoreData,
} from "@/lib/types";

if (typeof window !== "undefined") {
  throw new Error("memory-store.ts can only be imported on the server.");
}

const STORE_KEY = "ultron:store:v1";
const LOCAL_STORE_PATH = path.join(process.cwd(), ".data", "ultron-store.json");
const EPHEMERAL_STORE_PATH = "/tmp/ultron-store.json";

function getRedisCredentials(): { url: string; token: string } | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    process.env.KV_REST_API_URL?.trim();
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ||
    process.env.KV_REST_API_TOKEN?.trim();

  if (url && token) return { url: url.replace(/\/+$/, ""), token };
  return null;
}

export function getStorageMode(): StorageMode {
  if (getRedisCredentials()) return "upstash";
  if (process.env.VERCEL) return "ephemeral";
  return "file";
}

function createEmptyStore(): UltronStoreData {
  return {
    memories: [],
    watchlist: [...DEFAULT_WATCHLIST],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeTicker(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/[^A-Z0-9.\-^]/g, "");
}

function normalizeStore(raw: Partial<UltronStoreData> | null): UltronStoreData {
  if (!raw || typeof raw !== "object") return createEmptyStore();
  const memories = Array.isArray(raw.memories) ? raw.memories : [];
  const watchlist = Array.isArray(raw.watchlist)
    ? Array.from(
        new Set(
          raw.watchlist.map((s) => normalizeTicker(String(s))).filter(Boolean)
        )
      )
    : [...DEFAULT_WATCHLIST];
  return {
    memories,
    watchlist,
    updatedAt:
      typeof raw.updatedAt === "string"
        ? raw.updatedAt
        : new Date().toISOString(),
  };
}

async function readUpstashStore(url: string, token: string): Promise<UltronStoreData> {
  const res = await fetch(`${url}/get/${encodeURIComponent(STORE_KEY)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Upstash read failed: ${res.status}`);
  }
  const data = (await res.json()) as { result?: string | null };
  if (!data.result) return createEmptyStore();
  try {
    return normalizeStore(JSON.parse(data.result) as Partial<UltronStoreData>);
  } catch {
    return createEmptyStore();
  }
}

async function writeUpstashStore(
  url: string,
  token: string,
  store: UltronStoreData
): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["SET", STORE_KEY, JSON.stringify(store)]),
  });
  if (!res.ok) {
    throw new Error(`Upstash write failed: ${res.status}`);
  }
}

function getFilePath(): string {
  return process.env.VERCEL ? EPHEMERAL_STORE_PATH : LOCAL_STORE_PATH;
}

async function readFileStore(): Promise<UltronStoreData> {
  const filePath = getFilePath();
  try {
    const content = await fs.readFile(filePath, "utf8");
    return normalizeStore(JSON.parse(content) as Partial<UltronStoreData>);
  } catch {
    return createEmptyStore();
  }
}

async function writeFileStore(store: UltronStoreData): Promise<void> {
  const filePath = getFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(store, null, 2), "utf8");
}

export async function readStore(
  clientFallback?: Partial<UltronStoreData>
): Promise<UltronStoreData> {
  const redis = getRedisCredentials();
  if (redis) {
    try {
      return await readUpstashStore(redis.url, redis.token);
    } catch (err) {
      console.error("Upstash read error, falling back to file:", err);
    }
  }

  const serverStore = await readFileStore();
  // On ephemeral Vercel lambdas without Redis, allow client-synced memories/watchlist
  // to hydrate the request if server storage is cold/empty.
  if (
    getStorageMode() === "ephemeral" &&
    clientFallback &&
    serverStore.memories.length === 0
  ) {
    return normalizeStore({
      memories: clientFallback.memories ?? serverStore.memories,
      watchlist: clientFallback.watchlist?.length
        ? clientFallback.watchlist
        : serverStore.watchlist,
      updatedAt: clientFallback.updatedAt ?? serverStore.updatedAt,
    });
  }

  return serverStore;
}

export async function writeStore(store: UltronStoreData): Promise<UltronStoreData> {
  const normalized: UltronStoreData = {
    ...store,
    watchlist: Array.from(
      new Set(store.watchlist.map(normalizeTicker).filter(Boolean))
    ),
    updatedAt: new Date().toISOString(),
  };

  const redis = getRedisCredentials();
  if (redis) {
    await writeUpstashStore(redis.url, redis.token, normalized);
    return normalized;
  }

  await writeFileStore(normalized);
  return normalized;
}

function isSimilarContent(a: string, b: string): boolean {
  const normA = a.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const normB = b.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length > 16 && normB.length > 16) {
    if (normA.includes(normB) || normB.includes(normA)) return true;
  }

  const stop = new Set(["the", "and", "for", "that", "this", "with", "boss", "bosss", "is", "are", "to", "of", "in", "on", "my"]);
  const tokensA = new Set(normA.split(" ").filter((t) => t.length >= 2 && !stop.has(t)));
  const tokensB = new Set(normB.split(" ").filter((t) => t.length >= 2 && !stop.has(t)));
  if (tokensA.size < 3 || tokensB.size < 3) return false;

  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  const minSize = Math.min(tokensA.size, tokensB.size);
  const unionSize = tokensA.size + tokensB.size - overlap;
  return overlap / minSize >= 0.75 || overlap / unionSize >= 0.65;
}

export async function upsertMemories(
  incoming: Array<{
    category: MemoryCategory;
    content: string;
    pinned?: boolean;
    source?: "chat" | "meeting" | "manual";
  }>,
  clientFallback?: Partial<UltronStoreData>
): Promise<{ store: UltronStoreData; addedOrUpdated: MemoryItem[] }> {
  const store = await readStore(clientFallback);
  const now = new Date().toISOString();
  const addedOrUpdated: MemoryItem[] = [];

  for (const item of incoming) {
    const clean = item.content.trim();
    if (!clean) continue;

    const existingIdx = store.memories.findIndex(
      (m) =>
        m.category === item.category && isSimilarContent(m.content, clean)
    );

    if (existingIdx >= 0) {
      const updated: MemoryItem = {
        ...store.memories[existingIdx],
        content: clean,
        pinned: item.pinned ?? store.memories[existingIdx].pinned,
        source: item.source ?? store.memories[existingIdx].source,
        updatedAt: now,
      };
      store.memories[existingIdx] = updated;
      addedOrUpdated.push(updated);
    } else {
      const created: MemoryItem = {
        id: crypto.randomUUID(),
        category: item.category,
        content: clean,
        pinned: Boolean(item.pinned),
        source: item.source ?? "chat",
        createdAt: now,
        updatedAt: now,
      };
      store.memories.unshift(created);
      addedOrUpdated.push(created);
    }
  }

  // If any watchlist category items contain stock tickers, sync watchlist automatically
  for (const item of incoming) {
    if (item.category === "watchlist") {
      const matches = item.content.toUpperCase().match(/\b[A-Z]{2,12}(?:\.[A-Z]{1,4})?\b/g);
      if (matches) {
        for (const ticker of matches) {
          if (!["STOCK", "WATCHLIST", "ADD", "REMOVE", "TRACK"].includes(ticker)) {
            if (!store.watchlist.includes(ticker)) {
              store.watchlist.push(ticker);
            }
          }
        }
      }
    }
  }

  const saved = await writeStore(store);
  return { store: saved, addedOrUpdated };
}

export async function updateMemoryById(
  id: string,
  patch: Partial<Pick<MemoryItem, "category" | "content" | "pinned">>,
  clientFallback?: Partial<UltronStoreData>
): Promise<MemoryItem | null> {
  const store = await readStore(clientFallback);
  const idx = store.memories.findIndex((m) => m.id === id);
  if (idx < 0) return null;

  const updated: MemoryItem = {
    ...store.memories[idx],
    ...(patch.category ? { category: patch.category } : {}),
    ...(typeof patch.content === "string" ? { content: patch.content.trim() } : {}),
    ...(typeof patch.pinned === "boolean" ? { pinned: patch.pinned } : {}),
    updatedAt: new Date().toISOString(),
  };

  store.memories[idx] = updated;
  await writeStore(store);
  return updated;
}

export async function deleteMemoryById(
  id: string,
  clientFallback?: Partial<UltronStoreData>
): Promise<boolean> {
  const store = await readStore(clientFallback);
  const next = store.memories.filter((m) => m.id !== id);
  if (next.length === store.memories.length) return false;
  store.memories = next;
  await writeStore(store);
  return true;
}

export async function setWatchlist(
  symbols: string[],
  clientFallback?: Partial<UltronStoreData>
): Promise<UltronStoreData> {
  const store = await readStore(clientFallback);
  store.watchlist = Array.from(
    new Set(symbols.map(normalizeTicker).filter(Boolean))
  );
  return writeStore(store);
}
