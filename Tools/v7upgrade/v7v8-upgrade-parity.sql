-- VLC-336: does a V8 database upgraded from V7 report what V7 reports? Run after the copy and after V8's B to C.
--   sqlcmd -S <server> -E -I -W -s "|" -v V7DB=<v7 database> V8DB=<v8 database> -i Tools\v7upgrade\v7v8-upgrade-parity.sql
-- Both databases on one server (copy the V7 one beside the V8 one first if they are not).
--
-- A binary tie-out per module: every row of V7's module summary is matched to V8's on its key, and a row either
-- agrees or it does not. No percentages. Amounts agree within half a cent and quantities within 0.00005, because
-- V7 stores several of these as float and V8 recomputes them; anything past that is a difference and is listed.
--
--   1. The beginning-balance anchor: RInvasOf bl=1 rows and RPerpetualInv's baseline columns (risk 1).
--   2. Inventory: RAccountSummary, per company, account and period.
--   3. In Transit: Transit_Summary, per company, account and period.
--   4. RNV: RNV_Validation per company, account and period, and RNV_Open_Receipts_Summary per order (risk 2).
--   5. Work notes whose key matches no RCardexLedgerCompare2 row V8 rebuilt (risk 3).
--
-- Every count is split at the date B to C purges to (usp6_001_run_b_to_c: the earliest RCompanies.PeriodCutoff less
-- one day for Inventory, less 60 for In Transit and RNV). V7 runs the same purge. But a V7 database whose cutoff
-- moved after its last B to C (rrv7-al, 2026-12-05: cutoff 2015-08-30, last run 2021, 2.4M transactions before it)
-- still holds rows that V8's first B to C deletes. Those show as before_purge. The parity question is the rest.
SET NOCOUNT ON;
DECLARE @amt float = 0.005, @qty float = 0.00005;
DECLARE @cutoff date = (SELECT MIN(PeriodCutoff) FROM [$(V8DB)].dbo.RCompanies);
DECLARE @invdate date = DATEADD(day, -1, @cutoff), @transdate date = DATEADD(day, -60, @cutoff),
        @rnvdate date = DATEADD(day, -60, @cutoff);
SELECT @cutoff AS cutoff, @invdate AS inventory_purge_to, @transdate AS transit_purge_to, @rnvdate AS rnv_purge_to;

PRINT '== 1a. RInvasOf bl=1 (the beginning-balance anchor): V7 rows, V8 rows, missing, extra, differing';
SELECT CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @invdate THEN 'before_purge' ELSE 'from_cutoff' END AS span,
       SUM(CASE WHEN a.ItemID IS NOT NULL THEN 1 ELSE 0 END) AS v7_bl1,
       SUM(CASE WHEN b.ItemID IS NOT NULL THEN 1 ELSE 0 END) AS v8_bl1,
       SUM(CASE WHEN b.ItemID IS NULL THEN 1 ELSE 0 END) AS missing_in_v8,
       SUM(CASE WHEN a.ItemID IS NULL THEN 1 ELSE 0 END) AS extra_in_v8,
       SUM(CASE WHEN a.ItemID IS NOT NULL AND b.ItemID IS NOT NULL
                 AND (ABS(a.QuantityonHand - b.QuantityonHand) > @qty
                   OR ABS(CAST(a.AmountonHand AS float) - CAST(b.AmountonHand AS float)) > @amt) THEN 1 ELSE 0 END) AS differing
FROM (SELECT * FROM [$(V7DB)].dbo.RInvasOf WHERE BL = 1) a
FULL JOIN (SELECT * FROM [$(V8DB)].dbo.RInvasOf WHERE BL = 1) b ON b.ItemID = a.ItemID AND b.PeriodEnds = a.PeriodEnds
GROUP BY CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @invdate THEN 'before_purge' ELSE 'from_cutoff' END;
PRINT '== 1a. bl=1 rows per period end, each side (where the anchor sits)';
SELECT ISNULL(a.PeriodEnds, b.PeriodEnds) AS period_ends, a.n AS v7_bl1, b.n AS v8_bl1
FROM (SELECT PeriodEnds, COUNT(*) n FROM [$(V7DB)].dbo.RInvasOf WHERE BL = 1 GROUP BY PeriodEnds) a
FULL JOIN (SELECT PeriodEnds, COUNT(*) n FROM [$(V8DB)].dbo.RInvasOf WHERE BL = 1 GROUP BY PeriodEnds) b ON b.PeriodEnds = a.PeriodEnds
ORDER BY 1;

