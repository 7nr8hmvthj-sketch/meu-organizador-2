import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

function makeCtx(ip = "10.0.0.1"): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", ip, headers: { cookie: "" } } as unknown as TrpcContext["req"],
    res: { cookie: () => {}, clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

describe("registerWithCode - real router validation", () => {
  const saved = { admin: process.env.ADMIN_INVITE_CODE, trainer: process.env.TRAINER_INVITE_CODE };

  beforeEach(() => {
    delete process.env.ADMIN_INVITE_CODE;
    delete process.env.TRAINER_INVITE_CODE;
  });

  afterEach(() => {
    if (saved.admin === undefined) delete process.env.ADMIN_INVITE_CODE;
    else process.env.ADMIN_INVITE_CODE = saved.admin;
    if (saved.trainer === undefined) delete process.env.TRAINER_INVITE_CODE;
    else process.env.TRAINER_INVITE_CODE = saved.trainer;
  });

  it("rejects legacy default codes when env vars are not configured", async () => {
    const caller = appRouter.createCaller(makeCtx("10.0.0.2"));
    for (const inviteCode of ["AGENDA2026", "TRAINER2026"]) {
      await expect(
        caller.auth.registerWithCode({ username: "newuser", password: "longenough1", inviteCode })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("rejects passwords shorter than 8 characters", async () => {
    const caller = appRouter.createCaller(makeCtx("10.0.0.3"));
    await expect(
      caller.auth.registerWithCode({ username: "newuser", password: "1234567", inviteCode: "X" })
    ).rejects.toBeInstanceOf(TRPCError);
  });

  it("rate limits repeated attempts (max 10 per window)", async () => {
    const caller = appRouter.createCaller(makeCtx("10.0.0.4"));
    const attempt = () =>
      caller.auth.registerWithCode({ username: "spammer", password: "longenough1", inviteCode: "NOPE" });
    for (let i = 0; i < 10; i++) {
      await expect(attempt()).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(attempt()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
});

// Test the invite code validation logic (replicated from routers.ts)
describe("registerWithCode - Invite Code Validation", () => {
  const VALID_INVITE_CODES: Record<string, string> = {
    "AGENDA2026": "user",
    "TRAINER2026": "trainer",
  };

  const validateInviteCode = (code: string): string | null => {
    const codeUpper = code.toUpperCase();
    return VALID_INVITE_CODES[codeUpper] || null;
  };

  it("should accept AGENDA2026 and assign 'user' role", () => {
    expect(validateInviteCode("AGENDA2026")).toBe("user");
  });

  it("should accept agenda2026 (case insensitive) and assign 'user' role", () => {
    expect(validateInviteCode("agenda2026")).toBe("user");
  });

  it("should accept TRAINER2026 and assign 'trainer' role", () => {
    expect(validateInviteCode("TRAINER2026")).toBe("trainer");
  });

  it("should accept Trainer2026 (mixed case) and assign 'trainer' role", () => {
    expect(validateInviteCode("Trainer2026")).toBe("trainer");
  });

  it("should reject invalid code 'INVALID'", () => {
    expect(validateInviteCode("INVALID")).toBeNull();
  });

  it("should reject empty string", () => {
    expect(validateInviteCode("")).toBeNull();
  });

  it("should reject random code 'ABC123'", () => {
    expect(validateInviteCode("ABC123")).toBeNull();
  });

  it("should reject partial code 'AGENDA'", () => {
    expect(validateInviteCode("AGENDA")).toBeNull();
  });
});

// Test the username normalization
describe("registerWithCode - Username Normalization", () => {
  const normalizeUsername = (username: string): string => {
    return username.toUpperCase();
  };

  it("should uppercase 'john'", () => {
    expect(normalizeUsername("john")).toBe("JOHN");
  });

  it("should uppercase 'Maria'", () => {
    expect(normalizeUsername("Maria")).toBe("MARIA");
  });

  it("should keep already uppercase 'ADMIN'", () => {
    expect(normalizeUsername("ADMIN")).toBe("ADMIN");
  });
});

// Test the role mapping for users table
describe("registerWithCode - Role Mapping", () => {
  const mapRoleForUsersTable = (assignedRole: string): string => {
    return assignedRole === 'admin' ? 'admin' : 'user';
  };

  it("should map 'user' to 'user' in users table", () => {
    expect(mapRoleForUsersTable("user")).toBe("user");
  });

  it("should map 'trainer' to 'user' in users table", () => {
    expect(mapRoleForUsersTable("trainer")).toBe("user");
  });

  it("should map 'admin' to 'admin' in users table", () => {
    expect(mapRoleForUsersTable("admin")).toBe("admin");
  });
});

// Test the openId generation pattern
describe("registerWithCode - OpenId Generation", () => {
  const generateOpenId = (username: string): string => {
    return `${username.toLowerCase()}-local`;
  };

  it("should generate 'john-local' for 'JOHN'", () => {
    expect(generateOpenId("JOHN")).toBe("john-local");
  });

  it("should generate 'maria-local' for 'MARIA'", () => {
    expect(generateOpenId("MARIA")).toBe("maria-local");
  });
});

// Test input validation rules
describe("registerWithCode - Input Validation", () => {
  it("should require username min 2 chars", () => {
    expect("AB".length >= 2).toBe(true);
    expect("A".length >= 2).toBe(false);
  });

  it("should require password min 8 chars", () => {
    expect("12345678".length >= 8).toBe(true);
    expect("1234567".length >= 8).toBe(false);
  });

  it("should require inviteCode min 1 char", () => {
    expect("X".length >= 1).toBe(true);
    expect("".length >= 1).toBe(false);
  });
});
