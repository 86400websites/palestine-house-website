/* While a library page is being prepared (PL1). Holds no data and no copy
   beyond a status line, so it is safe to show before the page's own approval
   check has run. */

export default function ProgramLibraryLoading() {
  return (
    <div className="pl pl-page">
      <div className="pl-wrap">
        <p className="pl-summary" role="status">
          Loading the library…
        </p>
      </div>
    </div>
  );
}
