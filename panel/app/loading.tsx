/** Shown at once on navigation while the page reads from GitHub. */
export default function Loading() {
  return (
    <main aria-busy="true" aria-label="Loading">
      <div className="skeleton title" />
      <div className="board">
        {Array.from({ length: 4 }, (_, i) => (
          <section className="column" key={i}>
            <div className="skeleton line" />
            <div className="skeleton card-lg" />
            <div className="skeleton card-lg" />
          </section>
        ))}
      </div>
    </main>
  );
}
