/* Program Library — the five collections (PL1).

   One place for each collection's slug, its approved copy and its imagery, in
   the owner's order: Films · Exhibitions · Artists · Speakers · Others. Every
   string here is verbatim from the approved prototype
   (output/Palestine-House-Program-Library-Final.html), with the owner's PL1
   override applied: the prototype's "Other Contacts" is "Others" everywhere.

   Not server-only: the member and admin screens both read it. It holds no data,
   only labels and public image paths. */

export const COLLECTIONS = [
  "films",
  "exhibitions",
  "artists",
  "speakers",
  "others",
] as const;

export type PlCollection = (typeof COLLECTIONS)[number];
export type PlKind = "film" | "exhibition" | "contact";

export function isCollection(value: unknown): value is PlCollection {
  return (
    typeof value === "string" &&
    (COLLECTIONS as readonly string[]).includes(value)
  );
}

export function kindOf(collection: PlCollection): PlKind {
  if (collection === "films") return "film";
  if (collection === "exhibitions") return "exhibition";
  return "contact";
}

export type PlCollectionMeta = {
  slug: PlCollection;
  kind: PlKind;
  /* Card title, tab, page heading, breadcrumb, admin tab. */
  name: string;
  /* The singular used by the admin editor: "Add film" / "Edit film". */
  singular: string;
  /* The approved one-line description (card and collection page). */
  brief: string;
  /* The collection's photo: its card, and the thumbnail fallback for films
     and exhibitions without a cover. Existing approved owner assets only. */
  image: string;
  imagePosition: string;
  /* First option of the category filter — also the select's accessible name. */
  filterAll: string;
  /* The editor's category field label. */
  categoryLabel: string;
};

export const COLLECTION_META: Record<PlCollection, PlCollectionMeta> = {
  films: {
    slug: "films",
    kind: "film",
    name: "Films",
    singular: "film",
    brief: "Browse films and download promo guides.",
    image: "/assets/photos/ph-photo-film-screening.jpg",
    imagePosition: "50% 45%",
    filterAll: "All genres",
    categoryLabel: "Genre",
  },
  exhibitions: {
    slug: "exhibitions",
    kind: "exhibition",
    name: "Exhibitions",
    singular: "exhibition",
    brief: "Print an exhibition or visit its website.",
    image: "/assets/workspace/heroes/setup.jpg",
    imagePosition: "50% 40%",
    filterAll: "All themes",
    categoryLabel: "Theme",
  },
  artists: {
    slug: "artists",
    kind: "contact",
    name: "Artists",
    singular: "artist",
    brief: "Find singers, musicians and visual artists.",
    image: "/assets/photos/ph-photo-oud-night.jpg",
    imagePosition: "50% 45%",
    filterAll: "All categories",
    categoryLabel: "Category",
  },
  speakers: {
    slug: "speakers",
    kind: "contact",
    name: "Speakers",
    singular: "speaker",
    brief: "Invite authors, poets and researchers.",
    image: "/assets/photos/ph-photo-embassy-venue-1.jpg",
    imagePosition: "50% 45%",
    filterAll: "All categories",
    categoryLabel: "Category",
  },
  others: {
    slug: "others",
    kind: "contact",
    name: "Others",
    /* Owner, PL1: the singular action stays "Add contact" / "Edit contact". */
    singular: "contact",
    brief: "Connect with groups and community partners.",
    image: "/assets/photos/ph-photo-market-day.jpg",
    imagePosition: "50% 40%",
    filterAll: "All categories",
    categoryLabel: "Category",
  },
};

export const LIBRARY_COPY = {
  name: "Program Library",
  heading: "Program Library",
  lead: "Find a collaborator, a ready-to-print exhibition or a film for your programme.",
  searchLabel: "Search the library",
  explore: "Explore",
  heroImage: "/assets/photos/ph-photo-model.jpg",
  heroPosition: "50% 54%",
} as const;

/* The /program landing (PL1-B): the two entry cards. */
export const PROGRAM_LANDING = {
  guides: {
    title: "Guides & Templates",
    summary:
      "Plan your calendar, work with artists and run events with practical guides and templates.",
    href: "/program/guides",
    image: "/assets/workspace/heroes/setup.jpg",
  },
  library: {
    title: "Program Library",
    summary:
      "Find contacts, ready-to-print exhibitions and films for your programme.",
    href: "/program/library",
    image: "/assets/photos/ph-photo-market-day.jpg",
  },
  explore: "Explore",
} as const;

export function collectionHref(collection: PlCollection): string {
  return `/program/library/${collection}`;
}
