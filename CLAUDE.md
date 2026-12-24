# RapidReconciler-UI — Project Guide for Claude

A static HTML knowledge base for GSI RapidReconciler, published at
`https://docs.rapidreconciler.getgsi.com/` by an Azure App Service that serves a list of
folders, not the repository. GitHub Pages still serves the old name, `docs-dev`, until the
cutover (UI-271, see Deployment).

Three top-level landing pages at the repo root:

- **`rapidreconciler-help.html`** &mdash; the **customer-facing cover page**
  (Help portal). Three destination cards: University, Help Desk, Export
  Analyzer. The in-app Help button and external links target this page.
- **`rapidreconciler-hub.html`** &mdash; the **internal staff hub**. Holds
  the welcome card + sign-in form (legacy SPA credentials, no SSO). On
  submit, redirects to the launchpad. Not customer-facing.
- **`rapidreconciler-launchpad.html`** &mdash; the **post-sign-in
  launchpad**. Tiled grid of authorized destinations (Demos / Products /
  Workflows for internal users; Products / Training / Documents for
  customers). Reads `localStorage.rrv8.token` + `rrv8.viewMode`; bounces
  back to the hub if neither is set. Sign out from the user-menu chip
  clears both and returns to the hub.

---

## Folder structure

```
RapidReconciler-UI/                  ← repo root
├── rapidreconciler-help.html        ← customer-facing cover (3 destination cards)
├── rapidreconciler-hub.html         ← internal staff hub: welcome + sign-in
├── rapidreconciler-launchpad.html   ← post-sign-in launchpad (tiled grid, viewMode-filtered)
├── release-notes.html               ← auto-updated by GHA on push to main
├── 404.html                         ← GH Pages fallback for missing-repo-name URLs
├── CLAUDE.md                        ← this file
│
├── .github/
│   ├── scripts/
│   │   ├── update_release_notes.py  ← prepends Release-Note: trailer content to release-notes.html
│   │   └── update_doc_dates.py      ← injects per-file last-commit date into each customer doc
│   └── workflows/
│       ├── refresh-indices.yml      ← regenerates the 3 search-index JSONs
│       ├── update-release-notes.yml ← runs update_release_notes.py on push to main
│       └── update-doc-dates.yml     ← runs update_doc_dates.py on push to main
│
├── HelpDesk/                        ← Help desk: scenario search + Helpdesk Tech home
│   ├── troubleshooting.html         ← canonical Help Desk (techs + customers)
│   └── start-here-helpdesk-tech.html ← Helpdesk Tech onboarding
│
├── Tools/                           ← In-browser utilities (third surface on the help page)
│   └── analysis-workbook.html       ← Drop-an-xlsx → formatted analysis workbook generator (8 templates)
│
├── Scenarios/                       ← One HTML file per troubleshooting scenario
│   ├── scenarios-index.json         ← search index (built by CI from the pages)
│   ├── scenario-template.html       ← template for new scenarios
│   └── scenario-*.html              ← one page per scenario (11 on 2026-10-01)
│
├── RRUniversity/                    ← PUBLIC: customer-facing KB + Help
│   ├── rapidreconciler-university.html  ← KB landing + per-module search
│   ├── help.html                    ← redirect shim → ../HelpDesk/troubleshooting.html
│   ├── getting-started-with-rapidreconciler.html
│   ├── ui-reference.html
│   ├── search-index.json            ← ~290 sections across the 35 RR University docs (~1.2 MB)
│   ├── build-search-index.py        ← regenerates search-index.json (Python)
│   ├── administrator-*.html         (Administrator module)
│   ├── inventory-*.html             (Inventory module — 10 docs)
│   ├── po-receipts-*.html           (A/P module — 3 docs)
│   ├── transfer-order-*.html        (Transfers module — 3 docs)
│   └── start-here-{inventory,ap,transfers,administrator}.html
│
├── GSIRRTech/                       ← INTERNAL: install + product engineering
│   ├── tech-team.html               ← 3 tech role cards (DBA, Network Tech, DB Developer)
│   ├── tech-client-management.html  ← workflow: install → go-live
│   ├── start-here-{dba,network-tech,developer}.html
│   ├── installing-production-database.html
│   ├── using-valc.html
│   ├── certificate-management.html
│   ├── install-troubleshooting.html ← search hub for install scenarios
│   └── install-scenarios/           ← 16 install scenario pages
│       └── scenario-*.html
│
│   Note: Helpdesk Tech onboarding lives in HelpDesk/. server-migration.html
│   lives in RRUniversity/.
│
├── GSIRRSales/                      ← customer-facing sales documents
│   ├── rr-fact-sheet.html
│   ├── rr-provisioning.html
│   ├── rr-installation-prep.html
│   ├── rr-self-guided-tour.html     ← also rr-assist-self-guided-tour, inventory-tour
│   └── rr-v8-capability-guide.html
│   (VLC-398, 2026-12-13: the sales process is VALC's Sales Process page, for the
│   Sales role. The flowchart, Intro, PoC playbook, battlecard and discovery call
│   guide left this folder; the battlecard, the discovery call guide and the
│   contract templates are served by VALC only, never here.)
│
├── Compliance/                      ← SOC 2 attestations (PDFs)
│   ├── SOC2-Bridge-Letter.pdf
│   └── SOC2-Type2-Report.pdf
│
└── docs/                            ← INTERNAL: repo-side planning + design notes
    └── plans/                       ← saved plans for deferred features — read on session start
        ├── analyzer-disclaimer-and-feedback.md
        ├── dmaai-system-context.md
        └── rapidreconciler-db-bootstrap.md
```

