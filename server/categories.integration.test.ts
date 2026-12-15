import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import type { TrpcContext } from "./_core/context";

// Requires a dedicated, migrated PostgreSQL test database with TLS enabled.
const databaseUrl = process.env.CATEGORIES_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

integration("categories with PostgreSQL", () => {
  let sql: ReturnType<typeof postgres>;
  let appRouter: typeof import("./routers").appRouter;
  let signCookie: typeof import("./routers").signCookie;
  let userIds: number[];

  function caller(userId: number, role = "user") {
    const cookie = signCookie({ username: `test-${userId}`, role, userId });
    return appRouter.createCaller({
      user: null, req: { headers: { cookie: `simple_auth=${encodeURIComponent(cookie)}` } }, res: {},
    } as unknown as TrpcContext);
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl!;
    sql = postgres(databaseUrl!, { ssl: "require", prepare: false });
    ({ appRouter, signCookie } = await import("./routers"));
  });

  beforeEach(async () => {
    const rows = await sql`INSERT INTO users (openid) VALUES (${randomUUID()}), (${randomUUID()}) RETURNING id`;
    userIds = rows.map(row => Number(row.id));
  });

  afterEach(async () => {
    if (userIds?.length) await sql`DELETE FROM users WHERE id IN ${sql(userIds)}`;
  });

  afterAll(async () => {
    if (sql) await sql.end();
  });

  it("serializes concurrent seed and preserves the five defaults in order", async () => {
    const api = caller(userIds[0]);
    const lists = await Promise.all(Array.from({ length: 10 }, () => api.categories.list()));
    for (const list of lists) {
      expect(list.map(c => c.name)).toEqual(["Porta", "Observação", "Enfermaria", "Sala de Emergência", "Home Care"]);
    }
    expect(await sql`SELECT id FROM categories WHERE userid = ${userIds[0]}`).toHaveLength(5);
  });

  it("recreates missing defaults after the last default is deleted, without duplicating existing names", async () => {
    const id = userIds[0];
    for (const name of ["PORTA", "Observação", "Enfermaria", "Sala de Emergência", "Home Care"]) {
      await sql`INSERT INTO categories (userid, name, color, isdefault) VALUES (${id}, ${name}, 'gray', false)`;
    }
    const api = caller(id);
    const first = await api.categories.list();
    expect(first).toHaveLength(5);
    expect(first.filter(c => c.isDefault)).toHaveLength(5);
    await api.categories.deleteUserCategory({ id: first.find(c => c.isDefault)!.id });
    const second = await api.categories.list();
    expect(second.map(c => c.name)).toEqual(["Porta", "Observação", "Enfermaria", "Sala de Emergência", "Home Care"]);
    expect(second.filter(c => c.isDefault)).toHaveLength(1);
  });

  it("does not restore a deleted default while another default remains", async () => {
    const api = caller(userIds[0]);
    const first = await api.categories.list();
    await api.categories.deleteUserCategory({ id: first[0].id });
    expect((await api.categories.list()).map(c => c.name)).toEqual([
      "Observação", "Enfermaria", "Sala de Emergência", "Home Care",
    ]);
  });

  it("shares the lock across old and new mutations and seed", async () => {
    const api = caller(userIds[0], "admin");
    const results = await Promise.allSettled([
      api.categories.list(),
      api.categories.createUserCategory({ name: "PORTA" }),
      api.categories.create({ name: " porta ", color: "red" }),
      api.categories.addCustom({ name: "  Porta  " }),
    ]);
    expect(results[0].status).toBe("fulfilled");
    const rows = await sql`SELECT name FROM categories WHERE userid = ${userIds[0]}`;
    expect(rows.filter(row => row.name.trim().toLowerCase() === "porta")).toHaveLength(1);

    const a = await api.categories.createUserCategory({ name: "A" });
    const b = await api.categories.createUserCategory({ name: "B" });
    const updates = await Promise.allSettled([
      api.categories.updateUserCategory({ id: a.id, name: "Mesmo" }),
      api.categories.update({ id: b.id, name: " mesmo " }),
      api.categories.createUserCategory({ name: "MESMO" }),
    ]);
    expect(updates.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await sql`SELECT name FROM categories WHERE userid = ${userIds[0]}`).filter(row => row.name.toLowerCase() === "mesmo")).toHaveLength(1);
  });

  it("isolates users, appends trimmed names and leaves historical events unchanged", async () => {
    const [id, otherId] = userIds;
    const api = caller(id);
    await api.categories.list();
    const created = await api.categories.createUserCategory({ name: "  Visita  " });
    expect(created.name).toBe("Visita");
    expect((await api.categories.list()).at(-1)?.id).toBe(created.id);
    await expect(api.categories.createUserCategory({ name: "visita" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await caller(otherId).categories.createUserCategory({ name: "VISITA" })).name).toBe("VISITA");
    await expect(caller(otherId).categories.updateUserCategory({ id: created.id, name: "Outro" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller(otherId).categories.deleteUserCategory({ id: created.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await sql`INSERT INTO events (userid, date, type) VALUES (${id}, '2026-01-01', 'Visita')`;
    await api.categories.updateUserCategory({ id: created.id, name: "Nova" });
    await api.categories.deleteUserCategory({ id: created.id });
    const events = await sql`SELECT type FROM events WHERE userid = ${id}`;
    expect(events.map(event => event.type)).toEqual(["Visita"]);
  });
});
