import { NextResponse } from "next/server";
import {
  formatGeminiError,
  generateMorningBrief,
  isGeminiConfigured,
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
        { error: "GEMINI_API_KEY is missing on the server." },
        { status: 503 }
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      timeZone?: string;
      localNowIso?: string;
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };

    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? { memories: body.clientMemories, watchlist: body.clientWatchlist }
        : undefined;

    const store = await readStore(clientFallback);
    const { session, refreshedEncryptedCookie } = await getGoogleSession();

    const brief = await generateMorningBrief({
      timeZone: body.timeZone || "Asia/Kolkata",
      localNowIso: body.localNowIso || new Date().toISOString(),
      watchlist: store.watchlist,
      memories: store.memories,
      googleSession: session,
    });

    const response = NextResponse.json(
      { brief },
      { headers: { "Cache-Control": "no-store" } }
    );
    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    console.error("POST /api/brief error:", err);
    return NextResponse.json(
      {
        error: formatGeminiError(err),
      },
      { status: 500 }
    );
  }
}
