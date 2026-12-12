# Server migration rail (VLC-392)

Status: **phase 1 merged** (UI #1314, Valc #1102, 2026-12-11), **phase 2 built**
(2026-12-11, see *Phase 2 as built*): Broker 2.14.2 re-maps an orphaned
`rruser` (merged, released), and VALC's Server Migration page runs the V8 rail.
Still open: `RR_SEAL_KINDS.migration` goes on once that VALC runs on Prod, and
phase 3 (the V7 rail, rollback, and the steps below that are confirmed by hand
today but could be measured), which needs to know which V7 write-mode QA and Prod
run.

**2026-12-11 (owner).** "We need a thorough server migration process similar to
onboard/upgrade. The process needs to cover both V7 and V8 customers. ... This
could be on prem to AWS, one topology to another, just the DB server or just
the app server. I am looking for a rail process stepping the valc admin through
the process. This may mean the doc needs to request all the information and
send us an encrypted file. If the app server IP changes, we will need a
cloudflare update." The recommendation below (its own Admin page, built from
the Onboard/Upgrade parts) was accepted the same day: "Yes, write the plan".

## What a migration is

A customer calls rrsupport and says they are moving. The move is one of:

| Scope | What changes | Who does the work |
|---|---|---|
| App server | The box that runs the broker, the Data Services agents and (V7) the agent | Customer installs; GSI issues the installer, updates the record and Cloudflare |
| DB server | The SQL Server that holds `RapidReconciler_*`, SSISDB and the SQL Agent job | Customer backs up and restores; GSI re-points and redeploys SSIS |
| Both | Both of the above, in either topology | Both lists |
| Topology | One box becomes two, or two become one | Run as Both; the rail asks for the target shape |
| JDE only | The JDE host. No RR server moves | Customer and GSI update the SSIS JDE source; no Cloudflare change |

On-prem to AWS or Azure is not a scope of its own. It is one of these scopes
with more network work (security groups, routing, a VPN to JDE), which the
customer doc covers and the rail's readiness step checks.

## Measured 2026-12-11 (code read; nothing run)

- **The Onboarding rail cannot hold a migration.** Every step is a predicate
  that, once true, stays true: intake is "the client exists", topology is
  `topologyConfigured`, DNS is `domainResolves`, heartbeat is `agentConnected`
  (`dashboard.html`, `WALK_STEPS`), and after handoff `WALK_AFTER_HANDOFF` pins
  the database steps done. On a live client those all read Done before
  anything has moved. Upgrade fit as a flavor because it swaps two steps inside
  the same lifecycle. A migration is a different lifecycle: it starts on a
  supported client and ends when the old server is retired.
- **V8 broker identity is the client id and a BCrypt secret, not an IP**
  (`BrokerAccessService`; VLC-127 removed the lookup by IP). An agent on a new
  host connects without anyone telling VALC its address.
- **Two live brokers would take turns receiving commands.** VALC publishes to
  the client's most recently seen connection
  (`AgentConnectionRepository.findFirstByClientIdOrderByLastSeenAtDesc`, used
  by `DeployService` for every publish). With both servers heartbeating every
  30 s, the target flips between them.
- **A new installer cuts the old broker off.** Generating a bundle for a client
  that already has an identity re-mints the secret
  (`ClientReadinessService.provisionAgentIdentity`, `forceRotate`) and ends
  every live session (`endSessionsOnRotation`, VLC-122). Its javadoc records
  the measurement: on client 33 on 2026-09-29, the old broker was refused within
  about 120 s. The plaintext secret is never stored, so there is no way to
  install a second server without rotating. **Issuing the installer therefore
  starts the outage window**, and the rail must issue it at cutover, not days
  earlier.
- **The Topology card already notices a moved host.** The agent's heartbeat
  reports the machine's own name, and the card offers to adopt it when it
  disagrees with the record (`AgentFactsService.FIELD_SERVER_NAME`, VLC-81).
- **The V8 Domain URL resolves to the app server's internal IP.**
  `InstallChecksController.valcDomainResolves`: "the customer's Domain URL (its
  Cloudflare A record) must resolve to the App Server's internal IP". So
  Cloudflare changes when the **internal** IP changes.
