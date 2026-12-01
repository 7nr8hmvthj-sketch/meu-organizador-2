import { describe, it, expect } from "vitest";
import crypto from "crypto";
import { signCookie, verifyCookie } from "./routers";

const SECRET = process.env.JWT_SECRET || "test-only-hmac-secret-do-not-use-in-production";

function forgeCookie(data: any) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64");
  const signature = crypto.createHmac("sha256", SECRET).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

describe("HMAC Cookie Expiration", () => {
  it("should set a ~30 day exp when signing", () => {
    const verified = verifyCookie(signCookie({ username: "USER" }));
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    expect(verified.exp).toBeGreaterThan(Date.now() + thirtyDays - 5000);
    expect(verified.exp).toBeLessThanOrEqual(Date.now() + thirtyDays);
  });

  it("should reject a validly signed token without exp", () => {
    expect(verifyCookie(forgeCookie({ username: "USER", role: "admin", userId: 1 }))).toBeNull();
  });

  it("should reject a validly signed expired token", () => {
    expect(
      verifyCookie(forgeCookie({ username: "USER", role: "admin", userId: 1, exp: Date.now() - 1000 }))
    ).toBeNull();
  });

  it("should accept a validly signed non-expired token", () => {
    expect(
      verifyCookie(forgeCookie({ username: "USER", role: "admin", userId: 1, exp: Date.now() + 60_000 }))
    ).not.toBeNull();
  });
});

describe("HMAC Cookie Security", () => {
  it("should sign and verify a valid cookie", () => {
    const userData = { username: "USER", role: "admin", userId: 1 };
    const signed = signCookie(userData);

    expect(signed).toContain(".");
    const verified = verifyCookie(signed);
    expect(verified).toMatchObject(userData);
  });

  it("should reject a tampered cookie payload", () => {
    const userData = { username: "USER", role: "admin", userId: 1 };
    const signed = signCookie(userData);
    const [payload, signature] = signed.split(".");

    // Tamper with payload
    const tamperedPayload = Buffer.from("hacked").toString("base64");
    const tamperedCookie = `${tamperedPayload}.${signature}`;

    const verified = verifyCookie(tamperedCookie);
    expect(verified).toBeNull();
  });

  it("should reject a tampered signature", () => {
    const userData = { username: "USER", role: "admin", userId: 1 };
    const signed = signCookie(userData);
    const [payload] = signed.split(".");

    // Tamper with signature
    const tamperedCookie = `${payload}.fakesignature123456789`;

    const verified = verifyCookie(tamperedCookie);
    expect(verified).toBeNull();
  });

  it("should reject a cookie with missing signature", () => {
    const payload = Buffer.from(
      JSON.stringify({ username: "USER", role: "admin", userId: 1 })
    ).toString("base64");

    const verified = verifyCookie(payload);
    expect(verified).toBeNull();
  });

  it("should reject a cookie with invalid base64", () => {
    const verified = verifyCookie("!!!invalid!!!.fakesig");
    expect(verified).toBeNull();
  });

  it("should handle URL-encoded cookies", () => {
    const userData = { username: "USER", role: "admin", userId: 1 };
    const signed = signCookie(userData);
    const encoded = encodeURIComponent(signed);

    const verified = verifyCookie(encoded);
    expect(verified).toMatchObject(userData);
  });

  it("should not allow role escalation via cookie tampering", () => {
    const userData = { username: "JESSICA", role: "trainer", userId: 150023 };
    const signed = signCookie(userData);

    // Attacker tries to change role to admin
    const [payload] = signed.split(".");
    const hackedData = {
      username: "JESSICA",
      role: "admin",
      userId: 150023,
    };
    const hackedPayload = Buffer.from(JSON.stringify(hackedData)).toString(
      "base64"
    );
    const hackedCookie = `${hackedPayload}.fakesignature`;

    const verified = verifyCookie(hackedCookie);
    expect(verified).toBeNull(); // Should be rejected
  });

  it("should not allow userId escalation via cookie tampering", () => {
    const userData = { username: "JESSICA", role: "trainer", userId: 150023 };
    const signed = signCookie(userData);

    // Attacker tries to change userId to 1 (admin)
    const hackedData = { username: "JESSICA", role: "trainer", userId: 1 };
    const hackedPayload = Buffer.from(JSON.stringify(hackedData)).toString(
      "base64"
    );
    const hackedCookie = `${hackedPayload}.fakesignature`;

    const verified = verifyCookie(hackedCookie);
    expect(verified).toBeNull(); // Should be rejected
  });
});
