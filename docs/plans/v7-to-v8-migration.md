# V7 to V8 migration plan

Status: **building (VLC-336, go-ahead 2026-12-05).** The copy package, the
VALC switch and the schema-drift check are written; the end-to-end practice
upgrade on Dev and the three risk measurements are in *Measured* below as they
land. Open items are listed at the end.

**2026-12-09 (owner).** The V7 and V8 agents run on the same application
server from the V8 install until the customer retires V7. See *V7 and V8
on one server*, below.

**2026-11-28 and 2026-12-05 (owner, VLC-336).** No separate page: a New or
Upgrade switch on the Onboarding page. Everything V7 and V8 share is copied,
not only the seven tables this plan first named; the three reconciliation
tables are rebuilt by V8. The V7 source is picked from the mirror and re-read
live from V7 when each copy starts. See *What the upgrade copies* and *How it
runs in VALC*, which replace *What moves and what does not* and *VALC
orchestration* where they disagree.

**2026-11-21 (owner, worklist VLC-313).** The upgrade is a VALC flow shaped
like onboarding. V8 is installed first; then an SSIS import moves the named
tables from the V7 database into the V8 one, so the inventory baseline does
not change. The import's two SQL connections come from the two control-plane
Postgres databases: the source from V7's `rrvalc`, the target from VALC 2.0's
own. See *Where the two connections come from*, below. Reaching V7's Postgres
is on the QAv8 build list (the VALC repo's QAv8 plan, step 14 and tasks 36
and 37).

## What this covers

How a customer moves from a V7 RapidReconciler database to V8. V8 installs
as a new database next to the existing V7 one and takes over reconciliation.
The two usually run on the same SQL instance during the move, which is why V8
databases are named `RapidReconciler_<env>_V8`. The import does not depend
on that: its source and target are separate connections. The `_V8` suffix keeps them
distinct from the customer's V7 `RapidReconciler_Prod` and still matches
VALC's `RapidReconciler_` discovery prefix, so no VALC change is needed for
discovery. See `project_v8_db_naming_convention`.

## V7 and V8 on one server (requirement, owner 2026-12-09)

The V7 and V8 agents run on the customer's application server at the same
time, from the moment the V8 installer runs until the customer retires V7.
The customer decides when that is, and nothing in the upgrade decides it for
them.

- **The upgrade never stops, changes or removes V7.** Onboarding steps 1 to
  9 install the V8 agent beside V7's (its own folder, Windows service,
  installer and Java runtime). V7's agent, its Services and its nightly
  refresh keep running against the V7 database throughout.
- **The copy reads a live V7.** Each copy re-reads V7's connection when it
  starts (item 3 of *How it runs in VALC*), and the V7 refresh precheck holds
  the copy while V7's own refresh runs or is due, so the two never load at
  once.
- **After the handoff V7 stays.** The V8 database is the customer's working
  system once the first B to C has run and the schedule is on, but V7's
  agent and database are left exactly as they were until the customer
  retires them with V7's own uninstaller.
- **What keeps the two apart is already built.** V8's Services ports are
  checked free before each start and moved by VALC if V7 holds one
  (VLC-112); VALC refuses to touch a SQL Agent job it did not create, so V7's
  `RapidReconciler_Prod` job is safe (VLC-179); the V8 database is named
  `_V8`, so it never shares a name with V7's.
- **The server carries both.** Memory, CPU and disk for two agents and two
  sets of Services until V7 goes. The customer's firewall keeps V7's
  outbound rule and adds V8's JMS port (`GSIRRSales/rr-installation-prep.html`).

Measured on the GSI dev server: both agents ran together from 2026-11-11 to
2026-12-08, V7 serving `rrv7-al` on port 36335 and V8 four databases, and
the practice upgrade read `rrv7-al` while V7 served it (*Measured* item 4:
copy execution 20834 ran 17:12 to 17:42 and the first B to C from 21:10 on
2026-12-07, server time, and V7's heartbeats in both windows report its
Services up on 36335). The full side-by-side table (folders, services, ports,
jobs, SSIS, what retiring V7 removes) is in the Agent Documentation, section
5b (`GSIRRTech/v359-vs-new-agent.html#section-5b`).

## Governing constraint

A customer has already reported and reconciled against V7's perpetual
inventory numbers. The migration must not change those numbers.

RapidReconciler computes each item's perpetual position by rolling the
cardex forward from a beginning balance. Re-running that calculation in V8,
after the reconcile-window cutoff redesign, the conversion-factor fixes, and
other changes since V7, would produce different beginning balances than V7
showed. That is a restatement, and customers will not accept it.

So the rule is: preserve the reported numbers, do not recompute them. The
migration carries the computed values forward as data and V8 continues from
there.

## What the upgrade copies (ruled 2026-11-28, built 2026-12-05)

