import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";

export function requireExternalApiKey(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const expected = process.env.INTEGRATION_API_KEY?.trim();
  if (!expected) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim();

  if (!provided) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  next();
}
