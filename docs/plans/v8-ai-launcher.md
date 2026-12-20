# V8 AI launcher: one floating entry point instead of per-page AI widgets

Status: **planning** (owner, 2026-12-19). Nothing built. File:line references were read
on 2026-12-19 and drift as files change; search for the named function or id.

## Decisions taken (owner, 2026-12-19)

1. **Icon: option C.** A rounded-square tile in the AI blue, with a white graduation
   cap and a white four-point sparkle at its top right. The tile is the same family as
   today's AI emblem (`.acct-ask-emblem`, `RRV8/home-frame.css:1945`, gradient
   `#2c4a8c` to `#3f74e8`), so readers link it to the AI they already know.
   Launcher 52-56px; states: idle, hover (label "Ask RR" slides out), has suggestions
   (count badge), thinking (the sparkle pulses).
2. **One side panel at a time.** Help or AI, never both. Opening one closes the other.
3. **Remove the AI level picker** (the Off / Basic / Enhanced / Full dock) to make
   room in Home's bottom-right bar.
4. **Automatic AI reads move into the panel too** (owner, 2026-12-19: "Move to the
   panel"). No AI text is written onto the page; the page keeps its computed figures and
   lines, and the panel holds every AI reading.
5. **The audit report export keeps its AI "Summary" paragraph** (owner, 2026-12-19:
   "Keep it"). It is a deliverable, not a page widget, so it stays as it is.
6. **The RR University pill goes; University answers become part of the AI plan**
   (owner, 2026-12-19: "The University now becomes part of the AI plan so no extra pill
   will be needed. A basic AI plan should include all of the RRU answers."). The pill
   (`#haHelp` / `#haUniMenu`, on Home and transit) was a no-AI search over the University
   index, limited to the user's modules (`wireUniSearch`, `RRV8/home-frame.js:63`,
   loading `Tools/home-search.js`, which reads `RRUniversity/search-index.json`).

   **How it fits the levels.** Basic is the level the server already calls `docs`
   ("Docs-grounded", `RRAI` in `RRV8/config.js`). A University answer sends a question
   and University text, and none of the customer's data, so it sits inside Basic with
   room to spare, and every higher level includes it.

   **How the AI gets the University text.** Retrieve, then answer: the panel runs the
   pill's existing section search on the question, sends the top few sections' text
   (the `body` of each `search-index.json` record) with the question, and the answer
   carries "Learn more" links from the existing allowlist (`@@DOCS@@`,
   `docs/plans/ai-rru-doc-links.md`). All of it runs in the browser through `ai-gate.js`;
   VALC needs no change. Each answer costs a little more than an Ask today, because the
   sections ride in the prompt.

   **What a plan with no AI keeps.** No free-text University search in the app. The help
   "?" and every band's Help button still open the matching University doc in the help
   drawer on all 20 V8 pages (33 `data-help-src` links), and the public University site
   is unchanged, so the documentation stays reachable; only searching it from inside the
   app becomes part of the AI plan.
7. **Model review's card title is "Model check"** (owner, 2026-12-19).
8. **The launcher goes on the admin pages too** (owner, 2026-12-19). That is the 12
   `admin-*.html` pages and Home's admin view. None of the admin pages calls the AI
   today, so each needs its page context registered like any other page. Questions
   about the page and the day's items run under the `admin` feature (Administrator
   assistant); University questions run as described in decision 6.

The model is the Monarch assistant the owner likes: a launcher that opens a panel
which already knows where you are and offers questions for that place.

## What the AI widgets pass today (measured 2026-12-19)

### The request carries no page identity

Every call posts to VALC `POST api/v1/ai/explain`. The body is
`AiController.ExplainRequest` (`RapidReconciler-Valc/.../AiController.java:620`):
`system`, `prompt`, `feature`, `level`, `database` (the database uuid). Nothing else.
The `?ctx=` query some pages add is not read by VALC: the endpoint binds only the body
(`AiController.java:401`), and `RRV8.aiCtx` (`RRV8/config.js:1657`) says it exists to
keep demo replay recordings distinct.

So **all page context lives in each call site's prompt text**, built by hand at each
site. Across the 18 call sites:

- **No prompt names the database.** Only the uuid rides, in the body.
- **No prompt names company names**, only numbers (masked below Full).
- **No Ask prompt says which page tab or sub-view the reader is on.** Home's analyst Ask
  routes on the Cardex tab (`home.html:12382`) but never says so in the prompt; transit's
  `itPrompt` never reads `S.tab`. The one exception is the accountant's account analysis,
  which says "just opened ... the Accounts tab" (`home.html:16366`).
- **Period is uneven.** Seven sites include it; the offset entry, JE summary, worklist
  cause, cardex investigate, rollforward and model review do not.
- **Conversation memory is one turn at most**, and only on some tiers
  (accountant Ask `home.html:16179`, transit Ask `transit.html:1749`).
- **Grounding is per page:** `ACCT_GROUNDING`, `ANALYST_GROUNDING`, `CARDEX_GROUNDING`,
  `ADMIN_GROUNDING`, `TRANSIT_GROUNDING`, `ASOF_GROUNDING`, `ROLLFORWARD_GROUNDING`,
  plus the server's DMAAI reference on every call.

### The call sites

