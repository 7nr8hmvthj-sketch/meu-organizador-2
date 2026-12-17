import express from "express";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  getEventsByDateRange: vi.fn(async () => []),
  getWorkplaces: vi.fn(async () => []),
  getUnlinkedRates: vi.fn(async () => []),
  getWorkplaceAdjustments: vi.fn(async () => []),
}));

vi.mock("./db", () => dbMock);

import { externalRouter } from "./routes/external";

describe("external API user resolution", () => {
  let server: import("http").Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use("/api/external", externalRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/external`;
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INTEGRATION_API_KEY = "main-key";
    process.env.GIOVANA_EXTERNAL_API_KEY = "giovana-key";
    delete process.env.INTEGRATION_USER_ID;
    delete process.env.GIOVANA_INTEGRATION_USER_ID;
  });

  const get = (path: string, token?: string) =>
    fetch(`${base}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

  it("returns 401 for missing or invalid tokens", async () => {
    expect((await get("/health")).status).toBe(401);
    expect((await get("/health", "wrong")).status).toBe(401);
  });

  it("returns 401 when no keys are configured", async () => {
    delete process.env.INTEGRATION_API_KEY;
    delete process.env.GIOVANA_EXTERNAL_API_KEY;
    expect((await get("/health", "")).status).toBe(401);
    expect((await get("/health", "undefined")).status).toBe(401);
  });

  it("maps the main key to user 1 and Giovana's key to user 3", async () => {
    const q = "/shifts?startDate=2026-01-01&endDate=2026-01-31";
    expect((await get(q, "main-key")).status).toBe(200);
    expect(dbMock.getEventsByDateRange).toHaveBeenLastCalledWith(1, "2026-01-01", "2026-01-31");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(1);

    expect((await get(q, "giovana-key")).status).toBe(200);
    expect(dbMock.getEventsByDateRange).toHaveBeenLastCalledWith(3, "2026-01-01", "2026-01-31");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(3);
  });

  it("uses user 3 on /financial for Giovana and ignores client-sent userId", async () => {
    const res = await fetch(`${base}/financial?year=2026&month=1&userId=1`, {
      headers: { Authorization: "Bearer giovana-key", "x-user-id": "1" },
    });
    expect(res.status).toBe(200);
    expect(dbMock.getUnlinkedRates).toHaveBeenLastCalledWith(3);
    expect(dbMock.getWorkplaceAdjustments).toHaveBeenLastCalledWith(3, 1, 2026);
  });

  it("resolves EXTERNAL_EXTRA_KEYS to their own users and keeps legacy keys working", async () => {
    process.env.EXTERNAL_EXTRA_KEYS = "150034:amanda-key,150030:jor:key,bad,x:y";
    const q = "/shifts?startDate=2026-01-01&endDate=2026-01-31";

    await get(q, "amanda-key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(150034);
    await get(q, "jor:key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(150030);
    await get(q, "main-key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(1);
    await get(q, "giovana-key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(3);

    const res = await fetch(`${base}/financial?year=2026&month=1&userId=1`, {
      headers: { Authorization: "Bearer amanda-key", "x-user-id": "1" },
    });
    expect(res.status).toBe(200);
    expect(dbMock.getUnlinkedRates).toHaveBeenLastCalledWith(150034);

    expect((await get("/health", "y")).status).toBe(401);
    expect((await get("/health", "wrong")).status).toBe(401);
    delete process.env.EXTERNAL_EXTRA_KEYS;
  });

  it("honors configured user id env vars", async () => {
    process.env.INTEGRATION_USER_ID = "7";
    process.env.GIOVANA_INTEGRATION_USER_ID = "9";
    const q = "/shifts?startDate=2026-01-01&endDate=2026-01-31";
    await get(q, "main-key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(7);
    await get(q, "giovana-key");
    expect(dbMock.getWorkplaces).toHaveBeenLastCalledWith(9);
  });
});
