export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
};

export function validateSecurityEnv(): void {
  if (process.env.NODE_ENV !== "production") return;

  const dbUrl = process.env.DATABASE_URL ?? "";
  if (!dbUrl.startsWith("postgres://") && !dbUrl.startsWith("postgresql://")) {
    throw new Error(
      "[Security] DATABASE_URL is required in production and must start with postgres:// or postgresql://"
    );
  }

  const secret = process.env.JWT_SECRET ?? "";
  if (secret.length < 32) {
    throw new Error("[Security] JWT_SECRET is required in production and must have at least 32 characters");
  }
}
