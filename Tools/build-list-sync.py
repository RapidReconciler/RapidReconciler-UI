#!/usr/bin/env python
"""Fold each recorded Build List meeting into the worklist rows it holds up (HK-54).

WHY. The Build List's Update button (VALC, BuildListService.record) tests the answers and writes two
tables, build_list_meetings and build_list_items. Nothing else. Until this tool, a meeting reached
WORKLIST.md only when a session happened to query Postgres by hand: VLC-306's 1 December block was
written that way. The owner, 2026-12-02: "Can it update the worklist and any other document changes?"
VALC itself must not write WORKLIST.md: the file lives on the dev box, outside every repo, and the QAv8
and Prodv8 VALCs run in containers that cannot reach it.

WHAT IT WRITES. For every recorded meeting, and every live row one of its items names (Edward's
data-row, or a row in a "Holds up" line), one block in that row's section, right under its
**Waiting on:** line (else **Status:**), newest meeting on top:

    <!-- build-list-fold m-1201 2026-12-01T16:59:41.849480Z -->
    **Build List meeting Tuesday 1 December (m-1201), recorded 2026-12-01 16:59Z:**
    - ☑ item 1, *Entra registration for the console*: Application (client) ID `697f...`
    - ☐ item 2, *Front-end App Service*: open, so VALC moves it to the next meeting
    <!-- /build-list-fold m-1201 -->

The marker carries the meeting's updated_at, so a re-run changes nothing and a later Update of the same
meeting replaces its block in place. The tool never changes a status, a Waiting on line, the page, or any
doc: those need judgement, and the SessionStart line asks the next session for it.

WHICH ITEMS a meeting's block lists: those recorded done in it (done_in), and those saved by its latest
Update (updated_at equals the meeting's, the same instant in one transaction). An item left open and then
re-saved by a LATER meeting drops out of the earlier block; run this after each Update (the SessionStart
check says when one is waiting) and the earlier block is already written.

ROWS it skips, and says so: a row with no section in WORKLIST.md (closed, or never filed), and a row held
by another session (**Held by:**), whose holder owns its text. A skipped held row stays pending in --check.

    python Tools/build-list-sync.py --by "<session name>"   fold every pending meeting in
    python Tools/build-list-sync.py --dry-run              say what would change, write nothing
    python Tools/build-list-sync.py --check                one line for the SessionStart hook; reads only
    python Tools/build-list-sync.py --self-test

Reads Postgres through psql with the dev VALC's settings (RR_PSQL, RR_PGHOST, RR_PGPORT, RR_PGUSER,
RR_PGDB, RR_PGPASSWORD override them) and the page from the Valc main clone (RR_BUILD_LIST_PAGE).
"""
import argparse
import html
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
WORKSPACE = r"C:\source\repos"
PAGE = os.environ.get("RR_BUILD_LIST_PAGE") or os.path.join(
    WORKSPACE, "RapidReconciler-Valc", "src", "main", "resources", "static", "docs", "build-list.html")
PSQL = os.environ.get("RR_PSQL", r"C:\Program Files\PostgreSQL\16\bin\psql.exe")
PG = {
    "host": os.environ.get("RR_PGHOST", "localhost"),
    "port": os.environ.get("RR_PGPORT", "5432"),
    "user": os.environ.get("RR_PGUSER", "valc"),
    "db": os.environ.get("RR_PGDB", "valc"),
    "pw": os.environ.get("RR_PGPASSWORD", "valc"),
}
ANSWER_CHARS = 160
NOTE_CHARS = 400

_claim = None


