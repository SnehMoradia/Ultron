import { connection, NextResponse } from "next/server";
import {
  deleteMemoryById,
  getStorageMode,
  readStore,
  setWatchlist,
  updateMemoryById,
  upsertMemories,
  writeStore,
} from "@/lib/server/memory-store";
import type { MemoryCategory, MemoryItem, UltronStoreData } from "@/lib/types";

export async function GET() {
  await connection();
  try {
    const store = await readStore();
    return NextResponse.json(
      {
        ...store,
        storageMode: getStorageMode(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load memories." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      action?: "add" | "sync" | "watchlist";
      force?: boolean;
      category?: MemoryCategory;
      content?: string;
      pinned?: boolean;
      watchlist?: string[];
      store?: Partial<UltronStoreData>;
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };

    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? { memories: body.clientMemories, watchlist: body.clientWatchlist }
        : undefined;

    if (body.action === "sync" && body.store) {
      const existing = await readStore();
      const allowEphemeralSync =
        getStorageMode() === "ephemeral" &&
        Boolean(body.force) &&
        Array.isArray(body.store.memories);
      if (
        allowEphemeralSync ||
        (existing.memories.length === 0 && body.store.memories?.length)
      ) {
        const saved = await writeStore({
          memories: body.store.memories || [],
          watchlist: body.store.watchlist?.length
            ? body.store.watchlist
            : existing.watchlist,
          updatedAt: new Date().toISOString(),
        });
        return NextResponse.json({
          ...saved,
          storageMode: getStorageMode(),
        });
      }
      return NextResponse.json({
        ...existing,
        storageMode: getStorageMode(),
      });
    }

    if (body.action === "watchlist" && Array.isArray(body.watchlist)) {
      const saved = await setWatchlist(body.watchlist, clientFallback);
      return NextResponse.json({
        ...saved,
        storageMode: getStorageMode(),
      });
    }

    const content = (body.content || "").trim();
    if (!content) {
      return NextResponse.json(
        { error: "Memory content is required." },
        { status: 400 }
      );
    }

    const result = await upsertMemories(
      [
        {
          category: body.category || "preference",
          content,
          pinned: Boolean(body.pinned),
          source: "manual",
        },
      ],
      clientFallback
    );

    return NextResponse.json({
      ...result.store,
      addedOrUpdated: result.addedOrUpdated,
      storageMode: getStorageMode(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save memory." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      category?: MemoryCategory;
      content?: string;
      pinned?: boolean;
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Memory id is required." },
        { status: 400 }
      );
    }

    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? { memories: body.clientMemories, watchlist: body.clientWatchlist }
        : undefined;

    const updated = await updateMemoryById(
      body.id,
      {
        category: body.category,
        content: body.content,
        pinned: body.pinned,
      },
      clientFallback
    );

    if (!updated) {
      return NextResponse.json({ error: "Memory not found." }, { status: 404 });
    }

    const store = await readStore(clientFallback);
    return NextResponse.json({
      updated,
      ...store,
      storageMode: getStorageMode(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update memory." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Query parameter ?id=... is required." },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };
    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? { memories: body.clientMemories, watchlist: body.clientWatchlist }
        : undefined;

    const deleted = await deleteMemoryById(id, clientFallback);
    const store = await readStore(clientFallback);

    return NextResponse.json({
      deleted,
      ...store,
      storageMode: getStorageMode(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete memory." },
      { status: 500 }
    );
  }
}