- **The customer doc gets that wrong for V8.** `RRUniversity/server-migration.html`
  step 5 tells a V8 customer: "If your public-facing IP also changed, send just
  that one value so GSI can update the DNS record". The rest of the doc is V7:
  "set VALC status to Created", GSIADMIN download from
  `rapidreconciler-prod.getgsi.com`. The sidebar doc-freshness audit
  (`RapidReconciler-Valc/docs/valc-sidebar-doc-freshness-audit.md`) ranked it
  the oldest and the most likely to contradict current behavior.
- **Nothing in VALC writes to Cloudflare.** `api.cloudflare.com` appears in no
  file under `src/main/java` (control: three Java files there name Cloudflare,
  all of them DNS checks). The update is manual today.
- **The sealed intake exists.** `GSIRRSales/rr-installation-prep.html` seals the
  submission in the browser (AES-GCM, the key wrapped to VALC's public keys,
  VLC-298) and downloads a `.rrprep` file. The help desk forwards it from the
  Support mailbox (`OnboardingIntakeService.forward`, which recognises the
  subject `RapidReconciler Pre-Install Submission`), and onboarding step 1
  opens it. The cleartext envelope is
  `{ "format": "rrprep", "v": 1, "company": ..., "recipients": [...] }`
  (`PrepKeyService`), so a `kind` field fits without changing the format version.
