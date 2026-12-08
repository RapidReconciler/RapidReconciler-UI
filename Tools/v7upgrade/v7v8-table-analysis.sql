SET NOCOUNT ON;
-- VLC-336: the schema-drift check behind the V7 to V8 upgrade copy. Every base table of a V7 database against a V8 one.
--   sqlcmd -S <server> -E -I -W -s "|" -v V7DB=<v7 database> V8DB=<v8 database> -i Tools\v7upgrade\v7v8-table-analysis.sql
-- Run it when a V8 schema change touches a table V7 also has, or against a V7 database at another revision. The copy
-- package (RapidReconciler-SSIS, setup/build-v7upgrade-package.py) refuses to build on any difference the ruling in
-- docs/plans/v7-to-v8-migration.md does not cover; this query says what the difference is, so it can be ruled.
-- Measured 2026-11-28 (Demo1, Demo2) and 2026-12-05 (a fresh beta.146 install) against V7 Rev.178: 100 shared
-- tables, 95 alike, 18 V7-only, 7 V8 identity columns on shared tables.
IF OBJECT_ID('tempdb..#v7') IS NOT NULL DROP TABLE #v7;
IF OBJECT_ID('tempdb..#v8') IS NOT NULL DROP TABLE #v8;

SELECT c.TABLE_NAME COLLATE DATABASE_DEFAULT AS t, c.COLUMN_NAME COLLATE DATABASE_DEFAULT AS c,
       c.DATA_TYPE COLLATE DATABASE_DEFAULT AS ty, c.CHARACTER_MAXIMUM_LENGTH AS len,
       CAST(c.NUMERIC_PRECISION AS int) AS prec, CAST(c.NUMERIC_SCALE AS int) AS sc,
       c.IS_NULLABLE COLLATE DATABASE_DEFAULT AS nul, c.COLUMN_DEFAULT COLLATE DATABASE_DEFAULT AS dflt,
       c.COLLATION_NAME COLLATE DATABASE_DEFAULT AS coll
INTO #v7
FROM [$(V7DB)].INFORMATION_SCHEMA.COLUMNS c
JOIN [$(V7DB)].INFORMATION_SCHEMA.TABLES tb ON tb.TABLE_NAME = c.TABLE_NAME AND tb.TABLE_SCHEMA = c.TABLE_SCHEMA
WHERE tb.TABLE_TYPE = 'BASE TABLE' AND c.TABLE_SCHEMA = 'dbo';

SELECT c.TABLE_NAME COLLATE DATABASE_DEFAULT AS t, c.COLUMN_NAME COLLATE DATABASE_DEFAULT AS c,
       c.DATA_TYPE COLLATE DATABASE_DEFAULT AS ty, c.CHARACTER_MAXIMUM_LENGTH AS len,
       CAST(c.NUMERIC_PRECISION AS int) AS prec, CAST(c.NUMERIC_SCALE AS int) AS sc,
       c.IS_NULLABLE COLLATE DATABASE_DEFAULT AS nul, c.COLUMN_DEFAULT COLLATE DATABASE_DEFAULT AS dflt,
       c.COLLATION_NAME COLLATE DATABASE_DEFAULT AS coll,
       -- COLUMNPROPERTY resolves only in the CURRENT database, so a cross-database read returns NULL (a false zero,
       -- 2026-11-28). Read the target database's own catalog instead.
       CASE WHEN EXISTS (SELECT 1 FROM [$(V8DB)].sys.identity_columns ic
                         JOIN [$(V8DB)].sys.tables st ON st.object_id = ic.object_id
                         WHERE st.name = c.TABLE_NAME COLLATE DATABASE_DEFAULT
                           AND ic.name = c.COLUMN_NAME COLLATE DATABASE_DEFAULT) THEN 1 ELSE 0 END AS ident
INTO #v8
FROM [$(V8DB)].INFORMATION_SCHEMA.COLUMNS c
JOIN [$(V8DB)].INFORMATION_SCHEMA.TABLES tb ON tb.TABLE_NAME = c.TABLE_NAME AND tb.TABLE_SCHEMA = c.TABLE_SCHEMA
WHERE tb.TABLE_TYPE = 'BASE TABLE' AND c.TABLE_SCHEMA = 'dbo';

