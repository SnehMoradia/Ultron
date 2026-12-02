import { NextResponse } from "next/server";
import { clearGoogleCookies } from "@/lib/server/google-auth";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  clearGoogleCookies(response);
  return response;
}