- **VALC 2.0 can change a V7 customer's records, but only in write-mode V7.**
  (Corrected the same day: the first draft said it never could.) The mirror's
  tables are a snapshot (`V75__v7_owns_its_own_tables.sql`), but VLC-104 put
  every V7 edit through `V7WriteGateway`. In write-mode `LOCAL`, the default,
  an edit changes VALC's copy and the next Sync reverts it. In write-mode `V7`
  the gateway calls V7 VALC's own REST API. The V7 client save it calls takes
  the setup step, `agentConnectionIp` (External), `agentNetworkIp` (Internal)
  and `domainUrl` (`V7FleetService.DetailEdit`). Nothing in this repo sets
  write-mode `V7`; the only hit is the commented example in
  `application.yml` (the key is `valc.mirror.v7.write-mode`,
  `V7MirrorProperties`, set in a host's own `./config/application.yml`), so
  which mode QA and Prod run is unknown from here.
- **The V7-to-V8 upgrade copies a V7 database into a new V8 install**
  (VLC-336, the Upgrade flavor on Onboard/Upgrade).

## Decision: a page of its own

**Server Migration** goes in the Admin group, under Onboard/Upgrade. It is a
rail like Onboarding's, built from the same walkthrough component and the same
step bands (Topology card, DNS check, installer bundle, heartbeat, and the
Manage database bands for the SSIS package, the SSIS environment, Script 4, the
schedule and the check). What is new:

- **A migration record**, `client_migrations`: client, V7 or V8, scope (app,
  DB, JDE), source and target topology, `opened_at`, `opened_by`, the intake
  file, the planned window, `cutover_at`, state (`open`, `cutover`,
  `verifying`, `closed`, `abandoned`) and a snapshot of the values being
  replaced (host names, internal IPs, the DB server, the Domain URL target) so
  a rollback has them. The Flyway number is whatever is next when it merges.
- **Predicates scoped to the migration.** Each step asks "true since
  `opened_at`" or "true of the new server", never "true". The first test: a
  migration opened on a live, healthy client shows every step not done.
- **An entry point in the Support Center.** The trigger is a customer's call,
  which the help desk takes, so **Start a migration** goes on the client in V8
  Clients and V7 Clients. The sidebar entry lists the migrations in progress,
  with a badge from `/api/v1/admin/nav-badges` the way Onboarding's has one.
- **Practice and real by environment**, as `OnboardingModes` does for
  onboarding: a Dev VALC migrates the practice client only.

The sidebar's **User Docs** entry for the customer doc keeps its place. The
Admin page and the doc link must not share a label: the page is **Server
Migration**, and the doc link becomes **Server Migration guide**.

## The intake: the customer doc's sealed file

`server-migration.html` gets a submission form shaped like the prep
document's. It seals the submission the same way and downloads
`RapidReconciler-migration-<company>.rrprep`. The envelope carries
`"kind": "migration"`; a file with no `kind` is a prep submission, so files
already sent keep working. The email subject is
`RapidReconciler Server Migration Submission`, which the Support mailbox tags
and the help desk forwards to the migration rather than to onboarding.

The form asks:

- Company, contact, V7 or V8 (with "not sure": GSI confirms), and the scope from
  the table above
- Target: on-prem, AWS, Azure, other; the target topology
- New app server: host name, internal IP, egress (public) IP
- New DB server: SQL Server instance, port, engine version and edition
- New JDE host, if it moves: host, port, platform, library or schema, driver
- The maintenance window: date, start, length; when the old servers go away
- **Sealed only, never in the email text:** the temporary install login for
  Script 4 if the DB server moves, the SSIS account's password if it changes,
  the `rruser` password if it changes, the JDE account's password if it changes

A phone call alone can open a migration, since the rail needs only the scope
to start. Any step that needs a secret waits until the sealed file is attached,
and the step says so.

**As built in phase 1.** The sealing moved out of `rr-installation-prep.html`
into `Tools/rr-seal.js`, which both pages load: one key list
(`RR_SEAL_RECIPIENTS`, empty until Prod VALC's key is published, as before) and
one switch per kind (`RR_SEAL_KINDS`). `migration` is **off** until phase 2's
routing runs on Prod, because a file VALC cannot route would land on
onboarding. While it is off the page cannot seal, so the three password boxes
(`rruser`, the JDE account, the SSIS account) are disabled and the email says a
changed password is given to GSI by phone during the window. Turning
`migration` on in the same change as the Prod routing is the whole switch. The
form does not ask for the Script 4 install login: GSI runs Script 4 with the
SSIS password it already holds. Valc's `help-onboarding.html`,
`qav8-environment.html` and `PrepSubmissionController`'s javadoc still name
`PREP_RECIPIENTS` in the prep page; they move to `RR_SEAL_RECIPIENTS` in
`Tools/rr-seal.js` in the Valc PR that follows this one (with the Product
Specs rebuild that `qav8-environment.html` and `certificate-management.html`
need anyway).

## The V8 rail

Steps a scope does not need are hidden, the way the Upgrade flavor hides
Bootstrap and Load.

1. **Intake.** The sealed file is attached, or the scope was entered by hand.
2. **Scope and window.** Confirm what moves and when. The record snapshots the
   current values.
3. **Readiness of the new server(s).** For a DB move, the new SQL Server goes
   into Topology and the install's Ready checklist probes it through the
   current broker (measurement 5). For an app move there is nothing to probe
   until the agent runs; the customer doc lists the app server's prerequisites
   (outbound `:5445` to the broker, the JDE route), and the customer doc's
   cloud notes are linked from any failing check.
4. **Freeze.** VALC disables the schedule and the job
   (`setScheduleEnabled(false)`), records the last good load and reads the
   `rruser` SID for step 5. Done when no load is running.
5. **DB server restored** (DB scope). Before the restore, the customer's DBA
   creates `rruser` on the new server **with the old server's SID**. VALC reads
   that SID through the agent at the freeze (`SUSER_SID(N'rruser')` on the old
   server) and the step shows the `CREATE LOGIN ... SID = 0x...` line with the
   password left for the DBA to type. With the same SID the restored database
   maps with no further step (measurement 1, case C). Then the customer
   restores the backup, and a new check, run through the agent, confirms the
   database is at compatibility level 140 and that `rruser` signs in as
   `db_owner`. If the login was already created with a new SID, the fallback
   is install Script 3, which re-maps or re-creates the user (cases A and B),
   not VALC's own bootstrap, which fails (case B) until it is fixed (phase 2).
6. **Installer issued** (app scope). The rotated bundle is issued here, at the
   start of the window, and never earlier. The step says, beside the button,
   that the old server stops answering within about two minutes.
7. **Installer sent and agent on the new host.** Done on a heartbeat from a
   host that is not the snapshot's host.
8. **Topology adopted.** The card's adopt action, for the new host and IPs.
9. **Cloudflare.** The step shows the record to change: name, type `A`, the new
   internal IP. It is done when the existing DNS check passes against the new
   IP. Hidden when the internal IP did not change.
10. **Databases re-pointed** (DB scope). Each database's server is set to the new
    instance; then the SSIS package, SSIS environment and Script 4 bands run
    against it. Script 4 uses the SSIS password GSI already holds (VLC-327)
    unless the file brought a new one.
11. **Agents healthy.** Every Data Services agent answers on the Domain URL over
    TLS, on its pinned port.
12. **Verification load.** One load, run from the rail. Its row counts on the
    key tables are compared with the snapshot taken at the freeze.
13. **Schedule back on.**
14. **Old server retired.** The customer confirms the RR services are stopped
    and removed from the old app server, and when the old database goes offline.
    The rail keeps the rollback values until then.
15. **Closed.**

**Rollback**, at any step before 14: point the databases back, issue an
installer for the old app server (which rotates the secret again and cuts the
new one off), and restore the Cloudflare record from the snapshot. The rail
offers it as one action that lists what it will undo.

## The V7 rail

The V7 rail is mostly a checklist that keeps a record: each manual step is
ticked by the operator, with name and time stored. Where the VALC runs
write-mode `V7` (VLC-104), steps 3 and 5 are done from the rail through
`V7WriteGateway`, which saves to V7 VALC's REST API. Elsewhere they are done in
the legacy VALC and ticked. VALC checks what it can: DNS resolution through
`DomainConnectivityService`, which resolves any host name.

1. **V8 instead?** The first question on every V7 migration (see *Decisions*).
   If the customer takes V8, the migration closes and hands over to
   Onboard/Upgrade's Upgrade flavor, with the new server as the V8 box. The V7
   install stays where it is until the customer retires it, and the copy reads
   from it.
2. **Intake**, as for V8.
3. **V7 status set to Created**, so the download prompt shows (the setup step on
   V7's client save).
4. **Customer installs the V7 agent and deploys SSIS** (customer; the doc has the
   steps).
5. **V7 IPs updated**: External and Internal, from the new server.
6. **Cloudflare** (manual), done when the DNS check passes. On the three V7
   clients in this box's mirror, two records point at the Internal IP and none
   at the External one (measurement 2), so the record follows the internal IP
   for V7 too.
7. **Verification load and schedule back on** (customer, ticked by the operator).
8. **Old server retired**, then **Closed**.

## The customer doc

`RRUniversity/server-migration.html` is rewritten:

- V8 is a full path, not a callout on a V7 procedure. A version switch at the
  top shows the matching steps; "not sure" points the customer to GSI.
- The DNS fact is corrected: for V8 the record follows the app server's
  internal IP.
- The V8 app-server steps stop telling the customer to fetch the agent from
  `rapidreconciler-prod.getgsi.com`; GSI sends the installer at the start of the
  window.
- The sealed form replaces "What to send rrsupport".
- The JDE-only topic and the cloud notes stay; they are accurate today.

This is customer-visible wording, so the owner reviews the doc before it
merges. It stays on the doc-chrome template it already uses.

## Cloudflare

Phase 1 is manual: the rail shows the exact record and gates on the DNS check.
Writing the record from VALC would need a Cloudflare token with `Zone.DNS:Edit`
on the live zone, kept in the vault. The Build List already plans such a token
for the wildcard certificate's DNS-01 challenge. Using it here widens what VALC
can do to production DNS, so it is a separate row and a decision for the owner
and Daren, not part of this one.

## Phases

1. **UI PR:** the doc rewrite, the sealed migration form, the DNS fix. The owner
   reviews the wording. *Built 2026-12-11, not merged*: one page for both
   versions (a picker on the Index sets `body[data-rr-version]`; blocks marked
   `data-ver` show for their version, both while none or "Both, or not sure" is
   picked; the choice persists in `localStorage`), the form on **Send GSI your
   details** (the section keeps its id `topic-send-rrsupport`, which other
   pages link to), `Tools/rr-seal.js` shared with the prep page and added to
   the docs-site publish list, and `Tools/test-server-migration-form.js` (M1 to
   M5, two arms), which CI runs with every `Tools/test-*.js`. The hash router
   now opens an element inside a view (`#rruser-sid`) and a `topic-` id, which
   fixes the certificate-management link that never opened its section.
   **Followed by a Valc PR:** the `PREP_RECIPIENTS` references and the Product
   Specs rebuild (the certificate-management link changed).
2. **Broker PR, then Valc:** rr-common's `InstallSql.rruserSql` re-maps an
   orphaned `rruser` user (`ALTER USER ... WITH LOGIN`) in the database, msdb
   and SSISDB, as Script 3 does (measurement 1, case B), with a test that runs
   the case. rr-common is shared, so VALC takes the new version too.
   **Valc PR:** `kind` in the envelope and the mailbox routing (and, once that
   runs on Prod, a one-line UI PR turning `RR_SEAL_KINDS.migration` on);
   `client_migrations`; **Start a migration** (on the page, see *Phase 2 as
   built*); the Server Migration page with the V8 rail for app, DB and both;
   the nav badge. *Built 2026-12-11.*
3. **Valc PR:** the V7 checklist rail and the hand-over to Upgrade; rollback.
   *The V7 rail and the hand-over built 2026-12-12 (see *Phase 3 as built*);
   rollback built the same day (see *Rollback as built*).*
4. **Docs, in the same PRs as the behavior:** `static/docs/help-server-migration.html`
   for the page (VLC-346: page facts go in the page's help, not in
   `using-valc.html`), a one-line entry in `using-valc.html`'s VALC Page Help map,
   and the sidebar labels.

Tests that must fail without the change: a migration opened on a live client
shows no step done; a second broker's heartbeat after the rotation is not
heard; a `kind: migration` file forwarded from the mailbox lands on the
migration, and a file without `kind` still lands on onboarding.

## Phase 2 as built (2026-12-11)

**Broker #32, tag `v2.14.2`** (rr-common 1.18.1): `InstallSql.rruserSql` re-maps
a `rruser` user that no longer matches the login's SID (`ALTER USER [rruser]
WITH LOGIN = [rruser]`) in the database, msdb and SSISDB, and creates it only
when no user of that name exists. Case B was run on a throwaway LocalDB
database: the old SQL gave Msg 15023 then Msg 916; the new one gave
`db_owner = 1` and msdb's operator role, and running it again changed nothing.
SSISDB's copy was not run (LocalDB has no SSISDB). `InstallSqlTest` fails
without the `ALTER USER` line. VALC vendors `libs/rr-common-1.18.1.jar`, the
release's own jar, matching its `SHA256SUMS`.

**Valc** (one PR):

- **Routing.** `PrepKeyService` reads `kind` from the envelope: none means
  `prep`, `migration` is known, anything else is refused with what it is. V146
  adds `onboarding_intake.kind`, so a forwarded file keeps it. Onboarding lists
  only `prep` files and refuses to take a migration file; the prep page's Open
  refuses one too. The Support mailbox offers **Forward to Server Migration** on
  the migration guide's subject, through the same endpoint, and names where
  each forward went.
- **The record.** V146's `client_migrations`: one per move, at most one open per
  client (a partial unique index), the scope, the window, the customer's file
  (kept sealed), the opened text with its PASSWORDS section removed, and the
  snapshot taken when it opened. `client_migration_marks` holds each step
  confirmed by hand, with who and when. The state is `open`, `closed` or
  `abandoned` only: a step's progress is measured or marked, never stored as a
  state. **V8 only**: V7 clients live in their own `v7_*` tables (VLC-99,
  "keep them totally separate"), so phase 3 adds its own table.
- **The page.** `/valc/server-migration`, Administrator only (no
  `ConsoleRouteMap` entry), in the Admin group after Onboard/Upgrade, with a
  badge counting open migrations. **Start a migration** is on this page, not
  the Support Center as planned: it is the only place a migration is worked,
  and a second door would need its own gate. Each step links to the band that
  does its work (`/valc/clients?manage=<id>&tab=` opens Manage Client at a tab,
  a new deep link). The snapshot is shown under the steps for a rollback.

**Measured or confirmed.** A step VALC can see is measured against the snapshot
or the time the migration opened, so a migration opened on a healthy client
shows nothing done (`openedOnALiveClientShowsNothingDone`):

| Step | How it is known |
|---|---|
| Scheduled loads stopped / back on | the SCHEDULE marker: deleted when a schedule goes off, written again when it goes on |
| Databases re-pointed | every database's SQL Server host differs from the snapshot's |
| Installer issued | the newest bundle was made after the migration opened |
| New server heard | the app server's heartbeat is after that bundle |
| Topology adopted | the app server card differs from the snapshot, or confirmed unchanged |
| Cloudflare | shown only when the internal IP changed; done when the Domain URL resolves to it |
| JDE source | the JDE card differs from the snapshot, or confirmed unchanged |
| Details, window, readiness, restore, agents healthy, verification load, old servers retired | confirmed by hand |

**Departures from the V8 rail above, and why:**

- **The verification load is confirmed, not measured.** The load and bootstrap
  markers keep their FIRST timestamp (`DbStepMarkerService.mark`), so they
  cannot say a load ran after the migration opened. Measuring it needs a
  marker that records the latest run.
- **The freeze is measured, not done by the rail.** The step links to Manage
  database, where the schedule is turned off; the rail sees the marker go.
  A Freeze button calling `setScheduleEnabled(false)` is a phase 3 candidate
  (built: see *Measurements as built*).
- **VALC does not read the old `rruser` SID** or print the `CREATE LOGIN` line.
  The guide gives the DBA the query, and the Broker fix repairs the case where
  it was missed. Reading it through the agent is a phase 3 candidate.
- **Readiness and agents healthy are confirmed.** The Ready checklist and the
  agents' TLS health exist elsewhere; wiring them into the rail is phase 3.
- **Rollback is the snapshot shown, not one action.** Phase 3, as planned.

**Tests.** `MigrationServiceTest` (10; arms: the installer counted without the
opened-at condition, the file's heading check removed), `ServerMigrationsMigrationLiveTest`
(V146 on a real Postgres; arm: without the open-migration index a second one is
accepted), `NavBadgeControllerTest.serverMigration`, `OnboardingIntakeServiceTest`
(a migration file routes and onboarding refuses it; an unknown kind is refused),
`test-server-migration-page.js` (21; arm: the client name unescaped), and
`test-vlc287-forward-to-onboarding.js` (M1, the migration forward's words).
`EmptyDatabaseInstallLiveTest` migrates an empty database to V146.

## Phase 3 as built (2026-12-12): the V7 rail

**Which write mode QA and Prod run**, the question phase 3 waited on. QA's
shipped config (`deploy/qav8/config/application.yml` in the Valc repo) turns
the V7 mirror on and sets no `write-mode`, so QA runs `LOCAL`: a V7 card edit
changes VALC's copy only. Prod has no deploy config yet. The rail works in
either mode.

**Valc** (one PR):

- **The record.** V147's `v7_client_migrations` and `v7_client_migration_marks`,
  on `v7_clients.id` (the VLC-99 ruling keeps V7 apart). The state adds
  `upgraded`: the customer took V8. `onboarding_intake.v7_migration_id` holds a
  forwarded file's V7 migration; a file goes to one migration, V8 or V7
  (`onboarding_intake_one_migration`).
- **The rail** (`V7MigrationService`): V8 offered, details, window; status back
  to Created, agent installed and SSIS deployed, External and Internal IPs,
  Cloudflare; databases restored and re-pointed; JD Edwards; a load with the
  schedule back on; old servers retired.
- **What VALC can see of V7 is its copy**, read by a Sync. In write-mode `V7`
  the copy is V7's answer, so the status, IP and database steps are measured
  against the snapshot. In `LOCAL` an edit changes the copy only and
  deliberately leaves `snapshot_taken_at` alone, so a changed copy does not
  prove V7 changed: those steps are confirmed by hand, each showing what the
  copy says. Cloudflare is measured in both: the Domain URL resolves to the
  copy's new Internal IP (an unchanged IP is confirmed).
- **Taking V8** ends the migration as `upgraded`, with the note, and points the
  operator to Onboard/Upgrade.
- **Dev:** V7 clients are QA's and Prod's (VLC-325), so on Dev every V7 route
  refuses with the same message as the V7 Clients tab, and the picker lists V8
  clients only. The V7 rail is therefore tested here by unit and database tests
  only; it can be used live on QA once a release carries it.
- **The page**: one list for both versions, keyed `V8:<id>` / `V7:<id>` (the
  tables number separately), the picker grouped by version, the V7 snapshot,
  and the badge counts both.

**Tests.** `V7MigrationServiceTest` (11; arms: the copy always trusted, no Dev
gate, a forward not marked taken: each fails one test),
`V7ServerMigrationsMigrationLiveTest` (V147 on a real Postgres),
`test-server-migration-page.js` (34; arm: V7 calls sent to the V8 routes fails
two), `BeanConstructorsResolvableTest`.

**Not in this phase, still to do:** measuring the V8 steps confirmed by hand
today (a Freeze button, the old `rruser` SID read through the agent, readiness,
agents' health, a verification-load marker that keeps the latest run).
Rollback was built next, then three of those five; see *Rollback as built* and
*Measurements as built* below.

## Rollback as built (2026-12-12)

**Roll back...** on a V8 migration's rail shows the server's preview first and
changes nothing until **Roll back now**, which needs a note. One transaction
(`MigrationRollbackService`):

1. **An installer for the old server, first, when the move had issued one.**
   The move's installer rotated the agent secret, so the old server's agent
   holds a dead one; the new installer rotates it again, which also stops the
   new server being heard. It is issued before anything is put back, so a VALC
   that cannot build one (no addresses, no installer) refuses with nothing
   changed. It is not emailed: the rail's next step is sending it from Agent
   Installer, when the customer is ready to run it on the old server.
2. **The cards and databases go back** (`MigrationRollbackPlan`, a pure
   function the preview, the action and the rail all read): each card's host,
   name, port and IPs, plus its Domain URL and JD Edwards catalog (recorded in
   the snapshot from this build on); a card deleted during the move restored; a
   card added during the move removed, unless a database set up during the move
   still uses it (kept, and named); each database on its old card; the client's
   Domain URL. Passwords are never in the snapshot, so a password typed during
   the move is not put back, and the preview says so.

**The migration stays open** (badge, one-open slot) and its rail becomes the
rollback rail, every step measured but the last: put back (the plan is empty
again), the installer issued and sent (`notified_at`), the old server heard
after it, the Domain URL resolving to the card's internal IP (Cloudflare is
changed by hand, 2026-12-11 ruling), the schedules that were on at open on now,
and a load confirmed. Close ends it as `rolled_back` (V148). A migration whose
"old servers retired" step is confirmed cannot be rolled back; nor can one
already rolled back.

**Tests.** `MigrationRollbackServiceTest` (10, five clean runs; arms: an added
card never removed, the cards put back before the installer, no rollback rail,
the catalog not restored, each failing), `ServerMigrationRollbackMigrationLiveTest`
(V148 on a real Postgres), `test-server-migration-page.js` (45; `main`'s script
fails the rollback checks).

## Measurements as built (2026-12-12)

Three of the five V8 steps listed above as confirmed by hand, built in Valc
#1123:

- **Every Data Services agent answers is measured.** It reads the customer
  broker's heartbeat per database (`ServicesStatusService.probe`, what the
  Clients grid reads), and counts only once every Database server, Application
  server and JD Edwards step before it is done: a live client's agents answer
  when the migration opens, so the heartbeat alone says nothing about the new
  servers. A database not answering is named with the heartbeat's reason.
- **Stop scheduled loads and Turn loads back on.** Buttons on the freeze,
  schedule and rb-schedule steps call `MigrationScheduleService`, which switches
  each database with Manage database's own switch
  (`SsisDeployService.setScheduleEnabled`) and moves the Step-7 marker only when
  the switch answers ok, so the steps' existing measurement reads the result.
  Back on is refused until every step before it is done, the confirmed load
  included. Each database is switched and reported on its own; one that refuses
  is named with its reason and stays as it was.
- **The verification load stays a confirmation, but VALC reads the load.**
  Confirming `verify` or `rb-verify` reads each database's latest SSIS catalog
  execution (`lastExecutionStatus`) and is refused while one failed, was
  stopped, is running, or none ran on its SQL Server. What was read (execution,
  outcome, end time) is kept in the confirmation's note. An unreadable catalog
  does not block and is recorded as not read. The end time is the SQL Server's
  clock, so it is shown, never compared with the migration's; and a DB move
  brings a new SSIS catalog whose execution ids start again, so ids are not
  compared either.

**Still confirmed, and why:**

- **Readiness of the new servers.** `InstallReadinessChecklist` probes the
  Topology `SQL_SERVER` row through the client's broker. On a DB move that row
  names the old server until the re-point step, which comes after Ready, so the
  checklist would test the wrong server. Measuring it means probing a server
  that is not yet on Topology, which the checklist does not do.
- **The old `rruser` SID.** Reading it through the agent is possible while the
  old server is still the one the agent reads, but the value is only useful to
  the customer's DBA, who runs the guide's query on the old server anyway, and
  Broker #32 already repairs a restore that missed it.

**Tests.** `MigrationServiceTest` 16 (new: agents healthy only after the
cut-over, Stop, a refused switch leaving the step open, Turn back on waiting for
the load, the load read; arms: the cut-over gate removed, the back-on gate
removed, the marker moved on a refusal, any load outcome accepted, the reading
not kept, each failing), `test-server-migration-page.js` 54 (`main`'s script
fails the button checks).

## Measured before building (2026-12-11)

1. **A restored database and the `rruser` login.** Run on LocalDB `RR2019`
   (SQL Server 2019, 15.0.4382.1) with a throwaway login `rr_mig_test` standing
   in for `rruser`: back up, drop the database and the login, re-create the
   login, restore. Every test database and the login were dropped afterwards.
   - **Case A, the login owned the database** (a V8 install: `rruser` creates
     it). After the restore the login cannot open the database (Msg 916): the
     restoring login becomes the owner. So rr-common's `rruserSelfSql`, the
     path when the install signed in as `rruser`, cannot run against it.
     Script 3's block repairs it ("user created", then `db_owner`; the login
     reads `db_owner = 1`), and `rruser` ends as a `db_owner` member, no
     longer the owner.
   - **Case B, the login was a `db_owner` user.** Script 3's block re-maps the
     orphaned user and it works. **rr-common's `InstallSql.rruserSql`, which
     VALC runs instead of Script 3, fails**: `Msg 15023, User, group, or role
     ... already exists`, and the login still cannot open the database
     (Msg 916). Its database block creates a user when no principal has the
     login's SID, and never re-maps one. That is a defect for any restore,
     fixed in phase 2.
   - **Case C, the login re-created with the original SID** (user case): no
     script needed, `db_owner = 1`.
   - **Case D, the owner case with the original SID.** The login maps as `dbo`
     with `db_owner = 1`, although `sys.databases` names the restoring login
     as owner. `ALTER AUTHORIZATION` to the login also succeeds and it stays
     `dbo`.
   - **Case E, the user case with the original SID, checked again**: works;
     `ALTER AUTHORIZATION` to the login is refused (Msg 15110, it is already a
     user). So the customer steps re-create `rruser` with the old SID before
     the restore and do **not** run `ALTER AUTHORIZATION`: with the old SID
     both install shapes work with no further step.
2. **What a V7 Cloudflare record points at.** The three V7 clients in this
   box's mirror all have a Domain URL that resolves: two to the Internal
   (`agent_network_ip`) address, none to the External one, and one to neither,
   which the snapshot's age may explain. Counts only; no client is named here.
3. **A broker on a new host.** VALC republishes the full desired state on every
   (re)connect (VLC-113, `AgentConnectionHandler`), and it carries each
   database's pinned `service_port` (`DesiredStateBuilder`), so the agents
   start on the same ports. The certificate ships inside every Services jar
   (the VLC-251 finding) and the installer carries its bootstrap password
   (`InstallBundleService`, `services-bootstrap.properties`), so the new host
   builds its keystore with no extra step; `CertificateSyncService` keeps it
   current. VLC-250/251 may change this, and the rail has to follow. Read from
   code, not run.
4. **TTL.** 300 s on every V7 and V8 Domain URL answer seen from this box (the
   V8 app-server rows: one of two resolves to its internal IP). Step 9 waits up
   to five minutes after the change.
5. **The Ready step** is `InstallReadinessChecklist`: SQL version and edition,
   mixed mode, SQL Agent, TCP reachability, the `rruser` grants, the SSIS role,
   the Domain URL. It probes through the client's broker against the Topology
   `SQL_SERVER` row (or a picked database). So for a DB move the new server's
   row goes into Topology first, and the existing broker then probes it.
   Nothing in it covers the app server; the heartbeat does.
6. **The schedule can be turned off from VALC.**
   `SsisDeployService.setScheduleEnabled(false)` disables both the schedule and
   the job, through the database's broker. Step 4 uses it.

## Decisions

**Ruled 2026-12-11 (owner): "Yes, take all three"**, so each is decided as
recommended below.

1. **Offer V8 to a V7 customer who is migrating.** Recommended: ask on every V7
   migration, as the rail's first step, without making it the default. The new
   box is being built anyway, and the Upgrade flavor already copies the V7
   database. This changes what customers are offered, so it is the owner's
   call.
2. **Cloudflare by hand in this row; automation a separate row.** Recommended,
   for the reason in *Cloudflare*.
3. **The customer doc's wording.** The owner reviews the rewritten
   `server-migration.html` before it merges.
