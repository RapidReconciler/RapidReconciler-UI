# RRV8 &mdash; API surface (client-side)

The V8-client perspective on the RR data-services agent: what V8
sends on the wire, what it expects back, the response adapters that
bridge V8's data model to the agent's response shape, and the design
pitch for a cleaner V8-era API.

For the **agent perspective** &mdash; the full controller catalog,
request DTO field names, repository / sproc backing each endpoint,
and gotchas around Jackson and the diagnostic Excel pipeline &mdash;
see the [`RapidReconciler-Agent`](https://github.com/RapidReconciler/RapidReconciler-Agent)
repo:

- **[docs/API.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/API.md)**
  &mdash; controller catalog + auth / JWT shape + reconciliation
  filter shape variants.
- **[docs/gotchas.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/gotchas.md)**
  &mdash; Jackson field-name binding, two `ValidationLight` sources,
  `ValidationLight.Color` enum, diagnostic Excel pipeline.
- **[docs/jar-mining.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/jar-mining.md)**
  &mdash; `javap` recipe for verifying endpoint shapes against the
  production jar.
- **[specs/](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/)**
  &mdash; planned endpoints V8 needs but the agent doesn't yet
  expose (each with paste-ready Java).

---

## Auth: where V8 sends credentials

V8's login modal POSTs to the VALC endpoint:

- Staging: `https://staging-valcspa.cloudapp.net/resource/client/login`
- Production: `https://rr-valc-spa.cloudapp.net/resource/client/login`

(Configurable via `RR_CONFIG.authBase` in [config.js](config.js) or
`?mode=staging` URL override.)

Success response carries a single field:

```json
{ "token": "<RS256 JWT>" }
```

V8 stores it under `localStorage.rrv8.token`, decodes the payload
client-side, and populates `RR_SESSION.user` + `RR_SESSION.dbs[]`.
Every subsequent agent call carries
`Authorization: Bearer <jwt>`. Sign-out drops the token and
reloads.

**Failure handling**: VALC returns HTTP 500 with
`{"message": "User invalid."}` on bad credentials &mdash; not a 401.
V8's login modal parses the `message` field to distinguish bad-creds
from real outages. See
[gotchas.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/gotchas.md)
for the agent-side reason this is the way it is.

**JWT payload fields V8 uses**:

- `dbs[i].ip` &mdash; per-DB agent URL + port. V8's user-menu DB
  switcher picks among these; the active one becomes the API base
  for the session.
- `dbs[i].n` &mdash; DB name (label on the user chip). A label, not a key:
  every customer's production database is `RapidReconciler_Prod_V8`.
- `dbs[i].uuid` &mdash; the database's identity (VLC-115). VALC calls that
  name one database take this, never the name (`RRDB.uuid()`). **UI-278:**
  the active database is remembered by it too: `localStorage.rrv8.activeDb`
  holds `RRDB.keyOf(entry)` (the uuid, or the name for an entry with none,
  such as the 2036 dev token), every picker passes `RRDB.setActive` /
  `RRV8.setActiveDatabase` the entry it showed, and `RRDB.resolveIndex` is the
  one resolver (sidebar.js delegates to it). A name saved before UI-278 still
  resolves to the first entry of that name. Two databases that share a short
  name are labelled apart by host (`RRDB.labelOf`).
- `dbs[i].cat` &mdash; **UI-277, optional.** The database's category,
  `client_databases.category`: `TEST`, `PROD`, `DEV`, `QA`, `TR` or
  `INACTIVE`, upper case. **Absent** when the row has none (a registration
  on a Dev or Prod VALC writes none), never null or `""`. Read through
  `RRDB.category()`, from the active entry, never looked up by name.
  `RRTESTDATA` (config.js) marks every page when it is present and not
  `PROD`: a strip reading exactly `Test data: <dbs[i].n>` first in
  `<body>` (owner's wording, 2026-12-17), and the category in brackets
  before the tab title, `[DEV] `, `[QA] `, `[TEST] ` and so on (UI-279,
  2026-12-19). The strip wears VALC's sidebar colour for the environment
  the category names: `DEV` the Dev navy `#3d4f66`, `QA` and `TEST` the
  QA blue `#1e4fa3`, and `TR` and `INACTIVE`, which name no VALC
  environment, amber `#b45309`. `PROD` and an absent category show
  nothing. Like the
  rest of the token it is as fresh as the sign-in, so a category changed
  in VALC shows at the next sign-in.
- `dbs[i].i` &mdash; allowed companies (Inventory). Drives the
  Company filter universe on every page.
- `dbs[i].a` / `as` / `aite` / `aprs` / `rs` / `su` &mdash; permission
  flags. Currently V8 reads them but doesn't gate the user menu on
  them (handoff concern; see HANDOFF.md).

Full JWT payload shape:
[agent docs &sect; JWT payload](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/API.md#jwt-payload-shape).

---

## Endpoints V8 calls today

| Endpoint | Body shape | V8 page | Notes |
|---|---|---|---|
| `GET /poll` | (none) | all pages | 60s long-poll for "is a job running?" Drives the System Status amber transient. |
| `GET /inventory/status` | (none) | Reconciliation, As Of | Returns `reconciliationFilter` + `validation`. Validation block is the **Inventory Validation light** (NOT System Status &mdash; same shape, different semantics; agent gotchas doc). |
| `POST /inventory/reconciliation-filtered` | Item-wrapped filter arrays | Reconciliation | Summary only today; row-level rows endpoint pending. |
| `POST /inventory/reconciliation/rows` | Item-wrapped filter arrays | Reconciliation, Transactions (cross-period bar chart) | **Live on test agent** (port 34537). V8 calls it for the contributors card + cross-period transactions bars. Spec: [reconciliation-rows.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/reconciliation-rows.md). |
| `POST /inventory/reconciliation/history` | Item-wrapped filter arrays | Reconciliation header bar chart | **Live on test agent.** Spec: [reconciliation-history.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/reconciliation-history.md). |
| `POST /inventory/audit-detail` | Item-wrapped filter arrays | Audit Report Excel + PDF | **Live on test agent.** Spec: [audit-detail.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/audit-detail.md). |
| `POST /inventory/variance-component` | `{component, ...recon-filter}` | Preview modals for GL Batches / End of Day / Manual JEs / Cardex | **Live on test agent.** Spec: [variance-component-drilldown.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/variance-component-drilldown.md). |
| `POST /inventory/transactions` | bare-string filter arrays + paging | Transactions | Single bulk fetch (`pageSize: 10000`), client-side filter/recompute on chip clicks. Each row carries **`GLClass`** (doc-level, distinct `F4111.ilglpt` via `v8ui_reconcilingitems` OUTER APPLY &mdash; no fan-out, ~97% filled) as of **Services v8.0.2** &mdash; the analyzer resolves the DMAAI model per (Co&middot;OT&middot;DT&middot;GLClass). Rows also carry **`NonStockGLClass`** and **`NonStockLineTypes`** (dev jar rebuilt 2026-08-20; **not yet in a tagged Services release** &mdash; the running agent still reports `8.0.13`, which is the version that shipped *before* this change) &mdash; the same two attributes read off the ORDER LINE (`F4211` &cup; `F42119`) and narrowed to lines whose `F40205` inventory interface is `N`. Rows also carry **`AssignedTo`** (owner's VALC user id, `''` when none) and **`AssignedDate`** (`YYYY-MM-DD` hand-off date, `null` when none), UI-218. A non-stock line writes no `F4111` row, so `GLClass` is blank on exactly those documents and the analyzer's DMAAI resolution collapses to a table of dashes; the order line is the fallback. The two are kept apart on purpose &mdash; a class that came off the order line AND resolves in the 4152 model table is a stock class shipped on a non-stock line, which the analyzer states in its verdict. |
| `POST /inventory/transactions/details` | `{company, doc, type}` | Transactions per-row Export | **`type`, not `docType`** (Jackson gotcha). |
| `POST /inventory/transactions/save-notes` | `{period, notes: [...]}` | Transactions batch-edit modal | Field names camelCase first-letter-lowercase. **UI-218:** each note may carry `assignedTo`, the owner's VALC user id as digits (`""` unassigns). Omitted or `null` leaves the stored owner alone, so an older UI cannot clear assignments. Anything that is not `""` or 1-19 digits refuses the whole batch with 400 before any row is written. The owner's hand-off date moves only when the owner changes. Needs the database release that adds `AssignedTo` / `AssignedDate` to `RCardexLedgerCompare2WorkNote`. |
| `GET /api/v1/tenant/databases/{uuid}/people` (VALC) | (none) | Transactions: the Owner column's names and the **Assign to** list | **UI-218.** `[{id, displayName}]`: active customer users with a right on that one database who hold the analyst view (role `dmaais`, the token's `perms.dm`; owner ruling 2026-10-31, since VLC-214's flat roles leave an Administrator or Accountant unable to open the grid), GSI staff excluded, sorted by name. An owner id outside the list renders as "Former team member". `{uuid}` is `dbs[activeDbIndex].uuid` from the token (the token carries no database id). Any user with a right on the database, or an administrator of the client, may call it (owner ruling 2026-10-20: colleagues on a database see each other's display names and nothing else). A foreign or malformed uuid is 403 `That database is not on your account.`; no right is 403 `You do not have access to that database.` |
| `POST /inventory/integrity` | `{report, take/skip/page/pageSize, reconciliationFilter}` | DMAAIs (preload), planned for Cardex Variance | Integrity report `0` is `v_integrity_jde_aais`. Whitelisted views only (`ALLOWED_VIEWS`, Services). **`report: 'v6ui_raccountsummary'`** serves the account roll-forward (GL+variance roll by account/period, all periods, JWT-scoped) for the Account Roll Forward page + Home inventory validation light. **`report: 'v8ui_dmaai_routes'`** (whitelisted in **Services v8.0.3**) serves the analyst DMAAI analyzer's model-vs-inventory **routing table** &mdash; wraps `v6_003_expanded_aais` with the F0901 account description (`GMDL01`), the flex-BU flag (blank AAI BU = branch-plant-derived), and the `base aai` 4152 model flag; one distinct per-company routing per row (single GL-class code, cost type broken out). Backed by DB `v8ui_dmaai_routes` (beta.60+). **Two consumers**: the Transaction Variance DMAAI analyzer (full routing set), and Home's analyst Data Health tab, which narrows the same payload to `tablenumber = 4152` for the always-visible model-table band &mdash; do not add a 4152-only endpoint, the filter is client-side. |
| `GET /inventory/reload-gl/preview` | (none) | Reload GL — Band 1 of `inventory-account-rollforward.html` (in-page modal) | **Analyst-gated** (`isDmaais \|\| isSuperUser`). Derives the earliest `GLOK='no'` period's begin date + counts F0911 rows at/after it. Read-only. Returns `{cutoffDate, affected}`. |
| `POST /inventory/reload-gl` | `{cutoffDate}` | Reload GL — Band 1 of `inventory-account-rollforward.html` (in-page modal) | **Analyst-gated** (`isDmaais \|\| isSuperUser`). Batch-deletes the RR copy of F0911 from the (confirmed, derived) GL date forward; it rebuilds on the **next scheduled refresh**. It does **not** start a refresh. **JDE untouched.** `cutoffDate` is the derived value from preview (never user-entered). |
| `GET /inventory/reload-cardex/eod-check` | (none) | Reload Cardex — Tools tab, Home row dot | **Analyst-gated** (`isDmaais || isSuperUser`). Read-only. Checks for **end-of-day** activity (un-posted cardex — `rtransactions` where `batchnumber = 0`, the `v6_006_unposted_cardex` binding) in the **prior two periods** relative to the open period. When any exists, derives `suggestedDate` = the first day (`RFiscalCalendar.PeriodBegins`) of the **oldest** of those two periods. Returns `{suggestedDate, eodCount, periods}` — `suggestedDate` null + `eodCount` 0 when clean. Home greens the row when clean, ambers it with the suggestion when not. **Not the same as the per-date preview below** (this derives the suggestion; the preview counts rows for a chosen date). Mirrors `reload-gl/preview`. |
| `GET /inventory/reload-cardex/preview` | `?fromDate=yyyy-MM-dd` | Reload Cardex page (`admin-reload-cardex.html`) | **Analyst-gated** (`isDmaais || isSuperUser`). Read-only. Counts the cardex rows (F4111 + `rtransactions`) at/after the **user-chosen** `fromDate`. Returns the affected count. The date is the admin's call (the Home eod-check suggestion pre-seeds it via `?from=`, still editable). |
| `POST /inventory/reload-cardex` | `{fromDate}` | Reload Cardex page (`admin-reload-cardex.html`) | **Analyst-gated** (`isDmaais || isSuperUser`). Batch-deletes the RR copy of the cardex (F4111 + `rtransactions`, keyed by `ilukid`) from `fromDate` forward, then it rebuilds on the next scheduled refresh — SSIS re-pulls from JDE. **JDE untouched.** Gated behind the page's attestation checkbox. Once executed, the next `eod-check` reads clean → Home greens. |
| `GET /inventory/fiscal-period-end-detect` | (none) | Administrator &rarr; Fiscal Period (Step 1) | **Admin-gated.** Read-only mismatch probe. The latest stored period-end (`MAX(RTransactions.PeriodEnds)`) that no longer exists in `RFiscalCalendar` is the stale value; the calendar's latest period end is the corrected value. Returns `{mismatchFound, incorrectDate, correctedDate, transactionsMax, calendarMax}` (dates yyyy-MM-dd; `incorrectDate` non-null only when `mismatchFound`). Prefills the page's two date fields; the correction step stays locked until a mismatch is found. |
| `POST /inventory/fiscal-period-end-preview` | `{fromDate, toDate}` | Administrator &rarr; Fiscal Period | **Admin-gated.** Read-only. Per-table row count a period-end correction would move (`usp8_maint_update_periodends @preview=1`). Returns `{preview, fromDate, toDate, totalRows, tables:[{TableName, RowsAffected, Action}]}`. Validates from-date has left the calendar + to-date is a current period end (400 with message otherwise). |
| `POST /inventory/fiscal-period-end-apply` | `{fromDate, toDate}` | Administrator &rarr; Fiscal Period | **Admin-gated.** Transactional (all-or-nothing) swap of the stored period-ending date `fromDate` &rarr; `toDate` across the 13 persistent R-tables, **all companies**. Same response shape (`Action='updated'`). Safe because clients never rewrite history, so the stale date only lives in the current open period. **JDE untouched.** |
| `POST /inventory/as-of` | `{daily, summarizeByItem, commonUom, reconciliationFilter, filters, ...}` | As Of | **The period field is `daily`, not `period`.** `reconciliationFilter` is bare strings here. |
| `POST /inventory/as-of/details` | `{branchPlant, lot, company, itemNumber, location, glClass, uom, companyNumber}` | As Of Details popover | Returns the item ledger via `usp6ItemRollForward`. |
| `POST /inventory/as-of/item-position` | `{itemNumber, companyNumber (or company), branchPlant?}` (reuses the `AsOfDetailsRequest` bean) | Full Perpetual Details &rarr; "Adjust balances" &rarr; Cardex Variance | The cardex-variance worklist row(s) for ONE item via `usp8_item_position`, **regardless of whether it currently carries a variance** (the worklist view filters `WHERE reason <> ''`, so a tied-out item is absent). Lets the Cardex Variance page focus an item the analyst opened from the perpetual grid to align against a JDE finding. Same `{total, data, aggregates}` envelope + column shape as the `v6ui_itemrollintegritydialog` worklist fetch, so the client reads `data` identically. JWT company-scoped (out-of-scope company &rarr; empty). |
| `POST /inventory/rollIItem` | (same as as-of body) | (legacy) Cardex Variance Re-roll | Note **double-I** in the path. **Superseded by `/inventory/recalc`** &mdash; synchronous, inventory-only, no summary rebuild. Left for back-compat; the Companies-page button that called it was retired. |
| `POST /inventory/recalc` | `{reconciliationFilter:{companies:[...]}}` (empty = all in JWT scope) | **`inventory-reroll.html`** &mdash; VarOK corrective *(this column said "Account Roll Forward card"; measured 2026-09-01, the caller is the reroll page)* | **Async.** Runs `usp8_recalc_inventory_rollforward`: re-roll the scoped companies **then** `usp6_009` so the report refreshes immediately. Holds the DB activity lock for the whole run (mutually exclusive with B-to-C, a deploy, a GL rebuild, another recalc). Returns `{started, message, busyWith?}`; poll `/inventory/recalc-status`. |
| `POST /inventory/rebuild-gl` | (none) | **Account Roll Forward card &mdash; GLOK corrective** *(VLC-33: this column claimed the card called it since the endpoint shipped; measured 2026-09-01, nothing in RRV8 did. Wired for real on 2026-09-01.)* | **Async.** Runs `usp8_rebuild_gl_rollforward`: re-merge the GL ledger (`usp6_007`) + rebuild the summary (`usp6_009`). Run **after** the source ledger is corrected &mdash; on an uncorrected source it reproduces the same GLOK. Same lock + `{started,...}` shape; poll `/inventory/recalc-status`. |
| `GET /inventory/recalc-status` | (none) | Account Roll Forward card progress | DB-authoritative: reads `usp8_activity_status` + the latest `RServer_Log` step. Returns `{running, activity, currentStep, since, done, ok, lastStep, lastError, blockedBy?}`. |
| `POST /system-status` | (empty) | Topbar status, Reconciliation drawer | Returns `{fileName}`. Pair with `GET /download-excel/{fileName}` to get the diagnostic Excel; hand to the analyzer for parsing. |
| `GET /download-excel/{id}` | (none) | follow-up to `/system-status` | The diagnostic Excel binary. |

### In Transit (Services: UI-239; pages: UI-240)

`transit.html` (UI-240, the module's landing page) calls every one of these except `/details`, `/save-notes` and
`/as-of/details`, which belong to its two drill-ins: `transit-transactions.html` (a Transaction Variance document, or
the grid's **Transaction Details** button) and `transit-asof.html` (an On Hand item). Each is an `rrFetch` area under `in-transit/`,
routed to the active database's data services by **`'in-transit/'` in `RR_TEST_AGENT_PREFIXES` (`config.js`,
added by UI-240)**; `Tools/test-transit-page.js` fails if it goes. Home's module pill lists In Transit as live
and opens `transit.html` (owner 2026-11-05, ahead of the drill-ins). Since slice 2 the page wears Home's frame
(`home-frame.css`, `home-frame.js`, the role switcher, `#subNav`, the period chart, the Companies pill); that changed
its containers, not its calls. Every row below is called with the same body as before. A user without the module
makes none of them.

**The AI assistants (slice 3)** call VALC, not the data services, through `RRV8.aiGate` (`ai-gate.js`, the gate Home
uses): `GET api/v1/ai/health` and `POST api/v1/ai/explain` with `{feature, database, level, prompt}`. `feature` is
`ask` for the RR Accounting / Analyst Assistant and `summaries` for the analyst day brief, so the plan and the
administrator's per-feature levels apply as on Home. VALC needs no change: `feature` selects the checks, not a
prompt. The prompt is built in the page from the `/in-transit/*` rows below (no new call) and leads with
`RRV8.TRANSIT_GROUNDING`. Contract, per endpoint:
[agent docs &sect; In Transit (UI-239)](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/API.md#in-transit-ui-239).

What a page needs to know:

- **Module.** Every `in-transit/*` call needs In Transit on the token (`dbs[i].t.it` and `dbs[i].m.it`). Without it
  the agent answers 403 `{reason}`, which `RRDB.responseError` puts in `err.message`. Hide the pages on the same
  test so the 403 is a backstop, not the normal path.
- **Exclude and recalc** (`in-transit/orders/exclusions`, `in-transit/orders/recalc`) need `perms.ite`, not
  `aite`: VALC mints `aite` from Import JDE. Show the buttons on `perms.ite`.
- **Filters** are `reconciliationFilter` with bare string arrays on every In Transit call, including
  `reconciliation/rows` and `variance-component`, where Inventory uses the Item-wrapped shape.
- **Signs** are the views' stored signs. Do not apply Inventory's `transactions` flip: on every row
  `OOB = BegVar - EndofDay + Exclusions + Variance + JEs`.
- **Exclusions** send keys only (`companyNumber, longAccount, orderDate, orderNumber, orderType, shortItem, lot`)
  plus one `excluded` and one `note` (100 characters at most). The agent reads quantity and amount itself.
  **An un-exclude (`excluded: false`) is stored, as `excluded = 0`** (DAC-94): the load's automatic pass
  (`usp8_transit_auto_exclude`) excludes every receipt with no shipment, every fully received line with only a cost
  difference left and (DAC-97) every partly received line with no value left whose shipped quantity is exactly twice
  the received, and it leaves alone any line that has a row. Its rows carry a note starting `Auto-excluded:`.
- **Recalc** is async: `{started, message, busyWith?}`, then poll `GET in-transit/orders/recalc-status` for
  `{running, since, blockedBy, last:{ok, error, ...}}`. Report `last.error` when `ok` is false.
- **Until DB beta.134 is deployed** to a database, `in-transit/transactions` and three of the five integrity
  reports return 500 there (their views do not exist yet).

| Area | Method | Page (UI-240) |
|---|---|---|
| `in-transit/status` | GET | `transit.html` boot: the Companies pill's list, the default period, the roll-forward pill in the hero |
| `in-transit/reconciliation/rows` | POST | `transit.html` Overview (every company, for each one's currency), Accounts, Data Health, Audit Center |
| `in-transit/reconciliation/history` | POST | `transit.html` the period chart (`#periodWidget`, click a bar to pick the period), Overview trend, Data Health counts, Audit Center |
| `in-transit/reconciliation/journal-entry` | POST | `transit.html` Audit Center (Journal Entry sheet) |
| `in-transit/variance-component` | POST | `transit.html` Audit Center (one sheet per component) |
| `in-transit/transactions` | POST | `transit.html` Transaction Variance; `transit-transactions.html` the period's lines, for one company |
| `in-transit/transactions/details` | POST | `transit-transactions.html` the document behind a line. Body `{company, doc, type}`: `type`, not `docType`, and `doc` a number. One `usp6transcompare2` rowset, read as sections by `Sort` (in transit, general ledger, compare, sales order, purchase receipt, DMAAIs); each section's total is its footer. Its Variance is in transit less ledger, the opposite sign of the grid's stored Variance (ledger less in transit), so the page labels it that way and flips neither |
| `in-transit/transactions/save-notes` | POST | `transit-transactions.html` Edit notes (analyst lane, `perms.dm`). Body `{period, notes:[TransitNote]}`; `batchNumber`, `docNumber`, `orderNumber` are numbers. PeriodEnds is part of the note's key, so the page sends one body per period and saves each line under its own. Answers 204 |
| `in-transit/as-of` | POST | `transit.html` On Hand; `transit-asof.html` the item's figure for the period |
| `in-transit/as-of/details` | POST | `transit-asof.html` the item roll. Body `{companyNumber, itemNumber, lot}`; rows in the procedure's order (by account, newest first), because the running balance reads only that way. The page also reads `in-transit/as-of` (the item's On Hand figure for the period) and `in-transit/reconciliation/rows` (the currency) |
| `in-transit/orders`, `/orders/exclusions` | POST | `transit.html` Orders (lines in transit; Exclude) and Excluded Orders (excluded lines; Un-exclude), one read for both, writes on `perms.ite` (DAC-94) |
| `in-transit/orders/recalc` | POST | `transit.html` Orders and Excluded Orders, Recalculate balance above the grid (`perms.ite`) |
| `in-transit/orders/recalc-status` | GET | `transit.html` Orders and Excluded Orders |
| `in-transit/integrity` | POST | `transit.html` Data Health (five reports) |

Full agent-side controller catalog (including endpoints V8 doesn't
exercise yet):
[agent docs &sect; Controller catalog](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/API.md#controller-catalog).

---

## Implications for V8

1. **Two API bases, not one.** `RR_CONFIG.authBase` for login; the
   active DB's `dbs[i].ip` becomes the per-session data base. The DB
   switcher in V8's user menu IS the production behavior &mdash;
   it's selecting a different `dbs[i]` from the same JWT.
2. **Auth is dirt simple.** JWT in localStorage, Bearer header, no
   cookies, no SSO.
3. **The production `reconciliation-filtered` endpoint returns SUMMARY
   ONLY** &mdash; no `accountRows[]`. V8's row-level filtering (the
   page's value-add over the live SPA) requires the agent to expose
   row-level data. Spec is queued at
   [agent specs &sect; reconciliation-rows.md](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/reconciliation-rows.md);
   V8 already wires the call. Day the controller method ships, V8
   picks up real BU / Account / Subsidiary bars with no client
   change.
4. **No JSON endpoint exposes `v_diagnostic5_job_status` directly.**
   The view's data is reachable only through `POST /system-status`,
   which generates the diagnostic Excel server-side. V8 fetches the
   Excel and runs it through `Tools/analysis-workbook.html`'s
   `SystemStatusTemplate` via the headless `rrv8-analyze`
   postMessage bridge &mdash; never re-implement that parsing
   inline. Background:
   [agent gotchas &sect; Diagnostic Excel pipeline](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/docs/gotchas.md#diagnostic-excel-pipeline-the-only-path-to-v_diagnostic5_job_status).
5. **The other variance-component drilldowns** (audit detail,
   row-level breakdowns, etc.) need new server-side endpoints; none
   of the existing `/inventory/*` endpoints return row-level data
   today. Specs go into the agent repo as they ripen.

### Order line type (SDLNTY) &mdash; planned row enrichment

The Transactions fact block (`inventory-transactions.html` &rarr;
`_txvFingerprint` / `_txvFingerprintText`) has a **non-stock line
check** &mdash; a sibling to the duplicate-sales check. It flags a
GL-only reconciling-items row (cardex 0, ledger &ne; 0) whose order
line type is **N** (non-stock / surcharge). Because every
reconciling-items row is on an inventory account, a type-N GL-only
hit there is a routing variance to correct at the source, not an
expected off-inventory posting. The check drives a grounding fact
for the analyst AI note.

**Status: LIVE on the dev jar (rebuilt 2026-08-20; not yet tagged into a Services release).** `SDLNTY` is the distinct SET of
order line types (F4211 &cup; F42119, collapsed by `OUTER APPLY` +
`STRING_AGG` in `v8ui_reconcilingitems`) and now rides on every
Transactions row. **The paragraphs below describe a blocker that was
solved by exposing a SET rather than a single value; they are kept
as the reasoning for that shape.**

**The set is at ORDER grain, and most N-bearing orders are mixed.**
Measured on Demo1 2026-08-20: 9 documents carry a pure `N`, 8 carry
`N` alongside `S` or `W`, and all three rows of the co 80002
"Non-Stock Sales Lines" card read `N, S` or `N, S, W`. So the
client's non-stock fact fires its strong claim only on a pure `N`
&mdash; a mixed order cannot support "GL-only is expected off
inventory", because one of those lines did move inventory. Mixed
orders get their own **inconclusive** fact naming the line types,
and the "no type-N line in this slice" sentence is emitted only when
no order in the slice carries one at all. Asserted by
`Tools/test-nonstock-glclass.js`.

The non-stock GL class problem was solved separately and IS live:
see `NonStockGLClass` / `NonStockLineTypes` on the Transactions row
above. That path narrows to interface `N` inside the view, so it
does not depend on the client resolving a mixed set.

**Why it isn't a live join yet.** `SDLNTY` lives in
`F4211` / `F42119` at the **line** grain (PK includes `sdlnid`).
The Transactions payload comes from `dbo.v6ui_reconcilingitems`,
which rolls to the **document** grain (company / order type / doc
type / doc number / batch &mdash; no line number). Joining SDLNTY on
doc/order alone is ambiguous: one document can carry several lines
with mixed line types (e.g. a stock line **S** plus a freight line
**N**), and an open order's line sits in `F4211` while a
shipped/closed one has moved to `F42119`. Threading it cleanly
requires the reconciling-items view (or an agent-side join) to
expose the line number first, so the source stays authoritative
rather than synthesized.

**Agent contract when it ripens:** add `SDLNTY` (JDE `sdlnty`,
2-char) to each `/inventory/transactions` row, resolved per
document line via `F4211` &rarr; `F42119` fallback keyed on
`sdkcoo`/`sddoco`/`sddcto`/`sdlnid`. Spec:
`RapidReconciler-Agent/specs/txv-sdlnty-line-type.md`.

---

## Home page (`RRV8/home.html`) &mdash; pending data needs

The post-login Home command center (access-flow Phase 1) ships
reading only data the agent/JWT already provide, and degrades
gracefully where they don't. Two enrichments are deferred to a
backend contract rather than synthesized client-side (per the
"always spec new endpoints" rule):

1. **Out-of-balance account count.** The Home insight strip ("do I
   even need to go further?") currently runs off
   `GET /inventory/status` &rarr; `validation.color`
   (green/amber/red) only &mdash; a system-health signal, not a
   work-to-do count. There is **no endpoint today** that returns
   "N accounts out of balance for the open period." When one lands
   (candidate: a lightweight `GET /inventory/home-summary` or a
   `count` field added to `reconciliation-filtered`), Home upgrades
   the message from "validation is green" to "N accounts need
   attention" with **no client rewrite** &mdash; the render already
   branches on the richer field if present and falls back to
   validation otherwise. Until then, no count is shown (not faked).

2. **Role claim + role-lane gating** *(updated 2026-06-09 &mdash;
   supersedes the earlier "role label not in the JWT" note, which is
   now stale).* The token **already carries the role**, per-db:
   - `dbs[i].rn` &mdash; role display-name. Since V102 (VLC-214,
     2026-10-27) exactly `Administrator`, `Analyst`, `Accountant` or
     `Power User`; null only on a legacy account with no role. Minted by `AuthController` (`entry.put("rn", ...)`)
     from `RoleEntity.getName()`; documented in `JwtService` token
     shape. Home labels the role badge off `rn` directly &mdash; no
     longer "admin-only badge."
   - `dbs[i].t` &mdash; per-user authorized tabs `{inv,it,adm,por}`
     (the role's tab grants, AND-gated at mint against the client
     license `m`).
   - `dbs[i].perms` &mdash; function grants `{ij,rs,dm,ac,ite,prs,tl}` where
     `dm` = `dmaais` (the role's grant to the **analyst surfaces**:
     Cardex Variance, Account Roll Forward, Model DMAAI Review, DMAAI
     Analysis) and `ac` = `accountant` (**VLC-41, added 2026-09-01**: the
     **accountant lane** &mdash; period disposition + reopen, period-review
     sign-off + reopen, balancing-entry export), and `tl` = `tools`
     (**UI-189, added 2026-09-14**: the Home **Tools** shelf &mdash; the
     report-engine restart and Reload Cardex).

     &#9888; **`tl` IS NOT `su`, AND THE DIFFERENCE IS THE WHOLE POINT.**
     The original request named `superuser` as the gate. `su` comes from
     `is_superuser`, a **VALC console** permission (console login, the
     inactivity exemption, the console token) that `TenantUsersController`
     calls one of "the two real escalation vectors" no customer-facing
     method may write. Gating an application capability on it would mean
     granting control-plane escalation to hand someone a cardex re-sync.
     `tl` is an ordinary per-role column (`roles.tools`, V68) like every
     other grant in this block. TRUE for Analyst and Power User since V102
     (VLC-214); FALSE for Administrator and Accountant.

     &#9888; **Fail-closed, like `dm` and `ac`.** `UserRequest.tools`
     defaults false and `JwtAuthFilter` is the only writer, so a token with
     no `perms` block &mdash; including the long-lived V8 dev token
     (exp 2036) &mdash; carries no Tools grant. Re-mint it. That matters
     more here than for the read-only lanes: what this gates ends in a
     DELETE against `F4111` and `RTransactions`.

     &#9888; **`ac` is NOT the absence of `dm`.** Until 2026-09-01 the
     platform had no accountant claim at all and V8 derived the role from
     the absence of the other two (`home.html _entitledRole()`'s else
     branch), so no endpoint could be gated to it. The two are distinct
     lanes &mdash; the analyst's is making JDE produce correct postings
     going forward, the accountant's is the GL's current state being wrong
     &mdash; and a user can hold **both, one, or neither**.

     &#9888; **The V8 half landed two days after the server half, on
     2026-09-03 (UI-174), and in between this paragraph was true of the
     server and false of the browser.** `canAccountant()` existed with
     **zero reachable call sites** &mdash; its only reference sat inside
     `_hasAccountantGrant()`, which nothing invoked &mdash; so `perms.ac`
     was minted, transported, and enforced by the agent while V8 still
     chose the view by the else-branch this note warns about. A token
     holding `ac` reached the Accountant view **by accident**; a token
     holding **neither** lane reached it too and could not leave.
     `_entitledRole()` now returns `'none'` for that case and the page
     says so, naming the database. Regression-asserted by
     `Tools/test-role-entitlement.js`, whose own first draft passed
     against the defect &mdash; a call-site count cannot tell a live caller
     from a dead one, so the check counts callers that are themselves
     called.

     &#9888; **Both grants are FAIL-CLOSED as of the same change.** `perms.dm`
     used to fail open: a token minted with no `perms` block silently
     received the analyst grant, in `JwtAuthFilter` and in `canAnalyst()`
     alike. Absence of a claim is not a grant. **Any token predating the
     `perms` block &mdash; including the long-lived V8 dev token (exp 2036)
     &mdash; now carries neither lane and must be re-minted.**

   **Home role-lane gating contract** (the role-based home layout).
   **⚠ Flat since VLC-214 (2026-10-27):** each gate below is the ONLY way into
   its lane. `t.adm` no longer implies the analyst, accountant or Tools lanes,
   in V8 (`canAnalyst/canAccountant/canTools`) or in the Agent's guards. A
   Power User holds every flag, so it passes every lane and is the only role
   with the view switcher (`_canSwitchRole` = more than one entitled view).

   | Lane | Cards | Gate |
   |---|---|---|
   | **Administration** | People & Licensing, Data Mgmt, Service Health, Utilities | `t.adm === true` |
   | **Analyst** (daily) | Cardex Variance, Account Roll Forward, Model DMAAI Review, DMAAI Analysis | `perms.dm === true` |
   | **Accountant** (period close) | Period disposition, period-review sign-off, balancing-entry export | `perms.ac === true` |
   | **Finance** (period-end) | Reconciliation, In Transit, PO Receipts | per-module caps `m`/`t` (`inv`/`it`/`por`) |
   | **Tools** (maintenance) | Report Engine restart, Fiscal calendar, Reload Cardex | `perms.tl === true` |

   Fail-open per the existing `caps()` convention (a missing layer
   doesn't lock a user out) **for `inv` only**. `it` and `por` fail
   CLOSED (owner 2026-09-25): In Transit and PO Receipts have no V8 pages
   yet, so their sidebar entry and Home coming-soon tile show only when
   `m.it` / `m.por === true`, i.e. ticked on VALC Client Details
   (`clients.tab_in_transit` / `tab_po_receipts`). VALC's orphan-perm
   branch (`AuthController`, no client row) emits both as `false`.
   `sidebar.js` `applyClientModuleCaps` and `home.html` `caps()` must stay
   in step. **Gate the Analyst lane on `perms.dm`
   directly, NOT on the existing `caps().dm`** &mdash; `caps().dm`
   AND-gates against `m.adm` (the *admin-module* client license),
   which was right for the admin-coupled DMAAI page guard but wrong
   for an analyst lane: the analyst surfaces are inventory-recon
   features, not admin-module features. The Analyst lane should show
   for any role granted `dmaais`, regardless of the admin license.

   **(History; closed by V38 and V102.)** **The one gap is policy, not plumbing.** Per V32/V35 seed, only
   **Administrator** has `dmaais = TRUE`; `Reconciliation Analyst`
   (and the rest) are `FALSE`. So today `perms.dm` lights up for
   admins only &mdash; which is why the analyst surfaces still sit
   inside the admin-only view. For the Analyst lane to reach its
   intended audience, VALC must **grant `dmaais` to the analyst
   role(s)** &mdash; at minimum `Reconciliation Analyst` &mdash; via a
   new migration (V36). Which roles get it (just Reconciliation
   Analyst? also Cost Accounting?) is a role-policy decision, not a
   code one. Once granted, V8 gates the Analyst lane on `perms.dm`
   with **no further token change**.

Both are additive: the Home page is fully functional without them.

3. **Account Roll Forward Analysis lives on Reconciliation, not Home.**
   The Account Roll Forward Analysis (Export Analyzer roll-forward
   template, sheet `Roll Forward`, keyed on `GLOK`/`VarOK`/`OOB`/
   `CardexVar`) is the report the customer expects from the Inventory
   Validation light. Producing it faithfully &mdash; results that match
   **what the database looks like today** &mdash; is a **full analysis
   run** (heavy lifting), so it belongs on the **Reconciliation page**
   (the validation light → `generateValidationReport()`), NOT on the
   lightweight Home command center.

   **Home stays light:** its red-state insight just flags "needs
   attention" and routes the user to Reconciliation (`reconUrl()`,
   navigate only) &mdash; no auto-download, no heavy run on Home. (The
   `?report=validation` auto-download hook in `inventory-reconciliation.html`
   ~~still exists but is no longer triggered from Home~~ &mdash; **CORRECTED
   2026-09-05: it does not still exist.** That page was retired 2026-07-02
   (PR #307, `aaa0af9`) and `report=validation` now occurs in **no `.html` or
   `.js` in this repo**. Whether the hook was reimplemented under another name
   was not measured.)

   **To make the analysis match the live data**, it needs the agent's
   **native Roll Forward export**. Today `generateValidationReport()`
   materializes the `Roll Forward` sheet from the loaded `reconciliation`
   snapshot: `OOB`/`CardexVar`/`Variance`/balances are real/current, but
   `GLOK`/`VarOK` *break* flags are not in the snapshot &mdash; they're
   emitted as `baseline`/`end`/`yes`, so a client-built sheet can't
   surface a true roll-forward break (it'll read "no errors" when the
   break IS the issue). When the agent exposes the real export (the
   legacy/v359 report, with true flags), `rrFetch` it and hand the bytes
   to the analyzer (candidate `GET /inventory/roll-forward`, or the
   `download-excel/{id}` pattern the System Status pipeline uses) so the
   findings reflect today's actual data. Do NOT hardcode findings to
   match a sample workbook &mdash; the analysis must be data-driven.

---

## Home awareness status (cross-role section pills)

**Status: V8 UI shipped (neutral fallback when absent); agent endpoint
implemented in RapidReconciler-Agent and running on the dev agents — ships to
customers with the next Services jar release.** Home now shows **every**
section to **every** role — Administration, Analyst, Finance, Support — and
separates *visibility* from *authorization*: a user always sees a section's
status pill, but the action cards inside render only if their role grants
them (`t.adm` for Administration, `perms.dm` for Analyst, module caps for
Finance). A lane the user can't act on collapses to its pill plus an
**expandable, read-only summary** of what's open — so e.g. a Cost Accounting
user closing the period can see at a glance that Administration or the
Analyst lane has open items before they start, without being able to touch
the controls.

The pill + read-only summary need a status signal the viewer can read
**regardless of role**. Rather than relax each per-section read
(`/admin/service-health`, `/inventory/integrity/model-approval`,
`/inventory/status`) to all roles, V8 reads **one role-agnostic roll-up**.
The mutating actions behind each lane stay gated server-side exactly as
today — this read only *reports*.

- **Endpoint:** `GET /home/status-summary` on the per-DB Services jar
  (agent-direct, like `inventory/status` / `admin/service-health`; route via
  `RR_TEST_AGENT_AREAS` &rarr; `home/` in `config.js`). **Authenticated**,
  but readable by **any** authenticated role on the DB — it carries no
  actionable detail, only the rolled-up level + a few human-readable lines.
  JWT-scoped by company for the analyst/finance counts.
- **Response (`HomeStatusSummary`):**

  ```json
  {
    "admin":   { "level": "ok | watch | attention", "headline": "Service healthy",
                 "items": ["Data current as of 06/08", "All companies licensed"] },
    "analyst": { "level": "ok | watch | attention", "headline": "2 items need review",
                 "items": ["Model DMAAI review pending (1 company)",
                           "Cardex drift on 3 items"] },
    "finance": { "level": "ok | watch | attention", "headline": "1 account out of balance",
                 "items": ["MFG01 4220 out of balance for the open period"] },
    "db":      { "refreshedAt": "2026-06-08", "dataFrom": "2014-05-01",
                 "sizePretty": "4.2 GB", "engine": "SQL Server 2019",
                 "edition": "Standard Edition (64-bit)",
                 "productVersion": "15.0.4385.2", "compatLevel": 140,
                 "environment": "Dev" }
  }
  ```

  - `level` drives the pill tint (`ok`&rarr;green, `watch`&rarr;amber,
    `attention`&rarr;red). The three keys mirror the three gated lanes; a
    key may be omitted if the server has nothing to report (V8 leaves that
    pill neutral).
  - `headline` is the one-line collapsed-state summary; `items` is the
    expandable read-only list shown when the viewer lacks the lane's
    actions. Both are **finance-safe prose** (no SQL/sproc/endpoint names),
    server-owned so the wording stays one source of truth.
  - **Roll-up definitions** (agent-side, one source of truth):
    - **admin** &mdash; worst of service health (`service-health` verdict),
      data freshness (last refresh), licensing (seats vs. companies).
    - **analyst** &mdash; unreviewed model DMAAIs + cardex-drift count +
      roll-forward break for the scoped companies/open period. *(This is the
      per-company "needs attention" signal the Analyst lane has been waiting
      on — defining it here settles it.)*
    - **finance** &mdash; count of accounts out of balance for the open
      period (the same count item (1) above anticipates).
  - `db` &mdash; install facts for the **Database card's meta strip** in the
    Scope hub (data currency, history-from, size, SQL engine/edition/build +
    compat level, environment). `engine`/`edition`/`productVersion` come from
    `SERVERPROPERTY('ProductLevel'|'Edition'|'ProductVersion')`; `compatLevel`
    from `sys.databases.compatibility_level`; `sizePretty` from `sp_spaceused`;
    `dataFrom` from the earliest period in the data; `refreshedAt` from the
    last completed refresh. The exact **`productVersion`** is the build a
    support ticket asks for ("what SQL version is the customer on?") &mdash;
    surface it verbatim so it's copyable. All fields optional; V8 hides a fact
    it doesn't get and falls back to `/poll` for `refreshedAt`. `environment`
    is also derivable client-side from the DB name suffix, so it shows even
    with no endpoint. These are non-sensitive install facts shown to **every**
    role &mdash; no gating; a finance user simply skims past the SQL line.
    Verify `rruser` can read the `SERVERPROPERTY`/`sp_spaceused` calls
    agent-side before relying on them.
- **Graceful fallback:** `loadHomeStatusSummary()` calls this once on load
  (and on DB switch). If the endpoint is absent/unreachable (older jar), the
  pills stay at their neutral identity color and each unauthorized lane shows
  a plain "You don't have access to this section" note — no placeholder
  counts, nothing faked. The page is fully functional without it.

---

## Cardex materiality tolerance (per-company status threshold)

**Status: agent built (RapidReconciler-Agent) + table applied to the local
DBs; V8 UI wiring in progress.** Cardex drift (per-item perpetual vs. F4111)
is never truly zero in steady state, so a binary "any `CardexVar` &ne; 0 &rarr;
red" makes the Cardex Variance status permanently red (and contradicts the
"All clear" Analyst pill). Instead, each company carries an analyst-set
**materiality tolerance**: the status reads **green while that company's total
`|CardexVar|` is at/under its tolerance, red when over**. Per-company (chosen
over a single total so it's robust to company-scope changes).

- **Storage:** `dbo.RCardexTolerance`, one row per **(company, item)** since
  UI-161. `ItemNumber = ''` is the **company-level default**; anything else is an
  override for that one item. `Tolerance` `decimal(18,2)`, default/absent =
  **0 = strict**, so no false greens until a threshold is deliberately set. DDL
  ships in `RapidReconciler-Agent/setup/sql/create-cardex-tolerance-table.sql`
  (which also migrates an existing company-only table in place) **and in the
  SSDT project** — it was missing from the latter until UI-161, so a customer
  installed from the dacpac had no table and both routes failed against them.
- **Precedence, decided once:** **an item-level tolerance BEATS the
  company-level one for that item.** No row at either grain = 0 = strict. That
  sentence is repeated verbatim in the table DDL,
  `CardexToleranceRepository#resolve`, `CardexToleranceController` and the V8
  resolver `cxTolOf`, and each side has exactly one implementation of it. A
  silent disagreement between two tolerances is worse than either being wrong:
  the company reads green while the item reads red, both on screen, and nobody
  can tell which is the product's actual opinion.
- **Endpoints** (agent-direct; in `RR_TEST_AGENT_AREAS` &rarr;
  `inventory/cardex-tolerance`):
    - `GET /inventory/cardex-tolerance` &rarr; `{ "data": [ { "company", "item",
      "tolerance", "updatedBy", "updatedDate" } ] }`. **Any authenticated
      role**; JWT-scoped to the caller's allowed companies. Only *set* rows are
      returned — the UI defaults an unset company or item to 0. **Both grains
      arrive in this one array**, so a consumer that judges at company grain must
      filter to `item === ''`; Home does, and without it one item's override
      would silently become the company's threshold.
    - `PUT /inventory/cardex-tolerance` body `{ "company", "tolerance"[, "item"]
      }` &rarr; the upserted row. `item` absent or blank = the company default.
      **Analyst-gated** (`perms.dm`, or admin/superuser); can only set a company
      in the caller's own scope. Materiality is the analyst's call at *both*
      grains — a per-item threshold is not a smaller decision than a per-company
      one, it is a narrower one.
    - `DELETE /inventory/cardex-tolerance?company=NNNNN[&item=ABC]` &rarr;
      `{ "deleted": 0|1 }`. Removing an item override returns that item to the
      company default; removing the company row returns every unoverridden item
      to strict. Analyst-gated. An override that cannot be removed in the product
      is one that gets removed in SQL, or never.
- **The per-item override must never act invisibly.** A customer with thousands
  of items will not tune them individually, and a stale override suppresses a
  real variance forever. So `inventory-cardex-variance.html` prints the effective
  tolerance **in the scope band, beside the Amt var it judges**, names the grain
  it came from, carries the audit stamp (`updatedBy` / `updatedDate`), says
  plainly when the focused item is being suppressed, and lists every item-level
  override for the company. A suppression nobody can see is the same defect class
  as a status nobody can reach.
- **Status rule** (UI): the Cardex Variance card/lane is green only when
  **every** in-scope company's total `|CardexVar|` is within its own
  **company-level** tolerance. Home judges at company+account grain
  (`CardexVar` from the roll-forward rows), which carries no item, so the item
  grain deliberately does **not** reach the Home dot — it is applied where items
  are, on `inventory-cardex-variance.html`. Two conclusions about one company on
  one screen is the defect this split avoids, not one it creates: the dot's
  number and the item's number are different numbers, and each is judged against
  the threshold that has the same grain.
- **Where the editor lives:** `inventory-cardex-variance.html`, in the scope
  band. Until UI-161 this doc claimed the page hosted an editable per-company
  threshold and **it did not** — the page carried CSS for a `.cx-tol-*` editor
  and a `_cxTol` variable that nothing ever read or wrote, and no surface in the
  product called `PUT`. The tolerance could only be set in SQL.
- **Graceful fallback:** if the endpoint is absent, the UI treats every
  tolerance as 0 (today's strict behavior) — nothing breaks.

---

## Batch Analysis (UI-270)

**Status: agent + V8 built 2026-11-20.** Home &rarr; analyst &rarr; **Reports**
&rarr; **Batch Analysis**. The analyst enters a JDE batch number (ICU); the
report lists the F4111 and F0911 lines RapidReconciler holds for it, grouped by account, and compares
the two per inventory account. Asked for by the owner for a V7 customer whose
manufacturing batch ties overall while one document in it does not
(RapidReconciler-Valc#731). Neither V7 nor v359 has a batch lookup (V7's only
batch report is unposted GL batches), so there is no older shape to match.

- **Endpoint** (agent-direct; in `RR_TEST_AGENT_AREAS`):
  `POST /inventory/reports/batch-analysis` body `{ "batch": 13298823 }` (a
  number, or a string of digits) &rarr;

  ```json
  { "batch": 13298823, "scope": "ok",
    "cardex": [ { "Company", "ShortAccount", "Account", "AccountDescription",
                  "DocType", "DocNumber", "OrderType", "OrderNumber", "LineNumber",
                  "Branch", "ShortItem", "ItemNumber", "Location", "Lot", "GLClass",
                  "GLDate", "Quantity", "UOM", "UnitCost", "Amount", "PostingCode",
                  "Explanation" } ],
    "ledger": [ { "Company", "ShortAccount", "Account", "AccountDescription",
                  "InventoryAccount", "DocType", "DocNumber", "LineNumber",
                  "LineExtension", "GLDate", "BatchType", "PostCode", "LedgerType",
                  "Subledger", "OrderType", "PurchaseOrder", "Amount", "Explanation",
                  "Remark" } ],
    "outOfScope": { "cardex": 0, "ledger": 0 } }
  ```
- **Who:** the analyst lane, `perms.dm` or `su` (`BatchAnalysisController.requireAnalyst`,
  covered with every other lane guard by `FlatRoleLaneGuardTest`). V8 draws the
  tab on the same test (`canAnalyst()`).
- **Company scope:** a line comes back only when its company (`ilkco` /
  `glkco`) is in the caller's scope. Lines left out are **counted** in
  `outOfScope`, and V8 says the totals cover part of the batch, because a batch
  shown without some of its lines looks like a batch that does not tie. An
  **empty** scope returns `scope: "no-scope"` and reads nothing (deny-all, as
  `UserRequest` requires).
- **Accounts:** an F4111 line's account is the inventory account RapidReconciler
  gave its item (`itemid -> RItems.ShortAccount -> RInvAccountList.LongAccount`,
  the path `usp6compare2` uses). An item whose GL class has no inventory account
  carries the placeholder label ("gl class not in base table" /
  "outside operations"). An F0911 line's account is `glmcu.globj[.glsub]`;
  `InventoryAccount` is 1 when `RInvAccountList` lists it.
- **The tie (V8):** per company + inventory account, F4111 less F0911; half a
  cent or more is a difference. F0911 accounts that are not inventory accounts
  are listed apart (no F4111 side to compare) with their total.
- **⚠ No batch-balance verdict.** RapidReconciler's F0911 holds only lines whose
  account is in its own F0901 (`usp8_apply_f0911`: the account filter is applied
  upstream), so the lines here are not the whole JDE batch. The first cut summed
  them and called Demo1 batch 13298823 "out of balance in the GL" (net
  -49,190.01) when the rest of the entry was on accounts RR never loads. The
  report says what it holds instead.
- **Refusals** carry `{reason}` in the body: 400 for a missing or malformed
  batch number, 403 without the analyst grant.
- **Cost, measured on Demo1** (F4111 2.46M rows, F0911 2.31M), batch
  13298823: F4111 6,755 lines in 1.6 s, F0911 6,461 in 0.8 s, on existing
  indexes. No index was added; a much larger customer will scan for longer.
- **Excel:** built in the browser (`RRV8/batch-analysis.js`, audit workbook): By
  account, F4111 lines, F0911 lines, each with a subtotal per account and a
  total, and a title line naming any lines left out.

---

## Standing per-line offset accounts (balancing entry)

Home's balancing entry debits each out-of-balance inventory account and credits
an **offset account** the accountant names, and `Journal Entry Complete` stays
disabled until **every** row carries a real one. Those values used to live in a
page-local object keyed `db|company|account`, wiped on every database switch and
lost on every reload — so the same mapping was retyped every period, and a second
accountant on another machine saw none of it. UI-162 makes them a stored,
shared mapping.

- **Storage:** `dbo.RGlOffsetAccount`, one row per **(company, GL account)**.
  DDL ships in
  `RapidReconciler-Agent/setup/sql/create-gl-offset-account-table.sql` and in the
  SSDT project (`RapidReconciler-DB/RapidReconciler/dbo/Tables/`), so a fresh
  install gets it from the dacpac. **No row = no mapping**; there is no default
  offset account and there must never be one, because a guessed offset that
  balances is worse than an empty field that blocks.
- **Endpoints** (agent-direct; in `RR_TEST_AGENT_AREAS` &rarr;
  `inventory/gl-offset-account`):
    - `GET /inventory/gl-offset-account[?company=NNNNN]` &rarr; `{ "data": [ {
      "company", "account", "offsetAccount", "offsetName", "exists",
      "updatedBy", "updatedDate" } ] }`, JWT-scoped to the caller's allowed
      companies.
    - `PUT /inventory/gl-offset-account` body `{ "company", "account",
      "offsetAccount" }` &rarr; the upserted row. **400** when the offset
      account does not resolve in that company's chart of accounts, naming the
      account. An empty `offsetAccount` is a 400, not an upsert of blank — use
      `DELETE`.
    - `DELETE /inventory/gl-offset-account?company=NNNNN&account=BU.OBJ[.SUB]`
      &rarr; `{ "deleted": 0|1 }`.
- **Who can write.** ⚠ **THIS BULLET SAID "there is no accountant grant" UNTIL
  2026-09-03, AND THAT STOPPED BEING TRUE ON 2026-09-01** — while §2 of this same
  file already documented `perms.ac` as shipped. A file that contradicts itself is
  read one section at a time, so the older half kept winning. Corrected against
  source, not memory: `JwtAuthFilter.java:252` parses `pm.get("ac")`,
  `UserRequest.java:67` exposes `accountant`, and
  `AcctDispositionController.java:132` gated on
  `isAccountant() || isAdmin() || isSuperUser()` — one of five measured write
  guards (VLC-41). **Since VLC-214 (2026-10-27) roles are flat** and the admin pass
  is gone from every analyst and accountant guard: `requireAccountant` is
  `isAccountant() || isSuperUser()`, `requireAnalyst` is `isDmaais() || isSuperUser()`.
  Power User passes both because VALC mints every flag true for it. The old text also predicted that "inventing `perms.ac` in the
  agent would fail open on every existing token"; the claim is minted by VALC and
  the guards are fail-closed, which is why that prediction did not come true.
- **The gate here is still authentication + company scope**, and that is a
  deliberate choice rather than a leftover: the GL offset account is the mapping
  the accountant lane *owns*, so gating it on `dmaais` would lock out the role it
  belongs to. Narrowing it to `perms.ac` is now possible and is a scope decision,
  not a blocked one.
- **V8 no longer makes accountant the floor** (UI-174, 2026-09-03).
  `_entitledRole()` used to read `admin : analyst : accountant` with accountant as
  the else-branch, so every authenticated user was at least an accountant. It now
  reads each grant for itself and returns `'none'` when a token holds neither
  lane, and that state renders a no-access notice naming the database instead of
  someone else's console. Asserted by `Tools/test-role-entitlement.js`.
- **`exists` is computed on READ, every time.** A stored offset that has since
  been retired still produces a **balanced** entry — it just posts to the wrong
  account, and nothing downstream can tell. So the agent re-resolves each stored
  `offsetAccount` against `dbo.F0901` for that company (composed
  `BusinessUnit.Object[.Subsidiary]`, whitespace stripped from both sides
  because F0901 stores fixed-width right-aligned `NCHAR`) and returns
  `exists:false` for the ones that no longer land. **The UI does not pre-fill
  those** — it flags them by name in the grid and in the Saved-offsets manager.
  The write-side check catches a typo while the accountant is still looking at
  the field; the read-side check catches a chart-of-accounts change months
  later. Neither substitutes for the other.
- **Client:** `RRV8.offsetStore` in `config.js`. **Server-only — no
  localStorage mirror, deliberately.** Every other store in that file falls back
  to localStorage in silence; here that would make a browser-local value
  indistinguishable on screen from the shared mapping, and a pre-filled value
  the browser cannot attribute is exactly the one that reads as "one I just
  chose". When the agent is unreachable the store stays empty and reports why,
  and the grid pre-fills nothing.
- **Saving is explicit.** Typing sets the working value for this period only; a
  `Remember this offset` action writes the standing mapping. A one-off override
  must never silently become configuration.

---

## Restart Services instance (self-serve, VALC-orchestrated)

**Status: SHIPPED through the customer's broker (VLC-155, needs broker 2.6.0).**
A self-serve restart for the recurring production symptom where the Services
jar hangs building an Excel export under memory pressure or heavy concurrency
(restarting it clears it).

**Callers** (all `restartService()`, all `POST api/v1/tenant/services/restart`
with `{ "database": "<active db name>" }`):

- Home's Report Engine card (`home.html`, behind an explain-first confirm).
- Home's export-stall advisory (UI-179), offered to anyone who can restart
  (`canRestartService()`: admin, or `perms.rs === true`).

The Report Engine admin page (`admin-data-service.html`) was a third caller. Nothing
had linked to it since #302, and it was deleted on 2026-11-02 (UI-261).

**What VALC does** (`TenantController.restart` &rarr; `AdminServicesController.restartRow`):

1. Ownership: the name resolves to the caller's OWN `client_databases` row
   (every customer has a `RapidReconciler_Prod_V8`).
2. The per-database `rs` right: the token's `dbs` entry for that row's uuid
   must carry `rs: true`. A missing claim is refused, not assumed.
3. `BrokerCommandService.restart`: the `RESTART` Services command to the
   customer's broker, keyed by the database uuid. The broker stops that one
   JVM, starts it, and answers once it is healthy (or has failed); VALC waits
   up to 180 s. A broker below 2.6.0 is refused before anything is sent.

**The answer is the outcome, not "requested".** Every status carries a
`message` in the body. A refusal has the shape every tenant refusal has
(see [Tenant refusals](#tenant-refusals-vlc-169) below), `{ "status", "error", "message" }`;
a 200 is `{ "message" }`. Home's Restart toast shows the sentence through
`RRV8.fetchErrorMessage`, ending with the status and the request reference (UI-212):

| Status | `message` (customer route) |
|---|---|
| 200 | `Restarted. Reports are working again.` |
| 403 | `You don't have permission to restart the data service.` |
| 409 / 502 / 503 / 504 | `The report engine didn't restart. Contact RR support.` |

The operator route (`POST /api/v1/admin/services/restart`, VALC operators only)
answers the same statuses with the technical sentence instead: the broker
version and the Fleet Upgrades tab, the broker's own start error, and the new
PID on success, as `{ "message" }` alone. Until VLC-155 the reason was thrown,
Spring stripped it (`server.error.include-message` is `never`), and V8 showed
`Restart request failed: Conflict`.

### Tenant refusals (VLC-169)

Every refusal on `/api/v1/tenant/**` (a `ResponseStatusException` in VALC) answers its
status with the reason in the body:

```json
{ "status": 400, "error": "Bad Request", "message": "cadenceDays must be 30, 60, or 90" }
```

`message` is a sentence written for the customer; it is absent only when VALC gave no
reason, and then `error` is the status phrase. Before
VLC-169 the body was Spring's `{timestamp, status, error, path}` with no `message`. An
unexpected server error (500) still carries no `message`, by design: its text is internal.
Operator and agent routes are unchanged.

**How V8 reads it (UI-212).** Every page's `rrFetch` (and `valcFetch`, and config.js's
`_failGatedWrite`) hands a failed response to `RRDB.responseError(r, url)` in config.js.
It reads the data service's `reason` first, then VALC's `message`, and never `error`
(on both servers that is the status phrase). The Error's `message` is the sentence, or
`HTTP <status>` when there is none, and never the URL, which goes to the console. It
also carries `status`, `requestId` (UI-210), and `serverMessage` / `serverField`.
`RRV8.fetchErrorMessage` (sidebar.js) shows `serverMessage` as written, then
`(HTTP <status>)` and `Reference: <id>`. Two exceptions keep their own copy: the AI
gateway's 5xx, and a data-service 5xx `reason`, which the 5xx sentence quotes. With no
sentence, each status has a plain fallback that names no endpoint. Tests:
`Tools/test-refusal-sentence.js`.

**Never `POST /shutdown` to a Services jar directly.** It stops the instance
and nothing brings it back; the broker owns the JVM. Never a blanket
`SynchronizeMessage2` either: it can terminate every instance on the box.

---

## Service memory health (proactive restart hint)

**Status: V8 wired; agent endpoint written, ships with the next Services
jar release.** Complements the reactive Restart button above: the recurring
production failure is heap exhaustion under concurrency (several users run
several reports in a short window; the heap ramps and exports start failing
before GC catches up). This read lets Home's **Service health** card hint a
restart *before* reports fail, instead of only flagging an outage after.

- **Endpoint:** `GET /admin/service-health` on the per-DB Services jar
  (agent-direct, like `inventory/status` / `poll`; routes via
  `RR_TEST_AGENT_AREAS` in `config.js`). **Authenticated** — not in the
  agent's permitAll list; the card is admin-only and carries the JWT.
- **Why agent-direct, not VALC:** this only *reports*. Lifecycle stays
  VALC's job — the card's Restart button still routes to
  `POST /api/v1/tenant/services/restart` (see above). V8 never acts on this read by
  hitting the Services jar's own `/shutdown`.
- **Response (`ServiceHealthSnapshot`):**

  ```json
  {
    "state": "healthy | watch | restart",
    "trend": "stable | climbing",
    "uptimeMs": 264600000,
    "heapUsedMb": 900, "heapMaxMb": 1024,
    "liveSetMb": 540, "liveSetMaxMb": 700,
    "gcOverheadPct": 6.4,
    "freeRamMb": 1200, "totalRamMb": 8192,
    "sampledOverSec": 240
  }
  ```

- **The verdict is agent-side (one source of truth); V8 owns the
  finance-facing copy per state.** The signals deliberately avoid the
  instantaneous-heap-% trap (a healthy JVM sawtooths near max):
    - **post-GC old-gen floor** (`liveSetMb` / `liveSetMaxMb`) — the live
      set GC can't reclaim; a climbing floor toward max is the real signal;
    - **GC overhead** (`gcOverheadPct`) — % of recent wall-clock in
      stop-the-world GC; back-to-back collections reclaiming little is the
      in-the-moment freeze;
    - **free physical RAM** on the host;
    - **trend** — floor climbing vs stable across a ~5-min ring buffer.
  Thresholds: `restart` when live-set ≥90% **and** GC ≥10%, or live-set
  ≥97%, or free RAM ≤5%; `watch` at the softer bands or a climbing trend;
  else `healthy`. Agent spec:
  `RapidReconciler-Agent/specs/service-memory-health.md`.
- **Graceful fallback:** `loadServiceMemory()` polls every 60s and on a
  restart; if the endpoint is absent/unreachable (older jar, or the card
  hits a Services instance that predates this release), it silently keeps
  the connectivity-only signal — no placeholder, no error surfaced.

---

## Troubleshooting (UI-209)

**Status: V8 wired; agent endpoint written, ships with the next Services jar
release.** `admin-troubleshooting.html` and Home's **Troubleshooting** card
(admin view) answer "is RapidReconciler working, and if not, what do I tell
IT?" from one read.

- **Endpoint:** `GET /admin/troubleshooting` on the active database's Services
  jar (agent-direct; routed by `RR_TEST_AGENT_AREAS`). **Authenticated** and
  admin-gated agent-side (`isAdmin || isAdminSettings || isSuperUser`, as
  `/admin/refresh-schedule`). Read-only.
- **Response** (facts only; V8 owns the wording):

  ```json
  {
    "checkedAt": "2026-10-02T16:40:00Z", "database": "RapidReconciler_Demo1",
    "versions": { "services": "0.2.0", "database": "8.0-beta.133" },
    "checks": [ { "name": "sql.reachable", "status": "ok|warning|fail|pending", "text": "...", "detail": "..." },
                "... sql.rr_dbs_present, sql.jde_job_present, sql.agent_service, sql.last_job_status, sql.disk_free_mb, valc.reachable" ],
    "reconcile": { "readable": true, "reason": null, "steps": 8895, "currentErrors": [ { "capture": "", "step": "", "process": "", "startTime": "", "errorNum": 8152 } ],
                   "resolvedErrors": 1, "lastCompleted": "2026-09-30 15:00:27.396",
                   "scheduled": { "kind": "RUN|NOJOB|NOSTEP|NORUN", "job": "", "step": "", "runStatus": 1, "runAt": "", "firstError": null, "error": null } },
    "ssis": { "readable": true, "reason": null, "executionId": 10441, "status": "Succeeded", "startTime": "", "endTime": "", "durationSeconds": 1507, "errors": [] }
  }
  ```

  Times are SQL Server's own local clock, as text; V8 shows them as written.
- **One producer for the verdict:** `RRV8/troubleshooting-rules.js`
  (`RRV8.troubleshooting.rows(data, ms)`) turns the read into rows
  `{area, key, label, state, fact, todo, tech}`. The page renders them; the
  Home card rolls them up per area (`byArea`). Tested by
  `Tools/test-troubleshooting-rules.js`, which also asserts the voice: every
  non-OK row tells the reader what to do, the escalation is always their IT
  department (never GSI), and no SQL object name reaches the screen.
- **Rules shared with VALC's Troubleshooting page** (ported agent-side): an
  error a later clean run of the same step cleared is history (VLC-136); a
  failed scheduled B to C outranks a clean log (DAC-82).
- **Download diagnostics** builds a four-sheet (five since UI-210, below) audit workbook in the browser
  (`buildAuditSheet`): Checks (worst first, with the technical line), Server
  checks as reported, Reconciliation errors, Import errors. For the customer's
  IT department.
- **Graceful fallback:** on Home, a failed read (an older jar has no such
  endpoint) leaves the card grey, "not checked", never red. The page itself
  says whether the server did not answer (no status: use the Connection
  Check) or answered with an error (`RRV8.fetchErrorMessage`).
- **Left out on purpose:** ad-hoc SQL, AI investigation, the roll forward
  (per company; Account Roll Forward already shows it, scoped), version-update
  pills.

### Chunk 2 (UI-210)

**Status: V8 wired; agent side in the Services release after 8.0.47.** Until a
database runs it, the three new rows are left out (not shown as "did not run"),
the workbook's Service log sheet says why it is empty, and no reference shows.

- **Three more checks** in `checks[]`, before `valc.reachable`, each
  `ok|warning|fail`: `jde.source_connection` (the database server's line to JD
  Edwards, from the load's own connection test), `broker.valc_link` (the agent
  service's line to GSI), `tls.certificate` (days left on the served
  certificate; amber under 30 days, red under 7). They render in the
  Connections area as "Database server to JD Edwards", "Agent service to GSI"
  and "Security certificate".
- **`GET /admin/troubleshooting/log`**, same gate: `{available, reason?, file?,
  sizeBytes?, modifiedAt?, truncated?, lines?[]}`, at most 500 lines. Fetched
  when Download diagnostics is clicked and written to a fifth sheet, Service
  log. A failed read becomes the sheet's reason line, never a failed download.
- **Request id.** Every Services response carries `X-Request-Id`, and the
  service log carries the same id on that request's lines. Every page's rrFetch
  copies it onto its Error as `requestId`; `RRV8.fetchErrorMessage` ends the
  message with "Reference: &lt;id&gt;". The Troubleshooting page shows the read's
  own reference in its foot and the workbook header. V8 does not SEND the
  header: Services up to 8.0.47 refuse any request header beyond
  Authorization, Content-Type and Accept in the CORS preflight. Tested by
  `Tools/test-request-id.js`.
  **VALC carries it too (VLC-182).** Every VALC response, tenant and sign-in
  routes included, has `X-Request-Id` (same shape: the caller's plain token, or
  12 hex), exposed to V8's origin by VALC's CORS config, and `valc.out.log`
  prints it on that request's lines. A refusal on `/api/v1/tenant/**` writes one
  line, `Tenant refusal <status> on <method> <path>: <reason>` (path without its
  query string), so the Reference a customer reads from Team, licence usage or
  restart finds it there.

---

## Servers on file for a database (VLC-210)

**Status: BUILT, not yet merged.** The servers VALC has on file for the caller's own client (the Topology card),
for the Help Desk Connection Check's diagram. Owner ruling 2026-10-26 (Q8).

**Caller:** `HelpDesk/connection-check.html` (`loadTopology()`), `GET api/v1/tenant/databases/{uuid}/servers`
through `RRDB.valcFetch` with the sign-in's bearer token, only when there is a sign-in and the active database's
`dbs` entry carries a `uuid`. The page has no `rrFetch` copy; `valcFetch` is the shared VALC path it uses.

**What VALC does** (`TenantServersController.servers`):

1. Who: the caller from the bearer token.
2. Whose database: the uuid must name an ACTIVE database of the caller's own client (never a name; every customer
   has a `RapidReconciler_Prod_V8`). A foreign or malformed uuid is the same 403.
3. **Any signed-in user of the client**, not only its administrators. Owner ruling 2026-10-27: every signed-in
   user of the client sees their own servers' names and IPs in the Connection Check. The client is the narrowing:
   never another client's servers.
4. Returns the client's active, undeleted `client_servers` rows, in id order.

**Response** (200), one object per server, and exactly these four keys (asserted on the serialized JSON by
`TenantServersControllerTest`; the row's login, password, port, JDE catalog and mismatch flags are never sent):

```json
[
  { "role": "SQL_SERVER", "name": "ACME-SQL01", "address": "10.20.0.5",  "hostsThisDatabase": true  },
  { "role": "JDE_SOURCE", "name": "ACME-JDE",   "address": "10.20.0.9",  "hostsThisDatabase": false },
  { "role": "APP_SERVER", "name": "ACME-APP",   "address": "10.20.0.20", "hostsThisDatabase": false }
]
```

- `role`: `SQL_SERVER` | `JDE_SOURCE` | `TEST_SQL_SERVER` | `APP_SERVER`.
- `name`: the host name the customer gave, else the name the server reported, else its label.
- `address`: what VALC dials; an App Server's internal IP.
- `hostsThisDatabase`: this row is the one `client_databases.server_id` names for the asked-for database.

| Status | `message` |
|---|---|
| 401 | `Sign in first.` / `Unknown or removed user.` |
| 403 | `That database is not on your account.` (the page prints it under its address list) |

The page marks every value from here **on file**, never as measured: the agent's own reply wins wherever it
answered (`Tools/test-connection-check-topology.js`).

---

## What's new: the active database's release notes (VLC-281)

**Status: MERGED 2026-11-23 (UI #1187, Valc #869).** Owner ruling 2026-11-23, "After sign-in": one V8 front end serves every customer
in an environment, so the sign-in page cannot show a customer their own bundle's release notes. Home shows them
instead, in a **What's new in RapidReconciler** card above everything (`#whatsNew`, under the Message Center), once
per user per bundle.

**Caller:** `home.html` (`loadWhatsNew()`, from `loadActiveDbSurfaces`, so on sign-in and on every database switch)
through `RRDB.valcFetch`, NOT `rrFetch`, as the Message Center does: a failure (a VALC older than this route answers
404) leaves the card hidden and paints no Home notice. An answer for a database the user has switched away from is
not painted (`Tools/test-vlc281-whats-new.js`, W4).

### `GET api/v1/tenant/release-notes?database=<active db name>`

**What VALC does** (`TenantReleaseNotesController` &rarr; `CustomerReleaseNotesService.forDatabase`):

1. Who and whose database: `ClientsController.resolveOwnDatabase`, the one implementation of the ownership rule. A
   name is looked up within the caller's own client.
2. Which bundle: the newest bundle that is published, not withdrawn, and approved for this VALC's environment (Dev
   needs no approval), whose database and Services releases are the ones VALC's deploy records show this database
   running (`ReleaseTrainService.readRunning`), and whose SSIS release is too when that can be read. When the database
   or Services release cannot be read, there is no bundle, and the answer is `null` rather than a guess.
3. The notes: `release_train_notes` for that bundle. On Dev a person saves them on step 4 before Publish; a QA or Prod
   VALC fills the row from the release's `<!-- RR-Bundle-Notes -->` block when it imports the bundle.

**Response** (200):

```json
{ "whatsNew": { "bundleId": 5, "released": "2026-11-20T14:00:00Z",
                "lines": ["You can export the grid.", "A fixed period total."], "seen": false } }
```

- `whatsNew` is `null` when there is nothing to show (no bundle, or a bundle without notes).
- `lines`: one per non-blank line of the notes, a leading `- `, `* ` or `•` taken off. Plain text; Home escapes it.
- `released`: when the bundle reached this environment (its Prod or QA approval; on Dev, its proposal).
- `seen`: this user has dismissed this bundle's card. Home shows the card only while it is `false`.

### `POST api/v1/tenant/release-notes/dismiss`

Body `{ "database": "<active db name>", "bundleId": 5 }`. Records that the caller dismissed that bundle's card
(`release_notes_seen`, V134, one row per user and bundle; a second dismissal is a no-op). Home removes the card only on
a 200, so a refusal or a network blip leaves it to show again.

| Status | `message` |
|---|---|
| 400 | `database and bundleId are required.` |
| 401 | `Sign in first.` / `Unknown or removed user.` |
| 403 | `That database is not on your account.` |
| 409 | `That release is not the one this database runs now. Reload the page.` |

---

## The customer's contacts and Send Invoices To (UI-269)

**Status: BUILT, not yet merged.** Owner 2026-11-13 ("Add a new band for contacts that the admin can change that will
sync to valc ... plus add a new 'Send Invoices To' email slot"), rulings 2026-11-24. The contacts are the ones on
VALC's client card (`clients.contact_1_email`, `contact_2_email`, `contact_2_name`, and since V135
`send_invoices_to`). Both routes take the client from the bearer token and accept no client id.

**Callers:** `home.html` (Administrator home, **Contacts** band: `loadContacts()` from `loadActiveDbSurfaces`,
`saveContacts()` on Save) and `admin-users.html` (RR Team page's contacts band, which sends only the two emails).

### `GET api/v1/tenant/client`

Any signed-in user of the client.

```json
{ "id": 1, "name": "Acme", "contact1Email": "sponsor@acme.example", "contact2Email": "it@acme.example",
  "contact2Name": "Pat Admin", "sendInvoicesTo": "ap@acme.example" }
```

Every contact is `null` when not given.

### `PATCH api/v1/tenant/client/contacts`

**Administrator only** (ruling 2026-11-24): the caller's role must carry administration (`roles.tab_admin`, the rule
Team & Access uses). Answers the same shape as the GET.

| Field | Sent | Effect |
|---|---|---|
| `contact1Email`, `contact2Email` | always | set; blank or `null` clears |
| `contact2Name` | optional | `null` or absent leaves it; blank clears |
| `sendInvoicesTo` | optional | `null` or absent leaves it; blank clears. The RR Team page does not send it, so its save keeps it |

Editing Contact 2 changes only the address on the client card. The RR Administrator login seeded at install is a user,
managed in Team & Access, and this route does not touch it (ruling 2026-11-24).

| Status | `message` |
|---|---|
| 400 | `body is required` |
| 401 | `Sign in first.` / `Unknown or removed user.` |
| 403 | `Changing your contacts needs the Administrator role on your account.` |
| 404 | `No client is assigned to this user.` |

### `GET api/v1/tenant/license-usage?database=` carries `sendInvoicesTo`

The Licensing page (`admin-companies.html`) adds `Send invoices to: <address>` to the body of its request-invoice email
to `accounting@getgsi.com` when the field is set. VALC sends no email to the address (measured 2026-11-24: VALC has no
invoice or renewal notice).

---

## AI feature levels (VLC-234)

The AI gateway is VALC (`RR_VALC_PREFIXES` carries `api/v1/ai/`); the Anthropic key never reaches the browser.
Inside the client's purchased plan (`clients.ai_max_level`, set by GSI on Client Details), the customer's
administrator sets a level per **feature** on the AI Assistant page. A call may use the lower of the two. A feature
nobody has set is Off. Owner ruling 2026-10-31: five features.

**UI-265 (V110, 2026-11-03): a level is the client's and applies to all its databases.** Until V110 it was kept per
database, and the page changed whichever database the picker had selected. Calls and the page still send the active
database's `uuid`; VALC uses it only to find the client (and to refuse a database the caller may not use). V110 folded
each client's databases into one set, keeping the lowest level where they differed (owner ruling 2026-11-03), a
database with nothing set counting as Off.

| Key | Name on the AI Assistant page | Calls |
|---|---|---|
| `summaries` | Automatic summaries | Home analyst brief, accountant worklist reads (the roll-forward brief became a computed band, UI-281) |
| `explain` | Explain a finding | accountant company analysis, Transactions analyzer, cardex Investigate, Model DMAAI review |
| `ask` | Ask a question | Home ask box (analyst + accountant), As Of ask box and pills |
| `drafting` | Entry and report drafting | offset + balancing entry AI lines, audit report cover (the residual optimizers are computed since UI-281) |
| `admin` | Administrator assistant | admin Home, Here's your day's Explain (UI-269; the Ask-AI pills before it) |

Levels use VALC's vocabulary `off | docs | scrubbed | full`; V8 sends `grounded` for `docs` and VALC accepts both.

| Call | Request | Answer |
|---|---|---|
| `GET api/v1/ai/health?db=<name>&database=<uuid>` | `database` is the token's `dbs[].uuid` | With a `database` the caller may use: `{configured, model, maxLevel, canManage, gsiStaff, features:{<key>:{name, level, effective[, changedBy, changedAt]}}}`. `changedBy`/`changedAt` when `canManage` or `gsiStaff`. `canManage` is never true for GSI staff (VLC-235). Without one: the pre-234 `{configured, model, maxLevel}` by name. |
| `PUT api/v1/ai/features` | `{database, feature, level}` | The same body as `health`, after the write. 403 `FOREIGN_DATABASE` / `GSI_STAFF_READ_ONLY` (VLC-235: GSI staff never set a customer's level) / `NOT_ADMINISTRATOR`, 400 `UNKNOWN_AI_FEATURE` / `UNKNOWN_AI_LEVEL`, 409 `AI_LEVEL_EXCEEDS_PLAN` (sentence names the plan). Append-only (`ai_feature_level_changes`, V108): the newest row per database and feature is in force. |
| `POST api/v1/ai/explain` | `{prompt, system?, feature, database, level}` from `RRAI.declare(feature)` | `{model, text}`. A V8 caller without `feature` or `database` gets 400 `AI_FEATURE_REQUIRED`; a feature the administrator has Off gets 403 `AI_FEATURE_OFF`; a level above it 403 `AI_LEVEL_EXCEEDS_FEATURE`. Plan refusals (VLC-186) run first. Every refusal carries a sentence V8 shows as written. UI-255: every call, answered or refused, writes one `ai_calls` row (V109): user, time, database (only one the caller may use), feature, level as declared, prompt and system sizes in characters, outcome (`ok` or the code returned). Never the text. |
| `GET api/v1/ai/calls?database=<uuid>&days=<n>` | `days` 1 to the retention, default 30 | UI-255. `{days, retentionDays, total, calls:[{at, user, feature, featureName, level, promptChars, systemChars, outcome}]}`, newest first, at most 200 rows (`total` counts them all). The database's administrator or GSI staff (VLC-235's rule for who sees who set a level); anyone else 403 `NOT_ADMINISTRATOR`, a database not on the account 403 `FOREIGN_DATABASE`. Rows older than `valc.ai.call-record.retention-days` (default 400) are deleted nightly. Read by the AI Assistant page's AI Call Record card. |

**What was sent (UI-255).** Every V8 page loads `config.js`, which observes `fetch()` for `POST …/api/v1/ai/explain`
and keeps the exact body string of each call in page memory (`RRAI.noteSent`, last 60). An answer's renderer calls
`RRAI.showSent(host, prompt)`, which looks the record up by the prompt it posted and puts a collapsed "What was sent"
line in the answer (feature, level, size; opened, the instructions and prompt as sent). Nothing rebuilds a prompt, the
text is never stored, and VALC's own JDE reference text (`AiService.DMAAI_GROUNDING`) is named but not shown. The
audit report cover is the one call with no on-screen answer, so it has no disclosure.

**AI Assistant examples (UI-255 piece 2, owner ruling 2026-11-01 "Samples from use").** One builder per feature, when it
runs for real, also runs at `grounded`, `scrubbed` and `full` through `RRAI.keepSample(feature, page, build)`, which keeps
the texts in `sessionStorage['rrv8.aiSamples'][<database uuid>][feature]`. Nothing kept is sent. The builders: `summaries`
`_wlCausePrompt` (Home worklist), `explain` `_cxPrompt` (cardex Investigate), `ask` the As Of builders through
`asofKeepSample`, `drafting` `_oeAiPrompt` (offset entry), `admin` `_adminAskPrompt`. The AI Assistant page reads
`RRAI.samples(uuid)`; with none it names `RRAI.SAMPLE_PAGES[feature]`.

Who: a database the caller holds a right on, or one of the client they administer; GSI staff any active database.
Writing needs `roles.tab_admin` too. The AI Assistant page's Test connection sends `feature: 'connection-test'` with
the fixed prompt `AI, are you here?` and needs only an AI plan; any other prompt under that name is refused.

V8 side: `RRAI.get(feature)` is the lower of the choice, the plan and the feature's level; `RRAI.declare(feature)` is
the one producer of `{feature, database, level}`; `RRAI.featureOff(feature)` tells an administrator's Off from the
plan's. Tests: `Tools/test-ai-feature-levels.js` (V8), `AiFeatureLevelTest` (VALC).

## Activity Log + reminder acknowledgements

**Status: agent shipped (Phase 1, 2026-06-28); UI wiring is Phases 2–4 of
`docs/plans/reminders-as-activity-events.md`.** The Activity Log card reads a
server event stream; reminder acknowledgements are recorded into that same
stream **and** persisted per-database so the Home review/snooze dots derive
green/amber from one source of truth instead of per-browser localStorage (which
scattered across DBs — see `project_home_db_isolation`).

All three are **agent-direct on the per-DB Services jar**, authenticated (admin
card, carries the JWT; not in permitAll). Acks persist in `dbo.RAdminReminderAck`
(one row per `kind`); because the agent's connection *is* the database, acks are
DB-scoped automatically.

- **`GET /admin/activity?limit=N`** — recent events, newest first.
  Row: `{ at, event, detail, by }` (ISO instant / short label / one-line / who).
  **Optional (UI-27):** a row MAY also carry `type: "accountant"` to mark it as
  an accountant reconciliation completion for the Audit Support Center tab (see
  below). Purely additive; the field is absent on the current agent, and the UI
  falls back to an event-text keyword read when it's missing, so tagging is a
  refinement, never a contract the UI depends on.
- **`GET /admin/acks`** — current acks (one per kind), for the Home dots:

  ```json
  [ { "kind": "ai-review", "ackedDate": "2026-06-28T15:00:00Z",
      "cadenceDays": 30, "never": false, "ackedBy": "ed@…", "detail": "" } ]
  ```

- **`POST /admin/activity/ack`** — record/refresh one ack; also appends a
  matching Activity Log entry ("AI settings reviewed", "Cardex reload reminder
  set", …). Admin-flag required server-side. Body:

  ```json
  { "kind": "schedule-review", "cadenceDays": 60, "never": false, "detail": "" }
  ```

  `kind` ∈ `ai-review | activity-review | schedule-review | password-review |
  cardex-snooze | purge-snooze | license-snooze`. `cadenceDays` is cleared when
  `never` is true.
- **Requires** `dbo.RAdminReminderAck` in each RR database (in the SSDT project;
  the install/upgrade creates it). If the table is absent the ack calls error —
  the Home dots fall back to their existing client-side reminder read until
  Phases 2–4 switch them to `/admin/acks`.
- **`POST /admin/activity`** — append a free-form event to the Activity Log
  (audit trail), stamped with the caller from the JWT. Authenticated but **not**
  admin-only (an analyst attesting a corrective records here). One-way append, no
  ack/cadence semantics. Used by the Account Roll Forward R099102 lever to record
  *"R099102 repost confirmed"* on attestation. Body:

  ```json
  { "event": "R099102 repost confirmed", "detail": "Repost report received with no errors…" }
  ```

  Returns `{ "ok": true }`. The UI call degrades gracefully (no-op) if the agent
  predates this endpoint. **Optional (UI-27):** an accountant reconciliation
  completion MAY include `type: "accountant"` so the Audit tab classifies it
  without relying on event-text keywords. An agent that doesn't persist `type`
  simply drops it (Jackson ignores unknown fields) with no error.

### Audit Support Center (UI-27)

The accountant **Audit** tab renders a convenience VIEW of the analyst /
accountant **transactions** behind the numbers — **not** an audit-of-record (RR
is a tool; JDE is the SoR, so no immutability / versioning / legal-hold).
**Inputs are analyst or accountant transactions ONLY** — system events (loads /
B→C / deploys / review acks) are **not** inputs and are dropped. Each entry is
one **actor** + a **trigger** + the **finding text** recorded at the time, so the
framework extends simply by adding triggers. Two are wired today, both from feeds
that already exist:

- **Analyst** — resolved transaction-variance reviews from
  `GET /inventory/txv/resolutions` per company (one per
  `(company, cardCode, periodEnd)`; only `status: complete` appears).
  *(Cardex variance will add a second analyst trigger once designed.)*
- **Accountant** — reconciliation completions (attest / sign-off / journal
  entry / balancing / adjusting) written to `GET /admin/activity` via
  `RRV8.logActivity`. Everything else on that feed is system and is filtered
  out.

Filter chips are **All / Analyst / Accountant**. The trail renders as summary
cards (title · trigger · company · period · message · amount · by/when) plus an
Excel "Audit report" snapshot. **No drill-through link on a card** (owner
2026-08-13): an entry is a historical record and every page it could target
renders live rows, so the link resolved to a slice that no longer matched the
finding printed beside it. **No new endpoint is required** —
both feeds already ship and degrade to a per-browser/localStorage fallback with
zero console errors when the agent is absent. The optional `type` tag on
`/admin/activity` (documented above) still helps: an entry tagged
`type: accountant` is classified without relying on the event-text keywords.

---

## Transaction-variance card resolutions (UI-26)

**Status: UI wired against `RRV8.cardStore` with a per-browser localStorage
fallback; agent endpoints + table are the owner's backend build (spec
`RapidReconciler-Agent/specs/txv-card-resolution.md`, DDL
`RapidReconciler-Agent/setup/sql/create-txv-card-resolution-table.sql`).** The
analyst Transaction-Variance view keeps ONE resolution record per
`(database, company, card_code, period_end)` — the closed-card resolution record
and the convergence auto-reopen spine — replacing the legacy per-row
`RCardexLedgerCompare2WorkNote` left-join *for tx-variance*. A card carries ~10
rows per company per period, not thousands of row-notes, and survives B→C row
churn (a card-keyed note doesn't orphan when the residual set changes).

Both endpoints are **agent-direct on the per-DB Services jar**, authenticated
with the JWT (not `permitAll`), and **DB-scoped automatically** because the
agent's connection *is* the database. `by` is always taken from the JWT, never
the request body. The store keys on the **stable classifier code**
(`_txvClassifyCode` → `ACCT | PER | MTO | ICO | TRF | DS | T-SALES | T-PURCH |
T-MFG | T-INV`), NOT the 1–10 display order, so a taxonomy reorder never
corrupts history.

- **`GET /inventory/txv/resolutions?company=NN[&period=YYYY-MM-DD]`** — the
  resolution records for one company in the current DB, **all periods** (so the
  client derives recurrence / auto-reopen across periods). `&period=` optionally
  narrows to one period-end; omit it for the full history the recurrence check
  needs. Returns an array:

  ```json
  [ { "cardCode": "ACCT", "company": "90900", "periodEnd": "2026-06-30",
      "status": "complete", "note": "AAI 3120 remapped to 140050; re-rolled + reloaded cardex.",
      "sourceFix": "AAI remap", "varAmount": 1284.55,
      "by": "name@customer.com", "at": "2026-07-08T15:30:00Z" } ]
  ```

- **`POST /inventory/txv/resolution`** — upsert ONE record keyed on
  `(company, cardCode, periodEnd)` (one current row per key). Body:

  ```json
  { "company": "90900", "cardCode": "ACCT", "periodEnd": "2026-06-30",
    "status": "complete", "note": "…", "sourceFix": "…", "varAmount": 1284.55 }
  ```

  `status` ∈ `open | worked | complete | reopened`. The actor (`by`) is taken
  from the JWT, never the body; `at` is stamped server-side. A reopen+edit
  overwrites the SAME period's record (no note-versioning — RR is a tool, not a
  system of record; JDE is the SoR). Returns `{ "ok": true }`.

- **`DELETE /inventory/txv/resolution?company=NN&cardCode=X&periodEnd=YYYY-MM-DD`**
  — discard ONE recorded finding (UI-122). Same grant as the upsert (`perms.dm`,
  admin or superuser): removing a finding is at least as consequential as writing
  one. Returns the record it removed, which **is the undo** — the client re-POSTs
  it through the upsert above, so restore and create share one write path:

  ```json
  { "ok": true,
    "removed": { "cardCode": "ACCT", "company": "90900", "periodEnd": "2026-06-30",
                 "status": "complete", "note": "…", "sourceFix": "…",
                 "varAmount": 1284.55, "by": "name@customer.com",
                 "at": "2026-07-08T15:30:00Z" } }
  ```

  **`404` when no record existed for that key**, deliberately. A discard that
  reported success on a card holding nothing is indistinguishable, from the
  analyst's side, from one that worked — so a mis-keyed request would read as
  done while the real row sat on someone else's screen. Hard delete, not a
  tombstone status: all four `status` values mean the finding exists and is in
  some state of being worked, and a fifth meaning "this should never have
  existed" would have to be excluded from every query that reads the scoreboard.

  `RRV8.cardStore.discard(company, cardCode, periodEnd)` is the client half. It
  removes locally first and then calls the server, like `save()` — but unlike
  `save()` it does **not** swallow a refusal: it restores the local record and
  re-throws, because a swallowed failure would leave the card gone here and
  present for everyone else.

- **Backing table `dbo.RTxvCardResolution`** — one current row per
  `(CompanyNumber, CardCode, PeriodEnd)`, unique-indexed on that key (the upsert
  target). DDL ships with the SSDT project **and** the agent setup
  (`create-txv-card-resolution-table.sql`). **The standalone `.sql` must still be
  added to the `RapidReconciler-DB` `.sqlproj` (explicit Build Include) to enter
  the dacpac** — a sqlcmd-applied file alone isn't in the dacpac (see memory
  `reference_db_objects_must_be_in_sqlproj`). If the table or the endpoints are
  absent, the UI falls back to a per-browser localStorage map
  (`rrv8.txvCards.<dbName>.<company>`) with zero console errors — the card
  lifecycle works locally, it just doesn't persist server-side or share across
  browsers until the backend lands.

### Balancing-entry export + verification (UI-27, accountant side)

When the accountant exports a period-end balancing entry, RR mints a short
**verification token** (`RR-XXXXXX`, Crockford base32) and records the export as
`unverified`. The token is handed to them as a ready-to-paste JDE P0911
**Explanation** (`F0911.GLEXA`, confirmed **30 chars**, propagates to every line
of a document). When they post the JE with that Explanation, a later read matches
the token against `dbo.F0911` and flips the record to `verified` with the matched
batch — turning a self-reported "I posted it" into evidence reconciled against the
system of record (JDE).

- **`GET /inventory/balancing-entry/exports?company=NN[&period=YYYY-MM-DD]`** —
  the export records for one company, newest first. **The GET runs a match pass
  first**: it pulls the RR-tagged posted lines from `dbo.F0911`
  (`GLEXA LIKE 'RR-%'` — a highly selective subset of the ~3M-row table) and
  verifies any pending token found in a posted Explanation. So the list is
  self-updating; there is no separate verify call. Returns an array:

  ```json
  [ { "company": "90900", "periodEnd": "2026-06-30", "token": "RR-7K2P9Q",
      "amount": -9377.00, "clearingAccount": "1.4900", "entryType": "adjusting",
      "status": "verified", "matchedBatch": "11616", "by": "name@customer.com",
      "at": "2026-07-12T15:30:00Z" } ]
  ```

  `status` ∈ `unverified | verified`. `entryType` ∈ `balancing | adjusting` — which
  entry path minted the export (Overview clearing-account entry vs. Accounts
  deep-dive per-account offset entry); it titles the Audit card. `matchedBatch`
  (F0911 `GLICU`) is present once verified. `matchedAmount` is reserved for a future
  posted-amount cross-check (v1 verifies token presence + reports the batch).

- **`POST /inventory/balancing-entry/export`** — record ONE export, keyed on the
  unique `token`. Body:

  ```json
  { "company": "90900", "periodEnd": "2026-06-30", "token": "RR-7K2P9Q",
    "amount": -9377.00, "clearingAccount": "1.4900", "entryType": "adjusting" }
  ```

  The actor (`by`) is taken from the JWT, never the body; `at` is stamped
  server-side; `status` is always created as `unverified`. `entryType` normalizes to
  `balancing` unless the body sends `adjusting` (so an older client that omits it
  reads as `balancing`). Insert is idempotent on the token (a retried POST is a
  no-op). Returns `{ "ok": true }`.

- **Backing table `dbo.RBalancingEntryExport`** — one row per `Token`,
  unique-indexed on it. DDL: `create-balancing-entry-export-table.sql` (agent
  setup; **also add to the `RapidReconciler-DB` `.sqlproj`** to enter the dacpac).
  If the table or endpoints are absent, the UI falls back to a per-browser
  localStorage map (`rrv8.beExports.<dbName>.<company>`) with zero console errors —
  the token flow works locally and records stay `unverified` (no server match)
  until the backend lands.

### Accountant per-company disposition (UI-27 / UI-34)

When the accountant marks a company complete for the period, the chosen
**disposition reason** (`immaterial | corrected | analyst | timing`) is recorded
server-side — the "record the decision" half of the Audit spine, and the shared
signal the analyst view reads (a company handed to the analyst should elevate the
analyst's source-fix card, not suppress it). One current row per
`(company, periodEnd)`.

- **`GET /inventory/disposition/list?company=NN[&period=YYYY-MM-DD]`** — the
  disposition records for one company, all periods (omit `&period=` for the full
  set). Returns an array:

  ```json
  [ { "company": "90900", "periodEnd": "2026-06-30", "reason": "immaterial",
      "by": "name@customer.com", "at": "2026-07-12T15:30:00Z" } ]
  ```

- **`POST /inventory/disposition`** — mark complete: upsert ONE record keyed on
  `(company, periodEnd)`. Body `{ "company": "90900", "periodEnd": "2026-06-30",
  "reason": "corrected" }`. `reason` ∈ `immaterial | corrected | analyst | timing`.
  The actor (`by`) is from the JWT; `at` is server-stamped. Returns `{ "ok": true }`.

- **`POST /inventory/disposition/reopen`** — reopen: delete the record. Body
  `{ "company": "90900", "periodEnd": "2026-06-30" }`. Returns `{ "ok": true }`.
  (POST, not DELETE, so the dev CORS path needs no proxy.)

- **Backing table `dbo.RAcctCompanyDisposition`** — one current row per
  `(CompanyNumber, PeriodEnd)`, unique-indexed on that key. DDL:
  `create-acct-disposition-table.sql` (agent setup; **also add to the
  `RapidReconciler-DB` `.sqlproj`** to enter the dacpac). If the table or endpoints
  are absent, the UI falls back to a per-browser localStorage map
  (`rrv8.dispos.<dbName>.<company>`) with zero console errors — a mark persists
  locally (survives reload) but isn't shared across sessions until the backend lands.

### Analyst per-company period review (txv Pass 1)

**Status: server-pending — UI wired, localStorage fallback in place.** The
analyst counterpart to the accountant disposition. When the analyst finishes the
Transaction-Variance plan for a company+period — fixing some sources at the root
and letting the immaterial remainder ride — they mark the period reviewed. RR
records the tally (how many card slices were source-fixed vs. let ride) so Pass 2
can surface the analyst's review alongside the card outcomes in the Audit Center.
One current row per `(company, periodEnd)`.

- **`GET /inventory/txv/period-review?company=NN[&period=YYYY-MM-DD]`** — the
  review records for one company, all periods (omit `&period=` for the full set).
  Returns an array:

  ```json
  [ { "company": "90900", "periodEnd": "2025-07-31", "sourcesFixed": 3,
      "letRide": 2, "note": "", "by": "name@customer.com",
      "at": "2026-07-13T15:30:00Z" } ]
  ```

- **`POST /inventory/txv/period-review`** — mark reviewed: upsert ONE record keyed
  on `(company, periodEnd)`. Body `{ "company": "90900", "periodEnd": "2025-07-31",
  "sourcesFixed": 3, "letRide": 2, "note": "" }`. `sourcesFixed` / `letRide` are
  integer card counts. The actor (`by`) is from the JWT; `at` is server-stamped.
  Returns `{ "ok": true }`.

- **Backing table `dbo.RTxvPeriodReview`** — one current row per
  `(CompanyNumber, PeriodEnd)`, unique-indexed on that key. DDL:
  `create-txv-period-review-table.sql` (agent setup; **also add to the
  `RapidReconciler-DB` `.sqlproj`** to enter the dacpac). If the table or endpoints
  are absent, the UI falls back to a per-browser localStorage map
  (`rrv8.analystReview.<dbName>.<company>`) with zero console errors — a mark
  persists locally (survives reload) but isn't shared across sessions until the
  backend lands.

---

## Model DMAAI Review (validate + approve the model)

**Status: V8 wired (Home card + `accounting-model-review.html`); agent
endpoint + table written, ship with the next Services jar release + a SQL
apply.** The model DMAAI table (4152 PI) is what RR reads on every import to
decide which GL account each inventory transaction posts to. The goal is to
confirm every GL class used in inventory maps to the correct account, then
record a **single model-level sign-off** — GSI surfaces the diagnostic but
cannot approve the setup (only the customer's accounting team can).

- **Endpoints** (agent-direct, authenticated; in `RR_TEST_AGENT_AREAS`):
    - `GET /inventory/integrity/model-approval[?company=NN]` — the verdict +
      counts. `?company=NN` narrows the materiality **counts**
      (`report3Count` / `report3GlClassCount`) to one company for the analyst
      Briefing (which scopes to a single company); the **verdict**
      (`state` / drift) stays client-wide (the model DMAAI table is
      client-wide, not per-company).
    - `POST /inventory/integrity/model-approval` — record the attestation
      (body `{ "note": "<optional>" }`; the approver is taken from the JWT,
      never the body).
    - `GET /inventory/integrity/model-baseline` — Report 1, lean projection
      for the baseline grid (`{ total, data }`; Company / GL class / Account
      (`LongAccount`) / Account name (`F0901.gmdl01`), plus `TableNumber` +
      `DocType` the page folds into a caption). JWT-scoped by company.
    - `GET /inventory/integrity/excluded-class-reviews` — analyst verdicts on
      excluded GL classes (`{ total, data:[ExcludedClassReview] }`), JWT-scoped.
    - `POST /inventory/integrity/excluded-class-review` — upsert one slice's
      verdict (body `{ company, glClass, stockingType, status, note }`;
      `status` is `Intended` | `Needs review` | `Fixed`).

      Keyed on `(company, glClass, stockingType)` — one level finer than the
      row-review above — because a single excluded GL class routinely spans
      several stocking types that do not deserve the same verdict. `""` is a
      legitimate `stockingType`: the item has no `F4102` record for its branch.

      The reviewer comes from the JWT and the item/amount snapshots are taken
      server-side from the live `v_integrity3_exc_glc` rows in the caller's
      scope, so a client cannot assert what it approved. A slice that is no
      longer excluded returns `404` rather than being stored.

      The snapshots are the point: marking a slice intended while it holds
      nothing is a safe call, the same slice holding $50,000 later is not, and
      the page compares the two and shows an outgrown approval as stale.
      `itemsSnapshot` counts ITEMS, `(ShortItem, Branch)`, the page's own count;
      until UI-274 (2026-12-15) it counted view rows, which are at item /
      location / lot grain, so every new verdict read "items changed".

      A verdict is not withdrawn: a blank `status` is refused `400`, and the page
      offers "—" only on a slice with no verdict (UI-274); "Needs review" reopens
      one. Every refusal (`400`, `403` without the analyst grant, `404` out of
      scope) carries `{ reason }` (`ExcludedClassReviewRefusalAdvice`), which the
      page shows in place of a bare status.

      Persisted in `dbo.RExcludedGlClassReview`. Distinct from the JDE-side
      path — a DMAAI 4152 entry with document type `98` already suppresses an
      excluded class at source (the anti-join in `v_integrity3_exc_glc`) but
      keys on `(company, glClass)` and cannot express a per-stocking-type call.
- **`GET` response (`ModelApprovalStatus`):**

  ```json
  {
    "state": "approved | needs-review | unapproved",
    "approved": true,
    "approvedBy": "name@customer.com",
    "approvedDate": "2026-06-06T15:30:00Z",
    "note": "IN90/EXP1 exclusions are intended",
    "report1Count": 50,              // model GL-class -> account mappings (Report 1)
    "report3Count": 3,               // GL classes currently excluded (Report 3)
    "report3CountAtApproval": 3,
    "changedSinceApproval": false,
    "companiesInScope": ["90900","90050"]
  }
  ```

- **Verdict is agent-side (one source of truth); V8 owns the copy.**
  `state`: `unapproved` (never signed off) · `needs-review` (approved, but
  the excluded-GL-class set has drifted since sign-off — a SHA-256
  fingerprint of the excluded (Company, GL class) set, stored at approval,
  no longer matches) · `approved` (signed off, unchanged). Report 3 having
  exclusions isn't itself an error — some GL classes are legitimately
  excluded (non-stock / expense); the human sign-off is the gate.
- **Single model-level attestation**, not per-GL-class: backed by
  `dbo.RDmaaiModelApproval` (latest row = current sign-off; older rows are
  an audit trail). Counts come from Integrity Report 1
  (`v_integrity1_aai_base`) + Report 3 (`v_integrity3_exc_glc`), JWT-scoped.
  Agent spec: none — `RapidReconciler-Agent/specs/model-dmaai-review.md` was
  deleted with the per-row review it specified (VLC-33, 2026-09-01); the
  model-level attestation described here is the part that shipped.
  table DDL: `RapidReconciler-Agent/setup/sql/create-dmaai-model-approval-table.sql`.
- **Per-row review + change request — DELETED 2026-09-01 (VLC-33).** This
  section described an OK / Change verdict per baseline-grid row, persisted in
  `dbo.RDmaaiRowReview`, with a `.xlsx` change-request export and a gate that
  blocked model sign-off while any row was flagged. **The back end was complete
  and no page ever called it** — a UI-repo grep for `model-row-review`,
  `model-row-reviews` and `model-change-report` returned zero callers. The owner
  ruled it out rather than building the page, so the three endpoints, the
  service, the repository, the POI export, the table and its DDL are gone.
  The model-level attestation below is unaffected and remains the gate.
- **Surfaces:** Home's **Model DMAAI Review** card (`home.html`
  `loadModelApproval`) reads the verdict; the leaner
  **`accounting-model-review.html`** shows Report 3 (excluded GL classes,
  the materiality) + Report 1 (the model baseline, with a company filter) and
  ends in the single Approve action. *(This sentence used to claim the page
  carried "the per-row review controls". It never did — see the deleted
  per-row review above; the claim was written from the spec, not the page.)*
  **Graceful fallback:** both degrade to a neutral "review the model" state
  when the endpoint isn't live.

---

## Data purge (period cutoff)

**Status: SHIPPED (agent + V8).** Purging old data = moving the period
cutoff (`rcompanies.PeriodCutoff`) forward to a new period beginning date;
the **next refresh purges everything before it, server-side**. This replaces
the old manual, per-company date edits with one action that sets every
company's cutoff at once.

- **Endpoints** (agent-direct, authenticated; in `RR_TEST_AGENT_AREAS`):
    - `GET /inventory/integrity/purge-info` — current cutoff, DB file size,
      and the valid new start dates.
    - `POST /inventory/integrity/purge-cutoff` `{ "date": "yyyy-MM-dd" }` —
      set the cutoff on every company the caller can see; returns the updated
      info.
- **`GET` response (`PurgeInfo`):**

  ```json
  {
    "currentCutoff": "2015-08-30",
    "cutoffsDiverge": false,
    "dbSizeMb": 49500, "dbSizePretty": "48.3 GB",
    "calendarDiverges": false,
    "candidates": ["2015-10-04","2015-11-01", "..."]
  }
  ```

  `candidates` are the shared `Rfiscalcalendar.PeriodBegins` later than the
  current cutoff (exact dates — fiscal periods aren't month-aligned).
  `calendarDiverges` flags companies that don't share the same period
  beginning dates (the card warns, doesn't block). `dbSizeMb` is the data
  file (`sys.database_files` ROWS).
- **Reversible until the refresh runs.** Setting a *later* cutoff stages the
  purge and the card's button becomes **Restore**, which POSTs the prior
  cutoff back. A *forward* move must land on a real period beginning date
  (else 400); a *backward* (restore) move is unrestricted — it only re-widens
  and never purges. The actual purge is the refresh job's, not this
  endpoint's. Note: forward-to-invalid currently surfaces as 403 (the agent's
  `/error` dispatch isn't in its permit list) — the client catches it and the
  dropdown only offers valid dates, so it's an unreached safety net.
- **Surface:** Home's **Data** card → "Purge old data" row → a modal
  (`home.html` `loadPurgeInfo` / `togglePurge`) showing the current cutoff +
  DB size, the exact-date picker, the irreversibility + backup warning, and
  the large-DB insight (performance / disk / tempdb / autogrowth). Agent spec:
  `RapidReconciler-Agent/specs/data-purge.md`.

---

## Variance-component &rarr; source-view bindings

These bindings let V8's Preview pane / Excel export call the right
SQL when wiring moves from static snapshot to a live backend.

| Component | Source view | Notes |
|---|---|---|
| `glBatches` | `v6_007_unpostedbatches` | Un-posted F0911 batches joined to `rinvaccountlist` and `rfiscalcalendar`. Per-batch grouping with approval + post status. Excel export matches the production *Unposted GL Batches* report shape verbatim (10 cols: CompanyNumber / BatchDate / PeriodEnds / Username / LongAccount / BatchNumber / Type / Amount / Approval_Status / Posting_Status; merged title row; light-gray header row; no metadata block). Currency + Rate columns from the production report are intentionally skipped &mdash; we don't yet capture an FX source. |
| `endOfDay` | `v6_006_unposted_cardex` | Un-posted cardex transactions (`rtransactions` where `batchnumber = 0`) joined to `rinvaccountlist`. Per-doc grouping with order type, doc type/number, branch plant, and next-status. |
| `manualJournalEntries` | `v6ui_manual_entries` | Per-doc manual JEs (`vcr_f0911` where `batchtype = 'g'` and `ordertype = ''`) joined to `rinvaccountlist`. 10 cols: CompanyNumber / PeriodEnds / DocType / DocNumber / LongAccount / Amount / UserName / Originator / Explanation / Remark. Currency + Rate from the view are dropped in V8 until an FX source is captured. |
| `carryForward` | (rollover &mdash; no drilldown) | Prior-period unreconciled variance; not drillable. |
| `transactions` | (dedicated page) | Has its own Transactions page; no inline drilldown. |
| `cardex` | `v6ui_itemrollintegritydialog` | Per-item integrity issues where perpetual valuation doesn&rsquo;t roll cleanly (`rperpetualinv` where `reason != ''`) joined to `rinvaccountlist`. 15 cols: Reason / CompanyNumber / LongAccount / Branch / ShortItem / ItemNumber / ThirdItem / Location / Lot / Method / AdjAmount / AdjQty / UOM / GLClass / Comment. **No PeriodEnds column** &mdash; current-state report, not period-historical. The shared filter chain skips the period predicate for this binding via `requirePeriod: false`. |

The snapshot declares these bindings in `_meta.drilldownSources`.
Front-end filter chain (`filterViewBackedRows`) is shared across all
view-backed components &mdash; takes (array key, amount field name),
filters by current period + selected companies + the set of long
accounts that pass `rowMatchesFilters`, and sorts by `|amount|` desc.

---

## V8 sign conventions applied on top of agent responses

The agent returns variance components with the magnitude of each
F0911-to-F4111 effect. V8 applies a sign multiplier at aggregation
to make the components sum cleanly to the unreconciled total:

```js
const VARIANCE_SIGN = { transactions: -1 };  // others default to +1
```

&#9888; **CORRECTED 2026-09-05 (HK-7). Both the file and the symbol below are
gone, and the link was dead.** ~~This is declared in
`inventory-reconciliation.html` inside `computeFilteredView`.~~ *(The original
wrote that filename as a markdown link to itself. It is rendered as plain code
here on purpose: a struck-through link is still a clickable link, so leaving it
intact would have preserved the 404 this correction exists to remove.)* That
page was **retired 2026-07-02 in PR #307
(`aaa0af9`)** &mdash; Reconciliation is now a sub-view tab in `home.html`
&mdash; and neither `computeFilteredView` nor `VARIANCE_SIGN` occurs in any
`.html` or `.js` in this repo; both survive only in this file and
`RRV8/WORKFLOW.md`. The `const VARIANCE_SIGN = …` block above is therefore
**not live code**; read it as a statement of the convention, not as a citation.

The convention itself still holds: the per-row data in `accountRows[]` carries
the natural sign and downstream consumers (variance table, Carry Forward
preview, audit report, JE export) need the flipped value. **Where that flip is
applied today, and whether it is applied in one place, is unmeasured** and was
deliberately not guessed. Establish it before treating this section as a spec.

When the row-level reconciliation endpoint ships
([spec](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/reconciliation-rows.md)),
the agent should pass through the sign as the view already emits it
&mdash; V8's `VARIANCE_SIGN.transactions = -1` flip handles the rest.

---

## Current network surface (legacy SPA, for reference)

Pre-V8, the live AngularJS SPA's Reconciliation page made these XHR
calls on load:

| Endpoint | Purpose | Size | Notes |
|---|---|---|---|
| `available-periods` | List of close dates for the period dropdown | 899 B | Fires **4&ndash;5&times;** per load. Wasteful. |
| `status` | System Status indicator (color, popover, lag) | 1.1 kB | Fine. |
| `poll` | Heartbeat for the status indicator | 548 B | XHR long-poll, 60s. |
| `reconciliation-filtered` | The actual reconciliation data | 4.1 kB | The page's payload. |

Plus `collect?v=2&tid=G-LDXX33M9BZ` (Google Analytics 4) on every
route change.

---

## Current `reconciliation-filtered` response shape (legacy)

The page's primary payload. Real response from the Acme staging
instance (sanitized labels; same values as the rendered page).

```json
{
  "validation": {
    "color": "success",
    "tooltip": "This indicator is red if the roll forward from the prior period fails...",
    "label": null,
    "minutes": 0,
    "average": 0,
    "count": 0
  },
  "filter": {
    "currencies":   [{ "id": "GBP", "checked": true, "show": true, "label": "&pound; - GBP" }, ...],
    "companies":    [{ "id": "90900", "parentId": "USD", ... }, ...],
    "businessUnits":[{ "id": "8800100", "parentId": "90900", ... }, ...],
    "objects":      [{ "id": "141000", "label": "141000 - Raw Material" }, ...],
    "subsidiaries": [{ "id": "", "label": "None" }, { "id": "CC" }, ...],
    "selectedsObjects": [...]
  },
  "summary": {
    "valuation": {
      "glBalance":        18724064.22,
      "perpetualBalance": 18710860.69,
      "outOfBalance":        13203.53
    },
    "variance": {
      "carryForward":        -18674.7,
      "glBatches":           { "value": -0.0,     "alert": false },
      "endOfDay":            { "value": -0.0,     "alert": false },
      "transactions":          -280.51,
      "cardex":              { "value": 35606.77, "alert": false },
      "manualJournalEntries":{ "value": -3448.03, "alert": false },
      "exclusions":          { "value": null,     "alert": false },
      "unreconciledVariance":13203.53
    },
    "calculation": {
      "glBalance": null, "openReceipts": null, "outOfBalance": 13203.53,
      "unreconciled": null, "batches": null, "totalVariance": null,
      "suggestedEntry": null, "manualEntries": null
    }
  },
  "pieChart": {
    "data": [
      { "label": "GBP", "data": 25203.70, "tooltipData": -25203.70, "color": "#f1a443" },
      { "label": "USD", "data": 38407.23, "tooltipData":  38407.23, "color": "#0c609b" }
    ],
    "level": 1,
    "label": "Base Currency"
  },
  "barChart": [
    {
      "label": "Out of Balance",
      "color": "#f3a536",
      "data": [
        ["2015-08-29",      0.04],
        ["2015-10-31",    -47.64],
        ["2015-11-28", -29245.59],
        ...
        ["2016-08-27",  13203.53]
      ]
    }
  ],
  "agingChart": null,
  "alertDuplicateCosts": false
}
```

### Issues with the legacy shape (motivation for the V8 design pitch below)

1. **Inconsistent variance components.** Some are scalars (`carryForward: -18674.7`,
   `transactions: -280.51`), some are `{ value, alert }` objects. Forces the
   client to type-check each field.
2. **Multipurpose payload.** `calculation.*` carries PO Receipts fields
   (`openReceipts`, `suggestedEntry`, `batches`) that are all `null` on this
   page. Same endpoint is reused across modules.
3. **Filter state echoed back.** The response repeats the entire filter state
   the client just sent. Client could keep filter state in the URL or local
   memory instead.
4. **Typos / inconsistent naming.** `selectedsObjects` (extra `s`),
   `tooltipData` vs `data`, color hex strings hard-coded server-side.
5. **Drill-down requires a round-trip per level.** `pieChart.level: 1`. Clicking
   into a segment fetches the next level. Could be inlined for 1-2 levels.
6. **Color hex codes baked in server-side.** Theme changes require a backend
   deploy.

---

## Proposed V8 shape (design pitch)

Single endpoint per page, normalized variance components, theme-agnostic
colors, filter state stays in the URL. Pitch only &mdash; engineering owns
implementation.

### Endpoint

```
GET /api/v2/inventory/reconciliation
    ?period=2016-08-27
    &currencies=GBP,USD
    &companies=90900,90050
    &businessUnits=8800100,5000000
    &accounts=141000,142000,143000,143100,145000
    &subsidiaries=,CC,FM,MLD,MM,PM,PRS,RW,S/A,S/C,SEC,SM
```

### Response

```json
{
  "asOfPeriod": "2016-08-27",
  "instance": "RapidReconciler_Dev",
  "currency": "USD",
  "status": {
    "validation": "green",
    "validationDetail": "Roll-forward clean.",
    "lastRefresh": "2026-04-17T09:48:00Z",
    "lagMinutes": 0
  },
  "filters": {
    "currencies":    [{ "id": "GBP", "label": "&pound; - GBP" }, { "id": "USD", "label": "$ - USD" }],
    "companies":     [{ "id": "90900", "currency": "USD", "label": "Acme Inc" }, ...],
    "businessUnits": [{ "id": "8800100", "company": "90900", "label": "Balance Sheet" }, ...],
    "accounts":      [{ "id": "141000", "label": "Raw Material" }, ...],
    "subsidiaries":  [{ "id": "",  "label": "None" }, { "id": "CC", "label": "CC" }, ...]
  },
  "valuation": {
    "glBalance":        { "value": 18724064.22, "currency": "USD" },
    "perpetualBalance": { "value": 18710860.69, "currency": "USD" },
    "outOfBalance":     { "value":    13203.53, "currency": "USD" }
  },
  "variance": {
    "components": [
      { "key": "carryForward",        "label": "Carry forward",         "value": -18674.70, "alert": false },
      { "key": "glBatches",           "label": "GL batches",            "value":      0.00, "alert": false },
      { "key": "endOfDay",            "label": "End of day",            "value":      0.00, "alert": false },
      { "key": "transactions",        "label": "Transactions",          "value":   -280.51, "alert": false },
      { "key": "cardex",              "label": "Cardex",                "value":  35606.77, "alert": false },
      { "key": "manualJournalEntries","label": "Manual journal entries","value":  -3448.03, "alert": false }
    ],
    "total": { "value": 13203.53, "currency": "USD" }
  },
  "drillDown": {
    "levels": [
      {
        "level": 1,
        "label": "Base currency",
        "segments": [
          { "key": "GBP", "label": "GBP", "value": 25203.70 },
          { "key": "USD", "label": "USD", "value": 38407.23 }
        ]
      }
    ]
  },
  "history": {
    "label": "Out of balance",
    "points": [
      { "period": "2015-08-29", "value":      0.04 },
      ...
      { "period": "2016-08-27", "value":  13203.53 }
    ],
    "summary": {
      "twelveMonthHigh": -29245.59,
      "twelveMonthLow":      0.00,
      "avg":            -4205.91
    }
  },
  "flags": {
    "duplicateCosts": false,
    "staleData":      false
  }
}
```

### Key differences from current shape

| Concern | Current | V8 proposal |
|---|---|---|
| Variance components | Mixed scalars + `{value, alert}` objects | Uniform `[{ key, label, value, alert }]` array |
| Currency on values | Implied | Explicit `{ value, currency }` for top-level numbers |
| Account terminology | `objects` | `accounts` (less generic) |
| Filter echo | Full filter state in response | Filters in URL; response returns only their *available options* |
| Drill-down | One round-trip per level | First two levels inlined; deeper levels fetched on demand |
| Colors | Hex codes in payload | Client decides from `key` + theme |
| PO Receipts fields | Embedded in `calculation` block | Separate endpoint per module |
| `validation.color: "success"` | Bootstrap class names | Semantic: `"green" \| "yellow" \| "red"` |
| Empty-string IDs | `"id": ""` for "None" subsidiary | `"id": "_none"` or `null` |
| Typos | `selectedsObjects` | Fixed |

### Other V8 endpoint ideas

- `GET /api/v2/inventory/reconciliation/drill-down?level=2&from=GBP` &mdash; on-demand deeper drill levels.
- `GET /api/v2/inventory/reconciliation/audit-report?format=xlsx|pdf` &mdash; the Audit Report download.
- `POST /api/v2/inventory/reconciliation/journal-entry` &mdash; the Journal Entry export.
- `GET /api/v2/inventory/reconciliation/variance-drilldown?component=glBatches&period=2016-08-27` &mdash; per-component drilldown. Replaces the static-snapshot fetch the page does today.
- `GET /api/v2/system/status` &mdash; status indicator data, cached client-side.
- **SSE** on `/api/v2/system/status/stream` &mdash; replaces the 60s `poll` XHR long-poll.
- `GET /api/v2/periods?instance=RapidReconciler_Dev` &mdash; the period list, cached client-side via ETag.

### Open handoff items

- **Cross-period history bar chart &mdash; WIRED (2026-05-24).**
  Was an open item; now resolved. `POST
  /inventory/reconciliation/history` (specced in
  [`RapidReconciler-Agent/specs/reconciliation-history.md`](https://github.com/RapidReconciler/RapidReconciler-Agent/blob/main/specs/reconciliation-history.md))
  ships in the green-field test agent on port 34537. V8&rsquo;s
  Reconciliation page calls it via `loadPeriodBarsSnapshot` (now
  history-aware); the Transactions page uses
  `loadCrossPeriodReconRows` against
  `/inventory/reconciliation/rows` so it can aggregate the
  transactions-component sum per period (the history endpoint only
  exposes the GL/Perpetual/OOB sums). `data/reconciliation.json` is
  no longer the cross-period source in staging/prod mode.

---

## What hits the wire today vs. V8

For Inventory > Reconciliation page load:

| Stage | Today | V8 |
|---|---|---|
| Initial paint | 3 XHR (`available-periods`, `status`, `reconciliation-filtered`) | 1 XHR (consolidated reconciliation endpoint) |
| Period switch | 1 XHR | 1 XHR |
| Filter change | 1 XHR | 1 XHR (URL also updates) |
| Status refresh | 60s long-poll on `poll` | SSE stream |
| Drill-down click | 1 XHR per level | 0 XHR for first level, 1 XHR for deeper levels |
| Audit Report click | 1 XHR (Excel) or 1 XHR (PDF) | Same, dedicated endpoint |