PRINT '== 1b. RPerpetualInv baseline columns: items compared, items differing';
SELECT COUNT(*) AS items_compared,
       SUM(CASE WHEN b.itemid IS NULL OR ABS(a.BaselineQOH - b.BaselineQOH) > @qty OR ABS(a.BaselineAOH - b.BaselineAOH) > @amt
                  OR ABS(a.BaselineQIC - b.BaselineQIC) > @qty OR ABS(a.BaselineAIC - b.BaselineAIC) > @amt
                  OR ABS(a.BaselineVar - b.BaselineVar) > @amt THEN 1 ELSE 0 END) AS differing
FROM [$(V7DB)].dbo.RPerpetualInv a
LEFT JOIN [$(V8DB)].dbo.RPerpetualInv b ON b.itemid = a.itemid;

PRINT '== 2. Inventory (RAccountSummary): rows per side, rows that disagree';
WITH a AS (SELECT * FROM [$(V7DB)].dbo.RAccountSummary), b AS (SELECT * FROM [$(V8DB)].dbo.RAccountSummary)
SELECT CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @invdate THEN 'before_purge' ELSE 'from_cutoff' END AS span,
       SUM(CASE WHEN a.CompanyNumber IS NOT NULL THEN 1 ELSE 0 END) AS v7_rows,
       SUM(CASE WHEN b.CompanyNumber IS NOT NULL THEN 1 ELSE 0 END) AS v8_rows,
       SUM(CASE WHEN a.CompanyNumber IS NULL OR b.CompanyNumber IS NULL
                  OR ABS(ISNULL(a.EndingGLBalance,0) - ISNULL(b.EndingGLBalance,0)) > @amt
                  OR ABS(ISNULL(a.AmountOnHand,0) - ISNULL(b.AmountOnHand,0)) > @amt
                  OR ABS(ISNULL(a.AccountVariance,0) - ISNULL(b.AccountVariance,0)) > @amt
                  OR ABS(ISNULL(a.OutOfBalance,0) - ISNULL(b.OutOfBalance,0)) > @amt THEN 1 ELSE 0 END) AS disagree
FROM a FULL JOIN b ON b.CompanyNumber = a.CompanyNumber AND b.ShortAccount = a.ShortAccount AND b.PeriodEnds = a.PeriodEnds
GROUP BY CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @invdate THEN 'before_purge' ELSE 'from_cutoff' END;
SELECT TOP 50 ISNULL(a.CompanyNumber, b.CompanyNumber) AS co, ISNULL(a.ShortAccount, b.ShortAccount) AS acct,
       ISNULL(a.PeriodEnds, b.PeriodEnds) AS period_ends,
       a.EndingGLBalance AS v7_gl, b.EndingGLBalance AS v8_gl, a.AmountOnHand AS v7_onhand, b.AmountOnHand AS v8_onhand,
       a.OutOfBalance AS v7_oob, b.OutOfBalance AS v8_oob
FROM [$(V7DB)].dbo.RAccountSummary a
FULL JOIN [$(V8DB)].dbo.RAccountSummary b
  ON b.CompanyNumber = a.CompanyNumber AND b.ShortAccount = a.ShortAccount AND b.PeriodEnds = a.PeriodEnds
WHERE a.CompanyNumber IS NULL OR b.CompanyNumber IS NULL
   OR ABS(ISNULL(a.EndingGLBalance,0) - ISNULL(b.EndingGLBalance,0)) > @amt
   OR ABS(ISNULL(a.AmountOnHand,0) - ISNULL(b.AmountOnHand,0)) > @amt
   OR ABS(ISNULL(a.AccountVariance,0) - ISNULL(b.AccountVariance,0)) > @amt
   OR ABS(ISNULL(a.OutOfBalance,0) - ISNULL(b.OutOfBalance,0)) > @amt
ORDER BY 3 DESC, 1, 2;

PRINT '== 3. In Transit (Transit_Summary): rows per side, rows that disagree';
WITH a AS (SELECT * FROM [$(V7DB)].dbo.Transit_Summary), b AS (SELECT * FROM [$(V8DB)].dbo.Transit_Summary)
SELECT CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @transdate THEN 'before_purge' ELSE 'from_cutoff' END AS span,
       SUM(CASE WHEN a.CompanyNumber IS NOT NULL THEN 1 ELSE 0 END) AS v7_rows,
       SUM(CASE WHEN b.CompanyNumber IS NOT NULL THEN 1 ELSE 0 END) AS v8_rows,
       SUM(CASE WHEN a.CompanyNumber IS NULL OR b.CompanyNumber IS NULL
                  OR ABS(ISNULL(a.EndingGLBalance,0) - ISNULL(b.EndingGLBalance,0)) > @amt
                  OR ABS(ISNULL(a.TransitAmount,0) - ISNULL(b.TransitAmount,0)) > @amt
                  OR ABS(ISNULL(a.Exclusions,0) - ISNULL(b.Exclusions,0)) > @amt
                  OR ABS(ISNULL(a.OutOfBalance,0) - ISNULL(b.OutOfBalance,0)) > @amt THEN 1 ELSE 0 END) AS disagree
