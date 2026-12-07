import { AuthCard } from "@/components/panel/auth-card";
import { Button } from "@/components/ui/button";

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <AuthCard title="Sign in">
      <p className="text-muted-foreground">Sign in with the GitHub account that owns this factory.</p>
      <Button render={<a href={`/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`} />}>Sign in with GitHub</Button>
      <p className="text-xs text-pretty text-muted-foreground">
        If GitHub shows &ldquo;Page not found&rdquo;, you&apos;re signed in to GitHub with another account. This factory&apos;s GitHub App is private, so GitHub hides it from everyone else.{" "}
        <a className="underline underline-offset-2" href="https://github.com/logout">
          Switch account
        </a>{" "}
        and try again.
      </p>
    </AuthCard>
  );
}
