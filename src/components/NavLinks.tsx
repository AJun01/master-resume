"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const navItems = [
  { href: "/", label: "Board" },
  { href: "/leads", label: "Leads" },
  { href: "/tailor", label: "Tailor" },
  { href: "/sandbox", label: "Sandbox" },
  { href: "/applications", label: "Applications" },
  { href: "/emails", label: "Emails" },
  { href: "/jobs", label: "Jobs" },
  { href: "/billing", label: "Billing" },
  { href: "/account", label: "Account" },
];

export function NavLinks() {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <nav className="flex items-center gap-[2px] text-[13px]">
      {navItems.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`rounded px-[11px] py-1.5 transition-colors ${
            isActive(item.href)
              ? "bg-canvas font-medium text-ink"
              : "text-muted hover:bg-canvas hover:text-ink"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
