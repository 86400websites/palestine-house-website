import Link from "next/link";
import { ChevronRight } from "lucide-react";

/* "Program › Program Library › Films" (PL1). The last crumb is the current
   page and is not a link. */

export type PlCrumb = { label: string; href?: string };

export function PlBreadcrumb({ items }: { items: PlCrumb[] }) {
  return (
    <nav className="pl-path" aria-label="Breadcrumb">
      <ol>
        {items.map((item, i) => (
          <li key={item.label}>
            {i > 0 ? <ChevronRight className="pl-icon" aria-hidden="true" /> : null}
            {item.href ? (
              <Link href={item.href}>{item.label}</Link>
            ) : (
              <span aria-current="page">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