| Page | Surface | Trigger | Feature |
|---|---|---|---|
| home (accountant) | Offset-entry AI line `:7657` | automatic | drafting |
| home (accountant) | Residual optimizer `:8044` | button | drafting |
| home (analyst) | "Here's your day" briefing `:11382` | automatic | summaries |
| home (analyst) | Ask box `#acctAskInput` `:12397` | typed | ask |
| home (accountant) | JE summary strip `:13875` | automatic | drafting |
| home (accountant) | Audit report cover `:14233` | export | drafting |
| home (accountant) | Worklist cause lines (`home.html` line 15474, one line for each listed entity) | automatic | summaries |
| home (accountant) | Ask box `#acctAskInput` `:16259` | typed | ask |
| home (accountant) | Account auto-analysis `:16382` | drill | explain |
| home (admin) | "Explain" per day item `:16771` | button | admin |
| transit | Ask box `#acctAskInput` `:1752` | typed | ask |
| transit | Analyst day brief `:1801` | automatic | summaries |
| inventory-asof | Ask box `#asof-ai-input` + 2 chips `:2668` | typed / chip | ask |
| inventory-asof | drafting call `:3029` | button | drafting |
| inventory-transactions | Transaction Variance analysis `:7931` (Full only) | automatic | explain |
| accounting-model-review | Model exclusions read `:951` | automatic | explain |
| inventory-account-rollforward | Rollforward brief `:1033` | automatic | summaries |
| inventory-cardex-variance | Investigate `#cxvCauseLaunch` `:1215` | button | explain |

Free-text Ask boxes exist on four surfaces only: Home's accountant and analyst views
(one shared input), transit, and As Of. The admin view has none.

Staged questions barely exist: Home's admin "Explain" per day item (the question is built
from the item, `home.html:16798`) and As Of's two chips ("How is perpetual inventory
calculated?", "How are we trending?"). The accountant and analyst preset pills were
removed earlier (`home.html:12410`).

### Five pages skip the shared AI client

`RRV8/ai-gate.js` calls itself the one producer for every AI call. Home and transit
use it. Five pages post to `api/v1/ai/explain` themselves:
`accounting-model-review` (`:768`), `inventory-account-rollforward` (`:942`),
`inventory-cardex-variance` (`:1091`), `inventory-asof` (`:2668`, `:3029`),
`inventory-transactions` (`:7931`). They all send `feature`, `database` and `level`
through `RRAI.declare()`, so VALC's plan and feature caps still hold. What they lose is
the gate's "AI is not switched on for this installation" check and its off-state
sentences, so the same off state reads differently from page to page.

### The level picker is not on customer screens

`mountAiTierDock` returns early in production (`RRV8/sidebar.js:783`). The picker shows
only on the dev box and QA, so **removing it frees Home's bar on those environments
only**. In production the bar already has no picker, and the launcher is one more item
there: user, roles (admin only), database, companies, module, RR University, help "?".
Room for it has to be measured on a production-mode Home at real widths, not assumed.

Removing the picker also retires `localStorage.rrv8.aiTier` (`RRAI.choice()`), so the
level becomes the lower of the plan and the administrator's per-feature level. The
gate's `tier-off` reason ("this browser's own choice", `ai-gate.js:143`) then has no
way to happen and should go too.

### The help panel is the slot to share

The help "?" opens a right-docked companion panel that reflows the page
(`html.help-open`, `Tools/help-sidebar.js:208`); all 20 V8 pages load it. On Home its
trigger sits in the bottom bar (`data-help-host`); on work pages it goes in the header
or scope band, and the script refuses to float a trigger over Home's controls
(`help-sidebar.js:240`). The AI panel should be a second tenant of that same drawer,
which gives "one at a time" for free.

## What the launcher needs that does not exist

1. **A page-context producer.** One function each page registers
   (`RRV8.pageContext()` or similar) that returns the page's identity (page, role view,
   module, tab or sub-view), its scope (database short name, company, period), what the
   reader has drilled into (account, item, document), and the page's existing facts
   builder. Today each Ask box builds this inline; the launcher needs it from every page.
2. **One AI client.** Move the five bypassing pages onto `ai-gate.js` first, so the
   panel has one call path and one set of off-state sentences.
3. **Suggested questions per page**, built from page state (decision 12). Today there
   are three, on two surfaces.
4. **Conversation in the panel.** A panel invites follow-ups; one remembered turn on
   some tiers will feel broken. Decide how many turns, and what is masked in them below Full.
5. **Placement per page.** Home: in the bottom bar. Work pages: beside the "?".

## Suggested questions come from page state (owner, 2026-12-19)

12. **The panel's suggested questions are built from what the page is showing** (owner:
    "From page state"), not hand-written per page.

**Built by code, not by the AI.** Each page's context producer returns its suggestions as
templates filled from figures the page already computed. That makes them instant, free
(no AI call to list them), always true to the screen, and identical for two users looking
at the same state. The same state drives the launcher's badge. Only clicking a suggestion
calls the AI.

Each suggestion carries the question text the user sees and the facts its answer needs,
so the AI gets the page's own figures rather than re-deriving them. Two or three on show,
most specific first, then one general one for the page. Examples of the shape:

