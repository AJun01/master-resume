import type { Metadata } from "next";
import Link from "next/link";
import { NavLinks } from "@/components/NavLinks";
import { auth, signOut } from "@/lib/auth";
import { authEnabled } from "@/lib/auth/enabled";
import "./globals.css";

export const metadata: Metadata = {
  title: "Resume Tailor",
  description:
    "Conservative AI resume micro-tuning with ATS/HR quality gates and application tracking",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = authEnabled() ? await auth() : null;
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen">
          <header className="sticky top-0 z-20 flex h-[46px] items-center gap-[22px] border-b border-line bg-surface px-5">
            <Link href="/" className="flex items-center gap-2">
              <span className="h-[7px] w-[7px] animate-mblink rounded-full bg-accent" />
              <span className="font-mono text-xs font-semibold uppercase tracking-[.14em]">
                Resume·Tailor
              </span>
            </Link>
            <NavLinks />
            {session?.user?.email ? (
              <span className="ml-auto flex items-center gap-3 font-mono text-[11px] text-muted">
                <span>{session.user.email}</span>
                <form
                  action={async () => {
                    "use server";
                    await signOut({ redirectTo: "/signin" });
                  }}
                >
                  <button
                    type="submit"
                    className="rounded border border-line px-2 py-0.5 hover:bg-canvas"
                  >
                    sign out
                  </button>
                </form>
              </span>
            ) : (
              <span className="ml-auto font-mono text-[11px] text-muted">
                conservative micro-tuning · baseline-verified
              </span>
            )}
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