PRINT '== 1. Counts';
SELECT (SELECT COUNT(DISTINCT t) FROM #v7) AS v7_tables, (SELECT COUNT(DISTINCT t) FROM #v8) AS v8_tables,
       (SELECT COUNT(*) FROM #v7) AS v7_columns, (SELECT COUNT(*) FROM #v8) AS v8_columns;

PRINT '== 2. Database collations';
SELECT CAST(DATABASEPROPERTYEX('$(V7DB)','Collation') AS nvarchar(128)) AS v7_collation,
       CAST(DATABASEPROPERTYEX('$(V8DB)','Collation') AS nvarchar(128)) AS v8_collation;

PRINT '== 3. Per V7 table: missing in V8, differing columns, V8 extras (and extras V8 would refuse NULL in)';
WITH s AS (
  SELECT v7.t,
         COUNT(*) AS v7_cols,
         SUM(CASE WHEN v8.c IS NULL THEN 1 ELSE 0 END) AS missing_in_v8,
         SUM(CASE WHEN v8.c IS NOT NULL AND (v7.ty <> v8.ty OR ISNULL(v7.len,-9) <> ISNULL(v8.len,-9)
                OR ISNULL(v7.prec,-9) <> ISNULL(v8.prec,-9) OR ISNULL(v7.sc,-9) <> ISNULL(v8.sc,-9)
                OR v7.nul <> v8.nul) THEN 1 ELSE 0 END) AS differ
  FROM #v7 v7 LEFT JOIN #v8 v8 ON v8.t = v7.t AND v8.c = v7.c
  GROUP BY v7.t)
SELECT s.t AS v7_table,
       CASE WHEN EXISTS (SELECT 1 FROM #v8 x WHERE x.t = s.t) THEN 'yes' ELSE 'NO' END AS in_v8,
       s.v7_cols, s.missing_in_v8, s.differ,
       (SELECT COUNT(*) FROM #v8 x WHERE x.t = s.t AND NOT EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t AND y.c = x.c)) AS extra_in_v8,
       (SELECT COUNT(*) FROM #v8 x WHERE x.t = s.t AND x.nul = 'NO' AND x.dflt IS NULL AND ISNULL(x.ident,0) = 0
           AND NOT EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t AND y.c = x.c)) AS extra_notnull_nodefault,
       (SELECT COUNT(*) FROM #v8 x WHERE x.t = s.t AND x.ident = 1) AS v8_identity_cols
FROM s
WHERE s.missing_in_v8 > 0 OR s.differ > 0
   OR NOT EXISTS (SELECT 1 FROM #v8 x WHERE x.t = s.t)
   OR EXISTS (SELECT 1 FROM #v8 x WHERE x.t = s.t AND NOT EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t AND y.c = x.c))
ORDER BY s.t;

PRINT '== 4. Column detail for every difference';
SELECT v7.t AS tbl, v7.c AS col, 'differs' AS kind,
       v7.ty + ISNULL('(' + CAST(v7.len AS varchar) + ')','') + ISNULL(' p' + CAST(v7.prec AS varchar) + ',' + CAST(v7.sc AS varchar),'') + ' ' + v7.nul AS v7_def,
       v8.ty + ISNULL('(' + CAST(v8.len AS varchar) + ')','') + ISNULL(' p' + CAST(v8.prec AS varchar) + ',' + CAST(v8.sc AS varchar),'') + ' ' + v8.nul AS v8_def
FROM #v7 v7 JOIN #v8 v8 ON v8.t = v7.t AND v8.c = v7.c
WHERE v7.ty <> v8.ty OR ISNULL(v7.len,-9) <> ISNULL(v8.len,-9) OR ISNULL(v7.prec,-9) <> ISNULL(v8.prec,-9)
   OR ISNULL(v7.sc,-9) <> ISNULL(v8.sc,-9) OR v7.nul <> v8.nul
UNION ALL
SELECT v7.t, v7.c, 'missing in V8', v7.ty + ISNULL('(' + CAST(v7.len AS varchar) + ')',''), NULL
FROM #v7 v7 WHERE EXISTS (SELECT 1 FROM #v8 x WHERE x.t = v7.t) AND NOT EXISTS (SELECT 1 FROM #v8 x WHERE x.t = v7.t AND x.c = v7.c)
UNION ALL
SELECT x.t, x.c, 'extra in V8', NULL,
       x.ty + ISNULL('(' + CAST(x.len AS varchar) + ')','') + ' ' + x.nul + ISNULL(' default ' + x.dflt,'') + CASE WHEN x.ident = 1 THEN ' IDENTITY' ELSE '' END
FROM #v8 x WHERE EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t) AND NOT EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t AND y.c = x.c)
ORDER BY 1, 3, 2;

PRINT '== 5. Identity columns in V8 tables that V7 also has (the copy must keep V7 values)';
SELECT x.t, x.c FROM #v8 x WHERE x.ident = 1 AND EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t) ORDER BY 1;

PRINT '== 6. V8-only tables';
SELECT DISTINCT x.t AS v8_only_table FROM #v8 x WHERE NOT EXISTS (SELECT 1 FROM #v7 y WHERE y.t = x.t) ORDER BY 1;
