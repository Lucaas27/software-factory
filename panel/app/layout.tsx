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
            <a className="brand" href="/">Software factory</a>
            <nav>
              <a href="/">Jobs</a>
              <a href="/inbox">Inbox</a>
              <a href="/new">New job</a>
              <a href="/repositories">Repositories</a>
              <a href="/settings">Settings</a>
              <a href="/machines">Machines</a>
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
