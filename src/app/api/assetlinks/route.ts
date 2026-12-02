import { connection, NextResponse } from "next/server";

export async function GET() {
  await connection();

  const packageName =
    process.env.ANDROID_PACKAGE_NAME?.trim() || "com.ultron.assistant";

  const rawFingerprints = process.env.ANDROID_SHA256_FINGERPRINT?.trim() || "";
  const fingerprints = rawFingerprints
    .split(",")
    .map((fp) => fp.trim())
    .filter(Boolean);

  if (fingerprints.length === 0) {
    return NextResponse.json([], {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json(
    [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ],
    {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
      },
    }
  );
}