---

## Link path rules — read this before editing hrefs

**The hub lives at the repo root**, not in a `Hub/` subfolder. Get path
prefixes right depending on which file the link is in:

| Source file location          | Linking to a sibling folder file        | Use this href                          |
|-------------------------------|-----------------------------------------|----------------------------------------|
| Repo root (the hub)           | `HelpDesk/troubleshooting.html`         | `HelpDesk/troubleshooting.html`        |
| Inside any subfolder          | `HelpDesk/troubleshooting.html`         | `../HelpDesk/troubleshooting.html`     |
| Inside `HelpDesk/`            | The hub itself                           | `../rapidreconciler-hub.html`          |
| Inside `HelpDesk/`            | A scenario file in `Scenarios/`         | `../Scenarios/scenario-foo.html`       |

**Never write `../FOLDER/file.html` from the hub** (which is at root) — the
`../` traverses above the repo and the URL drops the `RapidReconciler-UI`
segment, producing 404s.

**Never write `/RapidReconciler-UI/...`** absolute paths — works only on the
deployed site, breaks every other context.

---

## Architecture: Customer-facing cover page

`rapidreconciler-help.html` is the landing page customers see when they
click the in-app Help button (via the `RRUniversity/help.html` redirect
shim) or open the public Help portal.

- **Wordmark banner** with brand, `HELP` + `Beta` pills, a `Take the
  90-second tour` button, and a `Release notes` link (pill, mirrors the
  tour button styling so they read as a pair).
- **Split hero** &mdash; title/lede on the left, a 3-card fanned product
  collage on the right (hidden under 960px). Below the lede is a
  **persona-chip row** (`.persona-chips`) with three chips: *I am using
  the application*, *I am supporting the application*, *I need to
  analyze an export*. Each chip has a `data-target` (`university` /
  `helpdesk` / `analyzer`).
- **3 destination cards** (`.destination-card`) for University, Help
  Desk, and the Export Analyzer. Each card carries a matching
  `data-card` attribute so the chip handler can find it.

**Chip → spotlight behavior**: clicking a chip adds `.has-spotlight` to
the `.destinations` container and `.is-spotlit` to the matching card.
CSS dims the non-spotlit cards to 38% opacity + desaturate and gives
the chosen card an accent-colored glow ring with a slow pulse
(`@keyframes persona-pulse-*`). Re-clicking the active chip clears the
state. Respects `prefers-reduced-motion`. When editing cards, **preserve
the `data-card` attribute** &mdash; without it the chip can't find the
card to spotlight.

---

## Architecture: Hub

`rapidreconciler-hub.html` is intentionally minimal:

- **Topnav** with brand + 3 links: RR University, Help Desk, (Documents
  scrolls down)
- **Hero** with title/lede + a "What's inside" glass card with 5
  destination links: See the product, Sales Roles, Tech Team, RR
  University, Help Desk
- **Stats band** (24 / 6 / 2 / 12+)
- **Footer**

The hub does NOT embed roles, scenarios, or compliance documents. Each lives
on its own per-team page.

The two SOC 2 PDFs are linked from the launchpad's customer-only
**Documents** section (`rapidreconciler-launchpad.html`) as direct
`Compliance/*.pdf` links. That launchpad gate is client-side only, so
**both PDFs are publicly downloadable** from the Pages site. That is
deliberate (owner ruling 2026-11-02, when the April 2025 &ndash; March
2026 report and the June 23, 2026 bridge letter replaced the previous
pair). Replace the files in place under the same names when a new report
lands, so the links keep working.

---

## Architecture: Per-team role pages

- `GSIRRTech/tech-team.html` — 3 tech role cards (RR DBA, Network Tech, DB
  Developer). Hero links to: Tech Workflow, Install Reference, Help Desk,
  Certificate Management. The Helpdesk Tech role is intentionally excluded —
  it's a triage role (not workflow execution), so its onboarding doc and
  daily tool both live on the Help Desk page.

There is no sales landing page on this site. The sales team works from VALC's
Sales Process page (`/valc/sales`, the Sales role, VLC-398): one tab per offering
(demo, proof of concept or trial, new customer, V7 upgrade, server migration) and the document
library, which links the customer-facing `GSIRRSales/` pages here.

Each tech role card uses the original `entry-card` format with VIEW DETAILS →
start-here doc and WORKFLOW → workflow doc footer links.

---

## Architecture: Help Desk page

A single search-first page serves both techs and customers:

- **`HelpDesk/troubleshooting.html`** — the canonical Help Desk. Sibling
  `start-here-helpdesk-tech.html` is the Helpdesk Tech onboarding doc;
  sibling `log-analyzer.html` is the agent-log / browser-console paste
  triage tool. Both are linked from the welcome banner with internal-leaning
  labels — customer visitors self-filter past them.
- **`RRUniversity/help.html`** — a thin auto-redirect shim
  (`<meta http-equiv="refresh">` + `window.location.replace`) pointing at
  `../HelpDesk/troubleshooting.html`. The deployed RapidReconciler app has
  its in-app "Help" button hard-baked at this URL, so the path is preserved
  forever as a redirect — never restore a separate customer-facing page
  here.

The page:

