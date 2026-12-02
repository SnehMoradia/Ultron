import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

if (typeof window !== "undefined") {
  throw new Error("crypto.ts can only be imported on the server.");
}

const DEV_SECRET_PATH = path.join(process.cwd(), ".data", ".dev-auth-secret");

function resolveAuthSecret(): string {
  const configured = process.env.AUTH_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AUTH_SECRET environment variable is required in production to encrypt OAuth sessions."
    );
  }

  // In local development only, persist a generated secret inside .data/ so sessions
  // remain valid across hot reloads without blocking initial setup.
  try {
    if (fs.existsSync(DEV_SECRET_PATH)) {
      const existing = fs.readFileSync(DEV_SECRET_PATH, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(path.dirname(DEV_SECRET_PATH), { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(DEV_SECRET_PATH, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.createHash("sha256").update(process.cwd()).digest("hex");
  }
}

function getEncryptionKey(): Buffer {
  const secret = resolveAuthSecret();
  return crypto.createHash("sha256").update(secret).digest();
}

export function isAuthSecretConfigured(): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  return Boolean(process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim().length >= 16);
}

/**
 * Encrypts a JSON-serializable payload with AES-256-GCM.
 */
export function encryptPayload<T>(payload: T): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

/**
 * Decrypts a token created by `encryptPayload`. Returns null if tampered or invalid.
 */
export function decryptPayload<T>(token: string): T | null {
  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString("utf8")) as T;
  } catch {
    return null;
  }
}