Measured against V7 Rev.178 with `Tools/v7upgrade/v7v8-table-analysis.sql`, on
Demo1 and Demo2 (2026-11-28) and on a fresh beta.146 install (2026-12-05): V7
has 118 base tables, V8 133. **100 are shared**, 95 of them column for column;
18 are V7-only.

| Table | What happens |
|---|---|
| 94 shared tables that match | Copied straight, column for column |
| `RCardexLedgerCompare2WorkNote`, `TransitWorkNote` | Copied with `RTRIM` on the columns V7 holds as `nchar` and V8 as `nvarchar` (`LastModifiedBy`, `Note`). V8's new `AssignedTo` and `AssignedDate` (UI-218) take their defaults: `''`, unassigned, and `1901-01-01` |
| `RCardexLedgerCompare`, `RCardexLedgerCompare2` | Not copied: emptied, and rebuilt by V8's first B to C (`usp6_007_merge_cx_gl`, `usp8_txv_build`) |
| `RFrozenCostIntegrity` | Not copied: emptied, rebuilt by `usp6_006_inventory` every run |
| `RSystemVariables` | **Merged** (found at build time, 2026-12-05): V7's six operator settings (`useflex`, `usegldate`, the four flex table and column names) overwrite V8's. V8's own `DatabaseVersion` and `refreshjobname` stay: the refresh job's ownership guard reads the second. V7's license key, version and job name are not copied |
| The 18 V7-only tables | Not copied |

Identity values are kept on the six copied tables with an identity column in
V8 (`RCardexDeletions`, `RFlexItemBUValues`, `RFlexItemSubValues`, `RItemRoll`,
`RItems`, `UserTabNames`).

The copy is one SSIS package, `RapidReconciler_V7Upgrade.dtsx` in the
RapidReconciler-SSIS project, generated by `setup/build-v7upgrade-package.py`
from the two databases' columns. The generator **refuses to write the package**
if the shared tables or any of their columns differ from the ruling above, so
a V8 schema change to a copied table is decided before the package changes.
The analysis query says what the difference is.

- **Two connections**: `V7Source` and `RRLocal`. `RRLocal` is the load
  package's name, so VALC binds both packages' RR side to the same catalog
  variables. The two databases may be on different servers.