- Hero has a 6-row textarea (paste-friendly — Copilot-summarized emails,
  pasted error messages). Search debounce: 180ms.
- **Default state**: Common scenarios panel shows 6 hand-picked cards. The
  6 cards are the only scenario cards in the HTML; the other scenarios live
  solely in `scenarios-index.json` and surface via search.
- **Search state**: Common scenarios panel hides; results panel shows a flat
  list of matching scenario titles + category pills. Source:
  `../Scenarios/scenarios-index.json` (lazy-fetched on first search, cached
  for the session). A race-condition guard discards stale renders if the
  user keeps typing.
- Clicking a result navigates to the destination scenario page.

The RR University search is **scoped to RR University only** (handled on
`RRUniversity/rapidreconciler-university.html`). The Help Desk page searches
**scenarios only**. Each page has one focused search index, no parallel
multi-source fetching.

**To add or swap common scenarios**: toggle the `data-common="true"`
attribute on a scenario card in the HTML. To add a card, copy an existing
one's structure and update the slug/title/category/data-search.

**Scenarios are designed for runbook-style content**: each scenario page
should contain self-resolution steps for a customer, plus an "If it still
doesn't work, escalate to RR support" block. Older scenarios use the
description / possible solutions / related format and will be migrated to
runbooks gradually.

---

## Architecture: RR University

`RRUniversity/rapidreconciler-university.html` is the public KB landing page
with module-aware search:

- **4 role cards** (Inventory / RNV / Transfers / Administrators), each with
  an "Include in search" toggle. Default: only Inventory ON; persisted to
  localStorage as `rru-search-filters-v1`.
- **Module → filename prefix mapping** for filtering:

  | Role card       | Filename prefix    | Docs |
  |-----------------|--------------------|------|
  | Inventory       | `inventory-`       | 10   |
  | RNV (key `ap`)  | `po-receipts-`     | 3    |
  | Transfers       | `transfer-order-`  | 3    |
  | Administrators  | `administrator-`   | 2    |

- **General docs** (no prefix — `start-here-*`, `getting-started-*`,
  `ui-reference.html`) are always visible regardless of toggle state.
- **Search results** render as a 2-tier tree: doc title → section anchors.

---

## Search engine split

Two engines, deliberately:

- **RR University** (`RRUniversity/rapidreconciler-university.html`) uses
  **Lunr.js** with stemming, default English stopwords, and a 3-tier matching
  fallback (strict AND of non-stopword tokens → AND with prefix wildcards on
  ≥4-char tokens → OR with wildcards as last resort). Right tool for ~273
  doc sections with relevance scoring and stemming.

- **The two scenario-search pages** — `HelpDesk/troubleshooting.html` and
  `GSIRRTech/install-troubleshooting.html` — use a **custom matcher**:
  tokenize → strip apostrophes → drop short tokens → drop English stopwords
  → require all remaining tokens to appear in the scenario's `data_search`
  field. Falls back to literal substring match if every token was a stopword.
  Sufficient for small flat indices (10-14 records each) with hand-curated
  `data_search` blobs. Do NOT add Lunr to
  these pages — the custom matcher is intentional.

Behavior across the two scenario-search pages must stay aligned. If you
change the matcher logic on one, change it on the other.

---

## search-index.json regeneration

`RRUniversity/search-index.json` is built from RR University HTML files by
`RRUniversity/build-search-index.py`. The script extracts every `<section>`
or heading-anchored block and emits a record:

```json
{
  "id":            "doc.html::section-anchor",
  "url":           "doc.html#section-anchor",
  "page_title":    "Document Title",
  "section_title": "Section Title",
  "body":          "concatenated searchable text"
}
```

**Regeneration constraint**: this repo's owner cannot install Python locally
(company policy). Two options:

1. **GitHub Actions** (recommended): set up a workflow that runs the script
   on push to `RRUniversity/` and commits the regenerated index back. No
   local Python required.
2. **Manual**: regenerate in a Python environment elsewhere and drop the new
   `search-index.json` into the repo.

`Scenarios/scenarios-index.json` is generated similarly — same constraints
apply.

---

## Release notes (auto-published)

`release-notes.html` at the repo root is the customer-readable changelog
linked from the cover page's wordmark banner. Entries are appended
**newest-first** by `.github/workflows/update-release-notes.yml`, which
runs `.github/scripts/update_release_notes.py` on every push to `main`.

**Publish model: opt-in via `Release-Note:` trailer.** A commit only
produces a release-notes entry if its body contains a `Release-Note:`
trailer. The trailer's content (the text from the colon up to the first
known trailer like `Co-Authored-By`, the next commit of a squash body,
or GitHub's `---------` rule, whichever comes first)
becomes the entry text &mdash; the commit subject and main body are NOT
published. This keeps engineering-detailed commits (which often contain
customer doc numbers, dollar amounts, file names, etc.) off the customer-
facing page; authors write a deliberately customer-safe note in the
trailer.

A commit with no `Release-Note:` trailer is silently skipped.

Trailer formats supported:

```
Release-Note: One-line customer-safe summary of what shipped.
```

```
Release-Note:
- One bullet per change; this renders as a list item.
- A bullet may wrap onto the next line, and the wrapped
  line continues the same item.
```

```
Release-Note:
Multi-paragraph notes are also fine — everything from the colon to the
first trailer line becomes the entry. Blank lines separate paragraphs.

Co-Authored-By: ...
```

