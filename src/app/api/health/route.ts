import { connection, NextResponse } from "next/server";
import { isAuthSecretConfigured } from "@/lib/server/crypto";
import { GEMINI_MODEL, isGeminiConfigured } from "@/lib/server/gemini";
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
      geminiModel: GEMINI_MODEL,
      elevenLabsConfigured,
      elevenLabsModel:
        process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5",
      googleOAuthConfigured: isGoogleOAuthConfigured(),
      authSecretConfigured: isAuthSecretConfigured(),
      storageMode: getStorageMode(),
      tavilyConfigured: Boolean(process.env.TAVILY_API_KEY?.trim()),
      androidAssetLinksConfigured: Boolean(
        process.env.ANDROID_SHA256_FINGERPRINT?.trim()
      ),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
