/* Loading state for "Plan an Event" (EP1): heading and form-field shapes. */

export default function NewEventLoading() {
  return (
    <section className="pe-page" aria-busy="true">
      <div className="pw-container">
        <p className="pw-sr-only" role="status">Loading…</p>
        <div className="pe-skel-head" aria-hidden="true">
          <span className="pe-skel pe-skel-line pe-skel-line--h1" />
          <span className="pe-skel pe-skel-line pe-skel-line--lead" />
          <span className="pe-skel pe-skel-field" />
          <span className="pe-skel pe-skel-field" />
          <span className="pe-skel pe-skel-btn" />
        </div>
      </div>
    </section>
  );
}
