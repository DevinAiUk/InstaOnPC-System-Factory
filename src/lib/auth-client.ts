import { createAuthClient } from "@neondatabase/auth";

const baseUrl =
  typeof window !== "undefined"
    ? `${window.location.origin}/api/auth`
    : process.env.NEXT_PUBLIC_NEON_AUTH_URL || "http://localhost:3000/api/auth";

export const authClient = createAuthClient(baseUrl);