- **Two phases, one run** (owner 2026-12-07, approving the wizard: one run
  instead of two). The Bootstrap phase always runs: it copies the company
  tables (`RCompanies`, `RCompaniesLic`, `F0006`, `F0008`, `F0010`, `F41001`,
  `UserTabNames`) and merges the settings. The Load phase follows it unless
  `BootstrapOnly` (the load package's own parameter) is True, and copies the
  other 89. VALC runs the package with `BootstrapOnly` False, so one run copies
  all 96. Each table is emptied first, so a run can be repeated.
- **Table by table** (owner 2026-12-07: "The description says select tables but
  there is no row selector. Add the selector defaulted to all checked. What
  happens if a table load fails?"). Each table's empty-and-copy chain sits in its
  own `Table <t>` container, disabled by the `Tables` package parameter unless
  that is empty (every table) or names it (`|t1|t2|`, lower case). The settings
  merge and the emptying of the rebuilt tables are outside the containers and
  always run. A failed task stops the run there: that table is left empty or
  part-copied and the tables not reached keep what they held, so the operator
  re-runs only the tables the last run did not finish. VALC builds the value
  (`V7UpgradePlanService.copySelection`): any table it was not offered is
  refused, a table V7 holds no rows of is always copied (emptied), and all
  ticked sends nothing. Measured with dtexec on `rrv7-al`: `Tables =
  |F0010|f4096|` copied 11 and 3 rows and left two other tables empty.
- **Guards first**: the source must say `databaseversion = V7 Rev.178` and the
  target `DatabaseVersion LIKE '8.%'`, so the copy never runs at another V7
  revision, nor into the V7 database it reads.
- **Fast load**: each table's nonclustered indexes are disabled before it is
  copied and rebuilt after, with their own compression, as the load package
  does for F4111 (`setup/f4111-bulk-index-toggle.sql`). Unique indexes stay on.
- **NULLs stay NULLs**: every table loads with `KeepNulls` on, so a V7 NULL is
  never swapped for a V8 default. The exception is the one table with columns
  only V8 has: the load leaves those columns out and needs `KeepNulls` off for
  them to take their defaults. The first full run failed there on 2026-12-05,
  because with `KeepNulls` on, `AssignedTo` got NULL. The generator now reads
  V8-only and V7-only columns as well. It refuses a V8-only column the ruling
  doesn't name, a V7 column V8 dropped, and a copied column that could carry a
  NULL into a default on such a table.

## What moves and what does not (2026-07-11, superseded by the section above)

Copied verbatim from V7, holding the reported numbers and their supporting
detail:

- RItems
- RTransactions
- RPerpetualInv
- RInvAsOf
- F4111 (the cardex detail behind the inventory numbers, kept so the figures
  stay defensible under audit)

Copied verbatim from V7, holding operator-set configuration that cannot be
regenerated from JDE:

- RCompanies (reconcile start date in `PeriodCutoff`, the fiscal calendar
  fields, `Threshold` for materiality, `AAIDocType`)
- RCompaniesLic (the licensed-company set)

Not copied, re-pulled from JDE:

- F0902 (GL balances). JDE reloads it nightly and it is authoritative there,
  so V8 pulls it fresh rather than carrying it.

### Schema compatibility (verified)

All seven copied tables are schema-identical between the V7 base (object
rev 178) and current V8. 110 columns were compared across the seven tables
with zero differences in name, type, length, precision, scale, or
nullability. Every V7 customer database is kept current at rev 178, so this
result holds for all customers, not just one sample. The copy is a straight
column-for-column move with no per-table or per-customer transform.

The tradeoff to keep in view: these seven tables are now migration
load-bearing. V8 keeps wide latitude to change its schema elsewhere, but any
change to one of these seven has to be matched by a transform in the
migration copy, or the straight-copy assumption breaks with no error.
(2026-12-05: the guard is the copy generator itself, which refuses a schema
the ruling does not cover, with `Tools/v7upgrade/v7v8-table-analysis.sql` to
say what changed. It now covers all 96 copied tables, not seven.)

## Why the numbers survive V8's own processing

V8's perpetual model is baseline-anchored, so preservation follows from how
the tables already work:

- RInvAsOf carries a `bl` flag. `bl=1` rows are the beginning-balance anchor
  per item. `bl=0` rows are the period positions computed from it.
- RPerpetualInv stores the baseline directly in `baselineqoh`,
  `baselineaoh`, `baselineqic`, `baselineaic`, and `baselinevar`.
- `usp6_roll_item_from_baseline` computes each period as the baseline plus
  cumulative activity. A straight re-roll preserves the baseline and only
  recomputes forward. It changes `bl=1` only when explicitly told to, through
  the zero-beginning-balance or remove-variance options.
- `usp6_maint_clearcardex_from_date` clears cardex and transaction rows only
  from a given date forward, leaving earlier history in place.

Once V7's tables are imported, the `bl=1` baseline is the customer's reported
beginning balance, and V8 rolls forward from it. Recompute only ever touches
the forward roll. This is the same anchor the cardex sync page's "Adjust
Beginning Balance" writes.

## Operational guard

Two operations overwrite the carried baseline: a full database reset
(`reset_RapidReconciler_database 'F'`) and a re-roll that explicitly zeroes
the beginning balance. Both recompute `bl=1` from scratch. The migration
contract is that a migrated database only ever sees windowed, from-baseline
operations, and never a full reset. A partial reset (`'P'`) preserves
RCompanies and the baseline, so it is safe.

## Ongoing model after cutover

V8 holds the carried perpetual as its frozen base. New activity arrives
through F4111, and V8 rolls the perpetual forward from the baseline. It
reconciles that perpetual position against the nightly-fresh F0902. This is
RapidReconciler's normal job, perpetual against GL, now running on carried
numbers plus new activity.

V7 does not stop at cutover. Its agent, Services, refresh job and database
keep running on the same server until the customer retires V7 (see *V7 and
V8 on one server*). Nothing in V8 or VALC stops or changes V7's agent, job or
database; the upgrade only reads the V7 database.

## How it runs in VALC (built 2026-12-05)

An upgrade is an onboarding. The **Install** switch on the Onboarding page
(*New to RapidReconciler* or *Upgrade from V7*, per browser tab) picks the
rail's steps 10 onward: New has Bootstrap and Load, seventeen steps in all;
Upgrade has four steps in their place, nineteen in all.

1. Steps 1 to 9 as for a new customer: the client, topology, the agent, a
   fresh `RapidReconciler_Prod_V8` (on Dev, the practice client's
   `RapidReconciler_Practice`), the SSIS package and its environment.
2. On an upgrade, steps 10 to 13 work in Manage database's **Upgrade from V7**
   band, one part per step, on the page (owner 2026-12-07, after a modal
   wizard was built: "Instead of displaying a modal, can the steps be added to
   the main rail when upgrade is selected?", then "Yes, build it"). Bootstrap
   and Licensing and Load Staging Data hide, and with them the load horizon,
   the SSIS check and the staging tables, none of which a copy uses. While the
   walkthrough is on one of the four steps the band shows that step's part
   alone (`main[data-walk-at]`); the rail's step lists carry both flavors'
   own steps (`data-walk-flavor-only`), and the page and the coach count only
   the flavor's (`walkSteps`, the coach's `steps`). A switch mid-walk keeps a
   step both flavors have and otherwise moves to the new flavor's first own
   step.
   1. **Choose the V7 database.** A V7 SQL Server (the servers the mirror's
      live instances sit on), V7's own login for it, and a drop-down of the
      server's databases, read live from `master` with that login, from the
      V8 database's SQL Server (`V7UpgradePlanService.listDatabases`). It
      holds only the databases whose `SQLSourceControl Database Revision`
      extended property is `178` (owner 2026-12-07: "Use the extended
      property of 178 to limit the list. There will be no more releases of
      V7"); measured on RAPIDREC-SQL-TE, 3 of 16 user databases carry it, and
      a user with no role in the database can read it. Each shows its
      `databaseversion` and company count; one whose `databaseversion` is not
      `V7 Rev.178` is listed greyed with the reason. A read refused only
      because the broker that runs the V8 database's SQL is away
      (`BrokerCommandService.brokerAway`, the listing's `retry`) is read again
      every 10 seconds, 12 times at most: on the first live open the list was
      read 5 seconds before the broker reconnected after a VALC restart. The
      destination is the database installed at step 7, with the rows it holds
      now: on the practice database 7,645 before the copy, 7,577 of them a JD
      Edwards Bootstrap's (`F0006` 7,371, `F0010` 106, `F0008` 51, `F41001` 26,
      `RCompanies` 20, `RCompaniesLic` 3), 66 the install's seeds and 2 activity
      logs. *Use this database* (`POST /valc/deployment/v7-upgrade`) picks it:
      it writes `client_database_upgrades` (V142), the server, the database
      name, and the V7 instance whose sign-in the copy uses (the database's own
      if V7's records name it, else the server's). It deletes the database's
      `client_licensed_companies` and runs the licensing sync, because VALC's
      list is what the broker writes into `RCompaniesLic`: the companies ticked
      after a JD Edwards Bootstrap would replace V7's. It also deletes the
      database's Bootstrap and Load step markers, which that Bootstrap leaves.
   2. **Select tables and copy.** The tables V7 holds rows in, each ticked
      (`V7UpgradePlanService.plan`); a table V7 holds no rows of is not
      listed and is copied (emptied) anyway. *Start copy*
      (`POST /valc/deployment/v7-upgrade/start`, `tables` null when all are
      ticked) starts one run, companies then data. Each table's status comes
      from the catalog's `event_messages` for its `Copy <table>` task
      (`SsisDeployService.copyTaskStates`) with its V8 row count, every 5
      seconds; a table outside the run reads *Not in this run*. Stop winds it
      down. After a failure, *Tick only the tables not copied* ticks the ones
      the run did not finish.
      **Prechecks** (owner 2026-12-07, "Yes, build them";
      `V7UpgradePrecheckService`, enforced in `SsisDeployService.startRun` so
      a direct full load is held to them too, shown from
      `GET /valc/deployment/v7-upgrade/precheck`): *disk space* blocks when
      the ticked tables' V7 size, less what the same tables use in V8, times
      1.25, exceeds the data files' free space plus what they can grow into
      on their disks; *V7's refresh* blocks when a SQL Agent job with a step
      in the V7 database is running or due inside the estimate x 1.5 + 30
      min; *FULL recovery* warns. A figure that cannot be read warns instead
      (VALC's login without `VIEW SERVER STATE`; V7's sign-in without
      `db_datareader` in `msdb`, measured with a throwaway login:
      `SQLAgentReaderRole` alone is denied `sysschedules`). V7's size is its
      tables' data alone (heap or clustered index): its own indexes are not
      V8's, and the first practice copy (execution 20834, every table,
      succeeded in 29.6 min, 96 of 96 tables' row counts equal, 37,606,703
      rows) wrote 12,662 MB for 11,698 MB of V7 data, where V7's tables use
      45,162 MB with their indexes. The estimate is that copy's rate, 390 MB
      of V7 data a minute. Memory and tempdb are not checked: the SSIS
      process held 371 MB (peak 410) and tempdb grew 512 MB.
   3. **License the companies.** Pre-ticked with V7's licensed ones once per
      copy run, when none are ticked.
   4. **Check the copy** (item 6 below).

   On an upgrade the server keeps the Bootstrap marker to "the latest copy
   since the pick succeeded" and the Load marker to "and that copy's check
   passed" (`DeploymentController.ssisLastExecution`). The rail counts them
   only once a source is picked (`v7UpgradePicked`), never a licensed count or
   a marker a JD Edwards Bootstrap left before the pick: step 10 is done on the
   pick, 11 on the copy, 12 on the copy and a licensed company, 13 on the
   check, and none of 11 to 13 while a copy runs.

3. Each copy, just before it starts, re-reads V7's own
   `client_services_instance` row through the mirror's read-only login
   (`V7MirrorReader.readUpgradeSource`) for the address and sign-in, refuses
   if V7 no longer has it or now places it on another server, and writes the
   address, the picked database, login and password to the database's SSIS
   environment (`V7Source*`, the password sensitive), bound to the copy package
   (`SsisConfigService.applyUpgradeSource`). VALC stores none of it. Build
   config's prune leaves those variables alone.
4. Group reloads and steady loads are refused until the handoff: they would
   add JDE rows to V7's copy.
5. **No reinstall after a JD Edwards Bootstrap** (owner 2026-12-07: "why does
   the practice database need to be reinstalled? It's still the V8 db
   schema."). Every table the Bootstrap fills is one the copy empties before
   loading V7's (`RCompanies`, `RCompaniesLic`, `F0006`, `F0008`, `F0010`,
   `F41001`, `UserTabNames`), `RSystemVariables` is merged, and `F40205` is
   the install's seed plus the JDE line-type mine either way. The one
   leftover was VALC's licensed list, which the pick now clears.
6. **The pause before B to C** (owner 2026-12-06: "the process needs to pause
   before we run B to C", then "Yes, build the gate"). *Check the copy*, step
   13 on an upgrade, counts every copied table on V7 (through the target's SQL Server, as the
   package connects) and on V8, from the partition row counts, and keeps the
   result against the copy's catalog execution (`client_database_upgrades`,
   V144). The partition counts equal exact `COUNT_BIG` on all 118 tables of
   `rrv7-al` and all 133 of a V8 copy (measured 2026-12-06), and answer inside
   the remote read's 120-second limit on any size of database. `RCompaniesLic`
   is left out of the comparison: VALC's licensed list replaces it, so its
   count is the operator's ticks.
7. The Schedule step (14 on an upgrade): the refresh job's first step loads JDE, so on an upgrade the button
   is *Run B to C now* and starts the job at its B to C step alone. It waits for
   a passed check of the latest copy; the schedule waits until that first B to C
   has succeeded (the job's history, after the copy ended). Both refusals are
   the server's (`SsisDeployService.upgradeBtoCRefusal`,
   `upgradeScheduleRefusal`), so no caller runs past them. The first B to C
   rebuilds the three reconciliation tables. After the handoff the database is an
   ordinary V8 one and its loads read JDE.

The run and its progress read both packages alike because both take
`BootstrapOnly`; the status read adds the package name, so a copy is timed
against copies and the load package's task-name check skips it.

## VALC orchestration (2026-07-11, superseded by the section above)

The Deployment Center install flow already does most of the mechanical work:
create the database, deploy the dacpac schema, provision rruser, deploy and
configure SSIS, register the database, and start the Services jar. A
migration is that flow with migration-specific steps added.

1. Pick the V7 source. The operator picks the V7 customer database from the
   V7 mirror, which carries its SQL Server, database name and login (see
   *Where the two connections come from*). VALC connects with that login,
   reads the database's version marker, and shows its companies, licensed
   set, and JDE configuration so the operator confirms it.
2. Provision the V8 database (`RapidReconciler_Prod_V8`) through the existing
   install flow. V8 is installed before anything is copied.
3. Import the seven tables from V7 to V8 by SSIS: the five preserve tables
   and the two configuration tables, straight copy, one package with a source
   and a target connection. This is the step that carries the reported
   numbers. (Until 2026-11-21 this plan copied the configuration tables
   with a cross-database T-SQL copy, which only works when both databases
   share an instance. One package with two connections covers both cases.)
4. Parity report. Because the opening position was copied and not recomputed,
   it matches V7 by construction. The report confirms the copy was faithful
   rather than confirming that two recomputations happened to agree.
5. Cutover. Register and start the V8 Services jar, activate it, flip the
   client's ui_version from v7 to v8 to open the V8 areas, and leave V7
   read-only as a fallback until parity is accepted, then retire it.
   (2026-12-09: V7 is not made read-only; it keeps running unchanged beside
   V8 until the customer retires it. See *V7 and V8 on one server*.)

Run it like the load board (`project_load_board_authoritative_state`): one
server-computed state per step, idempotent, resumable, recorded on the
activity spine. A migration is long-running and must not half-complete.

## Where the two connections come from (2026-11-21)

The import needs a source and a target SQL connection. VALC already holds
both, in two Postgres databases:

| Side | Control plane | Where |
|---|---|---|
| Source (V7) | V7's `rrvalc` | `client_services_instance`: database address, port, name, SQL login and password, one row per V7 customer database. The V7 mirror (VLC-90, `service/v7mirror/`) already reads these columns and keeps them in `v7_instances` |
| Target (V8) | VALC 2.0's own database | `client_databases`: the V8 database the install flow just created |

So the flow needs no new place to type a connection. It needs VALC to reach
V7's `rrvalc`, which it cannot today: the mirror runs off a `pg_dump`
snapshot that a person takes on the V7 host. The QAv8 build list now asks
for a read-only login on V7 QA's `rrvalc` (step 14, task 36), and the same
on V7 production before the first upgrade there (task 37). The login reads
only the tables the mirror reads, and `client_account` without its password
column. Its password is the optional vault secret
`<prefix>v7-mirror-password`, mapped to `valc.mirror.v7.password` by
`KeyVaultStartupSecrets`.

The mirror is manual (owner ruling 2026-09-20). For the upgrade that is
right: a person starts it and reads the result, and the flow re-reads the
source row at the moment it runs rather than trusting an old import.

## Registration is a prerequisite

VALC 2.0 manages only what is in its registry. It has its own Postgres
store (clients, client_servers, client_databases), and every deploy,
Services-jar spawn, and licensing action keys off it. Existing V7
customers run on the legacy stack and are not in this registry, so each
one has to be registered before the migration wizard can act on it.
Registration is three layered rows: the client (the customer org), one or
more client_servers (a SQL host plus stored credentials), and the
client_databases row for the new RapidReconciler_<env>_V8. The wizard's
provision step creates and registers the V8 database; onboarding the
client and its server comes first.

Registration and data migration are separate concerns. Registration is
the control-plane setup that lets VALC drive the install and manage the
database afterward. The seven-table copy is a step inside that flow, not a
replacement for it.

Registering a customer does not expose them to V8 before they are ready.
The client card carries a ui_version switch (clients.ui_version, default
v7). While a client is v7 it stays out of the V8-only areas it does not
yet support; flipping it to v8 at cutover is what opens those surfaces. So
a customer can be registered and worked up well ahead of being fully on
V8, and the switch, not the registration, controls what they see.

### Minimum data to register

The V7 Postgres does not carry V8's topology (V8 adds licensing, SSO, a
JDE-source override, per-company password policy, and more), so
registration is not a straight import. The required inputs are small,
though. Only these columns are NOT NULL with no default:

- clients: name, license_start_date, license_end_date
- client_servers: client_id, label, host
- client_databases: client_id, display_name, db_address, db_username,
  db_password_encrypted, db_name (uuid is generated by the application)

Everything else has a default: port 1433, max memory 2048, server_role
SQL_SERVER, the feature tabs, AI level off, SSO off, ui_version v7, and so
on. So the human-supplied floor is a client name, the two license dates, a
server label and host, and the database's host, SQL login, password, and
name.

The legacy V7 data covers effectively all of the required fields. The RR
database supplies the customer name, host, SQL credentials, and database
name, and its rsystemvariables carries the license end date
(expirationdate) and license key directly. The license start date lives at
the V7 client-config level (the V7 client card tracks it, e.g. 11-17-2015
for RR Test Server), so both license dates come from V7 rather than being
invented at onboarding. Registration can therefore be sourced from V7 with
little or no manual entry at the minimum level. The V8-only enhancements
(SSO, JDE-source override, service_port, per-company password policy) are
the parts set fresh in the Deployment Center after registration.

## Measured (VLC-336)

The go-ahead was for three risks, each measured on a practice copy of
`rrv7-al` with `Tools/v7upgrade/v7v8-upgrade-parity.sql` after the copy and
V8's first B to C. Results land here.

**The copy itself (2026-12-05, `rrv7-al` into a fresh V8 database, by
`dtexec` with the committed package).** The load phase ran in 26.5 minutes with
no errors, and the bootstrap phase had run before it.

- All 96 copied tables hold V7's row count exactly: 37,606,712 rows.
- The only shared tables that differ are the four the ruling leaves out: the
  three V8 rebuilds (empty) and `RSystemVariables` (9 rows, merged).
- Identity values match V7's on every identity table that has rows.
- No index is left disabled (control: 434 enabled indexes read). All 256
  indexes carry the same compression as Demo2's, 32 of them PAGE.
- No work note keeps trailing spaces (control: all 1,130 of V7's do).

The first run, before the `KeepNulls` fix, failed on
`RCardexLedgerCompare2WorkNote` and nothing else.

**How the three risks were measured.** `rrv7-al`'s cutoff sits after its last
B to C, and 2.4 million `RTransactions` rows lie before it. V7's
`usp6_001_run_b_to_c` has the same purge gate as V8's, so V8's first B to C
purges what V7's own next run would. Comparing that with V7 as it stands
mixes stale test data with real differences. So the control is V7's own B to
C, run on a restored copy of `rrv7-al`, and every result below compares V7
after its B to C with V8 after its first one, from the same data. V8's B to C
ran with no `v8_company_cutoff_pin` row, from `RCompanies.PeriodCutoff` alone.

1. **Does `bl=1` survive V8's first B to C? Yes.**
   - V7 and V8 each hold 246,045 `bl=1` rows at the cutoff period: none
     missing, none extra, none with a different quantity or amount.
   - Against V7 before its purge, 79,617 `bl=1` rows go. They belong to items
     the purge deletes: no activity after the cutoff, 78,914 at zero, and
     703 under half a cent each ($1.71 in all). V7's own purge deletes the
     same items.
   - 53 items' `RPerpetualInv.BaselineVar` differ, by at most one cent ($0.53
     in all). No other baseline column differs.
2. **Do RNV and In Transit tie out with V7? RNV does. In Transit does not.**
   - **Inventory** (`RAccountSummary`). Every period before the current one
     ties. In the current period, GL, cardex, on-hand and journal entries tie.
     ~~`TransactionVariance` differs on 13 rows (61,295.56 absolute), and
     out-of-balance on the 10 rows it moves. This comes from V8's
     transaction-variance matching on the rebuilt compare table, not from the
     copy.~~ **Corrected 2026-12-08 on the real practice upgrade (below):**
     `TransactionVariance` is V7's negated on every row of every period,
     because V8 states it as GL minus cardex (`usp6_009_account_summary`, "was
     CX - GL"). The current period's out-of-balance gap is `BalCXVar` alone.
   - **RNV ties, and both sides are empty.** `RNV_Validation` has 0 rows in
     V7 and in V8, and both have the same 6 open receipts (239.51). Both
     procedures empty it the same way: `usp6_009b_rnv` drops an RNV account
     whose F0901 description matches `'%a/p%'`. This database's only RNV
     account is described as received-not-invoiced A/P. That is a product
     risk in V7 and V8 alike. It is outside the upgrade.
   - **In Transit does not tie.** V8 summarises 2 accounts where V7 has 4.
     On the two they share, GL and each period's activity match. V8's
     out-of-balance sits a constant ~297K and ~52K away from V7's, every
     period. There are two causes, and neither is the copy:
     - *The two missing accounts.* Their business units match `'%77777'`,
       which V7's `v6_transit_accounts` filters out too. V7 keeps them only
       because its set-up never removes an account. V8's set-up removes an
       account that stops qualifying (DAC-88). V7's rows for them showed
       out-of-balance equal to GL, so this is noise V8 drops.
     - *The opening balance.* V8's first period holds 517 detail rows V7's
       does not (+303,977.38 and +51,785.16). Almost all of them belong to
       273 orders shipped in the 60 days before the cutoff: 15 transfer
       orders on the first account (+298,167.05) and 258 on the second
       (+53,513.89). V7 has no detail rows for any of these orders. Every one
       is marked excluded in `Transit_Excluded_Orders`, yet the first period
       nets no exclusion. So the excluded orders land in the opening balance
       and never leave it.
       This needs a ruling before go-live: either V8's transit rebuild should
       net those exclusions, or V7 was wrong to leave the orders out.
3. **How many copied work notes match no rebuilt key? 20 of 930, the same 20
   V7 orphans.** The purge removes the 200 notes dated before the cutoff, as
   V7's does. 910 match V8's rebuilt `RCardexLedgerCompare2` key (company,
   inventory account, order and document, period, batch). The other 20 match
   no document in either database. V7 after its own B to C orphans exactly
   those 20, so the upgrade adds none. By kind: 12 transfers (TR/ST), 4 OW,
   2 RI and one each OV and PV.
4. **The practice upgrade itself (2026-12-08), against the same control.**
   `RapidReconciler_Practice` went through the product path: step 11's copy
   (execution 20834), steps 12 and 13, then *Run B to C now* (job step 2 only,
   33 min 51 s, succeeded). Compared with `rrv7-al-btoc`:
   - **Work notes:** 1,130 copied, the purge removed the 200 dated on or before
     2015-08-29 (`PeriodCutoff` 2015-08-30), 930 left. 910 attach to an open
     `RCardexLedgerCompare2` row, 4 to a cleared one (2 RI Intercompany, OV,
     PV), 16 to no row (12 TR, 4 OW, all marked worked). The same 20 as item 3.
   - **`RCardexLedgerCompare2`:** 10,024 open rows on each side (329,058.65 in
     V7, 329,060.51 in V8); 425 cleared in V7, 410 in V8. Open variance per
     period ties to the cent in 10 of 12 periods (2015-11-28 +0.08, 2016-01-30
     +1.78); row counts differ in 3 (+4, −1, −3).
   - **Inventory:** 247 `RAccountSummary` rows each side, the same keys. GL,
     cardex, on-hand, account variance and journal entries tie on every row.
     `TransactionVariance` is V7's negated on all 247 (V8's sign convention).
     Out-of-balance ties in every period but the current one, where it is
     138,595.59 in V7 and 97,122.60 in V8. The whole gap is `BalCXVar`, the
     item roll integrity total (50,661.54 against 9,188.55), and it is a V8
     defect, not the copy (dug in the same day; an earlier reading here, that
     V8 shows variance V7 hides, was wrong):
     - 928 `RPerpetualInv` rows are flagged in V8 and cleared in V7, all
       Standard cost (07) level 2, on 414 items. Every item nets to under $1
       (−16.84 in all, $998,892.76 gross). V7's `usp6_006b_cardex_variance`
       nets them across locations and accounts. V8's build 178 (DB #39) keeps
       them by design: it never nets across accounts and nets 07 no higher
       than location and lot.
     - `v6ui_itemrollintegritydialog`, the source of `BalCXVar` since build
       177, keeps a row only when `RTransactions` holds an aged row for it.
       V7 uses an `INNER JOIN` to a transaction summary and V8 a `CROSS APPLY`
       with `HAVING COUNT(*) > 0`: the same rule. 610 of the 928 have
       transactions, −41,472.99, which equals the `BalCXVar` difference on
       every one of the 10 accounts to the cent. 318 have none, +41,456.15,
       and are dropped. They are dormant rows: zero quantity and amount today,
       a non-zero baseline, inserted 2013 to 2015, while `RTransactions` keeps
       one year on both sides (3,557,561 rows). 153 of them (+41,457.20) are
       the other half of an item the view keeps: one location carries the
       debit on one account and a dormant location the matching credit on
       another.
     - So V8 counted one half of offsetting pairs. Every V8 database has
       DB #39, so this misstated `BalCXVar`, the cardex modal and the Account
       Roll Forward workbook wherever an offsetting half is dormant.
     - **Fixed (owner: "Yes, fix it here"; DB repo,
       `tests/vlc336-itemroll-no-transactions.sql`).** The view keeps a
       flagged row with no transactions (`OUTER APPLY`, `TxCount` 0, no last
       activity, Comment "No transactions on file") and still drops an item
       whose only transactions are from the last day, V7's timing rule. On the
       practice database: 1,598 view rows (was 1,111), current-period
       out-of-balance 153,538.18 (was 97,122.60), V7 138,595.59. Earlier
       periods are unchanged and still tie V7 exactly.
     - **V8 is now 14,942.59 above V7, and that is V7 hiding variance.** 169
       rows that V7 itself flags have no transactions either, so V7's own view
       drops them: +14,959.43, less the 16.84 threshold residue V7 nets away.
       125 of them are zero today; 103 sit on one account. Ruled 2026-12-08
       (owner: "Keep counting them"): V8 counts every flagged row, so after an
       upgrade its current-period out-of-balance can exceed V7's by exactly
       the variance V7's view hid.
   - **In Transit:** 2 accounts in V8, 4 in V7 (the `%77777` units, item 2).
     On the two shared, GL ties every period, and out-of-balance now differs in
     one period each (−4,167.32 and −150.00): the constant ~297K and ~52K offset
     of item 2 is gone after DB #208.
   - **RNV:** `RNV_Validation` empty on both sides, as in item 2.

## Open items

- Whether there is a separate AAIDocType table beyond the
  `RCompanies.AAIDocType` column, and if so whether it needs carrying.
- Whether the reconcile cutoff lives only in `RCompanies.PeriodCutoff`, or in
  a separate `v8_company_cutoff_pin` table that also has to be carried.
- Confirm the routine B to C path never re-establishes `bl=1` on a normal
  run. The baseline is preserved in the roll-from-baseline path; this checks
  that nothing in the standard nightly cycle resets it.
- Confirm RCompaniesLic is preserved on a partial reset. RCompanies is; its
  one-column sibling needs the same treatment, or the never-full-reset guard
  has a hole.
- V7 revision range. All customers are at rev 178 today, which is what makes
  the straight copy universal. If that stops being true, the copy needs
  per-revision handling.
- ~~Testing is deferred.~~ Tested on `rrv7-al`, a V7 test database on the dev
  box (owner ruling 2026-11-28); see *Measured*.
- `v8_company_cutoff_pin` is a V8-only table, so the copy does not carry it;
  the cutoff arrives in `RCompanies.PeriodCutoff`. ~~Whether V8 needs a pin row
  for a copied company is part of risk 1.~~ It does not: V8's first B to C ran
  from `PeriodCutoff` alone and kept every `bl=1` row (see *Measured*).
- The In Transit opening balance (risk 2, *Measured*) needs a ruling before a
  customer upgrade.
- Onboarding approach depends on customer count. A handful can be
  registered by hand through the Deployment Center during each migration.
  A large set is worth a bulk-onboard that seeds clients / client_servers /
  db_name and the license window from the legacy client config, leaving
  only the V8-only fields to fill in per customer.
- The bulk-onboard depends on access to the production legacy
  control-plane Postgres (the rrvalc database that backs the current client
  cards). It is co-located on the production VALC server and is not
  reachable from the V8 dev network (different subnet), so the extract has
  to run on that server or, more simply, arrive as a pg_dump of rrvalc
  restored onto a reachable host. This is an infra-access task for whoever
  administers the production box.
