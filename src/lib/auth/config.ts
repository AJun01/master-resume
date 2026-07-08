import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";

/**
 * Edge-safe partial Auth.js config — imported by middleware, so it must not
 * pull in drizzle/pg or anything node-only. The node-only callbacks (signIn
 * invite gate, jwt/session user-id plumbing) are layered on in ./index.ts.
 */
export const authConfig = {
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  ],
  session: { strategy: "jwt" },
  pages: { signIn: "/signin" },
  callbacks: {
    /** Middleware gate: any valid session token passes; else redirect to /signin. */
    authorized({ auth }) {
      return Boolean(auth?.user);
    },
  },
} satisfies NextAuthConfig;
