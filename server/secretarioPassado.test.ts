import express from "express";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  getEventsByDateRange: vi.fn(async (..._a: any[]) => [] as any[]),
  getWorkplaces: vi.fn(async (..._a: any[]) => [] as any[]),
  createEvent: vi.fn(async (data: any) => ({ id: 100, createdAt: new Date(), ...data })),
  getEventById: vi.fn(async (..._a: any[]) => null as any),
  updateEvent: vi.fn(async (id: number, _userId: number, data: any) => ({ ...baseEvent(id), ...data })),
  deleteEvent: vi.fn(async (..._a: any[]) => [{ id: 1 }] as any[]),
  deleteEventSeries: vi.fn(async (..._a: any[]) => [{ id: 1 }] as any[]),
}));

function baseEvent(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    userId: 1,
    date: "2026-01-12",
    type: "Plantão ZN",
    startTime: "07:00",
    endTime: "13:00",
    isShift: true,
    isCancelled: false,
    isPassed: false,
    passedReason: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...extra,
  };
}

vi.mock("./db", () => dbMock);

import secretarioRouter from "./routes/secretario";

describe("secretario API - passado / motivo_passado", () => {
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
    process.env.MUSE_EXTRA_TOKENS = "3:giovana-token";
    delete process.env.SECRETARIO_API_TOKEN;
  });

  const call = (method: string, path: string, token: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  const novoItem = {
    tipo: "plantao",
    titulo: "Plantão ZN",
    inicio: "2026-01-12T07:00:00-03:00",
    fim: "2026-01-12T13:00:00-03:00",
  };

  it("GET expõe passado e motivo_passado (com padrões)", async () => {
    dbMock.getEventsByDateRange.mockResolvedValue([
      baseEvent(1, { isPassed: true, passedReason: "Repassado para Dr. X" }),
      baseEvent(2, { date: "2026-01-13" }),
    ]);

    const res = await call("GET", "/agenda?inicio=2026-01-01&fim=2026-01-31&incluir_cancelados=true", "main-token");
    expect(res.status).toBe(200);
    const { itens } = await res.json();
    expect(itens[0]).toMatchObject({ id: "1", passado: true, motivo_passado: "Repassado para Dr. X" });
    expect(itens[1]).toMatchObject({ id: "2", passado: false, motivo_passado: null });
  });

  it("POST grava isPassed/passedReason e devolve na resposta 201", async () => {
    const res = await call("POST", "/agenda", "main-token", {
      ...novoItem,
      passado: true,
      motivo_passado: "  Troca com colega  ",
    });
    expect(res.status).toBe(201);
    expect(dbMock.createEvent.mock.calls[0][0]).toMatchObject({
      isPassed: true,
      passedReason: "Troca com colega",
    });
    expect(await res.json()).toMatchObject({ passado: true, motivo_passado: "Troca com colega" });
  });

  it("POST usa padrões (false/null), limita motivo a 500 chars e mantém status independente", async () => {
    const res = await call("POST", "/agenda", "main-token", { ...novoItem, status: "pendente" });
    expect(res.status).toBe(201);
    expect(dbMock.createEvent.mock.calls[0][0]).toMatchObject({
      isPassed: false,
      passedReason: null,
      isCancelled: false,
    });
    expect(await res.json()).toMatchObject({ passado: false, motivo_passado: null });

    const longo = await call("POST", "/agenda", "main-token", {
      ...novoItem,
      motivo_passado: "a".repeat(800),
    });
    expect(longo.status).toBe(201);
    expect(dbMock.createEvent.mock.calls[1][0].passedReason).toHaveLength(500);
  });

  it("POST/PATCH retornam 400 para tipos inválidos e campos desconhecidos", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5));
    const invalidos: unknown[] = [
      { passado: "true" },
      { passado: 1 },
      { passado: null },
      { motivo_passado: 123 },
      { motivo_passado: false },
      { campo_estranho: 1 },
    ];
    for (const extra of invalidos) {
      const post = await call("POST", "/agenda", "main-token", { ...novoItem, ...(extra as object) });
      expect(post.status).toBe(400);
      expect(typeof (await post.json()).erro).toBe("string");
      const patch = await call("PATCH", "/agenda/5", "main-token", extra);
      expect(patch.status).toBe(400);
    }
    expect(dbMock.createEvent).not.toHaveBeenCalled();
    expect(dbMock.updateEvent).not.toHaveBeenCalled();
  });

  it("PATCH (ocorrencia) marca como passado com motivo e devolve item completo", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5));
    const res = await call("PATCH", "/agenda/5", "main-token", {
      passado: true,
      motivo_passado: "Repassado",
    });
    expect(res.status).toBe(200);
    expect(dbMock.updateEvent).toHaveBeenCalledWith(5, 1, { isPassed: true, passedReason: "Repassado" });
    expect(await res.json()).toMatchObject({ id: "5", passado: true, motivo_passado: "Repassado" });
  });

  it("PATCH passado=false sem motivo limpa passedReason; com motivo explícito mantém", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5, { isPassed: true, passedReason: "Repassado" }));

    const limpa = await call("PATCH", "/agenda/5", "main-token", { passado: false });
    expect(limpa.status).toBe(200);
    expect(dbMock.updateEvent).toHaveBeenLastCalledWith(5, 1, { isPassed: false, passedReason: null });
    expect(await limpa.json()).toMatchObject({ passado: false, motivo_passado: null });

    await call("PATCH", "/agenda/5", "main-token", { passado: false, motivo_passado: "Histórico" });
    expect(dbMock.updateEvent).toHaveBeenLastCalledWith(5, 1, { isPassed: false, passedReason: "Histórico" });
  });

  it("PATCH status continua funcionando como antes, independente de passado", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5));

    await call("PATCH", "/agenda/5", "main-token", { status: "cancelado" });
    expect(dbMock.updateEvent).toHaveBeenLastCalledWith(5, 1, { isCancelled: true });

    await call("PATCH", "/agenda/5", "main-token", { status: "confirmado" });
    expect(dbMock.updateEvent).toHaveBeenLastCalledWith(5, 1, { isCancelled: false, isPassed: false });

    await call("PATCH", "/agenda/5", "main-token", { status: "confirmado", passado: true });
    expect(dbMock.updateEvent).toHaveBeenLastCalledWith(5, 1, { isCancelled: false, isPassed: true });
  });

  it("PATCH escopo=serie propaga passado/motivo para toda a série do usuário", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5));
    dbMock.getEventsByDateRange.mockResolvedValue([
      baseEvent(5),
      baseEvent(6, { date: "2026-01-19" }),
      baseEvent(7, { date: "2026-01-20" }), // outro dia da semana: fora da série
      baseEvent(8, { date: "2026-01-26", type: "Outro" }), // outro tipo: fora da série
    ]);

    const res = await call("PATCH", "/agenda/5?escopo=serie", "main-token", {
      passado: true,
      motivo_passado: "Série repassada",
    });
    expect(res.status).toBe(200);
    expect(dbMock.updateEvent.mock.calls.map((c) => c[0])).toEqual([5, 6]);
    for (const call of dbMock.updateEvent.mock.calls) {
      expect(call[1]).toBe(1);
      expect(call[2]).toEqual({ isPassed: true, passedReason: "Série repassada" });
    }
    expect(await res.json()).toMatchObject({ id: "5", passado: true, motivo_passado: "Série repassada" });
  });

  it("isola por usuário: outro token não vê nem altera itens alheios", async () => {
    dbMock.getEventById.mockResolvedValue(baseEvent(5, { userId: 1 }));

    const patch = await call("PATCH", "/agenda/5", "giovana-token", { passado: true });
    expect(patch.status).toBe(404);
    const serie = await call("PATCH", "/agenda/5?escopo=serie", "giovana-token", { passado: true });
    expect(serie.status).toBe(404);
    expect(dbMock.updateEvent).not.toHaveBeenCalled();

    await call("GET", "/agenda?inicio=2026-01-01&fim=2026-01-31", "giovana-token");
    expect(dbMock.getEventsByDateRange).toHaveBeenLastCalledWith(3, "2026-01-01", "2026-01-31");

    await call("POST", "/agenda", "giovana-token", { ...novoItem, passado: true });
    expect(dbMock.createEvent.mock.calls[0][0]).toMatchObject({ userId: 3, isPassed: true });
  });
});
