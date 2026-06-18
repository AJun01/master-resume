import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Resume Tailor",
  description:
    "Conservative AI resume micro-tuning with ATS/HR quality gates and application tracking",
};

const navItems = [
  { href: "/", label: "Board" },
  { href: "/tailor", label: "Tailor" },
  { href: "/applications", label: "Applications" },
  { href: "/emails", label: "Emails" },
];

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <div className="min-h-screen">
          <header className="sticky top-0 z-20 flex items-center gap-6 border-b border-line bg-surface px-6 py-3">
            <Link href="/" className="text-base font-semibold tracking-wide">
              Resume Tailor
            </Link>
            <nav className="flex items-center gap-1 text-sm">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded px-3 py-1.5 text-muted transition-colors hover:bg-canvas hover:text-ink"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <span className="ml-auto text-xs text-muted">
              Conservative micro-tuning · baseline-verified
            </span>
          </header>
          <main>{children}</main>
        </div>
      </body>
    </html>
  );
}
