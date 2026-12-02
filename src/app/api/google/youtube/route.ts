import { NextResponse } from "next/server";
import {
  generateYouTubeSuggestions,
  isGeminiConfigured,
} from "@/lib/server/gemini";
import {
  fetchYouTubeDashboard,
  postYouTubeCommentReply,
} from "@/lib/server/google-apis";
import {
  attachRefreshedCookieIfNeeded,
  getGoogleSession,
  hasYoutubeReadScope,
  hasYoutubeWriteScope,
} from "@/lib/server/google-auth";
import { readStore } from "@/lib/server/memory-store";
import type { MemoryItem } from "@/lib/types";

export async function GET() {
  try {
    const { session, refreshedEncryptedCookie } = await getGoogleSession();
    if (!session) {
      return NextResponse.json(
        { error: "Google account is not connected.", needsAuth: true },
        { status: 401 }
      );
    }

    if (!hasYoutubeReadScope(session.scopes)) {
      return NextResponse.json(
        {
          error: "YouTube read scope is missing.",
          needsScopeUpgrade: true,
        },
        { status: 403 }
      );
    }

    const dashboard = await fetchYouTubeDashboard(session.accessToken);
    const response = NextResponse.json(dashboard, {
      headers: { "Cache-Control": "no-store" },
    });
    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to fetch YouTube data.",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const { session, refreshedEncryptedCookie } = await getGoogleSession();
    if (!session) {
      return NextResponse.json(
        { error: "Google account is not connected.", needsAuth: true },
        { status: 401 }
      );
    }

    const body = (await request.json()) as {
      action?: "suggest" | "reply";
      commentId?: string;
      replyText?: string;
      approved?: boolean;
      clientMemories?: MemoryItem[];
    };

    if (body.action === "reply") {
      if (!body.approved) {
        return NextResponse.json(
          {
            error:
              "Explicit Boss approval is required before posting any YouTube comment reply.",
          },
          { status: 400 }
        );
      }
      if (!body.commentId || !body.replyText?.trim()) {
        return NextResponse.json(
          { error: "commentId and replyText are required." },
          { status: 400 }
        );
      }

      if (!hasYoutubeWriteScope(session.scopes)) {
        return NextResponse.json(
          {
            error:
              "YouTube reply permission is required to post comments. Initial sign-in uses read-only scopes first.",
            needsScopeUpgrade: true,
            requiredScope: "youtube",
          },
          { status: 403 }
        );
      }

      const posted = await postYouTubeCommentReply(
        session.accessToken,
        body.commentId,
        body.replyText.trim()
      );

      const response = NextResponse.json({ ok: true, posted });
      return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
    }

    // Default action: suggest video ideas + draft comment replies (read-only)
    if (!isGeminiConfigured()) {
      return NextResponse.json(
        { error: "GEMINI_API_KEY is missing on the server." },
        { status: 503 }
      );
    }

    const dashboard = await fetchYouTubeDashboard(session.accessToken);
    const store = await readStore(
      body.clientMemories ? { memories: body.clientMemories } : undefined
    );

    const suggestions = dashboard.channel
      ? await generateYouTubeSuggestions(dashboard, store.memories)
      : { ideas: [], replyDrafts: [] };

    const response = NextResponse.json({
      ...dashboard,
      ideas: suggestions.ideas,
      replyDrafts: suggestions.replyDrafts,
    });
    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to process YouTube action.",
      },
      { status: 500 }
    );
  }
}
