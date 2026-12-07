export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="login">
      <h1>Software factory</h1>
      <p>Sign in with the GitHub account that owns this factory.</p>
      <a className="button primary" href={`/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}>
        Sign in with GitHub
      </a>
      <p className="muted hint">
        If GitHub shows &ldquo;Page not found&rdquo;, you&apos;re signed in to GitHub with another account. This factory&apos;s
        GitHub App is private, so GitHub hides it from everyone else. <a href="https://github.com/logout">Switch account</a> and try again.
      </p>
    </main>
  );
}
