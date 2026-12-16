import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  getManagedUserIds: vi.fn().mockResolvedValue([]),
  getWorkplaces: vi.fn().mockResolvedValue([{ id: 1 }]),
  getEventsByDateRange: vi.fn().mockResolvedValue([]),
  createManyEvents: vi.fn().mockImplementation(async events => events),
}));

import * as db from "./db";
import { appRouter, signCookie } from "./routers";
import type { TrpcContext } from "./_core/context";

function caller(role: string) {
  const cookie = `simple_auth=${encodeURIComponent(signCookie({ username: "test", role, userId: 31 }))}`;
  return appRouter.createCaller({ user: null, req: { headers: { cookie } }, res: {} } as unknown as TrpcContext);
}
const event = { date: "2026-01-01", type: "Plantão", startTime: "07:00", isShift: true, isPassed: false, isCancelled: false };

beforeEach(() => vi.clearAllMocks());

describe("importação CSV no servidor", () => {
  it("verifica duplicados no banco e no lote, preservando local e status", async () => {
    vi.mocked(db.getEventsByDateRange).mockResolvedValueOnce([{ ...event, type: "PLANTAO" }] as never);
    const newEvent = { ...event, date: "2030-01-01", workplaceId: 1, isPassed: true };
    const result = await caller("admin").events.importCsv([event, newEvent, newEvent]);
    expect(result).toEqual({ imported: 1, duplicates: 2 });
    expect(db.createManyEvents).toHaveBeenCalledWith([expect.objectContaining({ ...newEvent, userId: 31 })]);
  });

  it("impede alteração de estado por usuário comum e acesso por treinador", async () => {
    await expect(caller("user").events.importCsv([{ ...event, isCancelled: true }])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller("trainer").events.importCsv([event])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.createManyEvents).not.toHaveBeenCalled();
  });

  it("rejeita local alheio e falha de persistência", async () => {
    await expect(caller("admin").events.importCsv([{ ...event, workplaceId: 2 }])).rejects.toMatchObject({ code: "BAD_REQUEST" });
    vi.mocked(db.createManyEvents).mockResolvedValueOnce([]);
    await expect(caller("admin").events.importCsv([event])).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
