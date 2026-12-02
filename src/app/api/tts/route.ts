import { NextResponse } from "next/server";

function sanitizeTextForSpeech(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~`#>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2400);
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
    const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
    const modelId =
      process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5";

    if (!apiKey || !voiceId) {
      return NextResponse.json(
        {
          error:
            "ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID is not configured on the server.",
        },
        { status: 503 }
      );
    }

    const body = (await request.json()) as { text?: string };
    const cleanText = sanitizeTextForSpeech(body.text || "");
    if (!cleanText) {
      return NextResponse.json(
        { error: "Text is required for speech synthesis." },
        { status: 400 }
      );
    }

    const elevenUrl = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
      voiceId
    )}/stream?optimize_streaming_latency=3&output_format=mp3_44100_128`;

    const upstream = await fetch(elevenUrl, {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "Content-Type": "application/json",
        Accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text: cleanText,
        model_id: modelId,
        voice_settings: {
          stability: 0.48,
          similarity_boost: 0.8,
          style: 0.35,
          use_speaker_boost: true,
        },
      }),
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => "");
      let friendly = errText || "No audio stream returned";
      try {
        const parsed = JSON.parse(errText) as {
          detail?: { message?: string; status?: string };
          message?: string;
        };
        if (parsed.detail?.message) {
          friendly = parsed.detail.message;
        } else if (parsed.message) {
          friendly = parsed.message;
        }
      } catch {
        // Keep plain text error
      }
      return NextResponse.json(
        {
          error: `ElevenLabs (${upstream.status}): ${friendly}`,
        },
        { status: upstream.status >= 400 ? upstream.status : 502 }
      );
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store, no-transform",
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to synthesize speech.",
      },
      { status: 500 }
    );
  }
}
