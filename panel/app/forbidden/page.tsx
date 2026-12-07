import type { Metadata } from "next";

export const metadata: Metadata = { title: "Not allowed · Software factory" };

const handle = (s: string | undefined) => (s && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(s) ? s : null);

export default async function Forbidden({ searchParams }: { searchParams: Promise<{ as?: string; reason?: string }> }) {
  const { as, reason } = await searchParams;
  const login = handle(as);
  return (
    <main className="login">
      <p className="code">403</p>
      <h1>Not allowed</h1>
      <p>
        {login ? <>You signed in to GitHub as <strong>{login}</strong>. </> : null}
        {reason === "different-account"
          ? "That username now belongs to a different GitHub account than the one that owns this factory, so it can't sign in."
          : "Only the GitHub account that owns this factory can open it."}
      </p>
      <p className="muted">Nothing was saved and GitHub&apos;s access for that account was withdrawn.</p>
      <p>
        <a className="button" href="https://github.com/logout">Switch GitHub account</a>{" "}
        <a className="button primary" href="/api/auth/login">Try again</a>
      </p>
    </main>
  );
}
