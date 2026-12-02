import { connection, NextResponse } from "next/server";
import {
  attachRefreshedCookieIfNeeded,
  getGoogleSession,
  toGoogleStatus,
} from "@/lib/server/google-auth";

export async function GET() {
  await connection();
  const { session, refreshedEncryptedCookie } = await getGoogleSession();
  const response = NextResponse.json(toGoogleStatus(session), {
    headers: { "Cache-Control": "no-store" },
  });
  return attachRefreshedCookieIfNeeded(response, refreshedEncryptedCookie);
}
