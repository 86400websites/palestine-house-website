# Sprint PL1 — Program Library (member library and admin publishing)

| | |
|---|---|
| **Date** | Opened and built 2026-12-21; review rounds 2 to 5 fixed 2026-12-22; **APPROVED by Codex review round 6** (2026-12-22, no findings). `0037` to `0043` applied on production by the owner the same day and verified read-only. **Merged by the owner 2026-12-22** as `03852a3`, and live; the signed-out production smoke is green |
| **Branch / PR** | `claude/pl1-program-library` / [#118](https://github.com/86400websites/palestine-house-website/pull/118) |
| **Goal** | Turn `/program` into a two-card landing and give approved members a curated, private Program Library of films, exhibitions and contacts that admins publish. |

## What shipped

- **Routes.** `/program` is a two-card landing (Guides & Templates · Program Library). The Program toolkit moved unchanged to `/program/guides`; an old `/program#topic-…` link forwards there in the browser, and the guide reader, search hits and CMS revalidation follow it. New: `/program/library`, `/program/library/{films,exhibitions,artists,speakers,others}`, `/admin/content/program-library` (+ `/new`, `/[id]`), and two gated file routes under `/api/program-library/`.
- **Database (`0037`, additive).** Four default-deny tables, sixteen hardened `SECURITY DEFINER` functions, the private bucket `program-library` with five Storage policies, 40 preset categories. Up, down, a production-safe read-only verification and a TEST-only role simulation. Applied to TEST, down rehearsed (it needed one fix: Supabase's `storage.protect_delete` guard), up re-applied. Applied to production by the owner on 2026-12-22.
- **Member UI.** Library home with one search across everything; per-collection tabs, search, category filter, table, View details sheet; empty, loading and read-failure states. Films download or open a link, with an optional promo guide; exhibitions download a PDF (with preview) or ZIP, or open a website; contacts show a photo or monogram, category, place, a tap-to-call phone and only the links supplied.
- **Admin UI.** Hub card in Content admin; the manager (five tabs, search, status filter, contextual Add, Draft/Published, Edit, Publish with confirm or a jump to the missing field, Unpublish with confirm); the full-page two-panel editor (More details, sticky actions, phone panel switching, inline errors that focus and reveal their field, no double submit, discard and move-to-draft confirms, `+ Add a category`).
- **Files.** Downloads 303 to a 60-second signed URL; covers stream same-origin. Admin uploads go straight from the browser to Storage over resumable TUS (6 MB chunks) under a server-reserved path, checked by size and first bytes before they are registered; the old file is removed only after the new one is registered. The CSP gains the project's Supabase origin on the editor's routes only.
- **Tests.** `tests/e2e/program-library.spec.ts` (PL-001 to PL-012, both viewports, all roles) and journey J11 (PL-013: publish with a real resumable cover upload → a member sees it → move to draft → its cover answers 404). The toolkit checks moved to `/program/guides`; the gate lists gained every new route. FEATURE-LIST §I proposed for the owner's approval.
- **Review round 1 fixes (`1b643bc`).** ① The Content admin card for the Program Library is a plain link that loads a new page, so the editor always gets its upload CSP (a client-side navigation kept `connect-src 'self'`); J11 now reaches the editor by clicking that card. ② `0038` adds `admin_get_program_library_upload`: finishing an upload checks the bytes of the path the database reserved, refuses a different browser path, and deletes only paths the database returned. ③ The upload client renews an expired 2-hour token for the same reserved path and resumes from Storage's own offset.
- **Review round 2 fixes (`c584699`, migration `0039`; owner decisions D-PL1-c/d/e).** ① `is_admin()` = on the roster AND approved, everywhere (D-PL1-d); the library's pages, actions, functions and Storage policies ask `program_library_is_admin()`. ② Uploads stay staged: finish seals, checks and accepts a reservation without touching the entry; the 6-argument save registers staged files with the fields, status and removals in one transaction, and the old objects are deleted only after it commits; a retry reuses the staged upload. ③ Members lose the raw path read and the Storage read policy; `program_library_file_allowed()` answers yes or no, and the server (the one module allowed the secret key, D-PL1-c) names and signs one 60-second URL pinned to the checked object version. ④ Seal and accept are open to the server's key only, so an admin session cannot register unchecked bytes. ⑤ The production verifications are absence-safe. Tests: PL-015 in `program-library.spec.ts`; J11 injects a lost save and a refused upload (PL-014); J12 (PL-016, unapproved admin) and J13 (PL-015, a real 303 download) are new.
- **Review round 5 fix (`7981b3a`, migration `0043`; hardening `6f873a3`).** An admin session may see an object that nothing names (a removed, replaced or quarantined file whose delete failed, or an orphan) only while Storage is running a delete, read through `storage.allow_any_operation`; download, sign, info, list, copy, move and every other operation are refused, so cleanup still works and the bytes are never served again. Registered objects (stamped, same id and version) and reserved ones (open, or sealed at the sealed identity) keep `0041`'s rules. New check PL-018 in J14. Residuals named in `DEPLOYMENT.md`: a link signed before the release works until it expires; the server's key is not bound by RLS; leftovers are deleted by the app's `remove()` or the stale sweep (row 4 of the `0043` production verification counts them).
- **Review round 4 fixes (`50cc8b0`, migration `0041`; `c9319c8`, migration `0042`).** ① A trigger on `storage.objects` (this bucket only) refuses any delete, and any change to what identifies the object or its bytes, of an object a file row names, from every app or Storage path, upload tokens included (a token is honoured by Storage as its own privileged role, past every policy); the save's stamp locks the accepted object `FOR SHARE` and requires it unchanged. `0042` narrowed the comparison to bucket, name, id, version, archive, delete marker and size after the build side's own check found that refusing every column could abort a Storage platform upgrade. ② The admin read policy lets a session read a registered object only when it is stamped and is the registered version. ③ The select and delete policies name `program_library_is_admin()` again, so `0039`'s production verification row 3 holds. New journey J14 (PL-017) tries the overwrite on hosted Storage.
- **Review round 3 fixes (`94052a6`, migration `0040`; `21fb47d`).** ① An approved admin session may delete only a library object no file row or reservation names, and update only an open reservation, so a file in use changes only through the save. ② `admin_remove_admin` and `admin_set_application_status` take one roster lock, re-check the caller and refuse to leave no approved admin (D-PL1-d). ③ A file row carries the server's stamp (`attested_at`), copied by a trigger only from the checked, accepted upload the save registers; both file reads require it, and earlier rows stay quarantined. ④ Library and collection titles are gated like the pages, and the loading fallback is the site's own. Then, from the build side's adversarial check: `0039`'s down refuses while `0040` is applied, the rollback text now says that a re-apply withholds every file, verification row 8 names unstamped files, and claims that public static bundles are gated were corrected. Known issue #31 recorded.
- **Docs.** `docs/program-library/README.md` and `DEPLOYMENT.md`, TECH-ARCHITECTURE §0, PROJECT-STATUS, ROADMAP, FEATURE-LIST, the review brief.

## Prompt used

<details><summary>The owner's brief, verbatim (run through <code>/sprint-prompt</code> with continuous execution pre-authorized)</summary>

```text
You are my senior full-stack engineer, UX/UI implementation specialist,
database architect and security engineer for the Palestine House website,
working in Claude Code.

Use /sprint-prompt and follow the repository's established engineering,
design, security, documentation and quality standards.

============================================================
SPRINT PL1 — PROGRAM LIBRARY
============================================================

Sprint ID: PL1
Sprint name: Program Library — Member Library and Admin Management
Branch: claude/pl1-program-library
Base: Latest main
Delivery: One complete feature, one branch, one PR

This is a new, explicitly owner-requested feature sprint.

Register PL1 in docs/ROADMAP.md and docs/PROJECT-STATUS.md following
the precedent of EXP1. Preserve the existing scope and ordering of
SYS1.5 and other planned sprints.

Do not bundle unrelated work into this sprint.

============================================================
IMPORTANT OWNER AUTHORIZATION — CONTINUOUS EXECUTION
============================================================

I explicitly authorize you to execute this entire sprint continuously
from beginning to end.

For PL1, all numbered implementation sub-steps are pre-approved.

This supersedes the usual requirement to stop after every sub-step
and wait for me to say "proceed".

You MUST still:

- Break the implementation into small, logical, verifiable sub-steps.
- Plan before coding.
- Self-review each sub-step.
- Fix any problems you introduce.
- Run the required checks.
- Commit and push focused changes to the task branch after each
  completed sub-step, following the existing repository policy.
- Maintain one PR for the complete feature.
- Give me concise progress updates.
- Automatically continue to the next sub-step.

Do not stop to ask me about routine technical, design, naming,
implementation or architectural decisions that you can safely resolve
using the supplied references and existing repository conventions.

If an external dependency requires my intervention, continue all
independent implementation and verification work first.

The existing security, database, production and independent-review
requirements remain in force.

Do not merge the PR.
Do not push to main.
Do not make unauthorized production changes.
Do not bypass security controls or Git hooks.

============================================================
1. PRIMARY DESIGN AND FUNCTIONAL REFERENCE
============================================================

The final, approved interactive HTML mockup is located at:

output/Palestine-House-Program-Library-Final.html

This is the authoritative design and interaction reference for PL1.

DO NOT use the older file:

output/Palestine-House-Program-Library.html

The final version contains our latest approved decisions.

IMPORTANT:

The final HTML is currently a local, untracked design reference.
Preserve it before switching branches or creating a worktree.
Do not accidentally commit the HTML, embedded demo files, screenshots,
sample records or prototype assets containing private information.

Additional visual references are located in my Downloads folder:

C:\Users\Khalid Siddiqui\Downloads\Main Page.png

C:\Users\Khalid Siddiqui\Downloads\Films Uploading Page.png
C:\Users\Khalid Siddiqui\Downloads\Films User Page.png

C:\Users\Khalid Siddiqui\Downloads\Exhibitions Uploading Page.png
C:\Users\Khalid Siddiqui\Downloads\Exhibitions User Page.png

C:\Users\Khalid Siddiqui\Downloads\Artists Uploading Page.png
C:\Users\Khalid Siddiqui\Downloads\Artists User Page.png

C:\Users\Khalid Siddiqui\Downloads\Speakers Uploading Page.png
C:\Users\Khalid Siddiqui\Downloads\Speakers User Page.png

C:\Users\Khalid Siddiqui\Downloads\Other Contacts Uploading Page.png
C:\Users\Khalid Siddiqui\Downloads\Other Contacts User Page.png

The uploading screenshots intentionally show the category dropdowns
expanded so that the complete category lists are visible.

Before implementing anything:

1. Open the final HTML in a browser using Playwright.
2. Explore the complete member journey.
3. Explore all five library sections.
4. Explore the search, filtering and View details interactions.
5. Switch to Admin view.
6. Explore all five management tables and upload editors.
7. Test the different file and website-link options.
8. Examine the dropdowns, optional fields, publishing and draft flows.
9. Examine the mobile and desktop layouts.
10. Inspect the HTML, CSS and JavaScript to understand the exact
    interaction logic, visual hierarchy and field requirements.

Understand what has already been approved before writing code.

Reimplement the experience properly using the production Next.js,
TypeScript and Supabase architecture.

Do not embed the prototype in an iframe.
Do not copy its demo architecture into production.
Do not implement browser-only persistence.
Do not ship hardcoded example records as real content.

Faithfully reproduce the approved visual experience.

============================================================
2. MANDATORY REPOSITORY READING
============================================================

Read before coding:

- CLAUDE.md
- AGENTS.md
- docs/PROJECT-STATUS.md, especially sections 1–5 and known issues
- docs/ROADMAP.md
- docs/WORKFLOW.md
- docs/TECH-ARCHITECTURE.md
- docs/DESIGN.md
- docs/SECURITY-CHECKLIST.md
- docs/QA-CHECKLIST.md
- docs/CODEX-REVIEW-PROMPT.md
- docs/templates/CODEX-REVIEW-PROMPT-TEMPLATE.md
- docs/sprint-prompts/exp1-special-thanks.md
- docs/sprint-prompts/cr1-content-refresh.md
- Relevant PP3, PP4, PP5, PP6, PP7 and PP8 sprint records
- Available design-system and private-platform design references
- docs/source-assets/content-refresh-cr1/New Content/Website Copy/
  Private_Website_Copy.docx
- Relevant existing private-platform source code

Inspect the actual repository implementation, including:

- package.json
- next.config.ts
- src/app/(platform)/layout.tsx
- src/app/(platform)/program/page.tsx
- src/app/(platform)/program/[topic]/guide/page.tsx
- src/components/workspace-v2/
- src/lib/workspace-v2/
- src/styles/workspace-v2.css
- src/app/admin/
- src/components/admin/
- src/lib/admin/
- src/lib/auth/profile.ts
- src/lib/supabase/
- supabase/sql/migrations/
- supabase/sql/verification/
- tests/e2e/

Verify the current architecture against the actual code.

If historical, gitignored design references are unavailable, use the
approved final HTML and the existing production components and design
tokens as the implementation reference.

Never read, print, copy or commit .env.local or secret values.

============================================================
3. PRODUCT OBJECTIVE
============================================================

We want to make it extremely easy for approved Palestine House
members to plan meaningful cultural programmes.

Three practical needs have emerged:

1. A shared, curated database of relevant artists, speakers,
   organisations and other useful contacts.

2. A collection of ready-to-print exhibitions that members can
   easily discover, download or access through a website.

3. A collection of films that members can screen without payment,
   with direct access to the film or its download.

The central Palestine House administrators curate, upload, manage
and publish everything.

Approved members browse and use published resources.

The experience must remain exceptionally simple, visually beautiful,
self-explanatory and accessible to people with limited technical skills.

Design quality is a primary acceptance criterion.

============================================================
4. APPROVED INFORMATION ARCHITECTURE
============================================================

The private Community Platform navigation remains:

Overview | Setup | Operate | Program | Support

The new Program journey is:

Program
    ├── Guides & Templates
    │       └── Existing Program focus areas, guides and templates
    │
    └── Program Library
            ├── Films
            ├── Exhibitions
            ├── Artists
            ├── Speakers
            └── Others

IMPORTANT OWNER OVERRIDE:

The prototype currently uses "Other Contacts".

Change this to "Others" throughout the new experience.

This applies to:

- Member cards
- Member tabs
- Page headings
- Breadcrumbs
- Admin tabs
- Search labels and filters
- Relevant accessibility labels
- Relevant navigation labels

Use the internal collection identifier "others".

The singular action can remain "Add contact" and "Edit contact"
where this is more natural and clear.

The exact left-to-right order everywhere must be:

1. Films
2. Exhibitions
3. Artists
4. Speakers
5. Others

============================================================
5. IMPLEMENTATION SCOPE AND FILE BOUNDARIES
============================================================

The following paths are authorized for focused PL1 changes as needed:

- src/app/(platform)/program/**
- src/app/admin/content/page.tsx
- src/app/admin/content/program-library/**
- src/app/api/program-library/**
- src/components/program-library/**
- src/components/workspace-v2/**
- src/components/admin/**
- src/lib/program-library/**
- src/lib/workspace-v2/**
- src/lib/admin/**
- src/lib/auth/profile.ts
- src/lib/supabase/**
- src/styles/program-library.css
- src/styles/workspace-v2.css
- Relevant existing admin stylesheet or scoped CSS modules
- public/assets/program-library/**
- supabase/sql/migrations/[next-number]_program_library*.sql
- supabase/sql/verification/PL1*.sql
- tests/e2e/**
- scripts/verify-program-library*
- docs/ROADMAP.md
- docs/PROJECT-STATUS.md
- docs/TECH-ARCHITECTURE.md
- docs/code-reviews/PL1-program-library-review.md
- docs/sprint-prompts/pl1-program-library.md
- docs/program-library/**
- Relevant existing generated database types, if applicable

Within these paths, change only what is necessary for PL1.

Use new, isolated feature components and modules wherever practical
to minimize regression risk.

If an essential technical integration requires another path, explain
why and follow the repository's scope-change protocol.

Do not change existing production behavior outside this feature.

Do not redesign unrelated admin pages.
Do not introduce new frameworks.
Do not change the existing stack.
Do not weaken CSP, security headers or authentication.
Prefer existing dependencies and browser capabilities.

============================================================
6. SUB-STEP PL1-A — BASELINE AND ARCHITECTURE
============================================================

Before making changes:

- Inspect Git status and preserve existing user work.
- Verify the latest main and the status of previous sprints.
- Create the focused branch from the correct base.
- Record the existing Program routes and behavior.
- Capture baseline desktop and mobile screenshots.
- Verify current Program focus areas, guides and downloads.
- Inspect existing approval and admin gates.
- Inspect the current Supabase schema and storage conventions.
- Identify existing file-size and hosting limitations.
- Record the chosen implementation structure.
- Register PL1 in the roadmap and project status.

Prepare a concise implementation plan and proceed automatically.

The program library must be isolated from existing toolkit content
so that a failure in the new library cannot break Guides & Templates.

============================================================
7. SUB-STEP PL1-B — NEW PROGRAM LANDING PAGE
============================================================

Replace the current initial experience at /program with the approved
two-card landing page from the final HTML.

Retain:

- Existing Community Platform header
- Existing navigation
- Existing authentication and approval checks
- Existing brand treatment
- Existing CMS-managed Program heading, applicable copy and imagery
- Existing footer
- Existing responsive behavior and accessibility conventions

Display exactly two prominent entry cards.

CARD 1 — Guides & Templates

Use the approved title, description, imagery and Explore button
from the final HTML.

In the prototype, this button is disabled because the real platform
already contains the working guide experience.

In production, this card MUST be functional.

Clicking it must open the existing Program section exactly as it
works today.

Preserve all existing:

- Six Program focus areas
- Existing cards and summaries
- Existing Watch Video behavior
- Explore interactions
- Simple Guide readers
- Read Now actions
- Word downloads
- Template grids
- Shared resources
- Signed downloads
- Topic deep links
- Existing CMS management
- Existing search behavior

Reuse the existing Program implementation, including the current
PwSectionExplorer and associated data functions.

Do not rewrite the guides or recreate their content.

CARD 2 — Program Library

Use the approved title, description, imagery and Explore button.

Clicking it opens the new Program Library.

Recommended route structure:

/program
/program/guides
/program/library
/program/library/films
/program/library/exhibitions
/program/library/artists
/program/library/speakers
/program/library/others

Preserve all existing:

/program/[topic]/guide

Also preserve the existing deep-link behavior:

/program#topic-[slug]

The current platform search and shared-resource navigation use
topic fragments.

A member following an existing Program topic link must still reach
the intended topic directly, without having to choose the Guides
card manually.

Implement a small, reliable compatibility solution where needed.

Preserve browser Back/Forward, refresh and direct navigation.

Do not introduce unnecessary intermediate pages.

============================================================
8. SUB-STEP PL1-C — DATABASE AND PRIVATE STORAGE
============================================================

Design the smallest maintainable Supabase data model that supports
the approved experience.

The architecture should support:

- Films
- Exhibitions
- Artists
- Speakers
- Others
- Collection-specific categories
- Optional cover photos
- Optional promotional guides
- Private downloadable files
- External website and film links
- Draft and published states
- Created and updated timestamps
- Admin attribution where appropriate

Prefer a shared, typed resource model with appropriate constraints
and normalized categories/file references.

Avoid building five unrelated administration systems.

Keep the new library independent of the existing toolkit resources,
templates, guide records and focus-area counts.

Do not modify or repurpose:

- programming_sessions
- support_requests
- Existing guide/template content
- Existing resource classifications
- Existing template counts
- Existing approval and admin tables

The current repository baseline contains migration 0034.

Verify the actual latest migration and use the next available number,
expected to start at 0035.

Never modify previously applied migrations.

Provide:

- Versioned additive .up.sql migration(s)
- Matching .down.sql migration(s)
- RLS policies
- Required indexes and constraints
- Hardened database functions/RPCs where appropriate
- Private storage configuration and policies
- Non-production verification SQL
- Safe production verification SQL
- Deployment instructions
- Rollback and storage recovery instructions

Follow WORKFLOW.md section 14.

Use the established non-production-first migration process.

Do not apply production database changes during this sprint execution
without separate explicit authorization.

If the SQL Editor step requires the owner, prepare the exact SQL files
and continue all other independent implementation work.

Do not claim a database migration has been executed unless verified.

SECURITY REQUIREMENTS

- Default-deny RLS.
- Anonymous visitors cannot access library records or files.
- Pending and declined accounts cannot access library records or files.
- Approved members can read published entries only.
- Approved members cannot create, edit, publish or unpublish entries.
- Only authorized, approved admins can manage library content.
- Every new page performs its own server-side gate before constructing
  protected JSX.
- Every new read/write RPC independently verifies authorization.
- Every admin action independently verifies admin access.
- Never rely solely on parent layouts or hidden buttons.
- Never expose draft data through client payloads or search.
- Never expose private storage paths, bucket names, credentials or
  service-role keys in client-facing data.
- Never use a service-role key as a shortcut for normal application
  authorization.
- Apply strict server-side validation using the established patterns.
- Prevent cross-user cache leaks.
- Preserve existing CSP and security protections.

PRIVATE FILES

Use private storage for library files and uploaded cover images.

Downloads and previews must use the established secure delivery
principles, with short-lived authorized access.

Recheck current approval and publication status before issuing
access to any file.

Unpublishing must prevent new member access and issuance of new URLs.

Do not create public storage buckets for uploaded resources.

LARGE FILM UPLOADS

The existing guide/template file-upload pipeline may be unsuitable
for full-length films.

Inspect the actual Vercel and Supabase limits.

Implement an appropriate authorized direct-to-private-storage upload
flow for large media, with resumable uploads where supported and
appropriate.

Avoid passing entire films through Next.js Server Actions or Vercel
function request bodies.

Provide:

- Clear upload progress
- Practical file-size validation
- File-type and content validation
- Useful error messages
- Retry or recovery where appropriate
- Secure finalization
- Cleanup of failed or abandoned uploads
- Safe file replacement

Do not expose privileged keys or weaken storage security.

Never destroy a working published file before its replacement has
been successfully uploaded, validated and registered.

Do not promise unlimited uploads.

Document verified storage and file-size limits.

============================================================
9. SUB-STEP PL1-D — PROGRAM LIBRARY HOME
============================================================

Implement /program/library to match the final HTML and Main Page.png.

The desktop experience must include:

- Existing private platform chrome
- Breadcrumb navigation
- Approved photographic hero
- Program Library heading
- Approved supporting text
- Search the library field
- Five beautifully designed image cards

Exact card order:

Films | Exhibitions | Artists | Speakers | Others

Each card includes:

- Approved image
- Title
- Short approved description
- Clear Explore button
- Arrow icon
- Consistent spacing and alignment
- Equal visual weight and aligned button positions

Use the supplied approved imagery or matching existing owner assets.

Reuse existing approved production image assets wherever possible.

Do not substitute random stock photography.

Do not expose private photographs or protected content through the
public repository or public asset directory.

The member library must be English only.

SEARCH

The main search field searches across all five library collections.

Show matching published entries directly.

Support:

- Case-insensitive search
- Relevant names and titles
- Categories
- Directors and sources
- Locations
- Relevant descriptions
- Languages and other appropriate searchable metadata
- Clear search
- Result counts
- Helpful empty states

Never return unauthorized entries, draft records or private file
metadata in search results.

Keep the existing platform-wide search functionality intact.

============================================================
10. SUB-STEP PL1-E — MEMBER COLLECTION EXPERIENCE
============================================================

When a member clicks Explore on a collection card:

- Open that collection directly.
- Remove the five large cards from the immediate view.
- Display the selected section heading.
- Display its short description.
- Display the five compact collection-switching tabs.
- Display relevant search and filtering controls.
- Display the approved, accessible database table.

Do not add another intermediate card grid.

Members must be able to switch directly between the five sections.

Every collection must support:

- Clear active-tab styling
- Search
- Relevant category filtering
- Clear search and filters
- No-results state
- Empty-library state
- Loading state
- Error and retry states
- Responsive presentation
- Keyboard navigation
- Accessible controls
- Meaningful action labels

Reproduce the table styling from the final HTML:

- Warm neutral backgrounds
- White table surfaces
- Subtle borders
- Rounded corners
- Refined editorial typography
- Photography and thumbnails
- Restrained green buttons
- Comfortable spacing
- Clear hierarchy

Every entry must have a visible "View details" button matching
the approved mockup.

The title and thumbnail may remain part of the same accessible
click target.

View details opens the approved detail panel/dialog.

Primary actions must remain immediately accessible from the table.
Do not force members to open details before downloading a resource,
opening a film or contacting someone.

============================================================
11. SUB-STEP PL1-F — FILMS
============================================================

Member table:

- Cover image
- Film title
- Genre
- Director
- Duration, when supplied
- Languages/subtitles, when supplied
- View details
- Promo guide, when supplied
- Open film OR Download film

The primary action depends on the admin's chosen source.

OPTION 1 — Upload film

Admins upload the complete film file.

Members receive a secure Download film action.

Support the approved video formats from the mockup:

- MP4
- WebM
- MOV

OPTION 2 — Provide link

Admins provide the actual film URL.

Members receive an Open film button that opens the film directly
in a safe new tab.

Do not label it "Related video".
Do not use unrelated trailers or placeholders.

Only one primary film source is active at a time.

Validate external URLs securely.

Admin fields:

- Film title
- Genre
- Director
- Length in minutes, optional
- Languages and subtitles, optional
- Cover photo, optional
- Description, optional
- Screening notes, optional
- Film source
- Film upload OR film link
- Promo guide, optional

Approved genres:

- Animation
- Documentary
- Drama
- Short film
- Comedy
- Family
- + Add a category

Do not introduce permission-request workflows, rights checkboxes,
screening request forms or payment steps.

The central admin team is responsible for curating suitable films.

============================================================
12. SUB-STEP PL1-G — EXHIBITIONS
============================================================

Member table:

- Cover image
- Exhibition title
- Theme
- Curator or source
- Relevant display information
- Number of panels, when supplied
- Space needed, when supplied
- Languages, when supplied
- View details
- Promo guide, when supplied
- Appropriate primary action

Exhibitions have TWO admin source options.

OPTION 1 — Upload file

Only ONE exhibition upload field.

Accept:

- One print-ready PDF
OR
- One ZIP containing multiple exhibition files

THIS IS IMPORTANT.

Do not require a separate preview PDF.
Do not require both a PDF and a ZIP.
Do not recreate the older, confusing upload workflow.

If the exhibition is a PDF:

- Show Download PDF.
- Offer Preview PDF from the details view.
- Use the same uploaded file for both actions.

If the exhibition is a ZIP:

- Show Download ZIP.
- Do not require a PDF preview.

OPTION 2 — Website link

Admins provide a direct exhibition website URL.

Members receive an Open exhibition button.

No exhibition file upload is required for website-based entries.

Use the previously approved This Is Palestine example as the
reference for how external exhibitions should work:

https://www.tipalestine.org/exhibition/food-sovereignty/landing

Where this approved exhibition is included as real curated content,
keep it first in Exhibitions, as agreed.

Do not seed unrelated demonstration content into production.

Admin fields:

- Exhibition title
- Theme
- Curator or source
- Languages, optional
- Cover photo, optional
- Description, optional
- Display notes, optional
- Number of panels, optional for uploaded exhibitions
- Space needed, optional for uploaded exhibitions
- Exhibition file OR website link
- Promo guide, optional

Approved themes:

- Heritage
- Food
- Music
- Embroidery
- Photography
- History
- Architecture
- + Add a category

Do not introduce rights or permission confirmation checkboxes.

============================================================
13. SUB-STEP PL1-H — ARTISTS, SPEAKERS AND OTHERS
============================================================

Implement a shared contact-management structure powering these
three distinct collections.

The three sections must remain independent in the member experience.

A user browsing Artists must see artists.
A user browsing Speakers must see speakers.
A user browsing Others must see the remaining contacts.

Member table:

- Profile photograph or suitable fallback
- Name
- Category
- Location, when available
- Visible clickable mobile number, when available
- View details
- Email icon
- Instagram icon
- Facebook icon
- YouTube icon
- Website icon

Only display contact channels that have been supplied.

Do not show empty, disabled social icons.

Use the exact restrained icon-button direction from the approved HTML.

Email opens the member's email client.
Mobile numbers use appropriate telephone links.
Social and website links open safely in a new tab.

Provide accessible names and useful tooltips for all icons.

Do not add a generic Actions heading to the contact tables.

Admin fields:

- Contact name
- Category
- City or region, optional
- Cover photo, optional
- Contact email, optional
- Mobile number, optional
- Instagram, optional
- Facebook, optional
- YouTube, optional
- Website, optional
- Languages, optional
- Description, optional

Publishing requires a name, category and at least one valid way
to contact or reach the person or organisation.

Do not require every social channel.

Support international telephone numbers.

ARTISTS — APPROVED CATEGORIES

- Musician
- Singer
- Band
- Visual artist
- Photographer
- Dancer
- Actor
- Filmmaker
- Embroiderer
- Calligrapher
- + Add a category

SPEAKERS — APPROVED CATEGORIES

- Book author
- Poet
- Oral history
- Researcher
- Journalist
- Educator
- Historian
- Moderator
- + Add a category

OTHERS — APPROVED CATEGORIES

- Organisation
- Community arts
- Food
- Embroidery
- Venue
- Catering
- Printing
- Translation
- Technical support
- + Add a category

CATEGORY BEHAVIOR

Every collection has its own dropdown of relevant categories,
genres or themes.

The last option allows an administrator to add a new category.

When selected:

- Show one simple inline text field.
- Validate the new value.
- Prevent duplicate categories, including case-only duplicates.
- Persist the category.
- Make it reusable for future entries in that collection.
- Make it available in member filters when appropriate.
- Do not expose categories that exist only on unpublished records
  through member-facing queries.

Do not introduce a separate category management screen.

The expanded dropdown screenshots demonstrate the intended options.
The actual dropdowns must remain accessible through click, touch
and keyboard and must not depend on hover alone.

============================================================
14. SUB-STEP PL1-I — OPTIONAL PROMOTIONAL GUIDES
============================================================

Both Films and Exhibitions support an optional promotional guide.

Accepted formats:

- Word document (.docx)
- PDF

The promo guide is a separate optional attachment intended to help
Palestine Houses promote their screening or exhibition.

It must be possible to:

- Upload a guide
- Replace a guide
- Remove a guide
- Download the guide securely as an approved member

Only show the Promo guide button when an actual guide is attached.

Do not automatically generate sample files.

Do not require a promo guide in order to publish.

Do not add promotional guides to Artists, Speakers or Others.

============================================================
15. SUB-STEP PL1-J — ADMIN PROGRAM LIBRARY
============================================================

Integrate Program Library into the existing admin experience.

Recommended entry point:

/admin/content/program-library

Expose one clear Program Library entry in the existing admin content
management hub, following its current navigation conventions.

Preserve the existing:

- Approvals
- Content management
- Pages
- Focus areas
- Files
- Admins
- Adding administrators by email
- Existing authentication and permissions

Do not redesign or rebuild these working sections.

Do not implement the unrelated admin demonstration screens from
the HTML.

The new Program Library admin experience should use the approved
visual design from the prototype.

Admin management page:

- Program Library heading
- Short explanation that only published entries are visible
  to approved members
- Five tabs in the approved order
- Search
- Status filter
- Contextual Add button
- Clean management table
- Draft and Published status badges
- Edit
- Publish
- Unpublish

Default collection: Films.

Enable the appropriate contextual Add button:

- Add film
- Add exhibition
- Add artist
- Add speaker
- Add contact

Administrators can:

- Create an entry
- Save a draft
- Reopen and edit a draft
- Publish a valid entry
- Edit a published entry
- Save published changes
- Unpublish an entry
- Return a published entry to draft

Unpublishing must remove the entry from member-facing listings,
search results, filters, details and new download access.

Keep the record and its files available to authorized administrators
for future editing and republication.

Do not add permanent deletion or bulk-management workflows unless
independently required by the agreed behavior.

============================================================
16. SUB-STEP PL1-K — FULL-PAGE ADMIN EDITORS
============================================================

This is a primary UX requirement.

Reproduce the final full-page upload and editing experience from
the approved HTML.

Do not build a narrow, long scrolling form.

Desktop:

- Full-page editing workspace
- Clear Add/Edit heading
- Close button
- Two balanced panels
- Generous whitespace
- Clear field labels
- Clear optional labels
- Consistent input styling
- Sticky or persistent bottom action bar

Left panel:

- Film details
- Exhibition details
- Profile

Right panel:

- Access & files for Films and Exhibitions
- Contact details for Artists, Speakers and Others

Primary actions:

- Save draft
- Publish
- Save changes where applicable
- Move to draft where applicable

A new draft may be saved with only a valid title or name,
as demonstrated in the prototype.

Publishing must enforce all required fields and valid sources.

MORE DETAILS

Keep less frequently used information behind the approved
More details interaction.

Keep the primary form focused on essential information.

Do not add:

- Member preview panel
- Sample upload buttons
- Sample film links
- Sample documents
- Prefilled example records
- Rights confirmation checkboxes
- Unnecessary instructional panels
- Demo help banners

FILE INPUTS

Each upload area clearly shows:

- What file is needed
- Accepted formats
- Choose
- Selected filename or existing attachment
- Replace
- Remove, when applicable
- Upload state and errors

For Exhibition uploads, make the single-file rule obvious.

MOBILE AND SMALL SCREENS

Use the approved compact panel-switching approach.

Preserve entered values when switching between panels.

Provide clear navigation between details and access/contact fields.

Aim to fit the main editing experience within a normal desktop
viewport without unnecessary scrolling.

On smaller screens, allow natural accessible scrolling when required.
Never clip fields, errors, dropdowns or actions to force a fixed height.

FORM SAFETY

- Inline validation with clear everyday language
- Focus the relevant field when an error occurs
- Automatically reveal hidden optional fields containing errors
- Prevent duplicate submissions
- Preserve unsaved values through recoverable errors
- Warn before discarding unsaved changes
- Provide clear success feedback
- Confirm consequential unpublishing actions

============================================================
17. VISUAL DESIGN AND ACCESSIBILITY
============================================================

Design is a major part of this sprint.

The final HTML is approved.

Do not replace its visual direction with a generic shadcn dashboard
or a standard CRUD application.

Match the reference closely:

- Warm ivory backgrounds
- Palestine House green
- Existing serif display typography
- Existing sans-serif interface typography
- Approved photography
- Refined thin borders
- Soft corners
- Consistent buttons
- Restrained shadows
- Clear hierarchy
- Accessible icon buttons
- Balanced spacing
- Consistent table rows
- Thoughtful hover and focus states

Reuse the production design tokens, existing typography and shell.

Avoid global CSS changes that affect unrelated pages.

Use responsive layouts matching the approved mockup.

Maintain WCAG AA accessibility:

- Semantic headings
- Semantic tables and accessible mobile alternatives
- Keyboard-operable controls
- Visible focus states
- Accessible dialogs
- Focus restoration
- Screen-reader labels
- Appropriate contrast
- Reduced-motion support
- Comfortable touch targets
- No hover-only essential interactions

No horizontal page overflow at 320px.

Avoid excessive animation and unnecessary decorative elements.

============================================================
18. EXPLICITLY EXCLUDED FROM THIS SPRINT
============================================================

Do not build:

- Shared bookings
- Shared calendars
- Booking requests
- Artist availability management
- Payment functionality
- Film screening permission requests
- Automated licensing workflows
- Member-submitted resources
- Suggest a resource forms
- Community voting or ratings
- Member comments
- Favorites or saved lists
- Per-member progress or saved state
- New notification systems
- Arabic translation or language switching
- New admin permission systems
- New account registration paths
- A redesign of the existing admin platform
- A redesign of existing Guides & Templates
- Changes to public marketing pages
- Changes to existing proof numbers
- A replacement for the existing platform-wide search
- Prototype-only controls or demonstration content

Remove all prototype-only elements from the production experience:

- Interactive demo banner
- Member/Admin view switcher
- Reset demo
- Demo footer
- Sample-content notices
- How the demo works
- Disabled prototype-only navigation
- Fake contact information
- Hardcoded sample data

Use real authentication to determine access.

============================================================
19. SUB-STEP PL1-L — DATA INTEGRITY AND REGRESSION TESTING
============================================================

Run a complete review of the working implementation.

Create appropriate automated tests using the existing testing stack.

Test these user types:

1. Anonymous visitor
2. Pending applicant
3. Declined applicant
4. Approved member
5. Authorized administrator

Verify the actual server responses, including protected HTML and
RSC payloads, RPC permissions and private file access.

Verify:

- Unauthorized users cannot access the new library.
- Pending users cannot access library data or attachments.
- Members cannot access admin operations.
- Members cannot access drafts.
- Members cannot obtain new download links for unpublished entries.
- Direct route access cannot bypass approval checks.
- Search and filters never leak unpublished content.
- Authorized administrators can manage all five collections.
- Data survives reloads, new sessions and different authorized users.
- Upload replacement and removal behave correctly.
- External links are validated and safe.
- Error messages do not leak internal details.

Test every approved journey:

PROGRAM

- Open /program.
- Verify both entry cards.
- Open Guides & Templates.
- Verify the existing six Program focus areas.
- Verify existing guides and template downloads.
- Verify old topic links and search navigation.
- Return to Program.
- Open Program Library.

FILMS

- Create and publish a linked film.
- Create and publish an uploaded film.
- Test downloading an uploaded film.
- Test opening an external film.
- Test a film with and without a promo guide.
- Test an invalid upload.
- Replace an existing film safely.

EXHIBITIONS

- Create and publish a PDF exhibition.
- Verify the same PDF can be previewed and downloaded.
- Create and publish a ZIP exhibition.
- Verify the ZIP download.
- Create and publish a website-based exhibition.
- Verify no upload is required for that entry.
- Test the optional promo guide.
- Verify no separate preview PDF is requested.

CONTACTS

- Add an artist with all contact methods.
- Add a speaker with only an email.
- Add an organisation with only a website.
- Add a contact with only a social media link.
- Verify all supported social icons.
- Verify mobile numbers.
- Verify missing optional information does not create empty controls.
- Add and reuse a custom category.
- Verify custom categories appear correctly in filters.

ADMIN

- Save a minimal draft.
- Edit it.
- Publish it.
- Confirm it appears to another approved member.
- Unpublish it.
- Confirm it disappears from member view.
- Republish it.
- Verify existing administrator management still works.

Use isolated TEST data or controlled temporary fixtures.

Never populate production with prototype records or fabricated
personal contact information.

Preserve the existing proof numbers:

4 sections
22 focus areas
83 templates and practical tools

The new Program Library entries are separate resources and must
not alter these counts.

============================================================
20. SUB-STEP PL1-M — VISUAL QA AND SCREENSHOTS
============================================================

Use Playwright to perform visual QA.

Compare the implemented experience directly against the approved
HTML and supplied screenshots.

Test at minimum:

- 320px
- 375px
- 390px
- 768px
- 1024px
- 1280 × 720
- 1366 × 768
- 1440px
- 1920px

Capture implementation screenshots of:

- New Program landing page
- Existing Guides & Templates experience
- Program Library main page
- Films member table
- Films upload editor
- Exhibitions member table
- Exhibitions upload editor
- Artists member table
- Artists upload editor
- Speakers member table
- Speakers upload editor
- Others member table
- Others upload editor
- Representative member details
- Representative mobile views
- Category dropdowns open
- Draft and published admin states

Use only authorized TEST data for screenshots.

Keep private screenshots and supporting evidence out of the
public Git repository.

Check carefully for:

- Layout inconsistencies
- Incorrect image crops
- Misaligned cards
- Poor spacing
- Unexpected wrapping
- Clipped dropdowns
- Hidden action buttons
- Unnecessary scrolling
- Horizontal overflow
- Mobile usability problems
- Broken navigation
- Generic styling that deviates from the approved design

Fix all issues introduced by PL1.

Do not declare visual completion simply because the build passes.

============================================================
21. PER-SUB-STEP ENGINEERING PROTOCOL
============================================================

For every numbered implementation sub-step:

1. Read the relevant approved inputs.
2. Implement the smallest safe, complete change.
3. Review your own diff.
4. Fix issues found.
5. Run:

   pnpm run typecheck
   pnpm run lint
   pnpm run build

6. Run the relevant targeted tests and affected-route checks.
7. Check Git status.
8. Confirm there are no secrets, unrelated files or private assets
   staged for commit.
9. Commit and push the completed work to the PL1 task branch,
   following the existing branch authorization.
10. Report a concise progress update.
11. AUTOMATICALLY CONTINUE to the next sub-step.

Do not wait for my permission to continue between sub-steps.

Never use blanket git add -A.
Never overwrite unrelated existing work.
Never use destructive Git operations to obtain a clean tree.
Never bypass Git hooks.

Use pnpm throughout.

If a check fails, diagnose and resolve it before continuing where
possible. Distinguish any verified pre-existing failure from issues
introduced by PL1.

============================================================
22. FINAL EXIT GATE — PL1-N
============================================================

Perform a full review of the entire feature diff against the latest
applicable main merge base.

Verify the complete feature, including:

- All member experiences
- All admin experiences
- All database permissions
- All private storage authorization
- All upload and download workflows
- Existing Program content
- Existing admin functionality
- Responsive and accessible behavior
- Empty, loading and error states
- Cross-session persistence
- All relevant regression checks

Run:

pnpm run typecheck
pnpm run lint
pnpm run build
pnpm run test:e2e

Use the existing repository's test configuration and any required
targeted verification scripts.

Run the relevant public-copy verification checks.

Complete:

- WORKFLOW.md section 9 — Local checks
- WORKFLOW.md section 10 — PR checklist
- WORKFLOW.md section 11 — Vercel Preview
- WORKFLOW.md section 12 — Merge readiness
- WORKFLOW.md section 13 — Rollback readiness
- WORKFLOW.md section 14 — Database protocol
- QA-CHECKLIST.md Part 1 and Part 2
- Relevant SECURITY-CHECKLIST.md sections

Verify CI and Vercel Preview when available.

Do not falsely report database, Preview, authentication or integration
checks that could not be performed.

============================================================
23. INDEPENDENT SECURITY AND CODE REVIEW
============================================================

This sprint is classified as RISKY under D-SYS-1 because it introduces
database changes, private files, access-controlled content and
administrative write operations.

An independent review is mandatory before merging.

Prepare the review brief using:

docs/CODEX-REVIEW-PROMPT.md
docs/templates/CODEX-REVIEW-PROMPT-TEMPLATE.md
.claude/skills/sprint-prompt/SKILL.md section F

Determine the exact immutable review range:

[MERGE_BASE_SHA]..[HEAD_SHA]

Use real full commit hashes.

Record the brief and subsequent independent review outcome at:

docs/code-reviews/PL1-program-library-review.md

The review must specifically address:

- Approval enforcement
- Admin authorization
- Server-side route isolation
- Streamed HTML and RSC data leakage
- RLS
- Database function authorization
- Draft and published visibility
- Private storage isolation
- Large file upload authorization
- Secure download issuance
- Unauthorized file replacement
- Unpublishing and stale access
- Input validation
- Secret handling
- Existing Program and admin regressions

Do not substitute self-review for independent review.

Do not merge with any outstanding Blocking finding.

If substantive changes are made after independent approval, request
a fresh review at the new head.

Prepare everything required for me to commission the independent
review if your environment cannot perform it directly.

============================================================
24. DOCUMENTATION AND FINAL HANDOVER
============================================================

Update the relevant project documentation in the same branch:

- docs/PROJECT-STATUS.md
- docs/ROADMAP.md
- docs/TECH-ARCHITECTURE.md where applicable
- PL1 database and storage instructions
- PL1 verification and rollback instructions
- Independent review brief

Record the sprint in the existing sprint-record format at the
appropriate completion stage.

Use accurate project status terminology.

Mark the sprint Ready for Review when implementation and applicable
checks are complete.

Do not mark it merged, production-verified or Done prematurely.

At the end, provide one clear handover containing:

1. Summary of everything implemented.
2. Final route map.
3. How members use the feature.
4. How administrators use the feature.
5. Files changed.
6. Database migration files.
7. Storage requirements and verified upload limits.
8. Exact manual actions still required, if any.
9. Test commands and results.
10. Visual QA results and screenshot locations.
11. Existing functionality preserved.
12. Any remaining risks or limitations.
13. Pull request link.
14. Vercel Preview link, when available.
15. Exact independent-review commit range.
16. Ready-to-copy independent review prompt.
17. Recommended deployment sequence.
18. Rollback instructions.
19. Final sprint status.

Suggested PR title:

feat(program): add the private Program Library and admin publishing

============================================================
FINAL OWNER INSTRUCTION
============================================================

The approved HTML prototype represents the product experience I want.

Your responsibility is to translate that approved experience into a
complete, secure, maintainable and production-ready implementation
within the existing Palestine House platform.

Keep the user experience simple.

Keep the design faithful.

Preserve everything that already works.

Do not introduce unnecessary features or complexity.

Complete all implementation sub-steps continuously without waiting
for my permission between them.

Do not stop after planning.
Do not stop after the frontend.
Do not stop after the database schema.
Do not stop after the first working collection.

Complete the entire agreed PL1 scope, verify it thoroughly, and
prepare it for independent review and owner-controlled deployment.

Begin now.
```

</details>

## Checks & results

- **typecheck ✅ · lint ✅ · build ✅** at every sub-step, at the first code head `7cdcb13`, and at the review-fix head `1b643bc`.
- **Copy checker** (`scripts/verify-public-copy.ts --without-delivery`): 45 checks, 0 failures; the library's folders are now in the private-shell scan.
- **CI:** install, typecheck, lint and build green; the blocking audit step is red on a new critical `cross-spawn` advisory (via `eslint`, dev-only) that this branch did not introduce (no dependency change; `main` has the same tree). PROJECT-STATUS §7 #24.
- **Launch Gate, full run on the Preview of `7cdcb13`** (non-production database): **186 tests, 183 passed at the first attempt, 3 passed on their automatic retry, 0 failed** (26.8 min). The three retries were `/bring-ph` page-load timeouts on the cold Preview in PG-004, PG-006 and PG-007, public pages PL1 does not touch; the previous full run passed them at the first attempt.
- **After review round 1, full run on the Preview of `1b643bc`:** **186 tests, 184 passed at the first attempt, 2 passed on their automatic retry, 0 failed** (20.2 min). The retries were PG-007 and PG-009, public-page timeouts on the cold Preview, outside PL1. Before it, the affected specs alone: J11 reaching the editor by clicking the Content admin card 1/1, `program-library.spec.ts` 26/26 on both viewports, `access-allowed` + `access-denied` 50/50 on both viewports.
- **After review round 2, full run on the Preview of `c584699`** (the round-2 code head; `358b8a8` adds only tests and docs, run from disk): **190 tests, 190 passed at the first attempt, 0 retries, 0 failed** (19.3 min), including PL-015 on both viewports and journeys J11 (PL-013/PL-014), J12 (PL-016) and J13 (PL-015). Before it, alone: `program-library.spec.ts` 28/28; J11, J12, J13 each passed after two of the new tests were corrected (the file route refuses covers by design; the admin area's 404 page arrives under a soft-404 200, as AC-006 records). Upload token lifetime and `Upload-Expires` are recorded as J11 annotations. TEST left at its baseline: two robot drafts, no files, no objects, roster unchanged. After that run, a fact-check of these docs against the code (four checkers, each finding challenged by a second agent) corrected several statements and found one test gap: J13 moved its entry to draft in the same save that removed its file, so its 404 did not show that a draft alone shuts the route. J13 now unpublishes with the file still attached and asserts the 404 and the member's "no" before removing the file; re-run on the same Preview (after re-signing the robots, whose stored sessions AC-010 ends): passed.
- **After review round 3, full run on the Preview of `94052a6`** (the round-3 code head; `21fb47d` changes only comments, rollback and verification SQL, tests and docs, and its tests were run from disk): **190 tests, 190 passed at the first attempt, 0 retries, 0 failed** (20.5 min). PL-010 was also run against the previous head's Preview and failed there ("Loading the library" sent to the pending account), so the new check catches the defect.
- **After review round 4, full run on the Preview of `50cc8b0`** (the round-4 code head; app code unchanged since): **191 tests, 191 passed at the first attempt, 0 retries, 0 failed** (21.0 min), including J14: the app's own upload token was refused as "already exists" (409) on both channels, and the overwrite-capable one was accepted by Storage and then refused with 403 once the guard saw the row (PUT 403; TUS 201 then 403). After `0042` and `c9319c8`, on that Preview: J11–J14 4/4 and `program-library.spec.ts` 28/28.
- **After review round 5, full run on the Preview of `7981b3a`** (app code unchanged since round 3): 174 passed at the first attempt, 2 passed on retry (PG-001 `/contact` and `/experience`, connection resets), 1 failed: CT-010 at 320 px (`toBeInViewport`, both attempts), outside PL1, which then passed 17/17 when its file was re-run. That failure stopped the `journeys` project, which depends on the browser projects, so its 14 did not run; re-run alone on the same Preview, **14/14** (9.4 min), J14 with PL-018 included: after the app removes the cover, bytes put back at the released path are refused to sign, download, info and list, `remove()` deletes exactly one object and a second finds none. After `6f873a3`: setup 3/3 and J14 1/1 on its Preview. TEST then held 0 library objects that nothing names.
- **Merge and live smoke, 2026-12-22.** #119 first (`610c4c7`), then `main` into this branch (`e79a059`, lockfile only), CI green, and the library's spec 17 of 17 on that Preview. The owner merged #118 as `03852a3`, and production served it a minute later. On the live site, read-only and signed in as nobody: **292 of 292 checks** (twelve gated addresses as HTML and as RSC, seven file and cover addresses, the upload origin in the CSP of the editor's pages only, fourteen refusals by the data API, the upload endpoint's browser preflight, the bucket's public address), the Morning Check, CI on `main`, and every production-safe verification `0037`–`0043` again. **Not covered: anything signed in.** Production has no robot accounts and the build side never writes there, so the owner's first real entry is what proves an admin's upload.
- **Production, 2026-12-22 (after the approval):** `0037`–`0043` applied to production by the owner (2026-12-22) and verified read-only by the build side the same day: every production-safe verification `0037`–`0043` `true` (`0037` check 5 `false` by design; its check 9 calls an internal helper that the read-only connection may not execute, so it was replaced by a direct count: 0 entries, 0 published), `0039` row 15 = 0 and row 13 = 0 mismatched, `0040` row 8 = 0 and row 9 = 3 approved admins, `0041` row 9 = 0, `0043` row 4 = 0 objects; 40 preset categories; the toolkit still 83 templates; all 28 library functions match TEST in security, settings, return type and grants, and in body once comments are set aside (TEST received `0039` with its comments stripped); the four Storage policies and `is_admin()` identical to TEST's.
- **Database, round 5 (TEST only):** `0043` applied (live function hash equals the repo body); `0043_verify_TEST_db_only.sql` widened after the adversarial check to every Storage object operation, **320/320 `bad=0`**; `0040` (45/45) and `0041` (38/38) re-run with `0043`, their harness setting the operation a real delete runs under (two `0041` checks now expect a refusal); `0039` and `0042` not re-run (they make no admin-session Storage read, so `0043` cannot change them). `0043_verify_PROD_safe_readonly.sql` all `true` on TEST, and read-only on production: rows 2–3 `true`, row 1 `false` and row 4 `n/a` (not applied, as expected); Storage's operation helpers have the same source hash on both projects. `0043`'s down rehearsed in a self-discarding block (restores `0041`'s function byte for byte); its new precondition checked read-only. TEST left with `0043` applied.
- **Database, round 4 (TEST only):** `0041` applied (its first attempt was rolled back by its own post-check, which expected the trigger's events in the wrong printed order: fixed and re-applied), then `0042`; probes `0039` (four tamper checks now expect the guard), `0040`, `0041` (38) and `0042` (17) all `bad=0`; every PROD-safe verification `0037`–`0042` run on the final TEST schema (expected exceptions only: `0037` row 5, `0039` row 15); `0041` and `0042` verifications read-only on production (absent state). `0042`'s down rehearsed in a self-discarding transaction; `0041`'s down not rehearsed (DROP confirmation expired); `supautils.drop_trigger_grants` read on both projects (postgres may drop triggers on `storage.objects`). TEST left as found.
- **Database, round 3 (TEST only):** `0040` applied; `0040_verify_TEST_db_only.sql` 45/45 `bad=0`; `0039_verify_TEST_db_only.sql` re-run with `0040` in place, 89/89 `bad=0`; `0040_verify_PROD_safe_readonly.sql` 9/9 `true` on TEST and run read-only on production (absent state, no error); row 8 tried on TEST with a temporary unstamped row inside a self-aborting block (named it); `0039`'s new down precondition refuses on TEST. **`0040`'s down rehearsal was prepared but not run**: the confirmation expired after 10 minutes. TEST left at its baseline.
- **Database, round 2 (TEST only):** `0039` applied; `0039_verify_TEST_db_only.sql` `bad=0`; `0039_verify_PROD_safe_readonly.sql` all `true` on TEST except row 15 (one non-robot unapproved account on TEST's roster; production has 0), and run read-only on production too (absent state, no error). Down rehearsed in a rolled-back transaction: no difference from a rebuild of `0037` + `0038`; one transitive fingerprint step needs a `DROP` confirmation that expired, and was not run.
- **Database (TEST only):** `0038` applied after round 1, its role probe returning exactly the expected message, its down run in a rolled-back transaction, its read-only verification `ok`. Before that, `0037` applied; the TEST-only role simulation and the production-safe verification as recorded in the files; the down rehearsed, fixed once, rehearsed again; the up re-applied. TEST left at its baseline: the one draft robot entry J11 reuses, no files, no objects, 40 categories.
- **Visual QA (PL1-M)** on the Preview at 320, 375, 390, 768, 1024, 1280×720, 1366×768, 1440 and 1920: the landing, Guides & Templates, the library home, all five collections, the details sheets, the home search, the admin hub, the manager for each collection, every editor (details, More details, + Add a category, access panel, inline error), an existing entry's editor and the publish confirm. 84 page × width checks, no sideways overflow. Screenshots are **outside the repo** (`../PL1-visual-qa/`, next to the repository folder), taken against clearly fake robot entries on TEST that were deleted afterwards.

## Deviations & learnings

- **The Launch Gate caught two real defects that every local check passed.** ① The manager's server page called `isSavedKind()`, exported from a `"use client"` module: Next turns such exports into client references, so the call throws at runtime and the page showed the error screen. Shared helpers a server page needs live in a plain module (`src/lib/program-library/saved.ts`). ② After creating a draft, the editor moved the address to `/[id]` with `history.replaceState`; the save's `revalidatePath` then refetched the *new* address, which is a different route, and the save never reached its upload. Do not change the address in the middle of a sequence of server actions that revalidate.
- **Visual QA caught three more:** contact icons stacked one per line in the shrink-to-fit actions column; a phone-width rule meant for button icons hid every contact icon; the details sheet's photo was lazy and arrived after the sheet. All fixed.
- **`storage.protect_delete`:** Supabase blocks a direct `DELETE` on storage tables. The down migration sets `storage.allow_delete_query` for its own transaction, and only after its guard proved the bucket empty.
- **Streaming duplicates:** a streamed page can briefly hold a hidden second copy of the editor, so the specs pick the visible one.
- **A CSP belongs to the page load, not the address** (review round 1). A path-scoped header only reaches a document loaded at that path, and Next's `<Link>` keeps the old document. Every way into a path with a different CSP must be a full page load, and a test must arrive the way a person does, by clicking, not with `goto`.
- **Never let the browser name what the server checks or deletes** (review round 1). The server re-reads the reservation from the database; the browser's copy is only compared against it.
- **A gate on the page is not a gate on its metadata or loading UI** (review round 3). `generateMetadata` and `loading.tsx` are sent before the page's own approval check, so they must check approval themselves or name nothing. The route's client bundles are public static assets in any Next.js app: gate only what the server renders.
- **A rollback must refuse to run out of order** (round 3, build-side check). A plpgsql trigger's dependency on columns is not recorded, so dropping them under a later migration's trigger succeeds silently and breaks every later write.
- **Storage RLS can tell operations apart** (review round 5). Storage sets `storage.operation` per request, and `storage.allow_only_operation` / `allow_any_operation` read it, so a policy can let a session delete an object without letting it read or sign it. A delete through `remove()` first asks the SELECT policy which objects the caller may see, and skips the rest silently: a cleanup needs SELECT under the delete's operation, not a general read.
- **A signed link outlives the policy that allowed it** (round 5, build-side check). Withdrawing a read stops new links only; one already signed is served by name as Storage's own role until it expires. Say "newly read or signed", and name the lifetime.
- **A signed upload token is not bound by RLS once minted** (review round 4). Storage writes it as its own privileged role and honours its upsert claim, so policies decide only who may mint one. What must hold for every writer belongs in a trigger on the table itself, scoped to identity columns so the platform's own maintenance still passes.
- **Run every earlier verification against the final schema, not only the new one** (round 4, finding 3).
- **A red check that comes from outside the sprint gets its own PR, merged first.** `main` then goes into the reviewed branch. Compare `git diff main...HEAD` before and after: if it is byte-identical, the approval stands.
- **Write and rehearse the post-merge smoke before the merge.** Against the old release only the new pages may fail, which proves the script and its speed while nothing is at stake.
- **Recorded for the owner (D-PL1-a, D-PL1-b):** migration `0037`; verification files named `0037_verify_*`; `next.config.ts` and `scripts/verify-public-copy.ts` touched under scope-change notes; FEATURE-LIST §I proposed; the new strings; "Others"; film defaults to Upload; oldest-first ordering; no Ctrl/⌘+K indexing.

## Follow-ups

- **One production check left:** the owner's first real entry (an upload by a signed-in admin), then row 4 of the `0043` verification after the first file is replaced or removed (must be 0) ([`program-library/DEPLOYMENT.md`](../program-library/DEPLOYMENT.md), step 7). Everything the owner had to do before the merge is done.
- **Possible later (PROJECT-STATUS §7 #32):** sign the upload check with the server's key so admin sessions never sign library objects; run the orphan sweep on a schedule.
- **Done separately:** the `cross-spawn` audit failure (§7 #24), PR #119, merged just before this one.
- **Covered by inspection only:** the race between an overwrite and the save, which the stamp's `FOR SHARE` lock closes (one database session cannot race it; J14 attacks after the save commits).
- **Not verified, by nature:** token renewal for an upload running past 2 hours (built and type-checked; exercising it needs an upload that long, PROJECT-STATUS §7 #25); a real multi-gigabyte film upload (it rides the same TUS path J11 proves with a small file, but its limit is the project's Storage setting), and a cover larger than 4.5 MB through the streaming cover route on Vercel.
- **Possible later:** index the library in Ctrl/⌘+K; a delete action for entries (there is none by design today).

