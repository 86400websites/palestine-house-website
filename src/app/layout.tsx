import type { Metadata, Viewport } from "next";
import { Inter, Spectral } from "next/font/google";
import { Providers } from "@/app/providers";
import { betaEntryUrl, betaPolicy } from "@/lib/planning/beta";
import { SiteChrome } from "@/components/layout/site-chrome";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";
import "@/styles/globals.css";

/* Brand faces (DESIGN.md §4) — Spectral for display, Inter for body/UI.
   Only the weights the design-system type scale uses. */
const spectral = Spectral({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-spectral",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Palestine House - Culture, Community and Local Homes",
    template: `%s · ${SITE_NAME}`,
  },
  description:
    "Apply to join the Palestine House community for practical resources and connections as you build your own local cultural House.",
  alternates: {
    /* Resolves to each route's own path against metadataBase. */
    canonical: "./",
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "en_US",
    /* og:url, resolved per route exactly like the canonical above (Next's
       resolveAbsoluteUrlWithPathname reads "./" against each page's own path),
       so a share of any address consolidates on the canonical one (L1). */
    url: "./",
  },
  twitter: {
    card: "summary_large_image",
  },
};

/* Mobile browser chrome colour — matches the manifest theme_color
   (v3 warm charcoal, DR1-6). */
export const viewport: Viewport = {
  themeColor: "#2A241E",
};

/* JSON-LD: Organization + WebSite (TECH-ARCHITECTURE §14). */
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_TAGLINE,
      /* The full brand mark (289x303 PNG), not the 64x64 favicon simplification:
         Google asks for an Organization logo of at least 112x112 (L1). */
      logo: `${SITE_URL}/assets/logo/ph-logo-mark.png`,
    },
    {
      "@type": "WebSite",
      name: SITE_NAME,
      url: SITE_URL,
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${spectral.variable} ${inter.variable}`}>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <Providers>
          {/* Public chrome on marketing/auth routes; gated routes (the
              (platform) group + /admin) bring their own shell — see SiteChrome
              (GATED_PREFIXES). */}
          <SiteChrome beta={betaPolicy().beta} header={<SiteHeader darbBeta={!!betaEntryUrl()} />} footer={<SiteFooter />}>
            {children}
          </SiteChrome>
        </Providers>
      </body>
    </html>
  );
}
