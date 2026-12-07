export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="login">
      <h1>Software factory</h1>
      <p>Sign in with the GitHub account that owns this factory.</p>
      <a className="button primary" href={`/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`}>
        Sign in with GitHub
      </a>
    </main>
  );
}
