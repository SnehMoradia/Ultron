import { connection, NextResponse } from "next/server";
import { isAuthSecretConfigured } from "@/lib/server/crypto";
import { isGeminiConfigured } from "@/lib/server/gemini";
import { isGoogleOAuthConfigured } from "@/lib/server/google-auth";
import { getStorageMode } from "@/lib/server/memory-store";

export async function GET() {
  await connection();

  const elevenLabsConfigured = Boolean(
    process.env.ELEVENLABS_API_KEY?.trim() &&
      process.env.ELEVENLABS_VOICE_ID?.trim()
  );

  return NextResponse.json(
    {
      ok: true,
      geminiConfigured: isGeminiConfigured(),
      elevenLabsConfigured,
      googleOAuthConfigured: isGoogleOAuthConfigured(),
      authSecretConfigured: isAuthSecretConfigured(),
      storageMode: getStorageMode(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
