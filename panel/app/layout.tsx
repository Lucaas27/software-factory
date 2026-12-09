import type { Metadata } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { ThemeProvider } from "next-themes";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { COLLAPSED_COOKIE, PanelShell } from "@/components/panel/shell";
import { InboxCount } from "@/components/panel/inbox-count";
import { TooltipProvider } from "@/components/ui/tooltip";
import { currentSession } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = { title: "Software Factory", description: "Supervision panel for the software factory", robots: { index: false, follow: false } };

export default async function RootLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  const session = await currentSession().catch(() => null);
  const collapsed = (await cookies()).get(COLLAPSED_COOKIE)?.value === "false";
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <TooltipProvider>
            {session ? (
              <PanelShell
                defaultCollapsed={collapsed}
                user={{ login: session.login, avatar: session.avatar }}
                inboxCount={
                  <Suspense fallback={null}>
                    <InboxCount />
                  </Suspense>
                }
              >
                {children}
                {modal}
              </PanelShell>
            ) : (
              <div className="flex min-h-svh flex-1 flex-col bg-background text-sm">{children}</div>
            )}
          </TooltipProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
