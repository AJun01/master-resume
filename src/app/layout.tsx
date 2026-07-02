import type { Metadata } from "next";
import Link from "next/link";
import { NavLinks } from "@/components/NavLinks";
import "./globals.css";

export const metadata: Metadata = {
  title: "Resume Tailor",
  description:
    "Conservative AI resume micro-tuning with ATS/HR quality gates and application tracking",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
            <span className="ml-auto font-mono text-[11px] text-muted">
              conservative micro-tuning · baseline-verified
            </span>
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
