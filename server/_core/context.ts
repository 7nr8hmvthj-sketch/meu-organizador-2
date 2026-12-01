import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { HttpError } from "@shared/_core/errors";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (err) {
    // Authentication is optional for public procedures. Ausência de cookie/sessão
    // (HttpError 401/403) é esperada; qualquer outro erro é falha real de infraestrutura.
    const isExpectedAuthMiss =
      err instanceof HttpError && (err.statusCode === 401 || err.statusCode === 403);
    if (!isExpectedAuthMiss) {
      console.error("[Auth Context]", err);
    }
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
