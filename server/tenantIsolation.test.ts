import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  getEventById: vi.fn(),
  getManagedUserIds: vi.fn().mockResolvedValue([]),
  deleteEvent: vi.fn(),
  deleteEventSeries: vi.fn(),
  getWorkplaces: vi.fn().mockResolvedValue([]),
  getFinanceItems: vi.fn().mockResolvedValue([]),
  getUnlinkedRates: vi.fn().mockResolvedValue([]),
}));

import * as db from "./db";
import { appRouter, signCookie } from "./routers";
import type { TrpcContext } from "./_core/context";

function callerFor(user: { username: string; role: string; userId: number }) {
  const ctx = {
    user: null,
    req: {
      protocol: "https",
      headers: { cookie: `simple_auth=${encodeURIComponent(signCookie(user))}` },
    },
    res: { cookie: () => {}, clearCookie: () => {} },
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

describe("trainer access to private routes", () => {
  const trainer = { username: "TRAINER", role: "trainer", userId: 5 };

  it("blocks workplaces.list", async () => {
    await expect(callerFor(trainer).workplaces.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks financeItems.getItems", async () => {
    await expect(callerFor(trainer).financeItems.getItems({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks unlinkedRates.list", async () => {
    await expect(callerFor(trainer).unlinkedRates.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.getUnlinkedRates).not.toHaveBeenCalled();
  });

  it("blocks diary.get", async () => {
    await expect(callerFor(trainer).diary.get({ date: "2026-01-01" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("events.delete multi-tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (db.getManagedUserIds as any).mockResolvedValue([]);
  });

  it("does not let an admin delete an event from another tenant", async () => {
    (db.getEventById as any).mockResolvedValue({ id: 10, userId: 2, type: "plantao", startTime: null, date: "2026-01-01", createdBy: "OTHER" });
    const admin = { username: "ADMIN", role: "admin", userId: 1 };

    await expect(callerFor(admin).events.delete({ id: 10, mode: "single" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.deleteEvent).not.toHaveBeenCalled();
    expect(db.deleteEventSeries).not.toHaveBeenCalled();
  });

  it("scopes deletion to the effective user", async () => {
    (db.getEventById as any).mockResolvedValue({ id: 10, userId: 1, type: "plantao", startTime: null, date: "2026-01-01", createdBy: "ADMIN" });
    (db.deleteEvent as any).mockResolvedValue([]);
    const admin = { username: "ADMIN", role: "admin", userId: 1 };

    await callerFor(admin).events.delete({ id: 10, mode: "single" });
    expect(db.deleteEvent).toHaveBeenCalledWith(10, 1);
  });
});
