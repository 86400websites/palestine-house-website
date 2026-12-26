import Link from "next/link";

export function PeBetaBadge() {
  return <span className="pe-beta-badge" lang="en">Beta</span>;
}

export function PeBetaNotice({ arabic = false }: { arabic?: boolean }) {
  return <p className="pe-beta-notice" lang={arabic ? "ar" : "en"} dir={arabic ? "rtl" : "ltr"}>
    {arabic
      ? "درب حالياً في مرحلة تجريبية، ونعمل على تحسين قدراته بناءً على ملاحظاتكم."
      : "Darb is currently in Beta. We are improving its planning capabilities based on your feedback."}
  </p>;
}

export function PeBetaLimited() {
  return <section className="pe-page pw-container pe-beta-limited" aria-labelledby="pe-beta-access">
    <PeBetaBadge />
    <h1 id="pe-beta-access">Darb Beta access is limited</h1>
    <p>The assistant is currently available to invited organisers with approved Beta accounts. If you received an invitation, sign in with your Beta account.</p>
    <p lang="ar" dir="rtl">الوصول إلى درب محدود حالياً بالمنظّمين المدعوّين الذين تمت الموافقة على حساباتهم التجريبية.</p>
    <Link href="/darb-beta">Back to Darb Beta</Link>
  </section>;
}
