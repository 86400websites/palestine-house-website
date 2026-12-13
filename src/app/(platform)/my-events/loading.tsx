/* Loading state for My Events (EP1). A quiet skeleton in the page's own
   layout — heading, toolbar and three card shapes — so the page doesn't jump
   from an empty screen to the real content. */

function CardSkeleton() {
  return (
    <li className="pe-skel-card" aria-hidden="true">
      <span className="pe-skel pe-skel-art" />
      <span className="pe-skel-card-body">
        <span className="pe-skel pe-skel-chip" />
        <span className="pe-skel pe-skel-line pe-skel-line--title" />
        <span className="pe-skel pe-skel-line pe-skel-line--short" />
        <span className="pe-skel pe-skel-line pe-skel-line--bar" />
      </span>
    </li>
  );
}

export default function MyEventsLoading() {
  return (
    <section className="pe-page pe-library" aria-busy="true">
      <div className="pw-container">
        <p className="pw-sr-only" role="status">Loading your events…</p>
        <div className="pe-page-head" aria-hidden="true">
          <div className="pe-skel-head">
            <span className="pe-skel pe-skel-line pe-skel-line--h1" />
            <span className="pe-skel pe-skel-line pe-skel-line--lead" />
          </div>
          <span className="pe-skel pe-skel-btn" />
        </div>
        <div className="pe-toolbar" aria-hidden="true">
          <span className="pe-skel pe-skel-search" />
        </div>
        <ul className="pe-event-grid">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </ul>
      </div>
    </section>
  );
}
