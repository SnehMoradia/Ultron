import { NextResponse } from "next/server";
import {
  createCalendarEvent,
  fetchTodaysCalendarEvents,
} from "@/lib/server/google-apis";
import {
  attachRefreshedCookieIfNeeded,
  getGoogleSession,
  hasCalendarReadScope,
  hasCalendarWriteScope,
} from "@/lib/server/google-auth";
import type { CalendarDraftEvent } from "@/lib/types";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const timeZone = searchParams.get("timeZone") || "Asia/Kolkata";

    const { session, refreshedEncryptedCookie } = await getGoogleSession();
    if (!session) {
      return NextResponse.json(
        { error: "Google account is not connected.", needsAuth: true },
        { status: 401 }
      );
    }

    if (!hasCalendarReadScope(session.scopes)) {
      return NextResponse.json(
        {
          error: "Calendar read scope is not granted.",
          needsScopeUpgrade: true,
        },
        { status: 403 }
      );
    }

    const result = await fetchTodaysCalendarEvents(
      session.accessToken,
      timeZone
    );

    const response = NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to fetch calendar events.",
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

    const body = (await request.json()) as Partial<CalendarDraftEvent>;
    if (!body.summary || !body.startIso || !body.endIso) {
      return NextResponse.json(
        { error: "summary, startIso, and endIso are required." },
        { status: 400 }
      );
    }

    if (!hasCalendarWriteScope(session.scopes)) {
      return NextResponse.json(
        {
          error:
            "Calendar write permission is required. Initial sign-in uses read-only scopes first.",
          needsScopeUpgrade: true,
          requiredScope: "calendar",
        },
        { status: 403 }
      );
    }

    const event = await createCalendarEvent(session.accessToken, {
      summary: body.summary,
      startIso: body.startIso,
      endIso: body.endIso,
      timeZone: body.timeZone || "Asia/Kolkata",
      description: body.description,
      location: body.location,
    });

    const response = NextResponse.json({ event });
    return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to create calendar event.",
      },
      { status: 500 }
    );
  }
}
