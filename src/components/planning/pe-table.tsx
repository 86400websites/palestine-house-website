import type { PlanTable } from "@/lib/planning/plan-tables";

/* One table for the review, the plan page and print. On a narrow screen each
   row becomes a small card, labelled by its headings, so nothing scrolls
   sideways and nothing is cut off. */
export function PePlanTable({ table, caption }: { table: PlanTable; caption: string }) {
  const headed = table.headings.some(Boolean);
  const cell = (value: string, i: number) => (
    <td key={i} data-label={table.headings[i] || undefined} className={table.numeric.includes(i) ? "is-number" : undefined}><bdi>{value}</bdi></td>
  );
  return (
    <div className="pe-table-wrap">
      <table className="pe-table">
        <caption className="pw-sr-only">{caption}</caption>
        <colgroup>{table.widths.map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
        {headed && <thead><tr>{table.headings.map((h, i) => <th key={i} scope="col" className={table.numeric.includes(i) ? "is-number" : undefined}>{h}</th>)}</tr></thead>}
        <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map(cell)}</tr>)}</tbody>
        {!!table.totals?.length && <tfoot>{table.totals.map((r, i) => {
          const at = r.findIndex(Boolean);
          const rest = r.slice(at + 1);
          return <tr key={i}><th scope="row" colSpan={at + 1}>{r[at]}</th>{rest.map((v, j) => <td key={j} className={table.numeric.includes(at + 1 + j) ? "is-number" : undefined}><bdi>{v}</bdi></td>)}</tr>;
        })}</tfoot>}
      </table>
      {table.notes.map((n) => <p key={n} className={`pe-table-note${table.attention ? " is-attention" : ""}`}>{n}</p>)}
    </div>
  );
}
