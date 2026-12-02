import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  formatGeminiError,
  generateMeetingSummary,
  isGeminiConfigured,
} from "@/lib/server/gemini";
import { readStore } from "@/lib/server/memory-store";
import type { MeetingSummaryData, MemoryItem } from "@/lib/types";

export async function POST(request: Request) {
  try {
    if (!isGeminiConfigured()) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing on the server." },
        { status: 503 }
      );
    }

    const body = (await request.json()) as {
      transcript?: string;
      notes?: string;
      durationSeconds?: number;
      clientMemories?: MemoryItem[];
      clientWatchlist?: string[];
    };

    const transcript = (body.transcript || "").trim();
    const notes = (body.notes || "").trim();

    if (!transcript && !notes) {
      return NextResponse.json(
        { error: "Meeting transcript or notes are required to summarize." },
        { status: 400 }
      );
    }

    const clientFallback =
      body.clientMemories || body.clientWatchlist
        ? { memories: body.clientMemories, watchlist: body.clientWatchlist }
        : undefined;

    const store = await readStore(clientFallback);

    const summary = await generateMeetingSummary({
      transcript: transcript || notes,
      notes,
      durationSeconds: Number(body.durationSeconds || 0),
      existingMemories: store.memories,
      clientFallback,
    });

    const summaryData: MeetingSummaryData = {
      id: crypto.randomUUID(),
      title: summary.title,
      durationSeconds: Number(body.durationSeconds || 0),
      summary: summary.summary,
      keyPoints: summary.keyPoints,
      actionItems: summary.actionItems,
      savedMemoriesCount: summary.savedMemories.length,
      createdAt: new Date().toISOString(),
    };

    const updatedStore = await readStore(clientFallback);

    return NextResponse.json({
      summaryData,
      savedMemories: summary.savedMemories,
      storeSnapshot: updatedStore,
    });
  } catch (err) {
    console.error("POST /api/meeting/summarize error:", err);
    return NextResponse.json(
      {
        error: formatGeminiError(err),
      },
      { status: 500 }
    );
  }
}
