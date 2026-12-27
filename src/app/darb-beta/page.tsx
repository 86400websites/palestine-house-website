import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { StarMark } from "@/components/shared/ornament";
import { PeBetaBadge, PeBetaNotice } from "@/components/planning/pe-beta";
import { betaEntryUrl, betaPolicy, prefersArabic } from "@/lib/planning/beta";

export const metadata: Metadata = { title: "Darb | درب Beta", robots: { index: false, follow: false } };

export default async function DarbBetaPage() {
  const policy = betaPolicy();
  const href = policy.beta ? (policy.ready ? "/my-events" : null) : betaEntryUrl();
  const arabic = prefersArabic((await headers()).get("accept-language"));
  return (
    <section className="pe-beta-entry" lang={arabic ? "ar" : "en"} dir={arabic ? "rtl" : "ltr"}>
      <div className="pe-beta-entry-mark"><StarMark /><PeBetaBadge /></div>
      <h1>Darb <span aria-hidden="true">·</span> <span lang="ar">درب</span></h1>
      <PeBetaNotice arabic={arabic} />
      <p>{arabic ? "الوصول متاح للمنظّمين المدعوّين الذين تمت الموافقة على حساباتهم التجريبية." : "Access is limited to invited organisers with approved Beta accounts."}</p>
      {href ? <Link className="pe-beta-entry-action" href={href} prefetch={false}>
        {arabic ? "افتح درب" : "Open Darb"}
      </Link> : <p>{arabic ? "درب غير متاح حالياً. يرجى المحاولة لاحقاً." : "Darb is currently unavailable. Please try again later."}</p>}
    </section>
  );
}
