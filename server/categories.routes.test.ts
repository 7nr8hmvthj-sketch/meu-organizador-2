import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  listUserCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));

import * as db from "./db";
import { appRouter, signCookie } from "./routers";
import type { TrpcContext } from "./_core/context";

function caller(user?: { username: string; role: string; userId: number }) {
  const cookie = user ? `simple_auth=${encodeURIComponent(signCookie(user))}` : "";
  return appRouter.createCaller({
    user: null, req: { headers: { cookie } }, res: {},
  } as unknown as TrpcContext);
}

const user = { username: "user", role: "user", userId: 7 };
const admin = { ...user, role: "admin" };

beforeEach(() => vi.resetAllMocks());

describe("category routes", () => {
  it("requires authentication and scopes list to the signed-in user", async () => {
    await expect(caller().categories.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    vi.mocked(db.listUserCategories).mockResolvedValue([]);
    await caller(user).categories.list();
    expect(db.listUserCategories).toHaveBeenCalledWith(7);
  });

  it("validates and trims names on both new and legacy routes", async () => {
    await expect(caller(user).categories.createUserCategory({ name: "   " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller(admin).categories.create({ name: "x".repeat(101), color: "red" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    vi.mocked(db.createCategory).mockResolvedValue({ id: 3, name: "Teste" } as any);
    await caller(user).categories.createUserCategory({ name: " Teste " });
    expect(db.createCategory).toHaveBeenCalledWith(expect.objectContaining({ name: "Teste", userId: 7 }));
    await caller(user).categories.addCustom({ name: " Teste " });
    expect(db.createCategory).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Teste", userId: 7 }), true);
  });

  it("uses the caller's ownership for mutations and reports missing records", async () => {
    vi.mocked(db.updateCategory).mockResolvedValue(null);
    vi.mocked(db.deleteCategory).mockResolvedValue(false);
    await expect(caller(user).categories.updateUserCategory({ id: 4, name: " Outro " })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(db.updateCategory).toHaveBeenCalledWith(4, 7, { name: "Outro" });
    await expect(caller(user).categories.deleteUserCategory({ id: 4 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(db.deleteCategory).toHaveBeenCalledWith(4, 7);
    await expect(caller(admin).categories.delete({ id: 4 })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("passes an optional sort order when updating a type", async () => {
    vi.mocked(db.updateCategory).mockResolvedValue({ id: 4, name: "Tipo", sortOrder: 2 } as any);
    await caller(user).categories.updateUserCategory({ id: 4, name: "Tipo", sortOrder: 2 });
    expect(db.updateCategory).toHaveBeenCalledWith(4, 7, { name: "Tipo", sortOrder: 2 });
  });
});
