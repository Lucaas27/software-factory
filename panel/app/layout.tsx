import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { SESSION_COOKIE, unseal } from "@/lib/session";

export const metadata: Metadata = { title: "Software factory", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const secret = process.env.SESSION_SECRET;
  const session = secret ? await unseal((await cookies()).get(SESSION_COOKIE)?.value, secret) : null;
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
