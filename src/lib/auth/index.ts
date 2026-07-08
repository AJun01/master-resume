import NextAuth from "next-auth";
import { cookies } from "next/headers";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { invites, users } from "@/lib/db/schema";
import { newId } from "@/lib/util/id";
import { authConfig } from "./config";

/**
 * Full (node-only) Auth.js init: spreads the edge-safe config and adds the
 * callbacks that need the database.
 *
 * No adapter — sessions are JWTs; the `users` table is OUR table, upserted by
 * the signIn callback. New users must present a valid invite code, delivered
 * from the /signin form via the "invite_code" cookie (set by the server
 * action before the OAuth redirect, read back here on the OAuth callback).
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,

    async signIn({ user, account }) {
      if (account?.provider !== "google") return false;
      const email = user.email?.toLowerCase().trim();
      if (!email) return "/signin?error=noemail";

      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (existing.length > 0) return true;

      // New user → invite gate. The /signin server action put the code in a
      // cookie so it survives the round-trip through Google.
      const code = (await cookies()).get("invite_code")?.value?.trim();
      if (!code) return "/signin?error=invite";

      // Validate + decrement atomically: only rows with uses left and not
      // expired match, so a spent/expired code updates nothing.
      const redeemed = await db
        .update(invites)
        .set({ usesLeft: sql`${invites.usesLeft} - 1` })
        .where(
          and(
            eq(invites.code, code),
            gt(invites.usesLeft, 0),
            or(isNull(invites.expiresAt), gt(invites.expiresAt, new Date())),
          ),
        )
        .returning({ code: invites.code });
      if (redeemed.length === 0) return "/signin?error=invite";

      await db
        .insert(users)
        .values({ id: newId("user"), email, name: user.name ?? null })
        .onConflictDoNothing({ target: users.email });
      return true;
    },

    /** On sign-in, attach OUR users.id (not Google's sub) to the token. */
    async jwt({ token, user }) {
      if (user?.email) {
        const rows = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, user.email.toLowerCase().trim()))
          .limit(1);
        if (rows[0]) token.uid = rows[0].id;
      }
      return token;
    },

    async session({ session, token }) {
      if (typeof token.uid === "string") {
        session.user.id = token.uid;
      }
      return session;
    },
  },
});