**A squash carries every branch commit's message** (`COMMIT_MESSAGES`), so
until HK-50 (2026-11-03) a trailer in any commit but the last published the
commits after it. On 2026-10-20 #807's entry carried a fix commit's subject,
two `Co-Authored-By` lines and the `---------` rule. The note now ends at the
next `* <subject>` entry, and `test_update_release_notes.py` covers both
orders. A bullet written with `* ` after a blank line would end the note too;
the renderer only knows `- ` bullets anyway.

Bullets are the house style. Until UI-208 (2026-10-02) the renderer joined every
line of a block with spaces, so a bulleted note published as one run-on `<p>`.
`.github/scripts/test_update_release_notes.py` covers it, and
`check-release-notes.yml` runs that on every PR.

The script:

- Walks `github.event.before..github.sha` (or `HEAD~1..HEAD` on manual
  dispatch).
- Skips commits whose message contains `[skip release notes]`,
  `[skip-release-notes]`, or `[skip ci]`, or whose subject starts with
  `chore: refresh search indices` or `chore: append release notes`.
  (These filters win even if a `Release-Note:` trailer is present.)
- For each remaining commit, extracts the `Release-Note:` trailer
  content. **No trailer = no entry.**
- HTML-escapes the trailer content and inserts a new
  `<article class="rn-entry">` block immediately after the
  `<!-- RELEASE_NOTES_INSERTION_POINT -->` marker.
- **Caps the page at `MAX_ENTRIES` (currently 10 for dev; lift back
  to 100 when shipping to customers)** &mdash; after each prepend,
  trims the oldest articles past the cap so the file doesn't grow
  unbounded. The cap was lowered during analyzer iteration to keep
  the page short and easy to scan; nobody's reading it as a customer
  changelog yet.
- Commits with `chore: append release notes [skip release notes][skip ci]`
  to prevent feedback loops.

**To publish a release-notes entry:** include a `Release-Note:` trailer
with deliberately customer-safe wording. The commit subject and body can
contain whatever engineering detail you want.

**To keep a commit out of release notes:** just omit the trailer (the
default). For belt-and-suspenders on a chore commit, also add
`[skip release notes]` to the message.

---

## Common pitfalls

- **Adding `../` to a hub link.** The hub is at root; this dumps the visitor
  out of the repo on click.
- **Modifying `troubleshooting.html` cards directly.** Cards are display-only
  for the 6 commons. Search reads from the indices. Don't try to add a
  17th card to the HTML — add it to `scenarios-index.json` instead.
- **Quoting more than 15 words from any source.** Standing content rule for
  RR University and any external citation.
- **Tier-based language.** The "Tier 1 / Tier 2 / Tier 3" framing was
  retired across the project. Don't reintroduce it.
- **Removing tracked attributes when editing cards.** `data-search`,
  `data-common`, `data-category` drive search/filter logic on Help Desk
  cards; `data-card` (on cover destination cards) and `data-target` (on
  cover persona chips) drive the spotlight handler. Preserve all of
  these when editing card markup.
- **Real customer-identifying data goes nowhere in this repo.** The
  repo is **public** on GitHub. Anything tracked here — customer-
  facing pages in `RRUniversity/` and `HelpDesk/` rendered to the
  GitHub Pages site, internal-only docs under `AnalysisGuides/`,
  scripts under `Tools/queries/`, and the source HTML of the
  analyzer itself — is readable by anyone who finds the repo.
  Don't paste real customer account numbers (a 7-digit business
  unit joined to a 6-digit object, with or without a subsidiary),
  branch / company numbers, doc numbers, item numbers, order
  numbers, batch numbers, or real customer names into prose,
  tables, callouts, examples, or code comments. Use clean fictional
  generics (`5000.140000`, `100.5100.MKTG`, `MFG01.4220`) that
  demonstrate the same concept without tracing back to a real
  customer. **`Acme` is fictional and safe to use** as the stand-in
  customer name (owner ruling 2026-08-03; it matches the
  data-hygiene reminder in `RRV8/WORKFLOW.md`). It was previously
  listed here as a real name to avoid, which contradicted that
  reminder and made the `RR F4095 Acme.xlsx` / `jde-dmaais-analyzed-acme.xlsx`
  fixture names look like a leak. They are fine as-is.
- **This rule covers REAL identifiers only &mdash; and a fictional one
  must come from the reserve below, or nobody can tell the difference**
  (owner ruling 2026-09-17, HK-19). The rule above says "real" three
  times, so a scrubbed value has never been a breach. The problem is
  that **`80003`-synthetic and `80003`-real are the same five digits**:
  HK-19 counted 53 occurrences, called them real customer identifiers,
  and escalated &mdash; they were post-scrub synthetic the whole time.
  Nothing in the value said so. So fictional values are drawn from
  declared ranges, and `Tools/check_identifier_namespace.py` asserts
  that every identifier-shaped value in the repo sits inside one:

  | Class | Reserved | Where it comes from |
  |---|---|---|
  | Company | `00000`, `99999` | JDE structural, kept by every scrub map |
  | | `3XXXX` | the demo3 curated map |
  | | `8XXXX` | the demo1/demo2 generated map |
  | | `9XXXX` | **hand-written docs and tests &mdash; use this one** |
  | Business unit | `9......` (high range) | the base scrub generator |
  | | `BXXXXXX` &middot; `PXXX` | the demo2/demo3 &middot; demo1 generators |
  | | `MFG01`, `5000`, `100` | the short generics named above |

  ⚠ **Prefer `9XXXX` when inventing a company for a doc or a fixture.**
  `3XXXX` and `8XXXX` are scrub OUTPUT &mdash; they name rows that exist
  in a demo database, so borrowing one implies a system state.

  ⚠ **The gate does NOT cover document numbers or amounts.** The scrub
  excluded those on purpose (`05a_bu_co_maps.sql` says so), and a real
  amount has no fictional shape to check against. Item, order, branch
  and batch numbers have no reserve yet either. Those stay author
  discipline &mdash; the same caveat `check_compat_floor.py` carries.
  It also reads a company number only where a label sits beside it; a
  bare five digits is also a port and a row count.
