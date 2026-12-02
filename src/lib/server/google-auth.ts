import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { decryptPayload, encryptPayload, isAuthSecretConfigured } from "./crypto";
import type { GoogleConnectionStatus } from "@/lib/types";

if (typeof window !== "undefined") {
  throw new Error("google-auth.ts can only be imported on the server.");
}

export const GOOGLE_SESSION_COOKIE = "ultron_google_session";
export const GOOGLE_STATE_COOKIE = "ultron_google_oauth_state";

export const BASE_READ_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/youtube.readonly",
];

export const CALENDAR_WRITE_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";
export const YOUTUBE_WRITE_SCOPE =
  "https://www.googleapis.com/auth/youtube.force-ssl";

export interface GoogleSessionData {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scopes: string[];
  user?: {
    name?: string;
    email?: string;
    picture?: string;
  };
}

export interface GoogleOAuthState {
  state: string;
  returnTo: string;
  createdAt: number;
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
      process.env.GOOGLE_CLIENT_SECRET?.trim() &&
      isAuthSecretConfigured()
  );
}

export function getAppOrigin(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  const host = request.headers.get("host");
  if (host) {
    const proto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

export function getGoogleRedirectUri(request: Request): string {
  return `${getAppOrigin(request)}/api/auth/google/callback`;
}

export function buildGoogleAuthUrl(
  request: Request,
  state: string,
  upgrade?: string | null
): string {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error("GOOGLE_CLIENT_ID is not configured.");
  }

  const scopes = [...BASE_READ_SCOPES];
  if (upgrade === "calendar") {
    scopes.push(CALENDAR_WRITE_SCOPE);
  } else if (upgrade === "youtube") {
    scopes.push(YOUTUBE_WRITE_SCOPE);
  } else if (upgrade === "all") {
    scopes.push(CALENDAR_WRITE_SCOPE, YOUTUBE_WRITE_SCOPE);
  }

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getGoogleRedirectUri(request),
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    include_granted_scopes: "true",
    prompt: "consent",
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function setEncryptedCookie(
  response: NextResponse,
  name: string,
  value: string,
  maxAgeSeconds: number
): void {
  response.cookies.set(name, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearGoogleCookies(response: NextResponse): void {
  response.cookies.delete(GOOGLE_SESSION_COOKIE);
  response.cookies.delete(GOOGLE_STATE_COOKIE);
}

export function hasCalendarReadScope(scopes: string[]): boolean {
  return (
    scopes.includes("https://www.googleapis.com/auth/calendar.readonly") ||
    scopes.includes("https://www.googleapis.com/auth/calendar.events") ||
    scopes.includes("https://www.googleapis.com/auth/calendar")
  );
}

export function hasCalendarWriteScope(scopes: string[]): boolean {
  return (
    scopes.includes("https://www.googleapis.com/auth/calendar.events") ||
    scopes.includes("https://www.googleapis.com/auth/calendar")
  );
}

export function hasYoutubeReadScope(scopes: string[]): boolean {
  return (
    scopes.includes("https://www.googleapis.com/auth/youtube.readonly") ||
    scopes.includes("https://www.googleapis.com/auth/youtube.force-ssl") ||
    scopes.includes("https://www.googleapis.com/auth/youtube")
  );
}

export function hasYoutubeWriteScope(scopes: string[]): boolean {
  return (
    scopes.includes("https://www.googleapis.com/auth/youtube.force-ssl") ||
    scopes.includes("https://www.googleapis.com/auth/youtube")
  );
}

export function toGoogleStatus(
  session: GoogleSessionData | null
): GoogleConnectionStatus {
  const configured = isGoogleOAuthConfigured();
  if (!session) {
    return {
      configured,
      connected: false,
      scopes: [],
      hasCalendarRead: false,
      hasCalendarWrite: false,
      hasYoutubeRead: false,
      hasYoutubeWrite: false,
    };
  }
  return {
    configured,
    connected: true,
    user: session.user,
    scopes: session.scopes,
    hasCalendarRead: hasCalendarReadScope(session.scopes),
    hasCalendarWrite: hasCalendarWriteScope(session.scopes),
    hasYoutubeRead: hasYoutubeReadScope(session.scopes),
    hasYoutubeWrite: hasYoutubeWriteScope(session.scopes),
  };
}

async function refreshAccessToken(
  session: GoogleSessionData
): Promise<GoogleSessionData | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !session.refreshToken) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: session.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    cache: "no-store",
  });

  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
    refresh_token?: string;
  };

  if (!data.access_token) return null;

  const returnedScopes = data.scope ? data.scope.split(/\s+/).filter(Boolean) : [];
  const mergedScopes = Array.from(
    new Set([...session.scopes, ...returnedScopes])
  );

  return {
    ...session,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || session.refreshToken,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    scopes: mergedScopes,
  };
}

/**
 * Reads and automatically refreshes the encrypted HTTP-only Google OAuth session cookie.
 */
export async function getGoogleSession(): Promise<{
  session: GoogleSessionData | null;
  refreshedEncryptedCookie?: string;
}> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(GOOGLE_SESSION_COOKIE)?.value;
    if (!raw) return { session: null };

    const session = decryptPayload<GoogleSessionData>(raw);
    if (!session || !session.accessToken) return { session: null };

    if (session.expiresAt - 60_000 > Date.now()) {
      return { session };
    }

    const refreshed = await refreshAccessToken(session);
    if (!refreshed) {
      return { session: null };
    }

    return {
      session: refreshed,
      refreshedEncryptedCookie: encryptPayload(refreshed),
    };
  } catch {
    return { session: null };
  }
}

export function attachRefreshedCookieIfNeeded(
  response: NextResponse,
  refreshedEncryptedCookie?: string
): NextResponse {
  if (refreshedEncryptedCookie) {
    setEncryptedCookie(
      response,
      GOOGLE_SESSION_COOKIE,
      refreshedEncryptedCookie,
      60 * 60 * 24 * 30
    );
  }
  return response;
}
