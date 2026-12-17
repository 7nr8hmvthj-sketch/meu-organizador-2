import crypto from "crypto";

export interface ExtraCredential {
  userId: number;
  secret: string;
}

/**
 * Parses a comma-separated list of `<userId>:<secret>` entries.
 * Splits on the first ":" only (secrets may contain ":"); malformed entries are ignored.
 */
export function parseExtraCredentials(raw: string | undefined): ExtraCredential[] {
  if (!raw) return [];
  const result: ExtraCredential[] = [];
  for (const entry of raw.split(",")) {
    const idx = entry.indexOf(":");
    if (idx === -1) continue;
    const idText = entry.slice(0, idx).trim();
    const secret = entry.slice(idx + 1).trim();
    if (!/^\d+$/.test(idText) || !secret) continue;
    const userId = Number(idText);
    if (!Number.isInteger(userId) || userId <= 0) continue;
    result.push({ userId, secret });
  }
  return result;
}

export function safeEqual(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Returns the userId of the first matching credential, or null. Checks every entry. */
export function matchExtraCredential(
  credentials: ExtraCredential[],
  provided: string
): number | null {
  let matched: number | null = null;
  for (const cred of credentials) {
    if (safeEqual(cred.secret, provided) && matched === null) {
      matched = cred.userId;
    }
  }
  return matched;
}