| Page and state | Suggestion |
|---|---|
| Home accountant, a company out of balance | "Why is company 9XXXX $31.4K out?" |
| Home accountant, every company in balance | "What should I check before closing the period?" |
| Home accountant, JE modal open | "Summarize this entry for the approver" |
| Home analyst, Transaction Variance with an unexplained type | "Why are the IA transactions unexplained?" |
| Home admin, a day item | "Explain: <the item's text>" (today's Explain button) |
| Cardex variance, an item focused that doesn't tie | "Why doesn't item <item> tie?" |
| Roll-forward, a GL break | "Walk me through the repost and reload" |
| As Of, any state | "How are we trending?" |
| Any admin page | "What does this page control?" (a University answer) |

**What each page needs:** its context producer (see "What the launcher needs") gains a
`suggest()` that returns `{ text, facts }` items from its own state. A page with nothing
specific to say returns only its general question.

## Roll-forward status band: wording (approved, owner 2026-12-19: "Use it")

Replaces `#rfBrief`'s AI text with a computed band, eyebrow "Roll-forward status". Built
from `breakSummary()`, which already counts rows and accounts per case. `<accts>` lists up
to 12 accounts, as the prompt does today.

| Case | Wording |
|---|---|
| Intact | "The roll-forward is intact. The GL balance and the reconciliation variance both carried forward, so there's nothing to correct." |
| Not yet checkable | "Nothing that could be compared is out of balance. N rows on N accounts (<accts>) have no prior period to roll forward from, so they haven't been checked yet. They're checked once a full period of history exists." |
| GL break | "Account Balances (F0902) don't tie to the posted Account Ledger (F0911) on N accounts (<accts>), N rows. Run Repost Account Balances (R099102) in JD Edwards first, then reload the GL below." |
| Variance break | "The reconciliation variance is off on N accounts (<accts>), N rows. There's nothing to reload: it clears on the next refresh. If it's still here after a refresh, contact your IT department." |
| Both | The GL line, then: "Clear the GL first. The repost and reload usually square the variance too." |

## Page layouts once the widgets go (draft, 2026-12-19)

**The rule:** every page renders the way it renders today with AI Off, minus the
Off notices. Almost every widget already has a computed fallback, so most of the work
is deleting branches, not designing replacements. Nothing on a page is AI-written after
this, so the "this line is computed, not written by the AI" note
(`AI_OFF_LEAD_NOTE`) and every sparkle on computed content go too.

**Launcher position:** bottom-right corner on every page, Home and transit included
(UI-285, owner 2026-12-20: "right justified and in the same place on all the screens";
until then Home and transit put it at the end of the fixed bottom bar, `#homeActions`,
which left it beside View). It floats alone in the corner and the page gets bottom
padding so it never covers the last grid row; a help "?" floating in that corner moves
above it. It opens the shared right drawer, and while either drawer is open it keeps to
the page's right edge, left of the drawer.

**Panel head (UI-285):** the AI gradient, the launcher's blue running into violet, with
white type. **No Home band carries a Help button now** (same ruling: "The suggestions are
appropriate for this panel. This means we can remove the help pills from the bands"; the
analyst's and accountant's icon "?" followed: "Remove them too"). The walkthrough rail's
card keeps its Help pill (`_railHelpHtml`), which opens the same `#hb-<kind>` section.

**Not every suggestion calls AI (UI-285, owner 2026-12-20: "What does this page do? can be
answered by displaying what was previously opened by the help icon. We can keep token
usage down this way").** On a page whose `<body>` names a help doc (`data-help-src`),
`ai-context.js` adds "What does this page do?" to the suggestions, and asking it, picked
or typed, answers with that doc in the panel: the `?embed=1` single-section view the "?"
opened, with an "Open in a new tab" link, no AI call and no "What was sent". A page with
no help doc (Home is a glossary page) still sends the question to AI. Other questions
that a page's own content answers can take the same path: give the suggestion a source
and answer it in `ask()` before the producer is called.

**A page can drop its "?" for the panel.** `<body data-help-trigger="ai">` tells
`help-sidebar.js` to draw no circle while `data-help-src` still names the doc for the
panel. Data Refresh is the first (owner: "On this particular page the home and help
pills can be removed"), and it lost its Home pill too. It has no topbar, so `sidebar.js`
adds no Home link either: the way back is the browser's Back, since Home's Data loads row
opens it in the same tab.

**Automatic reads run when the panel opens, not on page load.** Today seven surfaces call
the AI on every render, whether anyone reads the answer or not. The launcher's badge
counts what is waiting from computed state (companies out of balance, breaks, admin day
items), so it costs no AI call. This lowers AI spend; nothing is lost because the text
moved off the page anyway.

### Home: accountant
- **Top row (`#acctTop`):** the AI card (`#acctTriage`, 32% wide: orb, greeting, Ask box)
  goes; the period chart (`#periodWidget`, `flex:1 1 auto`) takes the full row.
  `#acctAnsBand` goes (answers live in the panel).
- **Worklist cards (`.wl-ai`):** every card keeps the plain box it shows with AI Off,
  the `_wlOverview` situation line ("$X out of balance, N% of the $Y GL balance,
  immaterial"). The rail's "What RapidReconciler sees" quote reads `data-band-read`
  from that box, so it keeps working if the attribute stays on the plain line.
- **Offset-entry modal and JE modal:** the AI strips (`#oeAiSummary`, `#jeAiSummary`)
  go; each modal is header, body, footer. `#jeAiBanner` stays only if it is reworded
  without AI.
- **On Hand, Residual optimizer (`#perpOptBtn`):** the button stops being an AI button
  and runs the computed cutoff for everyone (`_perpOptPlainNote`). Today AI Off
  disables it, so an AI-off customer loses a tool that needs no AI. The AI's commentary
  on the cutoff becomes a panel question.
- **Accounts drill:** the auto-analysis moves to the panel as a waiting reading.
- **Audit report export:** unchanged (decision 5).
- **Bottom bar:** the level picker and the RR University pill both go; the launcher
  takes the end of the row, beside the help "?".

### Home: analyst
- **Top row:** same as accountant (it shows on Transaction Variance and Cardex Variance).
- **Rail step 1 (`.walk-card-aislot`):** keeps the computed lead, drops the AI rewrite and
  the "computed, not AI" note.
- **"Open the AI analysis" links (`aiOrViewBtn`, `.txv-aibtn`, `.alh-act.ai`):** always
  the plain "View →" they become with AI Off; the rail line reads "Open the analysis →".

### Home: admin
- `#adminBrief` keeps its day items; each row loses its "Explain" button and
  `#adminAnsPanel` goes. Each day item becomes a waiting question in the panel
  ("Explain: <item>"). The `#aiPlanManage` link stays: it is configuration, not a reading.

### Transit
- Same top row change as Home. On the Orders and Excluded tabs the chart is already hidden,
  which would leave `#acctTop` an empty row: hide `#acctTop` there.
- The analyst day brief keeps its computed lead (`itBriefLead`) and its chips.
- Bottom bar: same as Home (picker and University pill out, launcher in).

### As Of (`inventory-asof.html`)
- `.fp-row` holds the Ask card (left) and the Residual optimizer (right). With the Ask card
  gone, the optimizer becomes one slim full-width strip under the scope band: label,
  "Find the cutoff" button, note. The button copy loses "Let AI".
- The "How is perpetual inventory calculated?" chip returns fixed text today, so it is
  help, not AI: it moves to the page's help doc. "How are we trending?" becomes a panel
  question.

### Transaction Variance (`inventory-transactions.html`)
- The Full-only AI block inside the analyzer body goes; no gap, the body is collapsed by
  default. The spark icon on the Findings title goes (the findings are computed).

### Model review (`accounting-model-review.html`)
- `#verdictCard` stays, with its computed banner and lead. The head loses
  "RapidReconciler AI" and the tier pill, and `#aiAnswer` goes. Its title becomes
  "Model check" (decision 7).

### Account roll-forward (`inventory-account-rollforward.html`)
- **Needs new work.** `#rfBrief` replaced the computed To Do card and has no fallback
  (`:276-289`), and it is the only place a variance break is described. A computed status
  band takes its place, built from the counts the prompt already gathers (`:997-998`):
  which accounts break, which kind, and "run R099102 first" when a GL break leads. This is
  a defect today too: an AI-off customer sees only the Off message here.

### Cardex variance (`inventory-cardex-variance.html`)
- The "Investigate" button (`#cxvCauseLaunch`) leaves the "What to do" card head; the
  three computed steps stay. When an item is focused, the panel offers "Why doesn't this
  item tie?". The spark icon on the "RR is off" fork card goes.

## Rulings: the plan is the contract, and it is on (owner, 2026-12-19)

Owner: "On by default. The AI plan level should be part of the contract and not
changeable by the administrator at this point. It has yet to be decided if and how we
would bill the plans."

9. **AI is on by default** at the contracted plan level. No customer opt-in step.
10. **The contracted plan is the level for every feature, and the customer's
    administrator cannot change it** ("at this point": a later return of the control
    is not ruled out). Billing for plans is undecided; the Order Form line stays
    unpriced.

**What that removes.** The per-feature control VLC-234 built (owner, 2026-10-31, "Build
the control"):
- **VALC:** the effective level becomes the plan for every feature
  (`AiFeatureLevelService.effectiveLevel`), and the write endpoint
  (`PUT api/v1/ai/features`) goes. `ai_feature_level_changes` (V108) is kept as history,
  not read, so the control can come back without a migration. One Valc PR (about 10
  Actions minutes), batched with the plan-picker change below.
- **V8:** the AI Assistant page (`admin-claude-assistant.html`) shows the plan read-only
  and keeps the calls log, "What was sent" samples and the connection test. `RRAI`'s
  per-feature levels, `featureOff` and the "turned off for this database" sentence have
  no way to happen and go.
- **Feature names stay**, because every call still declares one and the calls log
  groups by them.

**Customer documents that now say the opposite** (each must change in the same release,
since two of them reach customers before install):
- `GSIRRSales/rr-installation-prep.html:2235`, the "Only if you opt in" callout: "Every
  AI feature ships Off, and nothing is sent until an administrator chooses a level".
- `GSIRRSales/rr-provisioning.html:1626`: the workstation rule is needed "only if the AI
  Assistant is enabled ... nothing at all if you leave the AI features Off, they ship
  Off". **With AI on for everyone, the workstation rule to `rrvalc-prod.getgsi.com:443`
  becomes required at every install.** A customer who misses it gets a panel that cannot
  reach the AI.
- `RRUniversity/administrator-start-here.html:1462, 1507, 1535`: "off until you turn it
  on", "you decide, per feature, for each database", "Nothing is sent until you turn it
  on". Plus its **AI Assistant & Your Data** page, which describes the per-level choice.

11. **"Not included" stays on the Order Form as the opt-out; Basic is the default**
    (owner, 2026-12-19: "Keep it"). With the administrator's control gone, the contract
    is the only place a customer declines AI, so a customer whose policy forbids a
    third-party AI service can still buy V8. A blank AI line means Basic. This settles
    the "Basic floor" proposal below: Basic is the **default**, not a floor.
    - **VALC:** `clients.ai_max_level` defaults to `docs` for a new client (a migration
      changes the column default; existing rows are not touched). Client Details keeps
      Off in the plan picker, labelled to match the Order Form ("Not included"), and
      `AI_NOT_IN_PLAN` stays: it is what a "Not included" customer sees.
    - **Contract template:** the select keeps all four options; the help comment above
      it gains "blank = Basic".

**Still to settle outside code:**
- **The contract carries no AI data terms today.** The Order Form's AI line is the
  template's only AI wording (4 matches in `rr-contract-template.html`, all that line);
  Anthropic's data commitments live in the administrator guide. When the customer's
  only choice is the contract, the contract (or a document it incorporates) is where
  the customer agrees that masked figures and typed questions go to GSI's AI provider.
  That wording is for GSI's contract owner, not for a code change.

## Proposal: Basic as the AI plan floor (owner asked, 2026-12-19)

Owner: "I am also thinking the floor for the AI plan should be basic." **Settled by
decision 11: Basic is the default, and "Not included" remains.** The analysis below was
written before decisions 9 to 11 and is kept for its findings (where plans live, the
spend log); its opt-in reasoning and its VALC and contract changes are replaced by
decisions 9 to 11.

**What a floor changes, and what it does not.** The plan (`clients.ai_max_level`, VALC
V58, default `off`, set by GSI on Client Details) caps what a customer may turn on. The
customer's administrator then turns each feature on per database (V108); **no row means
Off**, and three customer documents promise that nothing is sent until an administrator
opts in (rr-installation-prep "Only if you opt in", rr-provisioning "they ship Off").
So a Basic floor makes the AI available to every customer; it switches nothing on.

**Low risk, because of the opt-in:**
- No data leaves a customer until their administrator turns a feature on, floor or not.
  A customer whose policy forbids a third-party AI leaves every feature Off.
- Basic is the lightest level: on-screen figures with identifiers masked, plus University
  text for University answers.
- On the records available here, no customer runs V8 yet (QAv8 is GSI test only;
  Prodv8 holds a test database). Changing the floor before the first V8 contract is
  signed means no existing contract changes. The dev box's VALC has 2 live clients, both
  Full; real plans live in QAv8 and Prodv8, which this box cannot read.

**What has to change with it:**
- **VALC:** the `ai_max_level` default becomes `docs`, Client Details drops Off from the
  plan picker, and `AI_NOT_IN_PLAN` ("not part of this RapidReconciler plan") has no way
  to happen. One Valc PR, about 10 Actions minutes.
- **Contract template** (`rr-contract-template.html`, Valc): the Order Form's "AI
  Assistant plan" line drops "Not included" (Full, Enhanced, Basic). The line carries no
  price today, so no pricing changes.
- **Customer docs:** "ships Off" and "only if you opt in" stay true. Sweep
  `RRUniversity/administrator-start-here.html` (the AI Assistant & Your Data page) and
  `rr-v8-capability-guide.html` for wording that assumes a plan can have no AI.

**The real issue: University answers are Off until the administrator acts.** With the
pill gone and University answers under Ask (decision 6), a new customer's users get no
in-app University search until their administrator turns Ask on. The floor does not fix
that; the opt-in default does. Two ways out:
- **Recommended: make turning Ask on part of go-live.** Onboarding and the go-live
  handoff ask the customer's administrator for each feature's level, so every customer
  decides at install and none finds the panel switched off by accident. The "nothing is
  sent until you opt in" promise stays intact.
- **Alternative: University answers on by default at Basic.** Every customer gets them on
  day one, but it breaks the promise in three customer documents, because the typed
  question is sent before anyone opted in. That is a customer-visible change to a
  security statement IT reviewers read.

**A smaller issue: a launcher that can do nothing.** At a customer whose administrator
leaves every feature Off, the launcher still sits in every page's corner (the 2026-09-15
ruling: stay visible and say why). Opened, it says the AI is off and, for an
administrator, links to the AI Assistant page. If customers find that nagging, the place
to soften it is the launcher's idle state, not hiding it.

**Spend:** VALC has no per-customer cap on AI calls; it bounds each call's time and logs
token usage (`AiService`), and the AI Assistant page lists calls per database
(`api/v1/ai/calls`). A floor raises the ceiling, not the spend: spend follows what
administrators turn on, and moving the automatic reads to panel-open lowers it. Watch
the calls log after the first customers go live before deciding a cap is needed.

## Open questions for the owner

- ~~Automatic AI reads stay where they are, or move into the panel?~~ Ruled: move them
  (decision 4).
- ~~Admin pages~~ Ruled: the launcher goes there too (decision 8).
- ~~Which feature governs University answers~~ Ruled (owner, 2026-12-19): **under
  `ask`**. An administrator who turns Ask off turns University answers off too. No VALC
  change.
- ~~Audit report export summary~~ Ruled: keep it (decision 5).
- ~~Model review card title~~ Ruled: "Model check" (decision 7).
- ~~Roll-forward status wording~~ Approved as drafted.
- ~~Where staged questions come from~~ Ruled: from page state (decision 12).

## Build authority (owner, 2026-12-19)

Steps 1 to 5 run autonomously, commits included, through `ship.py`, stopping at merge to
`main` (no release bundle or cut). New on-screen wording is Claude's to write in the RR
product voice; every new or changed customer-visible string is listed under
"Wording for review" below, and the owner approves that list at the end, before any
release (owner: "Yes, review at end").

## Wording for review

(Filled in as each step lands: page, element, old text, new text.)

### Step 1 (UI-280): five pages onto the shared gate

Every sentence below already existed in `ai-gate.js` (Home and In Transit show it today); step 1 makes five more
pages use it instead of their own wording.

| Page | Where | Old text | New text |
|---|---|---|---|
| All five | AI not switched on for the installation (new on these pages; they used to try the call and fail) | none | "The AI assistant is not switched on for this installation. Contact GSI support to enable it." |
| Model review, As Of | the AI answered with nothing | "No assessment came back — try again." / "No response — the AI service may be unavailable." | "The AI did not return a reading for this." |
| Account roll-forward | brief, the browser's AI switch Off | "AI is switched off for this session." | "AI is switched off for this session. Turn it on in AI Assistant to get a read on this." |
| Account roll-forward | brief, AI not switched on for the installation | (empty band) | the not-switched-on sentence above |
| Cardex variance | likely-cause card, AI Off | three variants, e.g. "AI is off — the tie-out check and the JDE validation step still stand. Turn AI on for the likely-cause read." | the gate's Off sentence for the case (plan, administrator or browser switch), then "The tie-out check and the JDE validation step still stand." |
| As Of | Ask, the browser's AI switch Off | "AI is turned off in this plan." (wrong: it is not the plan) | "AI is switched off for this session. Turn it on in AI Assistant to get a read on this." |
| Model review, As Of | ai-gate.js failed to load (new) | none | "The AI assistant did not load on this page. Reload the page; if this persists, contact rrsupport@getgsi.com." (In Transit's existing sentence) |

### Step 2 (UI-281): picker out, roll-forward band, optimizer

The two step 1 rows that name "Turn it on in AI Assistant" are superseded here: with the picker gone there is no
switch to turn on.

| Page | Where | Old text | New text |
|---|---|---|---|
| Home, In Transit | bottom bar, dev and QA only | the "AI Off / Basic / Enhanced / Full" level picker | removed |
| Every AI page | an Off level that is neither the plan nor the administrator's (the browser switch's old case) | "AI is switched off for this session. Turn it on in AI Assistant to get a read on this." | "AI is off for this database." |
| Home, In Transit | assistant card greeting, same case | "Switched off. Turn AI on for reconciliation help." | "AI is off for this database." |
| Account roll-forward | the band's eyebrow | "✦ RapidReconciler AI" | "Roll-forward status" |
| Account roll-forward | the band | an AI-written read, or an Off sentence, or empty | the approved wording ("Roll-forward status band: wording"), plus two cases the table lacked: no rows, "RapidReconciler has no account roll-forward rows for this company, so nothing was checked. This is not a clean result."; a company outside the user's access, "This page was opened for a company that isn’t in your access, so no roll-forward was read." Account lists past 12 end ", and N more". Singular forms read "1 row on 1 account (…) has … so it hasn’t been checked yet. It’s checked once …". |
| Home (On Hand), As Of | Residual Optimizer button tooltip | "Let AI find the optimal residual-noise cutoff" (Home, AI Off: "Turn on AI in AI settings to optimize the residual-noise cutoff", button disabled) | "Find the cutoff that hides zero-quantity rounding dust" (never disabled) |
| As Of | Residual noise subtitle | "… Let AI find the cutoff to hide it from the grid …" | "… Find the cutoff to hide it from the grid …" |
| Home, As Of | optimizer note after a run | the AI's one-sentence rationale, or the computed note | always the computed note ("Hid N residual rows … The next balance up is $X, a clear step to real inventory.") |
| RR University: Account Roll Forward | "The RapidReconciler AI brief" section | the AI card, What was sent, no fallback | "Roll-forward status" section listing the four readings; "The band uses no AI, so it reads the same on every plan." |
| RR University: Administrator start here | AI feature table, Reload GL how-to | roll-forward brief under Automatic summaries; residual optimizers under drafting; "under the AI brief" | both entries dropped; "under the Roll-forward status" |

### Step 3 (UI-282): page-context producers

Nothing new shows on a page in step 3; these sentences appear once the panel does (step 4). `RRV8/ai-context.js`
holds them.

| Where | New text |
|---|---|
| The panel's general question per page | Home and In Transit: "What should I work on first?"; As Of: "How are we trending?"; Transaction Variance: "What do these transaction variances mean?"; Cardex variance: "What does a cardex variance mean?"; Account roll-forward: "How does the roll-forward work?"; Model review: "What does the model check look at?"; every other page: "What does this page do?" |
| Ask with an empty box | "Type a question first." |
| Home accountant, figures not loaded | "The reconciliation figures have not loaded yet. Try again in a moment." |
| A page's question builder failed | "This page could not build the question. Reload the page and try again." |
| Any other failure | "Could not reach AI just now. Try again in a moment." (the gate's existing sentence) |

### Step 4 (UI-283): the launcher and the panel

| Where | Old text | New text |
|---|---|---|
| Launcher button, every page | none | icon only (option C); tooltip "Ask RapidReconciler AI"; screen-reader name "RapidReconciler AI" |
| Panel header | none | "RapidReconciler AI"; close button "Close RapidReconciler AI" |
| Panel context line | none | "<page title> · Company <number> · <period>" (company and period only where the page has them; UI-286: no period on Home's admin view, and no "[DEV] " tab tag in the title) |
| Panel input | none | placeholder "Ask a question…"; button "Ask"; while answering "Thinking…" |
| Home and In Transit bottom bar | "RR University" pill with its search popover ("Search RR University", "Open RR University ↗", "See every result in RR University ↗") | removed; the launcher ends the row |
| RR University: How to Search, Part 4 | "On the Home page, click RR University at the bottom right and type … This search works whether or not your plan includes the AI assistant." | "The RapidReconciler AI button, a blue tile with a graduation cap at the bottom right of every page, opens a panel beside your work. It knows which page you're on, answers how-to questions from these guides, and links the guide it used. It is part of your AI plan: when your plan doesn't include Ask a question, the panel says so." + "Without the AI assistant, the ? on each page still opens that page's guide beside your work, and this University searches every guide." |
| RR University: Administrator start here, AI features | Ask a question: "The ask boxes on Home and the As Of page."; Administrator assistant: "The Ask-AI questions on the administrator Home." | Ask a question: "The RapidReconciler AI panel (the blue button at the bottom right of every page) and the ask boxes on Home and the As Of page. Questions about RapidReconciler itself are answered from RR University."; Administrator assistant: "… and questions asked in the RapidReconciler AI panel on the administrator pages." |

**Measured layout (headless Chrome, Home's real bar markup and CSS, 2026-12-20):** at 1280 wide the launcher ends
the row after View; at 1024 it wraps to a second row, as the wider University pill did at that width.

### Step 5a (UI-284): Model review, Cardex, Transaction Variance, As Of

No page calls the AI on load any more; each read is a suggested question in the panel.

| Where | Old text | New text |
|---|---|---|
| Model review card head | "RapidReconciler AI" + tier pill (Basic/Enhanced/Full) | "Model check" |
| Model review, AI read under the lead | ran on its own; "Thinking…" then the assessment | removed from the card |
| Panel suggestion, Model review (a slice still to review) | none | "Which of the N excluded GL classes still to review should I work first?" / one class: "Should I work the excluded GL class still to review?" |
| Panel answer, Model review, nothing excluded | none | "No GL class is excluded from the model in this scope, so there is nothing to assess." |
| Cardex "What to do" card | "Investigate" button, "Reading…", "Reading this item's position…", "Root-cause read unavailable (…). The variance figures in the scope strip above are unaffected." | button removed |
| Panel suggestion, Cardex (an item with a variance focused) | none | "Why doesn't this item tie?" |
| Panel answer, Cardex | Likely cause — … / Remedy bullets (in the card) | "Likely cause: …" then "Remedy" and two "- " bullets |
| Panel answer, Cardex, no item | none | "Focus an item with a cardex variance first; this question reads that item." |
| Panel answer, Cardex, read failed | see above | "The root-cause read is unavailable (…). The variance figures in the scope strip are unaffected." |
| Cardex "RR is off" card | sparkle icon | sync-arrows icon |
| Transaction Variance analyzer body | "AI explanation" block at Full | removed |
| Transaction Variance Findings title | sparkle icon | no icon |
| Panel suggestion, Transaction Variance (Full only, mapping finding) | none | "Explain the mapping fix for this slice" |
| Panel answer, Transaction Variance below Full | none | "This explanation names the company and its accounts, so it needs Explain a finding at the Full level." |
| As Of top row | Ask card ("RapidReconciler AI", two chips, "Have a question? Just ask.") beside the optimizer | removed; the Residual noise strip spans the row |
| Panel suggestions, As Of | none | "How are we trending?", "How is perpetual inventory calculated?" |
| RR University: Full Perpetual Details, "Asking RapidReconciler AI" | "The RapidReconciler AI card answers questions about the figures on this page." + the three card controls | how perpetual is calculated, in prose; then "The RapidReconciler AI button at the bottom right opens a panel beside the grid…", its two questions, and "Type any other question in the panel and press Enter." |
| Same guide, Residual noise | "The card on the right sets these rows aside" | "The Residual noise strip at the top of the page sets these rows aside" |

### Step 5b (UI-284): Home and In Transit

Home and In Transit no longer call the AI on load or on a drill. The assistant card, its Ask box and answer band,
the worklist AI reads, the analyst's AI day lead, the admin Explain buttons and answer panel, and both entry
modals' AI strips are gone; each read is a suggested question in the panel.

| Where | Old text | New text |
|---|---|---|
| Home and In Transit top row | assistant card ("RR Accounting Assistant" / "RR Analyst Assistant", plan status, greeting, "Ask a question…" box) and the answer band below it | removed; the period chart spans the row (In Transit hides the row on Orders and Excluded Orders, which have no chart) |
| Home accountant worklist cards | the AI read typed into each card, with a sparkle and a "Recommended:" line | the computed line only ("$X out of balance, N% of the $Y GL balance…"), no sparkle |
| Panel suggestion, Home accountant, a company out of balance and none drilled | none | "What's the next step for Company N?" (the largest out of balance) |
| Panel suggestion, Home accountant, drilled into a company's accounts | ran on its own into the answer band, headed "Analysis — Co N · <name>" | "Why is Company N out of balance?" |
| Panel suggestion, Home accountant, any state | none | "What should I check before closing the period?" |
| Panel answer, a company analysis or next step with AI off | none | the computed lead, then the gate's Off sentence |
| Panel answer, a company not in scope | none | "Company N is not in the companies you are working." |
| Panel answer, figures not loaded | none | "The reconciliation figures have not loaded yet. Try again in a moment." |
| Home analyst day brief eyebrow | "✦ RapidReconciler AI" (AI on) / "RapidReconciler" (off) | "RapidReconciler" always |
| Home analyst day brief lead | the AI's rewrite, or the computed lead plus "AI is off for this database — this line is computed from…" | the computed lead only |
| In Transit day brief | "✦ RapidReconciler AI · Here's your day" and the AI's rewrite | "RapidReconciler · Here's your day" and the computed lead only |
| Panel suggestions, analyst (Home and In Transit) | none | "What should I start with today?", then "Which transaction variance should I work first?" (Home) / "Which orders should I look at first?" (In Transit) |
| Panel answer, day read not loaded | none | "Your accuracy checks have not loaded yet. Try again in a moment." (Home) / "Your In Transit checks have not loaded yet. Try again in a moment." |
| Panel suggestion, In Transit accountant | none | "What makes up Company N's out of balance?" |
| Home admin, Here's your day rows | "Explain" button on each row (AI plans only) and the answer panel under the list | removed; "Open" stays |
| Panel suggestions, Home admin | none | ~~"Explain: <band> — <item>"~~ UI-286 (owner 2026-12-20, "Fix all three"): a red or amber item shaped "<name>: <detail>" reads "What's wrong with <name>, and what should I do?"; any other item "<band>: <item>. What should I do?". Each item, worst first |
| Data Health bands and Transaction Variance card heads | "✦ AI" when AI is on, "View →" when off | "View →" always; title "Open <subject>" |
| Walkthrough rail, a band's card | "✦ Open the AI analysis of this →" | "Open <subject> →" (the band link's own title, e.g. "Open the model DMAAI review →") |
| Offset entry modal | AI strip ("Reading the entry…", then a one-line read) | removed; the footer gets the launcher tile (title "Ask RapidReconciler AI about this entry") |
| Balancing entry modal | banner "✦ RapidReconciler AI is assembling your balancing entry…" and an AI strip after the figures | banner "Assembling your balancing entry…"; strip removed; footer tile as above |
| Panel suggestion, an entry modal open | none | "Summarize this entry for the approver" |
| Panel answer, no entry open | none | "Open a company's adjusting entry first." / "Open a balancing entry first." |
| Model DMAAI band help ("What to do") | "AI (or View) opens the Model DMAAI Review" | "View opens the Model DMAAI Review" |
| RR University: Administrator start here, Your Home Screen | "each item also has Explain" + an Explain pill on both rows of the picture | the panel offers each item as a question (UI-286: "What's wrong with Data loads, and what should I do?"); the picture shows Open only |
| Same guide, The five features table | daily brief and worklist reads; company analysis on click, cardex Investigate; ask boxes on Home and As Of; the AI line on entries; Ask-AI questions on the admin Home | each row names the panel questions it now governs |
| RR University: Start here Inventory, the steps | "carries the RapidReconciler AI read of the company (when AI is on)" | "carries RapidReconciler's start-here line for the company"; each step card also links to the page behind it |
| RR University: Cardex variance 1.4 | "Investigate asks RapidReconciler to read the item's position…" | the panel's "Why doesn't this item tie?" reads the item's position… (5a removed the button; this guide was missed then) |

**Layout change not in the draft above:** Home's launcher sits in the bottom bar, which the entry modals cover, so
"Summarize this entry for the approver" could not be reached with a modal open. Each entry modal's footer carries the
same launcher tile (`data-ai-open`, `ai-launcher.js`), and the modal steps left of the panel when it opens so the entry
and the answer sit side by side.

## Suggested order

1. Route the five pages through `ai-gate.js` (no visible change beyond consistent
   off-state wording).
1b. **ON HOLD (owner, 2026-12-19: "skip 1b as no decision has come from management
   yet").** Decisions 9 to 11 wait for management, so until then the customer's
   administrator keeps the per-feature control, features still ship Off, and University
   answers need Ask turned on. Steps 2 to 5 do not depend on it. When released, in one batch: the Valc PR (plan = level for every feature, the
   feature write endpoint gone, new clients default to Basic, "Not included" kept), the read-only AI Assistant
   page, and the three customer documents rewritten in the same release.
2. Remove the level picker and the `tier-off` path. In the same pass, the two fixes that
   stand on their own: the computed roll-forward status band, and the Residual optimizer
   on Home and As Of working with AI Off.
3. Build the page-context producer, starting with the four Ask surfaces, since their
   facts builders exist.
4. The launcher and the shared drawer, on Home first, then the work pages.
5. Staged questions, then retire the in-page Ask boxes.