FROM a FULL JOIN b ON b.CompanyNumber = a.CompanyNumber AND b.ShortAccount = a.ShortAccount AND b.PeriodEnds = a.PeriodEnds
GROUP BY CASE WHEN ISNULL(a.PeriodEnds, b.PeriodEnds) <= @transdate THEN 'before_purge' ELSE 'from_cutoff' END;
SELECT TOP 50 ISNULL(a.CompanyNumber, b.CompanyNumber) AS co, ISNULL(a.ShortAccount, b.ShortAccount) AS acct,
       ISNULL(a.PeriodEnds, b.PeriodEnds) AS period_ends,
       a.EndingGLBalance AS v7_gl, b.EndingGLBalance AS v8_gl, a.TransitAmount AS v7_transit, b.TransitAmount AS v8_transit,
       a.Exclusions AS v7_excl, b.Exclusions AS v8_excl, a.OutOfBalance AS v7_oob, b.OutOfBalance AS v8_oob
FROM [$(V7DB)].dbo.Transit_Summary a
FULL JOIN [$(V8DB)].dbo.Transit_Summary b
  ON b.CompanyNumber = a.CompanyNumber AND b.ShortAccount = a.ShortAccount AND b.PeriodEnds = a.PeriodEnds
WHERE a.CompanyNumber IS NULL OR b.CompanyNumber IS NULL
   OR ABS(ISNULL(a.EndingGLBalance,0) - ISNULL(b.EndingGLBalance,0)) > @amt
   OR ABS(ISNULL(a.TransitAmount,0) - ISNULL(b.TransitAmount,0)) > @amt
   OR ABS(ISNULL(a.Exclusions,0) - ISNULL(b.Exclusions,0)) > @amt
   OR ABS(ISNULL(a.OutOfBalance,0) - ISNULL(b.OutOfBalance,0)) > @amt
ORDER BY 3 DESC, 1, 2;

PRINT '== 4a. RNV (RNV_Validation): rows per side, rows that disagree';
WITH a AS (SELECT * FROM [$(V7DB)].dbo.RNV_Validation), b AS (SELECT * FROM [$(V8DB)].dbo.RNV_Validation)
SELECT CASE WHEN ISNULL(a.periodends, b.periodends) <= @rnvdate THEN 'before_purge' ELSE 'from_cutoff' END AS span,
       SUM(CASE WHEN a.companynumber IS NOT NULL THEN 1 ELSE 0 END) AS v7_rows,
       SUM(CASE WHEN b.companynumber IS NOT NULL THEN 1 ELSE 0 END) AS v8_rows,
       SUM(CASE WHEN a.companynumber IS NULL OR b.companynumber IS NULL
                  OR ABS(ISNULL(a.endingglbal,0) - ISNULL(b.endingglbal,0)) > @amt
                  OR ABS(ISNULL(a.openamount,0) - ISNULL(b.openamount,0)) > @amt
                  OR ABS(ISNULL(a.variance,0) - ISNULL(b.variance,0)) > @amt THEN 1 ELSE 0 END) AS disagree
FROM a FULL JOIN b ON b.companynumber = a.companynumber AND b.shortaccount = a.shortaccount AND b.periodends = a.periodends
GROUP BY CASE WHEN ISNULL(a.periodends, b.periodends) <= @rnvdate THEN 'before_purge' ELSE 'from_cutoff' END;
SELECT TOP 50 ISNULL(a.companynumber, b.companynumber) AS co, ISNULL(a.shortaccount, b.shortaccount) AS acct,
       ISNULL(a.periodends, b.periodends) AS period_ends,
       a.endingglbal AS v7_gl, b.endingglbal AS v8_gl, a.openamount AS v7_open, b.openamount AS v8_open,
       a.variance AS v7_var, b.variance AS v8_var
FROM [$(V7DB)].dbo.RNV_Validation a
FULL JOIN [$(V8DB)].dbo.RNV_Validation b
  ON b.companynumber = a.companynumber AND b.shortaccount = a.shortaccount AND b.periodends = a.periodends
WHERE a.companynumber IS NULL OR b.companynumber IS NULL
   OR ABS(ISNULL(a.endingglbal,0) - ISNULL(b.endingglbal,0)) > @amt
   OR ABS(ISNULL(a.openamount,0) - ISNULL(b.openamount,0)) > @amt
   OR ABS(ISNULL(a.variance,0) - ISNULL(b.variance,0)) > @amt
ORDER BY 3 DESC, 1, 2;

