/* Loading state for one event's workspace (EP1): the conversation bar, a few
   message shapes and the composer, in the workspace's own layout. */

export default function EventWorkspaceLoading() {
  return (
    <section className="pe-skel-workspace" aria-busy="true">
      <p className="pw-sr-only" role="status">Loading your event…</p>
      <div className="pe-skel-bar" aria-hidden="true">
        <span className="pe-skel pe-skel-line pe-skel-line--crumb" />
        <span className="pe-skel pe-skel-line pe-skel-line--event" />
        <span className="pe-skel pe-skel-pill" />
      </div>
      <div className="pe-skel-thread" aria-hidden="true">
        <span className="pe-skel pe-skel-msg pe-skel-msg--them" />
        <span className="pe-skel pe-skel-msg pe-skel-msg--me" />
        <span className="pe-skel pe-skel-msg pe-skel-msg--them pe-skel-msg--long" />
        <span className="pe-skel pe-skel-composer" />
      </div>
    </section>
  );
}
