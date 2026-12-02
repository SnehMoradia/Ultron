import { NextResponse } from "next/server";
import {
  formatGeminiError,
  isGeminiConfigured,
  runUltronChat,
} from "@/lib/server/gemini";
import {
  attachRefreshedCookieIfNeeded,
  getGoogleSession,
} from "@/lib/server/google-auth";
import { readStore } from "@/lib/server/memory-store";
import type { MemoryItem } from "@/lib/types";

export async function POST(request: Request) {
  try {
    if (!isGeminiConfigured()) {
      return NextResponse.json(
        {
          error:
            "GEMINI_API_KEY is missing. Add it to .env.local or Vercel environment variables.",
        },
        { status: 503 }
      );
    }

    const body = (await request.json()) as {
      message?: string;
      history?: Array<{ role: "user" | "ultron"; text: string }>;
      timeZone?: string;
      localNowIso?: string;
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };

    const message = (body.message || "").trim();
    if (!message) {
      return NextResponse.json(
        { error: "Message is required." },
        { status: 400 }
      );
    }

    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? {
            memories: body.clientMemories,
            watchlist: body.clientWatchlist,
          }
        : undefined;

    const store = await readStore(clientFallback);
    const { session, refreshedEncryptedCookie } = await getGoogleSession();

    const timeZone = body.timeZone || "Asia/Kolkata";
    const localNowIso = body.localNowIso || new Date().toISOString();

    const result = await runUltronChat({
      message,
      history: body.history || [],
      memories: store.memories,
      watchlist: store.watchlist,
      timeZone,
      localNowIso,
      googleSession: session,
      clientFallback,
    });

    const updatedStore = await readStore(clientFallback);

    const response = NextResponse.json(
      {
        reply: result.reply,
        actionCard: result.actionCard,
        savedMemories: result.savedMemories,
        sources: result.sources,
        storeSnapshot: updatedStore,
      },
      { headers: { "Cache-Control": "no-store" } }
    );

    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    console.error("POST /api/chat error:", err);
    return NextResponse.json(
      {
        error: formatGeminiError(err),
      },
      { status: 500 }
    );
  }
}