- **Test fixtures with real customer data are gitignored, not
  committed.** `Tools/_test_corpus/fixtures/` is in `.gitignore`.
  Customer F4095 extracts, Transaction Detail / Item Ledger
  exports, and any other workbook produced by the `Tools/queries/`
  scripts stay on the local machine only. The analyzer's
  auto-rehydrate fixture list in `Tools/analysis-workbook.html`
  silently falls through when those files aren't present, so the
  deployed site loses no functionality. If you produce a new
  fixture and need to share it with a teammate, hand it over
  out-of-band — don't try to commit it.

---

## Style & content conventions

- **Voice**: present tense, second person ("you click", not "the user
  clicks"). Concise, no filler.
- **Code in HTML**: `<code>` for any literal command, path, env var, role
  name like `rrsupport@getgsi.com`, or button label.
- **Em dashes**: written as `&mdash;` in source.
- **Headings**: `<h1>` for page title, `<h2>` for major sections, `<h3>`
  for subsections. Each section should have an `id` for deep linking.
- **Fonts**: Open Sans for body, Source Sans 3 for headings (loaded from
  Google Fonts at the top of every standalone page).
- **Color tokens**: defined in `:root` at the top of each file. Navy
  (#1f2d4a) is the primary brand color; sales = navy, tech = green/teal,
  helpdesk = orange, certificate = orange, db = teal.

### Doc-chrome template (use this for every new doc page)

Customer- and internal-facing doc pages (RRUniversity, Scenarios,
HelpDesk, GSIRRTech, GSIRRSales) share a single header-template
loader: `Tools/doc-chrome.js`. New docs must opt into it instead of
inlining a header block. The minimal shape:

```html
<link rel="stylesheet" href="../Tools/doc-header.css">
<script defer src="../Tools/doc-chrome.js"></script>
</head>
<body data-doc-type="reference">   <!-- howto | reference | runbook -->

<header class="doc-header" data-doc-chrome>
  <span class="doc-last-updated">Last updated
    <time datetime="2026-05-20">May 20, 2026</time>
  </span>
</header>
```

- `data-doc-type` on the body picks the pill text + SVG icon and the
  accent-stripe color (`howto` = blue, `reference` = navy, `runbook`
  = orange). The loader uses this attribute to render the right pill.
- `Scenarios/scenario-template.html` is the canonical starter. Copy
  it when creating a new scenario.
- For docs at deeper paths (e.g. `GSIRRTech/install-scenarios/`),
  adjust the relative paths to `../../Tools/...`. The loader derives
  image URLs from its own script src so logos resolve correctly
  regardless of folder depth.
- Leave the `<time>` element inline -- `.github/scripts/update_doc_dates.py`
  scans the source HTML for the literal `<span class="doc-last-updated">`
  + `<time>` so the GHA can stamp it on push. The loader preserves
  the existing span when generating the rest of the header.
- **Exception**: the destination/landing pages
  (`rapidreconciler-help.html`, `RRUniversity/rapidreconciler-university.html`,
  `HelpDesk/troubleshooting.html`, `HelpDesk/log-analyzer.html`,
  `Tools/analysis-workbook.html`) use the **welcome-banner template**
  (`Tools/welcome-banner.css`) instead -- different design language
  for surface-level pages. Don't mix the two on the same page.
- **Exception**: a few GSIRRSales sales-playbook docs
  (`rr-installation-prep`, `rr-provisioning`; `rr-discovery-call` too, which
  VALC serves since VLC-398)
  use a bespoke playbook-style header (`doc-header-titleblock` +
  `doc-header-eyebrow` + `doc-header-title` + `doc-header-subtitle`).
  Don't migrate those to the standard template without explicit
  sign-off -- they're intentionally different.

### Export Analyzer output mantra

The Transaction Detail / DMAAI / Cardex / etc. patterns render WHAT
/ WHY / HOW cards inside an `.xlsx` workbook. Audience is a JDE-
versed analyst, not a layperson. Keep that voice:

- **Self-check before any analyzer change ships: "all signal, no
  noise" (the GSI tagline).** For every WHAT, WHY, HOW, header
  strip, footer band, disclaimer, evidence section, and field
  shown on the analysis tab, ask: is this signal the analyst will
  use, or noise they'll learn to skim past? Boilerplate disclaimers
  that repeat on every report are noise. Percentages that don't
  measure materiality are noise. Pattern labels repeated in the
  strip AND in a "Pattern: X" line below the headline are noise.
  Sections an analyst stops reading after the first encounter
  (because the same text shows every time) are noise. If a field is
  going to make the analyst scroll to the source sheet to get the
  rest of the picture — like an orphan-row diagnosis that names
  the account but not the item — that's signal missing, not noise.
  Apply the test on every output change.

- **Short and to the point.** Prose paragraphs are harder to scan
  than bullets. Default to bullet lists for WHAT and WHY; reserve
  prose for HOW where the JE itself reads best as a labeled block.
- **WHAT and WHY are bullet lists.** Each bullet is a fact or a
  cause. No "fingerprint of" / "this is the signature of" / "the
  reason is" scaffolding — the analyst can recognize patterns from
  the data.
- **WHY suggests only a couple of likely causes**, not an
  exhaustive enumeration. Pick the top 1-2 root-cause candidates
  for the doc-type / pattern combination. Add a third only when
  the data signals push it into the running (e.g. twin-row
  detection ruling out two of four causes).
- **Assume JDE fluency.** Don't parenthetically expand R31802A,
  R42800, DMAAI, F4111, F0911, AAI, etc. — the analyst knows them.
  The first occurrence in a doc can get an inline expansion if
  context warrants; subsequent uses don't.
- **Plain-name fallbacks when an F4095 lookup misses.** The RR
  "JDE DMAAIs" extract filters F4095, so an account lookup against
  the preloaded data may legitimately miss rows that exist in JDE
  (the analyst would find them via direct DB Browser). When the
  resolution falls back, use the proper JDE account name (e.g.
  "Work in Process" for AAI 3120) so the JE reads as plain English
  rather than a placeholder like `[no F4095 match for this routing]`.

---

## Deployment

- **Site URL**: `https://docs.rapidreconciler.getgsi.com/`. Link relatively inside the
  site, and use that name from outside it (VALC, the Agent, `v8-release.properties`,
  emails). **Never write the `github.io` address, or `docs-dev`**: GitHub Pages answers
  both until it is switched off. `CNAME` keeps `docs-dev` until then, because Pages needs it.
- **How it deploys (UI-271).** The App Service (`RapidRec-App-Docs`, Windows/IIS) is
  private, so GitHub's runners cannot reach it. The dev box deploys `main` within about 5
  minutes of a merge: `Tools/docs_site_deploy.py`, run by `ship.py sync`, signed in as
  that VM's managed identity. It serves only the publish list in
  `.github/scripts/build_docs_site.py`, which `deploy-docs-site.yml` checks on every PR.
  `python Tools/ship.py docs` says what is live, `--now` deploys at once, and a failure
  is a `!! DOCS SITE` line at session start. Until Pages is switched off it still
  publishes the whole repository, `CLAUDE.md`, `docs/` and `Tools/` included.
  - **A new page in a listed folder publishes by itself.** A new folder, or a
    new file under `Tools/` that a page loads, must be added to the list. The
    build refuses when a published page loads or links a repo file that is not
    published, when a V8 release's links to the docs are not published, and
    when a published file names `github.io`.
  - It also refuses a published page that links or loads a file the repository does
    not have at all (UI-272, which cleared the 35 that piled up while the check only
    printed them). When you rename or remove a page or image, repoint its links in the
    same change. The one exception is a reference into a private `_` or dot path,
    which is never published: the Export Analyzer's gitignored dev fixtures under
    `Tools/_test_corpus/`. Those are listed, not fatal.
  - The site root `/` serves `rapidreconciler-help.html` (`web.config`). Pages
    rendered `index.md` with Jekyll there; the App Service runs no Jekyll.
- **404 handler**: `404.html`. It strips an old `/RapidReconciler-UI/` prefix on
  the same host and otherwise says the page was not found. (It used to send every
  miss to `github.io`, which looped on `docs-dev`.)
- **No build step required** for HTML/CSS/JS edits — push, and the site
  serves the change.
- **Search index regeneration** is the only build step; see above.

---

## Workflow

- **Check v359 before designing anything new.** v359 (the legacy
  `rr-valc-agent.jar` broker + the Services jar at
  `C:\Program Files\Rapid Reconciler\files\359\` + the Azure VALC SPA
  at `staging-valcspa.cloudapp.net`) is the canonical spec for auth,
  endpoint request/response shapes, JWT claim names, password policy
  enforcement, business logic, and sign conventions. The customer-
  facing docs describe intended behavior but glaze over edge cases.
  Designing fresh against the customer doc or intuition produces
  plausible-but-wrong choices — Jackson silently drops unknown JSON
  fields, so a mismatched key gives a degraded-but-plausible response
  with no error. **Mine the jar with `javap`** (recipe in
  `RapidReconciler-Agent/docs/jar-mining.md`), **observe DevTools**
  on the live staging SPA, or **decode a real JWT** in
  `localStorage.rrv8.token` BEFORE writing the new code. Skip this
  rule only when building something v359 genuinely doesn't have
  (e.g. the Janitor cleanup task — no v359 analog). Saved as
  [`feedback_check_v359_first`](../../../.claude/projects/C--source-repos-RapidReconciler-AI/memory/feedback_check_v359_first.md).

- **Work on a worktree branch and squash-merge to main when a chunk is
  release-worthy.** Don't commit directly to main during multi-task
  sessions. Accumulate multiple per-step commits on the worktree branch
  (e.g. `claude/<adjective-name>-<sha>`), then squash-merge to main as
  a single commit whose subject + body describe the released change.
  That squash commit becomes one entry in `release-notes.html`. Trade-
  off accepted: one extra merge step at the end vs. the noise of many
  per-step commits in main's history and in the release-notes page.

- **Hold commits by default; batch into logical chunks.** Don't
  commit after every small edit, and don't proactively offer to
  commit when a chunk wraps. Accumulate changes in the worktree
  until the owner explicitly says "commit." The only exception is
  when the working tree is genuinely getting unwieldy (many files
  touched across unrelated concerns, or the diff is too large to
  describe in a coherent commit message) — at that point, surface
  the situation and propose a checkpoint. Routine sequences of
  edits don't need permission to keep going; the owner reads the
  diff at commit time, not after every edit.

- **When the owner says "commit," commit and run `Tools/ship.py` —
  don't pause to ask whether to push, and don't sit on CI (2026-12-17).**
  From the worktree: `git commit` (the `Release-Note:` trailer goes in
  the **commit message**); the row's section says what it waits on once
  this merges (`**Verify after:**`, `**More to ship:**`, a `Yours:` cell,
  or it is closed: HK-57, and `ship.py` refuses otherwise); then
  `python C:/source/repos/RapidReconciler-AI/Tools/ship.py`
  (`--title` when the branch has several commits). It pushes, opens or
  reuses the PR, waits about a minute for the checks to *register*, and
  turns on GitHub auto-merge: GitHub squash-merges when the ruleset's
  required checks pass and never on a red or missing one. The session
  is then done. It waits in the foreground only when GitHub can't be
  trusted with the merge, and says why: a path-filtered check that
  isn't required (`fingerprint`, `cards`) ran on this PR. (DB has a
  ruleset too since 2026-12-17; see the workspace `CLAUDE.md`.) A red check stops it and the
  PR stays open; `open-prs.py` marks it `FAILING`. Bots, Dev, the main
  clone and merged branches are the sync task's job (below), not the
  session's. Only stop to ask on a genuine obstacle (conflict, red
  check, destructive prompt). **In the Valc repo `ship.py` queues
  instead (VLC-445):** it pushes the branch, opens no PR, and VALC's
  Release ships the queue as one PR; `--now` opens the PR at once. See
  the workspace `CLAUDE.md`.

- **⚠ A trailer in the PR body never publishes.** This repo squashes
  with `squash_merge_commit_message = COMMIT_MESSAGES` (measured
  2026-10-31 with `gh api repos/RapidReconciler/RapidReconciler-UI`):
  the squash commit's body is the branch's commit messages, and the
  PR description is dropped. UI #966 put its trailer only in the PR
  body; `update-release-notes.yml` ran green and said "Nothing to
  publish". The bullet above used to say "trailer in the body" of the
  PR, which is how that happened. Put the trailer in the commit
  message. Copying it into the PR body as well is harmless. Before
  merging, `git log -1 --format=%B` on the head commit should show it.

- **The CI gate is enforced by GitHub now, and the four bullets below
  are why `ship.py` reads check runs the way it does (2026-12-17).**
  `main`'s ruleset (22760277) requires every check that reports on an
  ordinary PR: `callsites`, `namespace`, `parsecheck`, `botmerge`,
  `build`, `selftests`, `renderer`, `packager`. A new PR-triggered workflow must be
  added to the ruleset, or auto-merge will not wait for it; `ship.py`
  catches a registered non-required check and waits in the foreground
  instead, but only for that PR. If you merge by hand for any reason,
  the four bullets below still hold.

- **The CI gate is a STOP, and it has to be gated on the exit code,
  not chained after it (HK-8, 2026-09-03).** Valc PR #224 merged while
  its `scan` check was failing because the wait-loop and the merge were
  joined with `;`. Measured the same day: `gh pr checks` returns **1**
  on a failing PR (#224), **0** on a passing one (#223), and `8` while
  checks are pending. Use `&&` or an explicit `if`, and **never pipe
  the command** — `gh pr checks 224 … | head` reports `exit=0` on the
  red PR because `$?` carries `head`'s status. A red check is one of
  the genuine obstacles this flow already exempts: surface it, name
  the failing check, and let the owner decide. Merging past it is
  never Claude's call.

- **⚠⚠ `no checks reported` NO LONGER MEANS "merge". Corrected
  2026-09-10, and the change that broke the old rule was ours.** This
  bullet used to say that exit 1 with the one line `no checks reported
  on the '<branch>' branch` meant no workflow applied and was fine to
  merge — measured on UI PR #514, a CLAUDE.md-only change. **Two gates
  have since dropped their `paths:` filters and now match EVERY pull
  request in this repo:** `check-v8-callsites.yml` (UI #536, because a
  filter suppresses the report and a filtered workflow can never be a
  required check) and `check-js-syntax.yml` (2026-09-10, same reason).
  So on a UI PR that message almost always means **the checks have not
  registered yet**, and merging on it is merging ungated. That is
  exactly how three bots shipped reading it as a verdict (HK-15); the
  real check landed 19 seconds later.

- **⚠ `--watch` does not wait for checks to APPEAR.** It returns
  immediately when zero checks exist; it waits for checks that already
  exist to finish. **And exit 0 can be a stale read** — on UI #539 it
  returned 0 quoting the PREVIOUS head's run while the new sha was
  still `in_progress` (#262 was the first instance). **Resolve the head
  sha and query it directly** rather than asking about the branch:
  `gh pr view <num> --json headRefOid -q .headRefOid`, then
  `gh api repos/<owner>/<repo>/commits/<sha>/check-runs`. Exit 1 with a
  check table containing `fail` is still the stop. If you believe a PR
  genuinely triggers no workflow, **prove it** by listing the workflows
  and showing none of their triggers match — do not infer it from the
  one-line message.

- **⚠ Don't pass `--delete-branch` to `gh pr merge`.** Measured
  2026-09-10: it does a **local checkout** after merging. On the first
  PR of that day it switched the worktree to `Dev` and reverted a
  working-tree file. Harmless then; with pending work in the tree it
  would not be. Merge without the flag, then
  `git push origin --delete <branch>`. `ship.py` never passes it; head
  branches are deleted by the repo setting `delete_branch_on_merge` and
  local ones by the sync task.

- **Before running the commit flow, sweep the docs.** When the
  owner says "commit," check the working-tree diff and ask:
    1. Do any existing how-to or reference docs need updating to
       reflect the change? Customer-facing pages in `RRUniversity/`
       and the analyst guide at `AnalysisGuides/transaction-detail-
       analysis.md` are the usual suspects when analyzer behavior
       shifts, when a workflow changes, or when a referenced
       concept gets clarified.
    2. Did the chunk add a *new* customer-facing document? If yes,
       add it to BOTH "Browse all documents" drawers so it shows
       up where users actually browse:
         - `RRUniversity/rapidreconciler-university.html` — the
           drawer is a `<details class="lp-drawer">` block with
           role-grouped lists (Getting started, Inventory, A/P,
           Transfers, Administrators). Its count is auto-recomputed
           in JS from the visible items, so no manual bump.
         - `HelpDesk/troubleshooting.html` — `<details id="ts-
           browse-all-docs">` block with nested `<details
           class="ts-browse-section">` per category. Both the
           overall `ts-browse-all-count` ("N in scope") AND the
           section's own `ts-browse-section-count` are hand-
           maintained — bump both when adding an entry.
       **Scenario pages (`Scenarios/scenario-*.html`) are the
       exception: they do NOT go in either drawer** (owner ruling
       2026-10-07). Readers find them through the Help Desk search
       and its auto-built "Browse all scenarios" list, both fed by
       `Scenarios/scenarios-index.json`, which CI regenerates from the
       pages. A new scenario needs no drawer entry and no count bump.
  The docs and the code should land in the same commit; if a doc
  update is missing, the owner has to re-grep the next day to
  figure out what changed and where to update.

- **Don't pause to ask permission for routine actions.** The owner
  approves every tool invocation (always-allow or allow-once) and
  never denies — so conversational prompts like "should I run X?" /
  "want me to do Y?" / "ready to proceed?" are friction, not
  safety. Run the action and report the result. The only times to
  stop and confirm are: (1) genuinely destructive ops the
  system-prompt safety section calls out (force-push to main,
  schema-altering DB commands, deleting unrelated work-in-progress),
  (2) scope-changing decisions where the design choice belongs to
  the owner (which of three approaches to implement, whether to
  refactor adjacent code), or (3) when a previous attempt was
  rejected and you need direction on what to try instead. Routine
  workflow steps — re-running a script with new params, reading a
  file, navigating a preview, regenerating a fixture — never
  warrant a confirmation prompt.

- **After a merge, the sync task catches everything up; no session
  waits for it (2026-12-17).** The `RR Ship Sync` scheduled task runs
  `ship.py sync` every 5 minutes as the owner: it fetches all six repos,
  fast-forwards Dev to main on GitHub (plain push, never forced), runs
  `merge --ff-only` on each main clone that is on Dev or main (skipping
  Valc while a VALC rebuild is `building`), and deletes local `claude/*`
  branches whose tip equals a merged PR's head and that no worktree has
  checked out. That covers the bot commits too, so nobody waits for the
  bots. It never forces, never removes a worktree, and keeps (and
  reports) a branch holding commits its PR never merged or a PR merged
  past a failing check. `ship.py status` is a SessionStart hook: an
  `!! SHIP SYNC` line means the task stopped or a repo reported an
  error. The main clone directory keeps its old `RapidReconciler-AI`
  name although the GitHub repo is `RapidReconciler-UI`; don't
  "correct" either.
  A worktree whose branch has merged starts its next change from
  `origin/main` (`git switch -c claude/<row-id>-<sha> origin/main`).

- **Auto-regen + release-notes + doc-dates commits land after every
  push to main.** Three GitHub Actions fire:
    - `refresh-indices.yml` regenerates the three search indices when
      relevant HTML or build scripts change, and pushes back a
      `chore: refresh search indices [skip ci]` commit.
    - `update-release-notes.yml` appends an `<article>` entry to
      `release-notes.html` for every commit that carries a
      `Release-Note:` trailer (commits without the trailer are silently
      skipped), and pushes back a `chore: append release notes [skip
      release notes][skip ci]` commit.
    - `update-doc-dates.yml` runs `update_doc_dates.py` to inject each
      customer-facing doc's last-commit date into its `<time
      class="doc-last-updated">` element, and pushes back a `chore:
      refresh doc dates [skip ci]` commit when any dates changed.
  All three workflows ignore each other's commits via `paths-ignore`
  and job-level `if:` guards. Typically two to three of them push a
  follow-up commit per merge (refresh-indices always runs if relevant
  files were touched; release-notes only if a trailer was present;
  doc-dates only if a customer doc was touched).
  Don't try to hand-edit the regenerated index files, the doc-date
  `<time>` elements, or expect the release-notes file to be untouched
  between sessions.
