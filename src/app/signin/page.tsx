import { cookies } from "next/headers";
import { signIn } from "@/lib/auth";

/**
 * Sign-in page (auth-enabled deployments; middleware never routes here when
 * auth is disabled). The invite code must survive the round-trip through
 * Google, so the server action drops it into the "invite_code" cookie before
 * triggering the OAuth redirect — the Auth.js signIn callback reads it back
 * on /api/auth/callback/google for first-time registrations.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  async function continueWithGoogle(formData: FormData) {
    "use server";
    const code = String(formData.get("invite_code") ?? "").trim();
    const store = await cookies();
    if (code) {
      store.set("invite_code", code, {
        path: "/",
        maxAge: 60 * 10,
        sameSite: "lax",
      });
    } else {
      store.delete("invite_code");
    }
    await signIn("google");
  }

  return (
    <div className="flex min-h-[calc(100vh-46px)] items-center justify-center bg-canvas px-6">
      <div className="w-full max-w-sm rounded-md border border-line bg-surface p-8">
        <div className="flex items-center gap-2">
          <span className="h-[7px] w-[7px] animate-mblink rounded-full bg-accent" />
          <span className="font-mono text-xs font-semibold uppercase tracking-[.14em]">
            Resume·Tailor
          </span>
        </div>
        <p className="mt-3 text-sm text-muted">
          Sign in with Google to continue. First time here? You&apos;ll need an
          invite code.
        </p>

        {error && (
          <div className="mt-4 rounded border-l-2 border-danger bg-danger/5 px-3 py-2 text-sm text-danger">
            {error === "invite"
              ? "Invalid or used invite code."
              : "Sign-in failed. Please try again."}
          </div>
        )}

        <form action={continueWithGoogle} className="mt-6 space-y-4">
          <label className="block">
            <span className="mb-1 block text-xs text-muted">
              Invite code (first sign-in only)
            </span>
            <input
              name="invite_code"
              placeholder="inv_…"
              autoComplete="off"
              className="w-full rounded border border-line bg-canvas px-3 py-2 font-mono text-sm focus:border-accent focus:outline-none"
            />
          </label>
          <button
            type="submit"
            className="w-full rounded bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent-hover"
          >
            Continue with Google
          </button>
        </form>
      </div>
    </div>
  );
}
