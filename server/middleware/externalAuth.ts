import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { matchExtraCredential, parseExtraCredentials } from "./extraCredentials";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** userId resolved on the server from the authenticated API key. */
      externalUserId?: number;
    }
  }
}

function parseUserId(raw: string | undefined, fallback: number): number {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sha256(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function keyMatches(expected: string | undefined, providedHash: Buffer): boolean {
  if (!expected) return false;
  return crypto.timingSafeEqual(sha256(expected), providedHash);
}

/**
 * Validates the token and resolves which user it belongs to.
 * The user is determined exclusively by the credential, never by client input.
 */
export function resolveExternalUserId(provided: string): number | null {
  const providedHash = sha256(provided);
  const mainMatch = keyMatches(process.env.INTEGRATION_API_KEY?.trim(), providedHash);
  const giovanaMatch = keyMatches(
    process.env.GIOVANA_EXTERNAL_API_KEY?.trim(),
    providedHash
  );

  // If both keys were configured identically, the main profile wins.
  if (mainMatch) return parseUserId(process.env.INTEGRATION_USER_ID, 1);
  if (giovanaMatch) return parseUserId(process.env.GIOVANA_INTEGRATION_USER_ID, 3);
  return matchExtraCredential(
    parseExtraCredentials(process.env.EXTERNAL_EXTRA_KEYS),
    provided
  );
}

export function requireExternalApiKey(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim();

  if (!provided) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const userId = resolveExternalUserId(provided);
  if (userId === null) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  req.externalUserId = userId;
  next();
}
