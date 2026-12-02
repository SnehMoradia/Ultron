import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { encryptPayload } from "@/lib/server/crypto";
import {
  buildGoogleAuthUrl,
  getAppOrigin,
  GOOGLE_STATE_COOKIE,
  isGoogleOAuthConfigured,
  setEncryptedCookie,
  type GoogleOAuthState,
} from "@/lib/server/google-auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const upgrade = url.searchParams.get("upgrade");
  const rawReturnTo = url.searchParams.get("returnTo") || "/";
  const returnTo =
    rawReturnTo.startsWith("/") && !rawReturnTo.startsWith("//")
      ? rawReturnTo
      : "/";

  if (!isGoogleOAuthConfigured()) {
    const origin = getAppOrigin(request);
    return NextResponse.redirect(
      `${origin}${returnTo}?google_error=${encodeURIComponent(
        "Google OAuth is not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and AUTH_SECRET."
      )}`
    );
  }

  const state = crypto.randomBytes(24).toString("hex");
  const authUrl = buildGoogleAuthUrl(request, state, upgrade);

  const statePayload: GoogleOAuthState = {
    state,
    returnTo,
    createdAt: Date.now(),
  };

  const response = NextResponse.redirect(authUrl);
  setEncryptedCookie(
    response,
    GOOGLE_STATE_COOKIE,
    encryptPayload(statePayload),
    60 * 10
  );
  return response;
}
