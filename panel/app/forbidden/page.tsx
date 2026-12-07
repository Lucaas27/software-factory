import type { Metadata } from "next";
import { AuthCard } from "@/components/panel/auth-card";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Not allowed · Software Factory" };

const handle = (s: string | undefined) => (s && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(s) ? s : null);

export default async function Forbidden({ searchParams }: { searchParams: Promise<{ as?: string; reason?: string }> }) {
  const { as, reason } = await searchParams;
  const login = handle(as);
  return (
    <AuthCard eyebrow="403" title="Not allowed">
      <p>
        {login ? (
          <>
            You signed in to GitHub as <strong>{login}</strong>.{" "}
          </>
        ) : null}
        {reason === "different-account"
          ? "That username now belongs to a different GitHub account than the one that owns this factory, so it can't sign in."
          : "Only the GitHub account that owns this factory can open it."}
      </p>
      <p className="text-muted-foreground">Nothing was saved and GitHub&apos;s access for that account was withdrawn.</p>
      <div className="flex gap-2">
        <Button render={<a href="https://github.com/logout" />} variant="outline">
          Switch GitHub account
        </Button>
        <Button render={<a href="/api/auth/login" />}>Try again</Button>
      </div>
    </AuthCard>
  );
}
