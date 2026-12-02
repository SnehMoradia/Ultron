import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { decryptPayload, encryptPayload } from "@/lib/server/crypto";
import {
  getAppOrigin,
  getGoogleRedirectUri,
  GOOGLE_SESSION_COOKIE,
  GOOGLE_STATE_COOKIE,
  setEncryptedCookie,
  type GoogleOAuthState,
  type GoogleSessionData,
} from "@/lib/server/google-auth";

export async function GET(request: Request) {
  const origin = getAppOrigin(request);
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const cookieStore = await cookies();
  const stateRaw = cookieStore.get(GOOGLE_STATE_COOKIE)?.value;
  const savedState = stateRaw
    ? decryptPayload<GoogleOAuthState>(stateRaw)
    : null;

  const returnTo =
    savedState?.returnTo &&
    savedState.returnTo.startsWith("/") &&
    !savedState.returnTo.startsWith("//")
      ? savedState.returnTo
      : "/";

  const redirectWithError = (msg: string) => {
    const res = NextResponse.redirect(
      `${origin}${returnTo}?google_error=${encodeURIComponent(msg)}`
    );
    res.cookies.delete(GOOGLE_STATE_COOKIE);
    return res;
  };

  if (oauthError) {
    return redirectWithError(`Google authorization cancelled: ${oauthError}`);
  }

  if (!code || !stateParam || !savedState || savedState.state !== stateParam) {
    return redirectWithError("Invalid or expired OAuth state. Please try again.");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return redirectWithError("Google OAuth client credentials are missing.");
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getGoogleRedirectUri(request),
        grant_type: "authorization_code",
      }),
      cache: "no-store",
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return redirectWithError(`Token exchange failed: ${errText}`);
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!tokenData.access_token) {
      return redirectWithError("No access token returned by Google.");
    }

    // Fetch user profile
    let user: GoogleSessionData["user"] = undefined;
    const profileRes = await fetch(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        cache: "no-store",
      }
    );
    if (profileRes.ok) {
      const profile = (await profileRes.json()) as {
        name?: string;
        email?: string;
        picture?: string;
      };
      user = {
        name: profile.name,
        email: profile.email,
        picture: profile.picture,
      };
    }

    // Preserve previous refresh token/scopes if upgrading existing session
    const prevRaw = cookieStore.get(GOOGLE_SESSION_COOKIE)?.value;
    const prevSession = prevRaw
      ? decryptPayload<GoogleSessionData>(prevRaw)
      : null;

    const newScopes = tokenData.scope
      ? tokenData.scope.split(/\s+/).filter(Boolean)
      : [];
    const mergedScopes = Array.from(
      new Set([...(prevSession?.scopes || []), ...newScopes])
    );

    const sessionPayload: GoogleSessionData = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || prevSession?.refreshToken,
      expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000,
      scopes: mergedScopes,
      user: user || prevSession?.user,
    };

    const res = NextResponse.redirect(`${origin}${returnTo}?google=connected`);
    res.cookies.delete(GOOGLE_STATE_COOKIE);
    setEncryptedCookie(
      res,
      GOOGLE_SESSION_COOKIE,
      encryptPayload(sessionPayload),
      60 * 60 * 24 * 30
    );
    return res;
  } catch (err) {
    return redirectWithError(
      err instanceof Error ? err.message : "OAuth callback failed."
    );
  }
}
