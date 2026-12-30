/* Shared deployment policy. Keep this module server-side: the roster is private. */
export const OFFICIAL_SITE_ORIGIN = "https://www.palestine-house.com";
const TEST_ORIGIN = "https://sdszcralogcrujtyghig.supabase.co";
const OFFICIAL_HOSTS = new Set(["palestine-house.com", "www.palestine-house.com", "palestine-house-website.vercel.app"]);
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type BetaEnv = {
  [name: string]: string | undefined;
  DARB_BETA_MODE?: string;
  DARB_BETA_USER_IDS?: string;
  NEXT_PUBLIC_DARB_BETA_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  DARB_TEST_SUPABASE_SECRET_KEY?: string;
};

export function betaPolicy(env: BetaEnv = process.env) {
  const roster = (env.DARB_BETA_USER_IDS ?? "").split(",").map((id) => id.trim().toLowerCase()).filter(Boolean);
  const beta = env.DARB_BETA_MODE === "test";
  const ready = beta &&
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "") === TEST_ORIGIN &&
    Boolean(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() && env.DARB_TEST_SUPABASE_SECRET_KEY?.trim()) &&
    roster.length > 0 && roster.every((id) => UUID.test(id));
  return { beta, ready, permits: (id: string) => ready && roster.includes(id.toLowerCase()) };
}

export function betaEntryUrl(value = process.env.NEXT_PUBLIC_DARB_BETA_URL): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        url.pathname !== "/" || url.search || url.hash || OFFICIAL_HOSTS.has(url.hostname.replace(/\.$/, ""))) return null;
    return url.origin + "/darb-beta";
  } catch {
    return null;
  }
}

export function prefersArabic(header: string | null): boolean {
  return /^ar(?:[-;,_]|$)/i.test(header?.trim() ?? "");
}

const under = (path: string, root: string) => path === root || path.startsWith(root + "/");

export function betaRoute(path: string, policy = betaPolicy()) {
  const api = under(path, "/api/agent") || under(path, "/api/planning");
  const events = under(path, "/my-events");
  if (!policy.beta) {
    return api ? "unavailable" : events ? "entry" : "normal";
  }

  if (path === "/darb-beta") return "entry-page";
  // Linked from every page. It holds the site's name, colours and icon only.
  if (path === "/manifest.webmanifest") return "public-file";
  if (path === "/") return "entry";
  if (!policy.ready) return api ? "unavailable" : "entry";
  if (/^\/(setup|operate|program|support)\/[a-z0-9-]+\/guide$/i.test(path) || path === "/privacy") return "official-resource";
  if (api || events || path === "/login" || path === "/forgot-password" ||
      path === "/update-password" || path === "/auth/confirm") return "normal";
  return "blocked";
}