def claim():
    """worklist-claim.py, loaded by path (hyphenated name): its Lock, read, write, backup and HELD."""
    global _claim
    if _claim is None:
        spec = importlib.util.spec_from_file_location("worklist_claim", os.path.join(HERE, "worklist-claim.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _claim = mod
    return _claim


# ---------------------------------------------------------------- the page (mirrors BuildListService.parse)

SECTION = re.compile(r"<section\b([^>]*)>(.*?)</section>", re.S)
ARTICLE = re.compile(r"<article\b([^>]*)>(.*?)</article>", re.S)
ATTR = re.compile(r'([a-zA-Z][\w-]*)="([^"]*)"')
H2 = re.compile(r"<h2[^>]*>(.*?)</h2>", re.S)
STRONG = re.compile(r"<strong>(.*?)</strong>", re.S)
HOLDS = re.compile(r'<p class="holds">(.*?)</p>', re.S)
FIRST_P = re.compile(r"<p>(.*?)</p>", re.S)
ROW_ID = re.compile(r"\b[A-Z]{2,4}-\d+\b")


def text(s):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", s or ""))).strip()


def attrs(tag):
    return dict(ATTR.findall(tag))


def asks(s):
    """data-asks "guid:Application (client) ID; host:Host name" to [(key, label, type)], keys as VALC makes them."""
    out = []
    for a in [x.strip() for x in (s or "").split(";") if x.strip()]:
        c = a.find(":")
        typ, label = (a[:c].strip(), a[c + 1:].strip()) if c > 0 else ("text", a)
        out.append((re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", label.lower())), label, typ))
    return out


def short_title(item_text, row):
    """Edward's items have no <strong>: the first <p> reads 'VLC-306 Fill in what ...'. Keep its first clause."""
    t = item_text
    if row and t.startswith(row):
        t = t[len(row):].strip()
    cut = min([i for i in (t.find(": "), t.find(". "), t.find(" (")) if i > 0] or [len(t)])
    t = t[:cut].strip()
    return t if len(t) <= 90 else t[:87].rstrip() + "..."


def parse_page(src):
    """{meeting_id: {"label", "date"}}, [item dicts in page order]."""
    meetings, items = {}, []
    for s in SECTION.finditer(re.sub(r"(?s)<!--.*?-->", "", src or "")):
        a = attrs(s.group(1))
        if a.get("class") != "meeting" or not a.get("id") or not a.get("data-date"):
            continue
        mid, body = a["id"], s.group(2)
        h = H2.search(body)
        meetings[mid] = {"label": text(h.group(1)).split("·")[0].strip() if h else mid, "date": a["data-date"]}
        for art in ARTICLE.finditer(body):
            ia = attrs(art.group(1))
            if not ia.get("data-item"):
                continue
            ib = art.group(2)
            who = ia.get("data-who", "daren")
            row = ia.get("data-row")
            st, fp, ho = STRONG.search(ib), FIRST_P.search(ib), HOLDS.search(ib)
            if who == "daren" and st:
                title = text(st.group(1)).rstrip(".")
            else:
                title = short_title(text(fp.group(1) if fp else ib), row)
            rows = []
            for r in ([row] if row else []) + (ROW_ID.findall(text(ho.group(1))) if ho else []):
                if r not in rows:
                    rows.append(r)
            items.append({"id": ia["data-item"], "meeting": mid, "who": who, "title": title,
                          "asks": asks(ia.get("data-asks")), "rows": rows})
    return meetings, items


# ---------------------------------------------------------------- the records

TS = "to_char({c} AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')"


def psql(stmt):
    env = dict(os.environ, PGPASSWORD=PG["pw"])
    p = subprocess.run([PSQL, "-h", PG["host"], "-p", PG["port"], "-U", PG["user"], "-d", PG["db"],
                        "-t", "-A", "-v", "ON_ERROR_STOP=1", "-c", stmt],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=30)
    if p.returncode != 0:
        raise RuntimeError("psql: " + p.stderr.decode("utf-8", "replace").strip())
    return p.stdout.decode("utf-8", "replace").strip()


def iso(ts):
    return ts.replace(" ", "T") + "Z" if ts else None


# ---------------------------------------------------------------- the home (VLC-395)
#
# Owner 2026-12-11: "QA is home". The records live in QA's VALC; the dev VALC reads and writes them through QA's
# /api/v1/build-list-sync route with the token Key Vault holds. This tool reads them the same way, from the same two
# settings in the dev service's valc.xml, so it can never fold a different set of records than the page shows.

VALC_XML = os.path.join(WORKSPACE, "RapidReconciler-Valc", "setup", "valc-service", "valc.xml")
HOME_SECRET = os.environ.get("RR_BUILD_LIST_HOME_SECRET", "qav8-build-list-sync-token")
SYNC_PATH = "/api/v1/build-list-sync"


def xml_setting(name, path=VALC_XML):
    """The value of --<name>= on the dev service's command line, or "" (no file, no setting)."""
    try:
        with open(path, encoding="utf-8") as f:
            src = f.read()
    except OSError:
        return ""
    m = re.search(r"--" + re.escape(name) + r"=([^\s\"<]+)", src)
    return m.group(1).strip() if m else ""


def home_settings():
    """(home url, vault uri), both "" when the records are the dev VALC's own. RR_BUILD_LIST_HOME[_VAULT] override."""
    url = os.environ.get("RR_BUILD_LIST_HOME", xml_setting("valc.build-list.home-url")).rstrip("/")
    vault = os.environ.get("RR_BUILD_LIST_HOME_VAULT", xml_setting("valc.build-list.home-vault-uri")).rstrip("/")
    if bool(url) != bool(vault):
        raise RuntimeError("valc.build-list.home-url and home-vault-uri are set together or not at all (VLC-395)")
    return url, vault


def _get_json(url, headers, timeout=20):
    import urllib.request
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"), parse_float=str)


_token = None


def home_token(vault):
    """The sync token, read with this VM's managed identity. Never printed."""
    global _token
    if _token:
        return _token
    imds = ("http://169.254.169.254/metadata/identity/oauth2/token?api-version=2018-02-01"
            "&resource=https%3A%2F%2Fvault.azure.net")
    access = _get_json(imds, {"Metadata": "true"})["access_token"]
    _token = _get_json(vault + "/secrets/" + HOME_SECRET + "?api-version=7.4",
                       {"Authorization": "Bearer " + access})["value"]
    return _token


def home_call(home, vault, method, path, body=None):
    import urllib.error
    import urllib.request
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(home + SYNC_PATH + path, data=data, method=method,
                                 headers={"Authorization": "Bearer " + home_token(vault), "Accept": "application/json",
                                          **({"Content-Type": "application/json"} if data else {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        raise RuntimeError("the Build List's home (" + home + ") answered HTTP " + str(e.code) + " to " + method
                           + " " + path + (": no sync route (no token set there, or a release before VLC-395)"
                                           if e.code == 404 else ""))
    return json.loads(raw, parse_float=str) if raw.strip() else None


def norm_ts(v):
    """An Instant as Jackson writes it (ISO text, or seconds as a number) in psql's form here: ...SS.ffffffZ."""
    import datetime
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)) or re.fullmatch(r"-?\d+(\.\d+)?", str(v)):
        whole, _, frac = str(v).partition(".")
        t = datetime.datetime.fromtimestamp(int(whole), tz=datetime.timezone.utc)
        return t.strftime("%Y-%m-%dT%H:%M:%S.") + (frac + "000000")[:6] + "Z"
    m = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(?:Z|\+00:00)", str(v))
    if not m:
        raise RuntimeError("an Instant this tool cannot read: " + str(v)[:40])
    return m.group(1) + "." + ((m.group(2) or "") + "000000")[:6] + "Z"


def records_from_home(meetings_json, items_json):
    """The home's two maps, as Jackson writes BuildListService's records, in load_records' shape."""
    meetings = {k: {"updated_at": norm_ts(r.get("updatedAt")), "held_at": norm_ts(r.get("heldAt")),
                    "notes": r.get("notes")} for k, r in (meetings_json or {}).items()}
    items = {k: {"done": bool(r.get("done")), "done_in": r.get("doneIn"), "updated_at": norm_ts(r.get("updatedAt")),
                 "answers": r.get("answers") or {}, "check_state": r.get("checkState"),
                 "check_lines": r.get("checkLines") or []} for k, r in (items_json or {}).items()}
    return meetings, items


def load_records():
    """(meetings, items): from the Build List's home when valc.xml names one (VLC-395), else VALC's own tables."""
    home, vault = home_settings()
    if home:
        return records_from_home(home_call(home, vault, "GET", "/meetings"), home_call(home, vault, "GET", "/items"))
    return load_local_records()


def full_local_records():
    """Every field of the dev VALC's own rows, as the sync route takes them (for --copy-to-home)."""
    m = json.loads(psql(
        "SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT meeting_id AS id, notes, updated_by AS \"updatedBy\", "
        + TS.format(c="updated_at") + " AS \"updatedAt\", " + TS.format(c="held_at") + " AS \"heldAt\" "
        "FROM build_list_meetings) t") or "[]")
    i = json.loads(psql(
        "SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT item_id AS id, done, done_in AS \"doneIn\", answers, "
        "check_state AS \"checkState\", check_lines AS \"checkLines\", updated_by AS \"updatedBy\", "
        + TS.format(c="done_at") + " AS \"doneAt\", " + TS.format(c="checked_at") + " AS \"checkedAt\", "
        + TS.format(c="updated_at") + " AS \"updatedAt\" FROM build_list_items) t") or "[]")
    for r in m + i:
        for k in ("updatedAt", "heldAt", "doneAt", "checkedAt"):
            if k in r:
                r[k] = iso(r[k])
    for r in i:
        r["answers"] = json.loads(r["answers"]) if isinstance(r["answers"], str) else (r["answers"] or {})
        r["checkLines"] = json.loads(r["checkLines"]) if isinstance(r["checkLines"], str) else (r["checkLines"] or [])
    return {r["id"]: r for r in m}, {r["id"]: r for r in i}


def to_copy(local, home):
    """The ids of local records the home lacks or holds older (by updatedAt); never one the home has newer."""
    out = []
    for k, r in local.items():
        h = home.get(k)
        if h is None or (norm_ts(r.get("updatedAt")) or "") > (norm_ts(h.get("updatedAt")) or ""):
            out.append(k)
    return sorted(out)


def copy_to_home(dry):
    """VLC-395, once: the dev VALC's records up to the cutover, into QA's, where QA has none or older."""
    home, vault = home_settings()
    if not home:
        print("No home is set: valc.xml has no --valc.build-list.home-url (or set RR_BUILD_LIST_HOME and"
              " RR_BUILD_LIST_HOME_VAULT for this run).")
        return 1
    lm, li = full_local_records()
    hm, hi = home_call(home, vault, "GET", "/meetings") or {}, home_call(home, vault, "GET", "/items") or {}
    cm, ci = to_copy(lm, hm), to_copy(li, hi)
    print("copy-to-home: dev holds %d meetings and %d items; %s holds %d and %d; %d meetings and %d items to copy"
          % (len(lm), len(li), home, len(hm), len(hi), len(cm), len(ci)))
    if dry:
        print("  (dry run) meetings: " + (", ".join(cm) or "none") + "; items: " + (", ".join(ci) or "none"))
        return 0
    for k in cm:
        home_call(home, vault, "PUT", "/meetings/" + k, lm[k])
    for k in ci:
        home_call(home, vault, "PUT", "/items/" + k, li[k])
    hm2, hi2 = home_call(home, vault, "GET", "/meetings") or {}, home_call(home, vault, "GET", "/items") or {}
    left = to_copy(lm, hm2) + to_copy(li, hi2)
    print("copy-to-home: verify: %s now holds %d meetings and %d items; %d dev records newer than its copy"
          % (home, len(hm2), len(hi2), len(left)))
    return 0 if not left else 1


def load_local_records():
    """(meetings {id: {updated_at, held_at, notes}}, items {id: {...}}) from the dev VALC's two tables."""
    m = json.loads(psql(
        "SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT meeting_id, notes, "
        + TS.format(c="updated_at") + " AS updated_at, " + TS.format(c="held_at") + " AS held_at "
        "FROM build_list_meetings) t") or "[]")
    i = json.loads(psql(
        "SELECT coalesce(json_agg(t), '[]'::json) FROM (SELECT item_id, done, done_in, answers, check_state, "
        "check_lines, " + TS.format(c="updated_at") + " AS updated_at FROM build_list_items) t") or "[]")
    meetings = {r["meeting_id"]: {"updated_at": iso(r["updated_at"]), "held_at": iso(r["held_at"]),
                                  "notes": r["notes"]} for r in m}
    items = {}
    for r in i:
        items[r["item_id"]] = {"done": bool(r["done"]), "done_in": r["done_in"], "updated_at": iso(r["updated_at"]),
                               "answers": json.loads(r["answers"]) if r["answers"] else {},
                               "check_state": r["check_state"],
                               "check_lines": json.loads(r["check_lines"]) if r["check_lines"] else []}
    return meetings, items


# ---------------------------------------------------------------- the blocks

def one_line(v):
    v = re.sub(r"\s+", " ", str(v)).strip().replace("`", "'")
    return v if len(v) <= ANSWER_CHARS else v[:ANSWER_CHARS - 3].rstrip() + "..."


def item_line(it, rec, mid, held=True):
    """held: the meeting is recorded as held. An Update pressed before the meeting's date (BuildListService.record,
    held_at null) moves nothing, so an open item of it is still that meeting's, not the next one's (HK-54's live
    check, 2026-12-02: Thursday's Update the evening before wrote "moves it to the next meeting" into five rows)."""
    name = ("item " + it["id"]) if it["id"].isdigit() else it["id"]
    head = f"{name}, *{it['title']}*"
    given = []
    for key, label, typ in it["asks"]:
        v = rec["answers"].get(key)
        if v:
            given.append(f'{label}: "{one_line(v)}"' if typ == "text" else f"{label} `{one_line(v)}`")
    problems = [one_line(x) for x in rec["check_lines"]] if rec["check_state"] in ("warn", "fail") else []
    if rec["done"] and rec["done_in"] == mid:
        line = "- ☑ " + head + (": " + "; ".join(given) if given else "")
        if problems:
            line += " (its test warned: " + " ".join(problems) + ")"
        return line
    if rec["check_state"] == "fail":
        return "- ☐ " + head + ": its test failed, so it stays open: " + " ".join(problems)
    still = ": open, so VALC moves it to the next meeting" if held else ": open; the meeting is still to come"
    return "- ☐ " + head + still + ("; recorded so far: " + "; ".join(given) if given else "")


def meeting_items(mid, mrec, page_items, recs):
    """The page's items, in page order, that this meeting's record covers."""
    out = []
    for it in page_items:
        r = recs.get(it["id"])
        if r and (r["done_in"] == mid or (mrec["updated_at"] and r["updated_at"] == mrec["updated_at"])):
            out.append((it, r))
    return out


def blocks(page_meetings, page_items, mrecs, irecs):
    """{row: [(meeting_id, stamp, [block lines])]} in meeting date order."""
    by_row = {}
    order = sorted(mrecs, key=lambda m: (page_meetings.get(m, {}).get("date", "9999"), m))
    for mid in order:
        mrec = mrecs[mid]
        covered = meeting_items(mid, mrec, page_items, irecs)
        if not covered:
            continue
        label = page_meetings.get(mid, {}).get("label", mid)
        rec_at = (mrec["updated_at"] or "")[:16].replace("T", " ") + "Z"
        held = bool(mrec.get("held_at"))
        if not held:
            rec_at += ", before the meeting (not held yet)"
        rows = []
        for it, _ in covered:
            for r in it["rows"]:
                if r not in rows:
                    rows.append(r)
        for row in rows:
            lines = [f"<!-- build-list-fold {mid} {mrec['updated_at']} -->",
                     f"**Build List meeting {label} ({mid}), recorded {rec_at}** (folded in by `Tools/build-list-sync.py`):"]
            lines += [item_line(it, r, mid, held) for it, r in covered if row in it["rows"]]
            if mrec.get("notes"):
                lines.append(f'- Meeting note: "{one_line(mrec["notes"])[:NOTE_CHARS]}"')
            lines.append(f"<!-- /build-list-fold {mid} -->")
            by_row.setdefault(row, []).append((mid, mrec["updated_at"], lines))
    return by_row


# ---------------------------------------------------------------- the worklist

def section(lines, row):
    heads = [i for i, l in enumerate(lines) if l.startswith("### " + row + " ")]
    if len(heads) != 1:
        return None
    s = heads[0]
    e = next((i for i in range(s + 1, len(lines)) if lines[i].startswith("### ") or lines[i].startswith("## ")), len(lines))
    return s, e


def holder(lines, s, e):
    for l in lines[s + 1:e]:
        m = claim().HELD.match(l)
        if m:
            return m.group("who")
        if claim().HELD_ANY.match(l):
            return l
    return None


FOLD_OPEN = re.compile(r"^<!-- build-list-fold (?P<mid>m-\d{4}) (?P<stamp>\S+) -->$")


def stale(lines, by_row, mrecs):
    """[(row, meeting, start, end)], bottom-up: a block from an Update its meeting has since superseded, where the
    meeting's latest Update no longer covers the row, so nothing will ever replace it. VALC keeps one record per item,
    so an item recorded again in the next meeting before a fold drops out of the earlier meeting's coverage (HK-54,
    3 December: the 18:40 m-1208 Update took item 60, and VLC-345 kept the 16:50 m-1203 block saying Thursday's
    meeting was still to come, after it was held)."""
    covered = {(row, mid) for row, entries in by_row.items() for mid, _, _ in entries}
    out, row = [], None
    for i, l in enumerate(lines):
        if l.startswith("## "):
            row = None
        elif l.startswith("### "):
            row = l[4:].split(" ", 1)[0]
        m = FOLD_OPEN.match(l)
        if not (m and row):
            continue
        mid, stamp = m.group("mid"), m.group("stamp")
        rec = mrecs.get(mid)
        if not rec or stamp == rec.get("updated_at") or (row, mid) in covered:
            continue
        end = next((j for j in range(i, len(lines)) if lines[j] == f"<!-- /build-list-fold {mid} -->"
                    or lines[j].startswith("### ") and j > i), None)
        if end is not None and lines[end] == f"<!-- /build-list-fold {mid} -->":
            out.append((row, mid, i, end))
    return out[::-1]


def apply(text_in, by_row, by=None, mrecs=None):
    """(new text, report lines, pending [(row, meeting)]). Pending = a block that should differ and was not written.
    With mrecs, a superseded block nothing replaces (see stale) is removed."""
    crlf = "\r\n" in text_in
    lines = text_in.replace("\r\n", "\n").split("\n")
    report, pending = [], []
    for row, entries in by_row.items():
        for mid, stamp, block in entries:
            sec = section(lines, row)
            if sec is None:
                report.append(f"{row}: no section in WORKLIST.md (closed or never filed); {mid} not folded")
                continue
            s, e = sec
            start = next((i for i in range(s, e) if lines[i].startswith(f"<!-- build-list-fold {mid} ")), None)
            if start is not None and lines[start] == block[0]:
                continue   # this Update is already in
            who = holder(lines, s, e)
            if who and who != by:
                report.append(f"{row}: held by {who}; {mid} left for the holder")
                pending.append((row, mid))
                continue
            if start is not None:
                end = next((i for i in range(start, e) if lines[i] == f"<!-- /build-list-fold {mid} -->"), None)
                if end is None:
                    report.append(f"{row}: the {mid} block has no closing marker; left alone")
                    pending.append((row, mid))
                    continue
                lines[start:end + 1] = block
                report.append(f"{row}: {mid} replaced (a later Update of that meeting)")
                continue
            anchor = next((i for i in range(s, e) if lines[i].startswith("**Waiting on:**")), None)
            if anchor is None:
                anchor = next((i for i in range(s, e) if lines[i].startswith("**Status:**")), s)
            # The block goes after the anchor's whole paragraph, not its first line: a Waiting on line wrapped onto
            # a second line was cut in two on 3 December (UI-271, VLC-345, VLC-306), the block between its halves.
            while anchor + 1 < e and lines[anchor + 1].strip() and not lines[anchor + 1].startswith("<!-- build-list-fold "):
                anchor += 1
            after = lines[anchor + 1] if anchor + 1 < len(lines) else ""
            lines[anchor + 1:anchor + 1] = [""] + block + ([""] if after.strip() else [])
            report.append(f"{row}: {mid} written")
    for row, mid, start, end in stale(lines, by_row, mrecs or {}):
        s, e = section(lines, row) or (start, end + 1)
        who = holder(lines, s, e)
        if who and who != by:
            report.append(f"{row}: held by {who}; its superseded {mid} block left for the holder")
            pending.append((row, mid))
            continue
        if start > 0 and not lines[start - 1].strip():
            start -= 1   # the blank line written above the block goes with it
        del lines[start:end + 1]
        report.append(f"{row}: {mid} block removed (that meeting's latest Update no longer covers this row; "
                      "its items were recorded since in another meeting)")
    out = "\n".join(lines)
    return (out.replace("\n", "\r\n") if crlf else out), report, pending


def pending_of(text_in, by_row, mrecs=None):
    """[(row, meeting)] whose current marker line is not in the row's section, or that still carry a superseded
    block nothing replaces (see stale), held rows included.
    Rows with no section are not pending: there is nowhere to fold them."""
    lines = text_in.replace("\r\n", "\n").split("\n")
    todo = {(row, mid) for row, mid, _, _ in stale(lines, by_row, mrecs or {})}
    for row, entries in by_row.items():
        sec = section(lines, row)
        if sec is None:
            continue
        s, e = sec
        for mid, _, block in entries:
            if block[0] not in lines[s:e]:
                todo.add((row, mid))
    return sorted(todo)


# ---------------------------------------------------------------- main

def gather():
    with open(PAGE, encoding="utf-8") as f:
        pm, pi = parse_page(f.read())
    mrecs, irecs = load_records()
    return pm, blocks(pm, pi, mrecs, irecs), mrecs


def check():
    try:
        pm, by_row, mrecs = gather()
        wl = claim().read(claim().REAL_WORKLIST)
    except Exception as e:
        print(f"Build List fold-in: could not read the records ({type(e).__name__}: {str(e)[:160]}), so it was not checked.")
        return 0
    todo = pending_of(wl, by_row, mrecs)
    if not mrecs:
        print("Build List fold-in: no meeting recorded yet.")
    elif not todo:
        last = max(mrecs, key=lambda m: mrecs[m]["updated_at"] or "")
        print(f"Build List fold-in: every recorded meeting is in the worklist (latest Update: {last}, "
              f"{(mrecs[last]['updated_at'] or '')[:16].replace('T', ' ')}Z).")
    else:
        meets = sorted({m for _, m in todo})
        print("!! BUILD LIST: " + ", ".join(f"{m} recorded {(mrecs[m]['updated_at'] or '')[:16].replace('T', ' ')}Z" for m in meets)
              + " is not folded into " + ", ".join(sorted({r for r, _ in todo}))
              + '. Run: python Tools/build-list-sync.py --by "<your session name>", then do what it cannot:'
              + " statuses and Waiting on lines, the page's comments, staged files, and docs an answer changes.")
    return 0


def run(by, dry):
    pm, by_row, mrecs = gather()
    c = claim()
    with c.Lock(c.REAL_WORKLIST):
        wl = c.read(c.REAL_WORKLIST)
        new, report, pending = apply(wl, by_row, by=by, mrecs=mrecs)
        for line in report:
            print(line)
        if new == wl:
            print("Nothing to write: every recorded meeting is already in its rows." if not pending else
                  "Nothing written; the rows above are left for their holders.")
            return 0
        if dry:
            print("(dry run: nothing written)")
            return 0
        c.backup(c.REAL_WORKLIST)
        c.write(c.REAL_WORKLIST, new)
    print("Written. The Stop hook syncs GitHub; the judgement parts (statuses, Waiting on lines, the page's comments, "
          "staged files, docs) are the session's.")
    return 0


# ---------------------------------------------------------------- self-test

TEST_PAGE = """
<!-- <section class="meeting" id="m-0000" data-date="2000-01-01"> a header comment, never a meeting -->
<section class="meeting" id="m-1201" data-date="2026-12-01" data-minutes="30">
<h2>Tuesday 1 December &middot; 30 minutes</h2>
<article class="item" data-item="1" data-phase="during" data-who="daren" data-min="10" data-asks="guid:Application (client) ID">
  <p><strong>Entra registration.</strong> text</p><p class="holds">Holds up <b>VLC-1</b>.</p></article>
<article class="item" data-item="2" data-phase="during" data-who="daren" data-min="2" data-asks="host:Host name">
  <p><strong>Front end.</strong> text</p><p class="holds">Holds up <b>VLC-1</b>, and <b>UI-2</b>: deploys.</p></article>
<article class="item" data-item="5" data-phase="during" data-who="daren" data-min="2">
  <p><strong>Delete a secret.</strong></p></article>
</section>
<section class="meeting" id="m-1203" data-date="2026-12-03" data-minutes="60">
<h2>Thursday 3 December &middot; 60 minutes</h2>
<article class="item" data-item="E2" data-phase="before" data-who="edward" data-row="VLC-1" data-waits="1">
  <p><b>VLC-1</b> Fill in what Tuesday&rsquo;s answers give: the client ID.</p></article>
<article class="item" data-item="6" data-phase="during" data-who="daren" data-min="10">
  <p><strong>Postgres.</strong></p><p class="holds">Holds up <b>VLC-3</b> and <b>VLC-9</b>.</p></article>
</section>
"""

TEST_WORKLIST = """## Index
### VLC-1 — one

**Status:** ⏸ blocked &nbsp;&middot;&nbsp; **Need from you:** —

**Waiting on:** Daren

Body of VLC-1.

### UI-2 — two

**Status:** ⏸ blocked

Body of UI-2.

### VLC-3 — three

**Held by:** Other session [abc123] · C:/x · 2026-12-02T10:00Z

**Status:** ◐

**Waiting on:** item 6
"""


def _rec(done, done_in, at, answers=None, state=None, lines=None):
    return {"done": done, "done_in": done_in, "updated_at": at, "answers": answers or {},
            "check_state": state, "check_lines": lines or []}


def self_test():
    fails = []

    def ok(cond, what):
        print(("PASS  " if cond else "FAIL  ") + what)
        if not cond:
            fails.append(what)

    pm, pi = parse_page(TEST_PAGE)
    ok(list(pm) == ["m-1201", "m-1203"], "the commented-out section is not a meeting; two meetings parsed")
    ok(pm["m-1201"]["label"] == "Tuesday 1 December", "the meeting label is the h2 before the middle dot")
    it2 = next(i for i in pi if i["id"] == "2")
    ok(it2["rows"] == ["VLC-1", "UI-2"], "a Holds up line naming two rows gives both")
    ite2 = next(i for i in pi if i["id"] == "E2")
    ok(ite2["title"] == "Fill in what Tuesday\u2019s answers give" and ite2["rows"] == ["VLC-1"],
       "Edward's item: title from its first clause, row from data-row")
    ok(asks("guid:Application (client) ID")[0][0] == "application-client-id", "ask keys are slugged as VALC does")

    T1 = "2026-12-01T16:59:41.849480Z"
    mrecs = {"m-1201": {"updated_at": T1, "held_at": T1, "notes": "Daren builds the front end later."}}
    irecs = {"1": _rec(True, "m-1201", T1, {"application-client-id": "697fcf4a-b1c0-42ca-a2b4-14f7db4e1daa"}, "pass", ["ok"]),
             "2": _rec(False, None, T1),
             "5": _rec(True, "m-1201", T1)}
    by_row = blocks(pm, pi, mrecs, irecs)
    ok(set(by_row) == {"VLC-1", "UI-2"}, "item 5 names no row, so only VLC-1 and UI-2 get blocks")
    ok(pending_of(TEST_WORKLIST, by_row) == [("UI-2", "m-1201"), ("VLC-1", "m-1201")], "check: both rows pending before a fold")

    w1, rep1, _ = apply(TEST_WORKLIST, by_row, by="me")
    v1 = w1.split("### UI-2")[0]
    ok("- ☑ item 1, *Entra registration*: Application (client) ID `697fcf4a-b1c0-42ca-a2b4-14f7db4e1daa`" in v1,
       "a done item shows its answer")
    ok("- ☐ item 2, *Front end*: open, so VALC moves it to the next meeting" in v1, "an open item says it moves on")
    ok('- Meeting note: "Daren builds the front end later."' in v1, "the meeting note is carried")
    ok(v1.index("**Waiting on:** Daren") < v1.index("<!-- build-list-fold m-1201") < v1.index("Body of VLC-1."),
       "the block sits under Waiting on, above the body")
    u2 = w1.split("### UI-2")[1].split("### VLC-3")[0]
    ok(u2.index("**Status:**") < u2.index("<!-- build-list-fold m-1201") and "item 1," not in u2,
       "a row with no Waiting on gets it under Status, with only its own items")
    ok(pending_of(w1, by_row) == [], "check: nothing pending after the fold")

    w2, rep2, _ = apply(w1, by_row, by="me")
    ok(w2 == w1 and rep2 == [], "a second run changes nothing")

    wrapped = ("### VLC-4 — four\n\n**Status:** ⏸ blocked\n\n**Waiting on:** Daren, Build List **Postgres** and a VALC\n"
               "rebuild from main, for the live check.\n\nBody of VLC-4.\n")
    ww, _, _ = apply(wrapped, {"VLC-4": by_row["VLC-1"]}, by="me")
    ok("and a VALC\nrebuild from main, for the live check.\n\n<!-- build-list-fold m-1201" in ww
       and ww.index("<!-- /build-list-fold m-1201") < ww.index("Body of VLC-4."),
       "a Waiting on wrapped onto two lines stays whole; the block goes after its paragraph")

    w1crlf, _, _ = apply(TEST_WORKLIST.replace("\n", "\r\n"), by_row, by="me")
    ok(w1crlf == w1.replace("\n", "\r\n"), "CRLF endings are kept")

    T2 = "2026-12-01T18:00:00.000000Z"
    mrecs2 = {"m-1201": dict(mrecs["m-1201"], updated_at=T2)}
    irecs2 = dict(irecs, **{"2": _rec(True, "m-1201", T2, {"host-name": "fe.example"}, "warn", ["fe.example does not resolve yet."])})
    w3, rep3, _ = apply(w1, blocks(pm, pi, mrecs2, irecs2), by="me")
    v3 = w3.split("### UI-2")[0]
    ok(v3.count("<!-- build-list-fold m-1201 ") == 1 and T2 in v3 and T1 not in v3,
       "a later Update of the same meeting replaces its block in place")
    ok("(its test warned: fe.example does not resolve yet.)" in v3, "a warning is shown beside a done item")

    T3 = "2026-12-03T18:04:00.000000Z"
    mrecs3 = dict(mrecs2, **{"m-1203": {"updated_at": T3, "held_at": T3, "notes": None}})
    irecs3 = dict(irecs2, **{"E2": _rec(True, "m-1203", T3), "6": _rec(False, None, T3, state="fail", lines=["Postgres: refused."])})
    br3 = blocks(pm, pi, mrecs3, irecs3)
    w4, rep4, pend4 = apply(w3, br3, by="me")
    v4 = w4.split("### UI-2")[0]
    ok(v4.index("build-list-fold m-1203") < v4.index("build-list-fold m-1201"), "the newer meeting goes on top")
    ok("- ☑ E2, *Fill in what Tuesday\u2019s answers give*" in v4, "Edward's item is listed under its data-row")
    ok(any(r.startswith("VLC-3: held by Other session") for r in rep4) and ("VLC-3", "m-1203") in pend4,
       "a row held by another session is left for its holder and stays pending")
    ok(any(r.startswith("VLC-9: no section") for r in rep4), "a row with no section is reported, not pending")
    ok("build-list-fold" not in w4.split("### VLC-3")[1], "nothing is written into the held row")
    ok(pending_of(w4, br3) == [("VLC-3", "m-1203")], "check: only the held row is still pending")
    w5, _, _ = apply(w3, br3, by="Other session [abc123]")
    ok("its test failed, so it stays open: Postgres: refused." in w5.split("### VLC-3")[1],
       "the holder itself may fold into its row; a failed test is shown")

    # HK-54's live check, 2026-12-02: an Update pressed the evening before the meeting (held_at null) moves nothing.
    T0 = "2026-12-02T21:45:42.027819Z"
    early = blocks(pm, pi, {"m-1203": {"updated_at": T0, "held_at": None, "notes": None}},
                   dict(irecs, **{"E2": _rec(True, "m-1203", T0), "6": _rec(False, None, T0)}))
    e1 = "\n".join(l for _, _, ls in early.get("VLC-1", []) for l in ls)
    e3 = "\n".join(l for _, _, ls in early.get("VLC-3", []) for l in ls)
    ok("- ☐ item 6, *Postgres*: open; the meeting is still to come" in e3 and "moves it to the next meeting" not in e3,
       "an open item of a meeting not yet held stays that meeting's: " + e3)
    ok("recorded 2026-12-02 21:45Z, before the meeting (not held yet)" in e3, "the head says the meeting is not held yet")
    ok("- ☑ E2," in e1, "a done item of it is still shown done: " + e1)

    # HK-54's live check, 3 December: an item recorded again in the next meeting before the fold drops out of the
    # earlier meeting's coverage, and that meeting's old block in the row must not outlive it.
    mS = {"m-1201": {"updated_at": T2, "held_at": T2, "notes": None}, "m-1203": {"updated_at": T3, "held_at": T3, "notes": None}}
    iS = {"1": _rec(True, "m-1201", T2), "5": _rec(True, "m-1201", T2), "2": _rec(False, None, T3)}
    bS = blocks(pm, pi, mS, iS)
    ok(("UI-2", "m-1201") in pending_of(w1, bS, mS), "check: a superseded block nothing replaces is pending")
    wS, repS, pendS = apply(w1, bS, by="me", mrecs=mS)
    uS = wS.split("### UI-2")[1].split("### VLC-3")[0]
    ok("build-list-fold m-1201" not in uS and "build-list-fold m-1203" in uS
       and any(r.startswith("UI-2: m-1201 block removed") for r in repS),
       "the superseded block goes; the item's newer meeting is folded in: " + uS)
    ok("\n\n\n" not in uS, "removing a block leaves no double blank line")
    vS = wS.split("### UI-2")[0]
    ok(f"<!-- build-list-fold m-1201 {T2} -->" in vS, "a row the meeting still covers has its block replaced, not removed")
    ok(pending_of(wS, bS, mS) == [] and apply(wS, bS, by="me", mrecs=mS)[0] == wS, "check is clean after, and a rerun changes nothing")
    heldS = w1.replace("### UI-2 — two\n", "### UI-2 — two\n\n**Held by:** Other session [abc123] · C:/x · 2026-12-03T10:00Z\n", 1)
    wH, repH, pendH = apply(heldS, bS, by="me", mrecs=mS)
    ok("build-list-fold m-1201" in wH.split("### UI-2")[1].split("### VLC-3")[0] and ("UI-2", "m-1201") in pendH,
       "in a row another session holds, the superseded block is left for the holder and stays pending")

    broken = w4.replace("<!-- /build-list-fold m-1201 -->", "", 1)
    w6, rep6, pend6 = apply(broken, blocks(pm, pi, mrecs, irecs), by="me")
    ok(any("no closing marker" in r for r in rep6) and ("VLC-1", "m-1201") in pend6,
       "a block missing its closing marker is left alone and reported")

    # The write path, on a scratch file, through the claim tool's own atomic write.
    d = tempfile.mkdtemp(prefix="bls-")
    p = os.path.join(d, "WORKLIST.md")
    with open(p, "w", encoding="utf-8", newline="") as f:
        f.write(TEST_WORKLIST)
    with claim().Lock(p):
        claim().write(p, apply(claim().read(p), by_row, by="me")[0])
    ok(claim().read(p) == w1, "the scratch file holds exactly the folded text after the real write path")

    # VLC-395: the home's records, as Jackson writes them, read into the same shape psql gives.
    ok(norm_ts("2026-12-11T18:18:00Z") == "2026-12-11T18:18:00.000000Z"
       and norm_ts("2026-12-11T18:18:00.1234Z") == "2026-12-11T18:18:00.123400Z"
       and norm_ts("1797013080.500000000") == "2026-12-11T18:18:00.500000Z"
       and norm_ts(None) is None, "an Instant reads the same whether Jackson wrote text or seconds")
    ok(iso("2026-12-11 18:18:00.000000") == norm_ts("2026-12-11T18:18:00Z"),
       "the home's timestamps compare equal to psql's for the same instant (item_line matches item to meeting by it)")
    hm_, hi_ = records_from_home(
        {"m-1210": {"id": "m-1210", "heldAt": "2026-12-11T18:00:00Z", "notes": "n", "updatedAt": "2026-12-11T18:18:00Z"}},
        {"63": {"id": "63", "done": True, "doneIn": "m-1210", "answers": {"vault": "RapidRec-KV-QA"}, "checkState": "pass",
                "checkLines": ["ok"], "updatedAt": "2026-12-11T18:18:00Z"}})
    ok(hm_["m-1210"] == {"updated_at": "2026-12-11T18:18:00.000000Z", "held_at": "2026-12-11T18:00:00.000000Z", "notes": "n"}
       and hi_["63"]["done"] and hi_["63"]["done_in"] == "m-1210" and hi_["63"]["answers"] == {"vault": "RapidRec-KV-QA"}
       and hi_["63"]["check_lines"] == ["ok"], "the home's records read into load_records' shape")
    ok(to_copy({"a": {"updatedAt": "2026-12-01T00:00:00Z"}, "b": {"updatedAt": "2026-12-02T00:00:00Z"},
                "c": {"updatedAt": "2026-12-01T00:00:00Z"}},
               {"b": {"updatedAt": "2026-12-03T00:00:00Z"}, "c": {"updatedAt": "2026-11-30T00:00:00Z"}}) == ["a", "c"],
       "copy-to-home copies what the home lacks or holds older, never over a newer home record")
    xp = os.path.join(d, "valc.xml")
    with open(xp, "w", encoding="utf-8") as f:
        f.write('<arguments>-jar x.jar --valc.env=dev --valc.build-list.home-url=https://h.example:8443 '
                '--valc.build-list.home-vault-uri=https://kv.vault.azure.net/</arguments>')
    ok(xml_setting("valc.build-list.home-url", xp) == "https://h.example:8443"
       and xml_setting("valc.build-list.home-vault-uri", xp) == "https://kv.vault.azure.net/"
       and xml_setting("valc.build-list.page-file", xp) == "", "the two settings are read from valc.xml as VALC reads them")

    print(f"\n{len(fails)} failed" if fails else "\nall passed")
    return 1 if fails else 0


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--by", help="your session name, as ListAgents gives it; rows you hold are folded too")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--copy-to-home", action="store_true",
                    help="VLC-395, once at the cutover: copy the dev VALC's records into the home's where it has none"
                         " or older (with --dry-run: list them)")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if a.copy_to_home:
        return copy_to_home(a.dry_run)
    if a.check:
        return check()
    return run(a.by, a.dry_run)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]) or 0)
