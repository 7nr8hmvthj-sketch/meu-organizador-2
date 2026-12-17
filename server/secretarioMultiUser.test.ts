import express from "express";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  getEventsByDateRange: vi.fn(async (..._a: any[]) => [] as any[]),
  getWorkplaces: vi.fn(async (..._a: any[]) => [] as any[]),
  createEvent: vi.fn(async (data: any) => ({ id: 100 + Math.floor(Math.random() * 1000), ...data })),
  getEventById: vi.fn(async (..._a: any[]) => null as any),
  updateEvent: vi.fn(async (..._a: any[]) => [{ id: 1 }] as any[]),
  deleteEvent: vi.fn(async (..._a: any[]) => [{ id: 1 }] as any[]),
  deleteEventSeries: vi.fn(async (..._a: any[]) => [{ id: 1 }] as any[]),
}));

vi.mock("./db", () => dbMock);

import secretarioRouter from "./routes/secretario";
import { parseExtraCredentials } from "./middleware/extraCredentials";

describe("parseExtraCredentials", () => {
  it("parses entries, splits on first colon and ignores malformed ones", () => {
    expect(
      parseExtraCredentials(
        " 150034 : key:with:colons ,150030:jor,abc:x,0:x,-1:x,5:,:x,nocolon,3.5:x"
      )
    ).toEqual([
      { userId: 150034, secret: "key:with:colons" },
      { userId: 150030, secret: "jor" },
    ]);
    expect(parseExtraCredentials(undefined)).toEqual([]);
    expect(parseExtraCredentials("")).toEqual([]);
  });
});

describe("secretario API multi-user", () => {
  let server: import("http").Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/secretario", secretarioRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/secretario`;
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MUSE_READ_TOKEN = "main-token";
    process.env.MUSE_OWNER_USER_ID = "1";
    process.env.MUSE_EXTRA_TOKENS = "3:giovana-token,150034:amanda:token,150030:jordana-token";
    delete process.env.SECRETARIO_API_TOKEN;
  });

  const call = (method: string, path: string, token?: string, body?: unknown, headers = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  const agenda = "/agenda?inicio=2026-01-01&fim=2026-01-31";

  it("rejects missing and invalid tokens with 401", async () => {
    expect((await call("GET", "/ping")).status).toBe(401);
    expect((await call("GET", "/ping", "wrong")).status).toBe(401);
    expect((await call("GET", "/ping", "amanda")).status).toBe(401);
  });

  it("returns 500 only when no token at all is configured", async () => {
    delete process.env.MUSE_READ_TOKEN;
    delete process.env.MUSE_EXTRA_TOKENS;
    expect((await call("GET", "/ping", "main-token")).status).toBe(500);
  });

  it("works with only extra tokens configured", async () => {
    delete process.env.MUSE_READ_TOKEN;
    expect((await call("GET", "/ping", "giovana-token")).status).toBe(200);
    expect((await call("GET", "/ping", "main-token")).status).toBe(401);
  });

  it("maps each credential to its own user", async () => {
    process.env.MUSE_OWNER_USER_ID = "7";
    const cases: Array<[string, number]> = [
      ["main-token", 7],
      ["giovana-token", 3],
      ["amanda:token", 150034],
      ["jordana-token", 150030],
    ];
    for (const [token, userId] of cases) {
      expect((await call("GET", agenda, token)).status).toBe(200);
      expect(dbMock.getEventsByDateRange).toHaveBeenLastCalledWith(userId, "2026-01-01", "2026-01-31");
    }
  });

  it("isolates Idempotency-Key between users", async () => {
    const body = {
      tipo: "evento",
      titulo: "Reuniao",
      inicio: "2026-01-10T10:00:00-03:00",
      fim: "2026-01-10T11:00:00-03:00",
    };
    const headers = { "Idempotency-Key": "same-key" };
    const a1 = await call("POST", "/agenda", "giovana-token", body, headers);
    const a2 = await call("POST", "/agenda", "giovana-token", body, headers);
    const b1 = await call("POST", "/agenda", "jordana-token", body, headers);
    expect([a1.status, a2.status, b1.status]).toEqual([201, 201, 201]);
    expect(dbMock.createEvent).toHaveBeenCalledTimes(2);
    expect(dbMock.createEvent.mock.calls[0][0].userId).toBe(3);
    expect(dbMock.createEvent.mock.calls[1][0].userId).toBe(150030);
  });

  it("blocks PATCH and DELETE on events owned by another user", async () => {
    dbMock.getEventById.mockResolvedValue({ id: 5, userId: 3, type: "x", date: "2026-01-10" });

    expect((await call("PATCH", "/agenda/5", "jordana-token", { titulo: "hack" })).status).toBe(404);
    expect((await call("DELETE", "/agenda/5", "jordana-token")).status).toBe(404);
    expect(dbMock.updateEvent).not.toHaveBeenCalled();
    expect(dbMock.deleteEvent).not.toHaveBeenCalled();

    expect((await call("DELETE", "/agenda/5", "giovana-token")).status).toBe(200);
    expect(dbMock.deleteEvent).toHaveBeenCalledWith(5, 3);
  });
});
