# Multiple Costs Analysis Guide

## RapidReconciler — Multiple Costs (more than one F4105 inventory cost method)

The view is `dbo.v_integrity6_duplicate_costs`. The product calls the check **Multiple
Costs** (owner ruling 2026-12-01). The view keeps its old name only because V7's Services
read it by that name. Never call the condition "duplicate costs" anywhere a person reads
it: the rows are not duplicates by the F4105 key, and the word sends IT looking for a key
violation that is not there.

---

## Section 1: What the check finds

F4105 (Item Cost File) is keyed on item, branch, location, lot **and cost method**
(`COLEDG`). An item can carry a cost under many methods at once (02 weighted average,
07 standard, 08 purchasing, and so on). Exactly one of them is the **Sales/Inventory cost
method**, the one that values inventory and drives journal entries. JDE marks it with
`COCSIN = 'I'`, set on Cost Revisions (P4105).

A Multiple Costs row is an item, branch, location and lot where **more than one** cost
method carries `COCSIN = 'I'`. Each row in the report is a different cost method, with its
unit cost, so the analyst sees which methods are competing and what each would value the
item at.

## Section 2: What RapidReconciler does with it, and why the item reads zero

Measured 2026-12-01 (code read, plus a rolled-back experiment on the Scratch database):

1. **The extract keeps every inventory-cost row.** The SSIS package truncates RR's F4105
   and reloads it on every run with `Select COITM, COMCU, COLOCN, COLOTN, COLEDG, COUNCS,
   COCSIN From <owner>.F4105 Where COCSIN = 'I'`. Two methods flagged `I` in JDE arrive as
   two rows in RR.
2. **The B&rarr;C re-flags the group.** `usp6_002_set_up`, process `flag duplicate costs`,
   sets `COCSIN = 'D'` on every row of any item, branch, location and lot with more than one
   `I` row. The view reports those `D` rows.
3. **The perpetual then finds no cost.** `v6_006_perpetual` reads the unit cost from the
   one F4105 row with `COCSIN = 'I'`. With both rows now `D` there is none, so the unit cost
   is 0 and the on-hand amount is 0. In the experiment one item went from a unit cost of
   800.00 to 0.00, and the run still succeeded.
4. **Without step 2 the run would fail.** Two `I` rows give `v6_006_perpetual` two rows for
   one item (measured), and `usp6_006_inventory` merges that view into `RPerpetualInv`
   keyed on the item, which SQL Server refuses (Msg 8672, *the MERGE statement attempted
   to UPDATE or DELETE the same row more than once*). Step 2 exists to stop that failure.
   The cost of stopping it is the zero valuation.

So the visible symptom is not a failed job. It is an item whose quantity ties and whose
amount does not: the on-hand is valued at zero in RR while JDE itself ties.

## Section 3: The fix

The fix is in JD Edwards, and it is IT's or the cost administrator's to make:

- Open Cost Revisions (P4105) for each flagged item, branch, location and lot.
- Keep the Sales/Inventory flag on the **one** method the company values inventory at
  (07 for standard cost, 02 for weighted average, and so on) and clear it from the others.
- The next data refresh reloads F4105 and revalues the item. Nothing in RR needs changing.

What the fix is **not**:

- **Not a journal entry.** Nothing in the GL is wrong.
- **Not Adjust Beginning Balance.** JDE ties and RR does not, which is the signature the
  cardex remedy fork normally reads as an RR load artifact. This is the exception: syncing
  RR's opening would hide a cost problem that is still live in JDE. The AI grounding
  (`_catalog/analyst/cardex.md`) carries this override.

Proving query for IT, run against JDE, listing every group that needs one flag removed:

```sql
SELECT COITM, COMCU, COLOCN, COLOTN, COUNT(*) AS InventoryMethods
FROM   <owner>.F4105
WHERE  COCSIN = 'I'
GROUP  BY COITM, COMCU, COLOCN, COLOTN
HAVING COUNT(*) > 1;
```

The same list from RR, after a B&rarr;C: `SELECT * FROM dbo.v_integrity6_duplicate_costs`.

## Section 4: Where the product shows it

- **Analyst view, Data Health.** The Multiple Costs check sits beside UOM Conversion,
  Frozen Cost and GL Class Integrity (`home.html`, `INTG_REPORTS.multicost`). It is amber
  with a View button when the scoped company has rows, and green when clean. The View modal
  and its Excel export show company, branch, item, location, lot, cost method and unit cost.
- **A Home message from VALC** (`MultipleCostsAlertService`). After each finished B&rarr;C,
  VALC reads the view. When it has rows, it posts a warning message on V8 Home to the
  database's users who hold the Analyst, Administrator or Power User role, listing the rows.
  A later run with the same rows posts nothing new; a run with a different set replaces the
  message; a clean run expires it.
- **When the view is empty but the run failed on the perpetual merge.** If the scheduled
  B&rarr;C failed with Msg 8672 and the view has no rows, the message recommends truncating
  RR's F4105 and then running the full data refresh, which reloads F4105 before it
  reconciles (owner ruling 2026-12-01). Run the full refresh, never a B&rarr;C on its own,
  after the truncate: a B&rarr;C against an empty F4105 values every item at zero.

## Section 5: Related

- `frozen-cost-integrity-analysis.md` &mdash; the other F4105 cost report (frozen standard
  versus F30026 components), and the proof that the F4105 extract drops nothing.
- `cardex-variance-analysis.md` &mdash; the cardex variance this condition shows up as.
- `RRUniversity/inventory-costing.html` &mdash; cost methods and the Sales/Inventory method,
  for the analyst who needs the JDE background.
