import Link from "next/link";
import type { Metadata } from "next";
import "./globals.css";
import { currentSession } from "@/lib/auth";

export const metadata: Metadata = { title: "Software factory", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await currentSession().catch(() => null);
  return (
    <html lang="en">
      <body>
        {session && (
          <header className="top">
            <Link className="brand" href="/">Software factory</Link>
            <nav>
              <Link href="/">Jobs</Link>
              <Link href="/inbox">Inbox</Link>
              <Link href="/new">New job</Link>
              <Link href="/repositories">Repositories</Link>
              <Link href="/settings">Settings</Link>
              <Link href="/machines">Machines</Link>
            </nav>
            {session.avatar && <img className="avatar" src={session.avatar} alt="" />}
            <form action="/api/auth/logout" method="post">
              <button>Sign out</button>
            </form>
          </header>
        )}
        {children}
      </body>
    </html>
  );
}