PRINT '== 4b. RNV open receipts (RNV_Open_Receipts_Summary, per company, account, order): totals and orders that disagree';
WITH a AS (SELECT companynumber, longaccount, ordernumber, ordertype, SUM(amtopen) amtopen, SUM(variance) variance, SUM(exclamt) exclamt
           FROM [$(V7DB)].dbo.RNV_Open_Receipts_Summary GROUP BY companynumber, longaccount, ordernumber, ordertype),
     b AS (SELECT companynumber, longaccount, ordernumber, ordertype, SUM(amtopen) amtopen, SUM(variance) variance, SUM(exclamt) exclamt
           FROM [$(V8DB)].dbo.RNV_Open_Receipts_Summary GROUP BY companynumber, longaccount, ordernumber, ordertype)
SELECT (SELECT COUNT(*) FROM a) AS v7_orders, (SELECT COUNT(*) FROM b) AS v8_orders,
       (SELECT SUM(amtopen) FROM a) AS v7_amtopen, (SELECT SUM(amtopen) FROM b) AS v8_amtopen,
       SUM(CASE WHEN a.ordernumber IS NULL OR b.ordernumber IS NULL
                  OR ABS(ISNULL(a.amtopen,0) - ISNULL(b.amtopen,0)) > @amt
                  OR ABS(ISNULL(a.variance,0) - ISNULL(b.variance,0)) > @amt
                  OR ABS(ISNULL(a.exclamt,0) - ISNULL(b.exclamt,0)) > @amt THEN 1 ELSE 0 END) AS orders_disagree
FROM a FULL JOIN b ON b.companynumber = a.companynumber AND b.longaccount = a.longaccount
                  AND b.ordernumber = a.ordernumber AND b.ordertype = a.ordertype;

PRINT '== 5. Work notes: copied, matching a rebuilt RCardexLedgerCompare2 key, matching none (and by PeriodEnds)';
-- The key V8 shows a note on: v6ui_reconcilingitems joins RCardexLedgerCompare2 (recstatus = 1) to RInvAccountList
-- for the long account, then the note on company, LongAccount = InventoryAccount, order type, doc type, doc number,
-- PeriodEnds and Batch = MfgBatch. A note matching no such row is not shown.
IF OBJECT_ID('tempdb..#keys') IS NOT NULL DROP TABLE #keys;
SELECT DISTINCT c.CompanyNumber, l.LongAccount, c.OrderType, c.DocType, c.DocNumber, c.PeriodEnds, c.Batch
INTO #keys
FROM [$(V8DB)].dbo.RCardexLedgerCompare2 c
JOIN [$(V8DB)].dbo.RInvAccountList l ON l.CompanyNumber = c.CompanyNumber AND l.ShortAccount = c.ShortAccount
WHERE c.recstatus = 1;
-- One flag pair per note first: an EXISTS cannot sit inside an aggregate (Msg 130).
IF OBJECT_ID('tempdb..#notes') IS NOT NULL DROP TABLE #notes;
SELECT n.PeriodEnds,
       CASE WHEN EXISTS (SELECT 1 FROM #keys k
                         WHERE k.CompanyNumber = n.CompanyNumber AND k.LongAccount = n.InventoryAccount
                           AND k.OrderType = n.OrderType AND k.DocType = n.DocType AND k.DocNumber = n.DocNumber
                           AND k.PeriodEnds = n.PeriodEnds AND k.Batch = n.MfgBatch) THEN 1 ELSE 0 END AS key_match,
       CASE WHEN EXISTS (SELECT 1 FROM #keys k
                         WHERE k.CompanyNumber = n.CompanyNumber AND k.LongAccount = n.InventoryAccount
                           AND k.OrderType = n.OrderType AND k.DocType = n.DocType AND k.DocNumber = n.DocNumber
                           AND k.Batch = n.MfgBatch) THEN 1 ELSE 0 END AS doc_match
INTO #notes
FROM [$(V8DB)].dbo.RCardexLedgerCompare2WorkNote n;
SELECT COUNT(*) AS notes,
       SUM(key_match) AS match_key,
       SUM(CASE WHEN key_match = 0 AND doc_match = 1 THEN 1 ELSE 0 END) AS match_but_other_period,
       SUM(CASE WHEN doc_match = 0 THEN 1 ELSE 0 END) AS no_document_at_all,
       SUM(CASE WHEN PeriodEnds <= @invdate THEN 1 ELSE 0 END) AS notes_before_purge,
       (SELECT COUNT(*) FROM [$(V8DB)].dbo.RCardexLedgerCompare2) AS v8_compare2_rows,
       (SELECT COUNT(*) FROM [$(V7DB)].dbo.RCardexLedgerCompare2) AS v7_compare2_rows
FROM #notes;
PRINT '== 5. Work notes per period end: notes, notes matching a rebuilt key';
SELECT PeriodEnds, COUNT(*) AS notes, SUM(key_match) AS match_key
FROM #notes GROUP BY PeriodEnds ORDER BY 1;
