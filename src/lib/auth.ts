import { createNeonAuth } from "@neondatabase/auth/next/server";

const isSitesHost = process.env.FACTORY_HOST === "sites";

if (!process.env.NEON_AUTH_SECRET && !isSitesHost) {
  throw new Error("FATAL: NEON_AUTH_SECRET environment variable is not set.");
}

export const auth = process.env.NEON_AUTH_SECRET
  ? createNeonAuth({
      baseUrl: process.env.NEXT_PUBLIC_NEON_AUTH_URL || "",
      cookies: {
        secret: process.env.NEON_AUTH_SECRET,
      },
    })
  : (null as unknown as ReturnType<typeof createNeonAuth>);
