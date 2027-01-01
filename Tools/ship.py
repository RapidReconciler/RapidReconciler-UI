#!/usr/bin/env python3
"""ship.py -- land a change on main without anybody sitting on CI.

    python Tools/ship.py [ship] [--title T] [--body-file F] [--timeout-min N] [--now] [--no-batch-test]
                         [--batch NAME]
                                      run from a worktree, after `git commit`; in Valc it QUEUES (VLC-445)
                                      unless --now, in a named batch (HK-60), after testing every batch in
                                      shipping order with it (HK-59), and only rows with a release:valc
                                      Verify after line (VLC-455)
    python Tools/ship.py queue [--drop BRANCH]   list the Valc queue by batch (or drop a branch); each VALC
                                      Release ships Batch 1
    python Tools/ship.py sync [--repo NAME] [--dry-run] [--quiet]
    python Tools/ship.py status       one line for the SessionStart hook
    python Tools/ship.py minutes [--refresh]  the Actions budget line (--refresh reads GitHub now)
    python Tools/ship.py install-task register the 5-minute sync task (this user)
    python Tools/ship.py --self-test

WHY THIS EXISTS (2026-12-17). Measured over the last 40 merged PRs per repo: Valc
`build and test` takes 8-13 minutes and Valc merges about 7 PRs a day; UI CI takes
30 seconds but 21 of its last 40 PRs were bot chores the session waited out; DB
CI takes 30-65 minutes on the dev-box runner. In every case a Claude session sat
on the wait, then spent several more turns on the after-merge steps (Dev sync,
main-clone fast-forward, branch cleanup). The owner: "I spend way too much time
waiting for commit processes and CI's."

So the waiting moves off the session:

  ship   pushes the branch, opens (or reuses) the PR, waits only until its checks
         have REGISTERED (about a minute), then hands the merge to GitHub with
         `gh pr merge --auto --squash --match-head-commit <sha>` and exits.
         GitHub merges when the ruleset's required checks pass, and never on a
         red or missing one -- which is the HK-8 / HK-15 class closed by the
         server rather than by discipline.

         It falls back to waiting in the FOREGROUND, the old gated flow written
         once in code, when GitHub cannot be trusted with the merge:
           * the repo has no required checks (no repo today; DB had none until
             its bump bot moved to a deploy key, the ruleset's one bypass,
             because a user account cannot give GITHUB_TOKEN a bypass -- HK-14);
           * auto-merge is off for the repo;
           * a check that is NOT required registered and has not passed. Auto-merge
             waits only for required checks, and a path-filtered gate (UI
             `fingerprint` and `cards`, Broker `upgrade-script`) can never be
             required: a filtered workflow does not report on a PR it skips, so
             requiring one blocks every other PR forever. DB's gates moved their
             filter into a `paths` job (pr_paths_match.py) so they report always.

         HK-57 (2026-12-20): it first refuses a branch, commit subject or title
         naming a live ◐ or ☐ row whose section does not say what it waits on
         once the PR merges (Verify after, More to ship, a Yours cell). A ◐ row
         holds every release cut, so a merged row that says nothing holds the
         cut it waits for; four did, the day the owner said "I don't want to
         keep fighting the same issues".

  queue  (VLC-445, 2026-12-20) Valc only. `ship` pushes the branch, opens NO pull request (Valc's `build and test`
         runs on pull_request only, so nothing builds) and records it in _ship/valc-queue.json. VALC's Release
         (ShipBatchService) merges every queued branch into one claude/batch-* PR, merges it once its checks pass,
         then cuts as before; its Valc Release page recommends Release and Deploy at 5 queued rows (VLC-448). `sync`
         drops an entry once a merged batch PR's body names its branch and sha, and deletes that branch on origin and locally.
         HK-57's refusal runs first, as for every repo. On top of it, a queued row's Verify after line must name the
         release:valc event, or the row holds the very Release that would ship it (VLC-362); `ship` says so.
         HK-59 (2026-12-21): before it pushes, `ship` builds the tree the Release will build (origin/main, every
         queued branch in queue order, then this one) in a throwaway worktree and runs on it the node suites
         `build and test` would select, read-trace gate included. A merge GitHub would refuse (more than one merge
         base: its /merges answered 409 where local git merged cleanly), a conflict, or a red suite refuses the
         queue and nothing is pushed. Local, so no Actions minutes. `--no-batch-test` skips it, loudly.
         VLC-471 (2026-12-23): a Valc change says what a tester opens and sees on QA, `--qa "Sales, Pricing: ..."` once per
         thing, or `--no-qa-check`. QA's checklist lists those lines; until then a batch read "9 queued changes" there and a
         compose-file change was an item nobody could check. A re-queue keeps what the branch said before.

  sync   what the session used to do after every merge, done by a scheduled task
         every 5 minutes instead (see install-task), for all six repos:
           * fetch;
           * fast-forward Dev to main on GitHub with a plain push, never forced
             (refused and reported when Dev has commits main lacks);
           * fast-forward each main clone that is on Dev or main, with
             `merge --ff-only`, which refuses rather than touch a dirty file the
             merge changes. Valc is skipped while a VALC rebuild is `building`,
             because the rebuild compiles the main clone as it stands (the
             2026-11-22 stale-sidebar build);
           * delete local claude/* branches whose tip equals a MERGED PR's
             headRefOid and that no worktree has checked out. A branch whose tip
             differs holds commits the PR never merged: kept and reported. A
             merged PR whose head carries a failing check is kept and reported
             LOUDLY, because that is a merge past red;
           * report worktrees whose branch has merged, so the session can be
             archived. Worktrees belong to sessions; sync never removes one;
           * write _ship/row-prs.json, the merged and open PRs naming each
             worklist row, which the worklist hook reads to name a row whose PR
             merged and that still says nothing (HK-57);
           * deploy the documentation site when main changed a published file
             (UI-271, docs_site_deploy.py). `ship.py docs` says what is live.

         Why a task and not the VALC rebuild script: the rebuild runs as SYSTEM,
         which has no GitHub credential to fetch with, and git run as SYSTEM in
         the owner's clone would leave SYSTEM-owned files. Why not a GitHub
         Action for the Dev sync: it bills a minute per merge on the private
         repos; a local push is free.

  status the sink (hard rule 5). Prints `!! SHIP SYNC ...` when the task has not
         run in 20 minutes, when any repo reported an error, or when a branch was
         merged past a failing check. Wired as a SessionStart hook.

  minutes (2026-12-18) the Actions budget line, printed by `status` and by `ship`.
         The plan includes $18 of Actions a month, 3,000 Linux minutes, for the
         five PRIVATE repos (the UI repo is public, so free). December ran at
         ~3,800 for the month, 87% of it Valc's `build and test` on PRs at ~10
         billed minutes each, so the number that decides the month is how many
         Valc PR builds a day. A full sync refreshes a tally in
         _ship/actions-minutes.json at most every 10 minutes: every run of the
         month, billed from its jobs (wall time rounded UP to the minute per job,
         Windows at $0.010/$0.006, self-hosted and zero-step jobs free). That
         estimate matched GitHub's billing report per repo in November and
         VALC's Development Queue chip within 3% on 2026-12-18. It is read
         incrementally and time-boxed, so the 4-minute task limit holds even on
         the 1st of the month. `ship` reads the cache only; it never waits on it.
         A month listed in _ship/actions-overage-accepted.txt (the owner accepted
         paying past the allowance; 2026-12 was) prints its projected cost and
         never alarms. A new month alarms again until the owner rules on it.
         "Today" is the owner's day, US Eastern (owner 2026-12-20: "I am in
         the United States, EST. The per day allowances should be based on
         that"): the Valc PR count and today's spend against the 60/day cap
         start at Eastern midnight. The line also says how far the month is
         from the floor VALC releases and deploys may run down to (250 left,
         same ruling: "I am OK processing valc releases and deploys until
         there are 250 minutes left").

State lives in C:/source/repos/_ship/ (outside every repo, like HANDOFF.md).
"""
import argparse
import calendar
import contextlib
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

GH = r"C:\Program Files\GitHub CLI\gh.exe"
OWNER = "RapidReconciler"

# (github repo name, local directory name). They differ for the UI repo, which
# was renamed on GitHub while the clone kept its directory name. Same list as
# open-prs.py.
REPOS = [
    ("RapidReconciler-UI",     "RapidReconciler-AI"),
    ("RapidReconciler-Agent",  "RapidReconciler-Agent"),
    ("RapidReconciler-Valc",   "RapidReconciler-Valc"),
    ("RapidReconciler-DB",     "RapidReconciler-DB"),
    ("RapidReconciler-SSIS",   "RapidReconciler-SSIS"),
    ("RapidReconciler-Broker", "RapidReconciler-Broker"),
]

# Fixed, not derived from __file__: this script also runs from worktrees under
# _wt/, where "two parents up" is not the workspace.
WORKSPACE = Path(os.environ.get("RR_WORKSPACE", r"C:\source\repos"))
STATE_DIR = WORKSPACE / "_ship"
STATE_FILE = STATE_DIR / "sync-state.json"
LOG_FILE = STATE_DIR / "sync.log"
LOCK_FILE = STATE_DIR / "sync.lock"
VALC_REBUILD_STATUS = WORKSPACE / "RapidReconciler-Valc" / "build-state" / "valc-rebuild.status"
WORKLIST = WORKSPACE / "WORKLIST.md"
ROW_ID_RE = re.compile(r"\b(DAC|ISP|VLC|UI|HK)-(\d+)\b")
# HK-58: where a subject or a title NAMES a row, as opposed to mentioning one. Measured 2026-12-21 over the last 800
# subjects on main per repo: 1,077 of 1,113 that name a row do it in a closing "(VLC-441, VLC-443)" group and 15 at
# the start ("VLC-441: ...", "VLC-291 phases 2-3: ...", DB's "fix(dac): DAC-13 is finished"). The rest add a group for
# a second row ("... (VLC-350); drafter ... (VLC-349)", "(DAC-13 chunk 15)", "(UI-284, part 2)") or mention one in
# passing ("over VLC-205's two days", "holds only UI-211"), which named no row being shipped. Over all 1,301 PRs of the
# six repos (gh pr list --state all), this reader drops 6 of the old one's mentions and adds none: 3 passing mentions
# and 3 closed DB rows named mid-subject in the old inline style. No live row loses a PR.
_ROW_ID = r"(?:DAC|ISP|VLC|UI|HK)-\d+"
_ROW_LIST = r"%s(?:\s*(?:,|;|/|&|\+|\band\b)\s*%s)*" % (_ROW_ID, _ROW_ID)
ROW_GROUP_RE = re.compile(r"\(\s*(%s[^()]*)\)" % _ROW_ID, re.IGNORECASE)          # a group that starts with a row
# A possessive at the start is a mention, not a label: "VLC-447's band test lifts queueRowsList ... (VLC-449)" queued
# VLC-449's branch with rows VLC-449 and VLC-447 (2026-12-21, found by HK-58's first real ship).
ROW_LEAD_RE = re.compile(r"^\s*(?:[A-Za-z]+(?:\([^)]*\))?!?:\s*)?(%s)(?!\d)(?!['\u2019]s\b)" % _ROW_LIST,
                         re.IGNORECASE | re.MULTILINE)   # a line that does, after type(scope):

TASK_NAME = "RR Ship Sync"
TASK_MINUTES = 5
STALE_MINUTES = 20
LOCK_STALE_SECONDS = 600
LOG_KEEP_LINES = 2000

MINUTES_FILE = STATE_DIR / "actions-minutes.json"
# One YYYY-MM per line: months the owner has accepted paying past the allowance (2026-12, ruled 2026-12-18:
# "Accept overage"). That month's line still prints, with the projected cost, but is not an alarm.
OVERAGE_ACCEPTED_FILE = STATE_DIR / "actions-overage-accepted.txt"
LINUX_USD = 0.006
PRIVATE_REPOS = [r for r, _ in REPOS if r != "RapidReconciler-UI"]   # the public UI repo bills nothing
INCLUDED_MINUTES = 3000              # $18 included (GitHub Pro) / $0.006 per Linux minute
RATE_WINDOWS = 10 / 6                # $0.010 a Windows minute, as Linux minutes
RATE_MACOS = 62 / 6                  # $0.062
MINUTES_REFRESH_MINUTES = 10
MINUTES_TIME_BOX = 90                # seconds of per-run job reads in one sync pass
MINUTES_STALE_MINUTES = 30
VALC_PR = ("RapidReconciler-Valc", "build and test", "pull_request")
DAILY_CAP = 60                       # billed minutes a US Eastern day (owner 2026-12-19, from 2026-12-20)
RELEASE_FLOOR = 250                  # VALC releases and deploys go on until this many are left (owner 2026-12-20)


def eastern_midnight(now):
    """The UTC instant of the last US Eastern midnight at or before `now` (aware).

    Computed from the US rule (DST from the second Sunday of March, 2:00 EST, to the first Sunday
    of November, 2:00 EDT) because this box's Python has no tzdata, so zoneinfo cannot name the
    zone. On a changeover day the offset at `now` is not the offset at that day's midnight (on
    8 March 2026 noon is EDT, midnight was EST), so the date comes from now's offset and the
    instant from the midnight's own."""
    def nth_sunday(year, month, n):
        first = datetime(year, month, 1, tzinfo=timezone.utc)
        return first.replace(day=1 + (6 - first.weekday()) % 7 + 7 * (n - 1))

    def offset_at(u):
        dst_on = nth_sunday(u.year, 3, 2).replace(hour=7)      # 2:00 EST = 07:00 UTC
        dst_off = nth_sunday(u.year, 11, 1).replace(hour=6)    # 2:00 EDT = 06:00 UTC
        return -4 if dst_on <= u < dst_off else -5
    u = now.astimezone(timezone.utc)
    local = datetime.fromtimestamp(u.timestamp() + offset_at(u) * 3600, timezone.utc)
    midnight_local = local.replace(hour=0, minute=0, second=0, microsecond=0)
    # 05:00 UTC on that date is within an hour of the midnight either way, and never in a changeover.
    probe = midnight_local.replace(hour=5)
    return datetime.fromtimestamp(midnight_local.timestamp() - offset_at(probe) * 3600, timezone.utc)

# VLC-445 (owner 2026-12-20: "Is it possible to combine the valc pr's to save minutes?", then "I would like the
# release, deploy buttons to drive it ... Still need them batched", then "5 rows or 2 days"). Valc ran 95 PR builds in
# the 8 days to 12-20, one PR per change at ~8 billed minutes each. `build and test` triggers on pull_request only, so a
# pushed branch with no PR builds nothing. So in these repos `ship` QUEUES: it pushes the branch and writes it here, and
# VALC's Release (ShipBatchService) merges every queued branch into one batch PR, waits for its checks, squash-merges
# it, then cuts as before. This script is the queue file's only writer; VALC only reads it.
QUEUE_REPOS = {"RapidReconciler-Valc"}
QUEUE_FILE = STATE_DIR / "valc-queue.json"
QUEUE_LOCK = STATE_DIR / "valc-queue.lock"
BATCH_PREFIX = "claude/batch-"
# One line per branch a batch PR carries, written by VALC in the PR body (ShipBatchService.MARK). Keep in step.
BATCH_MARK = re.compile(r"(?m)^ship-queue: (\S+) ([0-9a-f]{40})[ \t]*$")
# VALC's Valc Release page recommends Release and Deploy at this many queued rows, and at nothing else (VLC-448, owner 2026-12-21:
# "I do not want to release until we get to 5 rows", then "5 rows only"; VLC-445's 2-day trigger is gone).
# VALC: ShipQueueService.RECOMMEND_ROWS. Keep the two in step.
RECOMMEND_ROWS = 5

PASSING = {"success", "skipped", "neutral"}
NO_WINDOW = 0x08000000 if os.name == "nt" else 0   # CREATE_NO_WINDOW: the task runs every 5 min in the owner's session
FOOTER = "\n\n\U0001F916 Generated with [Claude Code](https://claude.com/claude-code)\n"


# --------------------------------------------------------------------------- process helpers

# 2026-12-26: the dev box slows ten to eighty times when its burst runs out, and its size is fixed. `--patience N` gives every
# command N times its usual limit. The same tests run and the same results pass or fail; only the waiting changes.
PATIENCE = 1


def run(cmd, cwd=None, timeout=180, stdin_text=None, env_extra=None):
    timeout = timeout * PATIENCE
    env = dict(os.environ)
    # Never let a credential prompt open from an unattended run.
    env.update({"GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"})
    env.update(env_extra or {})
    try:
        p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=timeout, creationflags=NO_WINDOW, env=env,
                           input=stdin_text)
        return p.returncode, p.stdout or "", p.stderr or ""
    except subprocess.TimeoutExpired:
        return 124, "", "timed out after %ds" % timeout
    except FileNotFoundError as e:
        return 127, "", str(e)


def first_line(s):
    for line in (s or "").splitlines():
        if line.strip():
            return line.strip()
    return ""


def git(path, *args, timeout=180):
    return run(["git", "-C", str(path)] + list(args), timeout=timeout)


def git_out(path, *args):
    rc, out, _ = git(path, *args)
    return out.strip() if rc == 0 else None


class GitFailed(RuntimeError):
    """A git command whose answer decides something did not run. Never an empty answer (HK-62)."""


def git_must(path, *args, ok=(0,), timeout=180):
    """git_out for an answer that decides something: raises GitFailed where git_out returns None. On 2026-12-23 a git
    call failed on a loaded box and ship.py read it as "no commits", so it said there was nothing to ship."""
    rc, out, err = git(path, *args, timeout=timeout)
    if rc not in ok:
        raise GitFailed("`git %s` failed (exit %d): %s" % (" ".join(args), rc, first_line(err or out) or "no message"))
    return out.strip()


def merge_bases(path, sha):
    """Exit 1 is git's answer for "no common commit"; anything else but 0 is a failure."""
    return git_must(path, "merge-base", "--all", "HEAD", sha, ok=(0, 1)).split()


def gh(*args, timeout=90):
    return run([GH] + list(args), timeout=timeout)


def gh_json(*args, timeout=90):
    rc, out, err = gh(*args, timeout=timeout)
    if rc != 0:
        return None, first_line(err or out) or "gh exit %d" % rc
    try:
        return json.loads(out or "null"), None
    except json.JSONDecodeError as e:
        return None, "unparseable JSON from gh: %s" % e


def now_utc():
    return datetime.now(timezone.utc)


# --------------------------------------------------------------------------- pure logic (self-tested)

def github_repo_from_url(url):
    """Remote URL -> (repo name, error). Refuses Bitbucket outright."""
    url = (url or "").strip()
    if "bitbucket" in url.lower():
        return None, ("this is a Bitbucket remote. Nothing is ever published there "
                      "(feedback_never_publish_to_bitbucket): commit locally and stop.")
    m = re.search(r"github\.com[/:]%s/([A-Za-z0-9._-]+?)(?:\.git)?/?$" % OWNER, url)
    if not m:
        return None, "remote %r is not a %s GitHub repository" % (url, OWNER)
    return m.group(1), None


def verdict(runs):
    """-> (state, failing, pending). state is pass | pending | fail.

    Fails fast: a completed check that did not pass is a stop even while others
    still run. A completed check with no conclusion is treated as failing."""
    pending = sorted({r["name"] for r in runs if r.get("status") != "completed"})
    failing = sorted({r["name"] for r in runs
                      if r.get("status") == "completed" and (r.get("conclusion") or "") not in PASSING})
    if failing:
        return "fail", failing, pending
    if pending:
        return "pending", [], pending
    return "pass", [], []


def advisory(runs, required):
    """Checks auto-merge would NOT wait for: registered, not required, not yet passed."""
    req = set(required or [])
    return sorted({r["name"] for r in runs
                   if r["name"] not in req
                   and not (r.get("status") == "completed" and (r.get("conclusion") or "") in PASSING)})


def choose_mode(required, auto_merge_allowed, advisory_names):
    """-> (mode, reason). mode is 'auto' or 'foreground'."""
    if not required:
        return "foreground", "the repo requires no checks on main, so GitHub would merge without waiting"
    if not auto_merge_allowed:
        return "foreground", "auto-merge is turned off for this repo"
    if advisory_names:
        return "foreground", ("check(s) %s are not required, and auto-merge would not wait for them"
                              % ", ".join(advisory_names))
    return "auto", "GitHub merges when %s pass" % ", ".join(required)


def parse_worktrees(porcelain):
    """`git worktree list --porcelain` -> {branch name: worktree path}, plus prunable paths."""
    out, prunable = {}, []
    path = branch = None
    is_prunable = False
    for line in (porcelain or "").splitlines() + [""]:
        if not line.strip():
            if path and branch:
                out[branch] = path
            if path and is_prunable:
                prunable.append(path)
            path = branch = None
            is_prunable = False
        elif line.startswith("worktree "):
            path = line[len("worktree "):].strip()
        elif line.startswith("branch refs/heads/"):
            branch = line[len("branch refs/heads/"):].strip()
        elif line.startswith("prunable"):
            is_prunable = True
    return out, prunable


def branch_decision(name, oid, checked_out_at, merged_prs, failing_checks):
    """Decide what sync does with one local claude/* branch.

    merged_prs: {branch name: [(pr number, headRefOid), ...]} for MERGED PRs.
    failing_checks(pr, oid) -> list of failing check names, or None when unknown.
    -> (action, reason). action is leave | keep | worktree | delete | alarm."""
    prs = merged_prs.get(name)
    if not prs:
        return "leave", None
    matched = [num for num, head in prs if head == oid]
    if not matched:
        return "keep", "tip %s is not the head of merged PR #%s: it holds commits that PR never merged" % (
            oid[:7], prs[0][0])
    num = matched[0]
    failing = failing_checks(num, oid)
    if failing is None:
        return "keep", "#%s merged, but its checks could not be read; kept until they can" % num
    if failing:
        return "alarm", "#%s MERGED WITH FAILING CHECK(S): %s" % (num, ", ".join(failing))
    if checked_out_at:
        return "worktree", "#%s merged; %s can be archived" % (num, checked_out_at)
    return "delete", "#%s merged" % num


def render_status(state, now):
    """-> (lines, alarm). The SessionStart line(s)."""
    if not state:
        return (["!! SHIP SYNC HAS NEVER RUN: main clones and Dev are not being kept current. "
                 "Install it: python C:/source/repos/RapidReconciler-AI/Tools/ship.py install-task"], True)
    try:
        last = datetime.fromisoformat(state["last_run"])
    except Exception:
        return (["!! SHIP SYNC state is unreadable (%s)" % STATE_FILE], True)
    age = int((now - last).total_seconds() // 60)
    lines, alarm = [], False
    if age >= STALE_MINUTES:
        alarm = True
        lines.append("!! SHIP SYNC LAST RAN %d MIN AGO (the task runs every %d): main clones and Dev "
                     "may be behind main. Check the '%s' scheduled task." % (age, TASK_MINUTES, TASK_NAME))
    archivable = 0
    for repo, r in sorted((state.get("repos") or {}).items()):
        for e in r.get("errors") or []:
            alarm = True
            lines.append("!! SHIP SYNC %s: %s" % (repo, e))
        for a in r.get("alarms") or []:
            alarm = True
            lines.append("!! %s %s" % (repo, a))
        archivable += len(r.get("worktrees") or [])
    if not alarm:
        moved = ["%s %s" % (repo, r["clone"]) for repo, r in sorted((state.get("repos") or {}).items())
                 if (r.get("clone") or "").startswith("fast-forwarded")]
        tail = ("; " + "; ".join(moved)) if moved else "; every main clone current"
        lines.append("Ship sync: last run %d min ago%s." % (age, tail))
    if archivable:
        lines.append("Ship sync: %d worktree(s) hold a merged branch and can be archived "
                     "(python Tools/ship.py sync --dry-run lists them)." % archivable)
    return lines, alarm


def parse_iso(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def job_billed(job):
    """One job -> billed Linux-minute equivalents. job: started_at, completed_at, labels, steps (a count)."""
    if not job.get("started_at") or not job.get("completed_at") or not job.get("steps"):
        return 0.0   # never started, or a zero-step refusal/cancel: GitHub bills nothing
    labels = [str(l).lower() for l in job.get("labels") or []]
    if "self-hosted" in labels:
        return 0.0
    rate = RATE_WINDOWS if any("windows" in l for l in labels) else RATE_MACOS if any("macos" in l for l in labels) else 1.0
    secs = (parse_iso(job["completed_at"]) - parse_iso(job["started_at"])).total_seconds()
    return math.ceil(max(0.0, secs) / 60) * rate


def month_bounds(now):
    start = datetime(now.year, now.month, 1, tzinfo=timezone.utc)
    days = calendar.monthrange(now.year, now.month)[1]
    end = datetime.fromtimestamp(start.timestamp() + days * 86400, timezone.utc)
    return start, end


def overage_accepted(now):
    try:
        months = OVERAGE_ACCEPTED_FILE.read_text(encoding="utf-8").split()
    except Exception:
        return False
    return now.strftime("%Y-%m") in months


def tallied(cache):
    """Whether the cache holds a count. A month with no runs yet is a count of 0 once every repository was read
    (HK-66: from 00:00 UTC on 1 January 2027 the page said the next sync would write the figures, and none could);
    with a repository unread, no runs means not known."""
    return bool(cache) and (bool(cache.get("runs")) or (bool(cache.get("listed_at")) and not cache.get("errors")))


def month_runs(cache, now):
    """The cache's runs of now's UTC month, GitHub's billing month. It may also hold the evening before (HK-66)."""
    start = month_bounds(now)[0]
    return [r for r in cache["runs"].values() if parse_iso(r["created"]) >= start]


def budget_figures(cache, now, local_midnight=None):
    """The month's Actions figures, whole minutes, or None when there is no tally for now's month.

    The one calculation behind budget_summary's lines and VALC's Valc Release page (VLC-477, owner 2026-12-24: "The
    action minute counter should be there"). refresh_minutes writes them into the tally file as `figures`; VALC reads
    that and calculates nothing, so the page and `ship.py minutes` cannot disagree."""
    if not tallied(cache) or cache.get("month") != now.strftime("%Y-%m"):
        return None
    midnight = local_midnight or eastern_midnight(now)
    runs = list(cache["runs"].values())
    billed = [r for r in runs if r.get("billed") is not None]
    used = sum(r["billed"] for r in month_runs(cache, now) if r.get("billed") is not None)
    left = INCLUDED_MINUTES - used
    whole = lambda n: int(round(n))
    return {
        "month": cache["month"], "used": whole(used), "included": INCLUDED_MINUTES, "left": whole(left),
        "today": whole(sum(r["billed"] for r in billed if parse_iso(r["created"]) >= midnight)),
        "day_starts": midnight.astimezone(timezone.utc).isoformat(), "day_cap": DAILY_CAP,
        "release_floor": RELEASE_FLOOR, "to_go": whole(max(0.0, left - RELEASE_FLOOR)),
        "untallied": len(runs) - len(billed), "stale_minutes": MINUTES_STALE_MINUTES,
    }


def budget_summary(cache, now, local_midnight=None, accepted=None):
    """-> (lines, alarm). The Actions budget line(s) from the minutes cache.

    Alarms when the last seven days' rate would use the allowance up before the month ends, or
    when it is already used, unless the owner accepted this month's overage (accepted; read from
    OVERAGE_ACCEPTED_FILE when None): then the line gives the projected cost and does not alarm.
    local_midnight (aware) starts "today" for the Valc PR count."""
    if accepted is None:
        accepted = overage_accepted(now)
    if not tallied(cache):
        unread = "; ".join((cache or {}).get("errors") or [])
        return (["Actions minutes: not tallied yet (%s)."
                 % ("could not read " + unread if unread else "a full `ship.py sync` builds it")], False)
    start, end = month_bounds(now)
    if cache.get("month") != now.strftime("%Y-%m"):
        return (["Actions minutes: the tally is for %s; the next full sync starts %s." % (
            cache.get("month"), now.strftime("%Y-%m"))], False)
    runs = list(cache["runs"].values())
    billed = [r for r in month_runs(cache, now) if r.get("billed") is not None]
    used = sum(r["billed"] for r in billed)
    untallied = sum(1 for r in runs if r.get("billed") is None)
    left = INCLUDED_MINUTES - used
    days_left = max(0.01, (end - now).total_seconds() / 86400)
    per_day = left / days_left
    cutoff = max(start, datetime.fromtimestamp(now.timestamp() - 7 * 86400, timezone.utc))
    window = max(0.01, (now - cutoff).total_seconds() / 86400)
    recent = [r for r in billed if parse_iso(r["created"]) >= cutoff]
    rate = sum(r["billed"] for r in recent) / window
    is_valc_pr = lambda r: (r.get("repo"), r.get("workflow"), r.get("event")) == VALC_PR
    other_rate = sum(r["billed"] for r in recent if not is_valc_pr(r)) / window
    valc = [r["billed"] for r in billed if is_valc_pr(r) and r["billed"] > 0]
    each = sum(valc) / len(valc) if valc else 0.0
    midnight = local_midnight or eastern_midnight(now)
    today = sum(1 for r in runs if is_valc_pr(r) and parse_iso(r["created"]) >= midnight)
    fig = budget_figures(cache, now, midnight)

    month = now.strftime("%b")
    if accepted:
        projected = used + rate * days_left
        over = max(0.0, projected - INCLUDED_MINUTES)
        first = ("Actions minutes (%s, overage accepted): %s of %s used; last 7 days %s/day, so about %s for the "
                 "month%s." % (month, fmt_n(used), fmt_n(INCLUDED_MINUTES), fmt_n(rate), fmt_n(projected),
                               ", about $%.2f past the included $18" % (over * LINUX_USD) if over else
                               ", inside the allowance"))
        lines = [first]
        if each:
            lines.append("Actions minutes: Valc PR builds today: %d, about %s min each (one PR per batch of rows, "
                         "one push per PR)." % (today, fmt_n(each)))
        return lines + _minutes_notes(cache, now, untallied), False
    alarm = used > INCLUDED_MINUTES or rate > per_day
    head = "!! ACTIONS MINUTES" if alarm else "Actions minutes"
    if used > INCLUDED_MINUTES:
        first = ("%s (%s): %s of %s used, past the allowance. Overage is billed at $0.006 a minute, or CI "
                 "stops (and every ruleset blocks merges) if the spending limit is $0."
                 % (head, month, fmt_n(used), fmt_n(INCLUDED_MINUTES)))
    else:
        first = ("%s (%s): %s of %s used; %s left = %s/day for %.1f days. Last 7 days: %s/day"
                 % (head, month, fmt_n(used), fmt_n(INCLUDED_MINUTES), fmt_n(left), fmt_n(per_day), days_left,
                    fmt_n(rate)))
        if rate > per_day and rate > 0:
            out = datetime.fromtimestamp(now.timestamp() + left / rate * 86400, timezone.utc)
            first += ", which uses it up about %s" % out.strftime("%b %d").replace(" 0", " ")
        first += "."
    lines = [first]
    if each:
        allow = max(0.0, per_day - other_rate) / each
        lines.append("Actions minutes: Valc PR builds today: %d. Each costs about %s min, so the rest of the month "
                     "allows about %s a day (one PR per batch of rows, one push per PR)."
                     % (today, fmt_n(each), fmt_n(math.floor(allow))))
    lines.append("Actions minutes: today (US Eastern) %s billed of the %d/day cap; VALC releases and deploys may "
                 "run until %d are left (%s to go)."
                 % (fmt_n(fig["today"]), fig["day_cap"], fig["release_floor"], fmt_n(fig["to_go"])))
    return lines + _minutes_notes(cache, now, untallied), alarm


def _minutes_notes(cache, now, untallied):
    notes = []
    if untallied:
        notes.append("%d run(s) not tallied yet" % untallied)
    try:
        age = int((now - parse_iso(cache["listed_at"])).total_seconds() // 60)
        if age >= MINUTES_STALE_MINUTES:
            notes.append("tally is %d min old" % age)
    except Exception:
        notes.append("tally age unknown")
    for e in cache.get("errors") or []:
        notes.append("read error: %s" % e)
    return ["Actions minutes: (%s)" % "; ".join(notes)] if notes else []


def fmt_n(n):
    return "{:,}".format(int(round(n)))


# --------------------------------------------------------------------------- GitHub reads

def required_checks(repo):
    data, err = gh_json("api", "repos/%s/%s/rules/branches/main" % (OWNER, repo))
    if err:
        return None, err
    names = set()
    for rule in data or []:
        if rule.get("type") == "required_status_checks":
            for c in (rule.get("parameters") or {}).get("required_status_checks") or []:
                if c.get("context"):
                    names.add(c["context"])
    return sorted(names), None


def auto_merge_allowed(repo):
    data, err = gh_json("api", "repos/%s/%s" % (OWNER, repo))
    if err:
        return None, err
    return bool(data.get("allow_auto_merge")), None


def check_runs(repo, sha):
    data, err = gh_json("api", "repos/%s/%s/commits/%s/check-runs?per_page=100" % (OWNER, repo, sha))
    if err:
        return None, err
    return [{"name": r.get("name"), "status": r.get("status"), "conclusion": r.get("conclusion")}
            for r in (data or {}).get("check_runs", [])], None


def pr_view(repo, pr):
    return gh_json("pr", "view", str(pr), "-R", "%s/%s" % (OWNER, repo), "--json",
                   "number,state,headRefOid,mergeStateStatus,autoMergeRequest,url")


def merged_prs(repo):
    data, err = gh_json("pr", "list", "-R", "%s/%s" % (OWNER, repo), "--state", "merged",
                        "--limit", "300", "--json", "number,headRefName,headRefOid")
    if err:
        return None, err
    out = {}
    for p in data or []:
        out.setdefault(p["headRefName"], []).append((p["number"], p["headRefOid"]))
    return out, None


def failing_checks_on(repo):
    def f(_num, oid):
        runs, err = check_runs(repo, oid)
        if err:
            return None
        return verdict(runs)[1] if runs else []
    return f


# --------------------------------------------------------------------------- ship

def say(msg):
    print(msg, flush=True)


def settle(repo, pr, sha, max_wait=180, quiet=30, poll=10):
    """Wait until the head sha's check set stops growing. -> (runs, problem)."""
    start = time.time()
    last_names, stable_since = None, None
    while True:
        runs, err = check_runs(repo, sha)
        if err:
            say("  (could not read checks: %s)" % err)
            runs = None
        if runs:
            names = sorted(r["name"] for r in runs)
            if names != last_names:
                last_names, stable_since = names, time.time()
            elif time.time() - stable_since >= quiet:
                return runs, None
        else:
            view, _ = pr_view(repo, pr)
            if view and view.get("mergeStateStatus") == "DIRTY":
                return [], "the PR conflicts with main, and a conflicted PR never gets checks"
        if time.time() - start >= max_wait:
            if runs:
                return runs, None
            return [], "no check registered within %ds" % max_wait
        time.sleep(poll)


def land_foreground(repo, pr, sha, branch, required, timeout_min, path):
    """The old gated flow, once, in code: wait for every check, merge only on green."""
    say("Waiting for every check on %s (up to %d min). Leave this running or interrupt it: "
        "the PR stays open either way." % (sha[:7], timeout_min))
    deadline = time.time() + timeout_min * 60
    last_names, stable = None, 0
    while True:
        runs, err = check_runs(repo, sha)
        if err:
            say("  (could not read checks: %s)" % err)
        elif runs:
            state, failing, pending = verdict(runs)
            if state == "fail":
                say("STOP: check(s) failed on #%s: %s. Not merged; merging past red is never "
                    "Claude's call." % (pr, ", ".join(failing)))
                return 2
            names = sorted(r["name"] for r in runs)
            missing = [n for n in required if n not in names]
            stable = stable + 1 if names == last_names else 0
            last_names = names
            if state == "pass" and not missing and stable >= 1:
                break
        if time.time() > deadline:
            say("Still pending after %d min. #%s is left open." % (timeout_min, pr))
            return 8
        time.sleep(20)

    rc, out, err = gh("pr", "merge", str(pr), "-R", "%s/%s" % (OWNER, repo), "--squash",
                      "--match-head-commit", sha, timeout=120)
    view, _ = pr_view(repo, pr)
    if rc != 0 and not (view and view.get("state") == "MERGED"):
        say("Merge refused: %s. #%s is left open." % (first_line(err or out), pr))
        return 1
    say("Merged #%s at %s." % (pr, sha[:7]))
    # The repo setting deletes the head branch; this covers a repo without it.
    git(path, "push", "origin", "--delete", branch)
    return 0


def bookkeeping():
    """worklist_bookkeeping.py, beside this file."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import worklist_bookkeeping
    return worklist_bookkeeping


def rows_named(*texts, branch=None):
    """The worklist row ids a branch name, then commit subjects or a title, name: in order, once each.

    A branch name is read whole (``claude/vlc-444-6004e15e``). A subject or title names a row only in a parenthesised
    group that starts with a row id, anywhere in it, or at the start of one of its lines, after an optional
    ``type(scope):`` (HK-58): "Build List item 2 holds only UI-211 (VLC-446)" ships VLC-446, not UI-211."""
    out = []

    def add(fragment):
        for m in ROW_ID_RE.finditer((fragment or "").upper()):
            rid = "%s-%s" % (m.group(1), int(m.group(2)))
            if rid not in out:
                out.append(rid)

    add(branch)
    for t in texts:
        t = t or ""
        named = sorted([(m.start(), m.group(1)) for m in ROW_LEAD_RE.finditer(t)]
                       + [(m.start(), m.group(1)) for m in ROW_GROUP_RE.finditer(t)])
        for _, fragment in named:
            add(fragment)
    return out


def rows_unready(branch, subjects, text=None):
    """HK-57. ([problem, ...], note) for the live rows this ship names that say nothing about what happens once it
    merges. A worklist that cannot be read is a note, never a silent pass, and never a refusal: the push still goes."""
    ids = rows_named(*subjects, branch=branch)
    if not ids:
        return [], None
    try:
        if text is None:
            text = WORKLIST.read_text(encoding="utf-8").replace("\r\n", "\n")
        return [p for _, p in bookkeeping().unready_rows(text, ids)], None
    except Exception as e:
        return [], "Note: rows %s were not checked for an after-merge line (%s: %s)." % (
            ", ".join(ids), type(e).__name__, e)


ROW_PRS_FILE = STATE_DIR / "row-prs.json"
ROW_PRS_LIMIT = 200


def row_prs(listings):
    """{row id: {"merged": ["Valc#1274", ...], "open": [...]}} from each repo's PR listing, which names a row in its
    title or head branch. Closed-unmerged PRs name nothing. Oldest first, so the last entries are the newest."""
    out = {}
    for repo, prs in listings.items():
        short = repo.replace("RapidReconciler-", "")
        for p in sorted(prs or [], key=lambda p: p.get("number") or 0):
            state = (p.get("state") or "").upper()
            key = "merged" if state == "MERGED" else "open" if state == "OPEN" else None
            if not key:
                continue
            for rid in rows_named(p.get("title"), branch=p.get("headRefName")):
                out.setdefault(rid, {"merged": [], "open": []})[key].append("%s#%s" % (short, p["number"]))
    return out


def write_row_prs():
    """HK-57: which merged and open PRs name each row, for the worklist hook's stale-row check. A repo that cannot be
    listed fails the write (the hook then reports the file's age) rather than write a map missing that repo's PRs."""
    listings = {}
    for repo, _ in REPOS:
        data, err = gh_json("pr", "list", "-R", "%s/%s" % (OWNER, repo), "--state", "all", "--limit",
                            str(ROW_PRS_LIMIT), "--json", "number,title,headRefName,state")
        if err:
            raise RuntimeError("%s: %s" % (repo, err))
        listings[repo] = data
    ROW_PRS_FILE.write_text(json.dumps({"written": now_utc().isoformat(), "rows": row_prs(listings)}, indent=1),
                            encoding="utf-8")


# HK-68: a check that needs an app bundle QA does not have yet. VALC refuses Pass while any line is unticked, so one such
# line holds a finished VALC version for a bundle it has nothing to do with (v8.0.47, 2027-01-01).
QA_WAITS_ON_BUNDLE = re.compile(
    r"\b(?:next|new|another|draft|untested|undeployed)\s+(?:app\s+)?bundle\b"
    r"|\bbundle\b[^.:;]{0,30}\b(?:not yet|under test|in test|yet to|to roll out)\b"
    r"|\bnot (?:yet )?rolled out\b", re.I)
QA_SETUP_WAITS = re.compile(r"\b(?:wait(?:s|ing)?|once|until|after the next|when the next)\b", re.I)
QA_FORM = ('--qa "<page>: <what a tester sees> | ready" when QA can run it as soon as the version arrives, or '
           '"... | first: <what the tester sets up>"')


def qa_line_of(raw):
    """HK-68 -> (the checklist's line, refusal). The line says whether QA can run it on arrival; a setup step stays on it."""
    text, bar, how = raw.rpartition("|")
    text, how = text.strip(), how.strip()
    if not bar:
        return None, 'this check does not say whether QA can run it: "%s". Write %s.' % (raw, QA_FORM)
    if not text:
        return None, "a --qa line is empty."
    if how.lower() == "ready":
        line = text
    elif how.lower().startswith("first:") and how[6:].strip():
        setup = how[6:].strip()
        if QA_SETUP_WAITS.search(setup):
            return None, ('"first:" is something the tester does, not something to wait for: "%s". Leave the check out, and '
                          "put it on the row's **Verify after:** line." % setup)
        line = "%s (first: %s)" % (text, setup)
    else:
        return None, 'after the | goes "ready" or "first: <what the tester sets up>", not "%s".' % how
    return line, None


def qa_waits_refusal(lines):
    """A line that waits for an app bundle belongs to that bundle's checks: its row's Verify line names the event."""
    for line in lines:
        if QA_WAITS_ON_BUNDLE.search(line):
            return ('this check needs an app bundle QA does not have yet: "%s". Leave it out, and put it on the row: '
                    "**Verify after:** release:ui after <QA's version> on QA <check>." % line)
    return None


def qa_checks_of(qa, none, previous=None):
    """VLC-471 -> (the checks, refusal). `qa`: the --qa lines; `none`: --no-qa-check; `previous`: what the branch's queue
    entry said, kept by a re-queue that says nothing new. An empty list means nothing shows on QA."""
    lines = [re.sub(r"\s+", " ", q).replace("-->", "").strip() for q in qa or []]
    if lines and none:
        return None, "--qa and --no-qa-check contradict each other."
    if none:
        return [], None
    if lines:
        if not all(lines):
            return None, "a --qa line is empty."
        done = []
        for raw in lines:
            line, refusal = qa_line_of(raw)
            if refusal:
                return None, refusal
            done.append(line)
        refusal = qa_waits_refusal(done)
        return (None, refusal) if refusal else (done, None)
    if previous is not None:
        refusal = qa_waits_refusal(previous)
        return (None, refusal) if refusal else (list(previous), None)
    return None, ("say what QA checks (VLC-471): %s, once per thing, or --no-qa-check when nothing shows on QA." % QA_FORM)


def qa_block(checks):
    """The pull request body's block. ShipBatchService.qaBlock writes the same one, qa_checklist_notes.py reads both."""
    return "<!-- qa-checks\n%s-->\n" % "".join("- %s\n" % c for c in checks)


def cmd_ship(args):
    try:
        return _cmd_ship(args)
    except GitFailed as e:
        say("Stopped: %s. That says nothing about the branch, which is not shipped. Run ship.py again." % e)
        return 1


def _cmd_ship(args):
    path = git_out(Path.cwd(), "rev-parse", "--show-toplevel")
    if not path:
        say("Not inside a git repository.")
        return 1
    repo, err = github_repo_from_url(git_out(path, "remote", "get-url", "origin"))
    if err:
        say("Refusing: " + err)
        return 1
    branch = git_out(path, "branch", "--show-current")
    if not branch or branch in ("main", "Dev"):
        say("Refusing: ship from a worktree branch (claude/<row-id>-<sha>), not %r. The main "
            "clone must stay on Dev for the sync to fast-forward it." % (branch or "a detached HEAD"))
        return 1

    git_must(path, "fetch", "-q", "origin", "main")     # an old origin/main would answer the next line wrongly
    commits = git_must(path, "rev-list", "--reverse", "origin/main..HEAD").split()
    if not commits:
        say("Nothing to ship: %s has no commits that origin/main lacks." % branch)
        return 1
    sha = commits[-1]
    dirty = git_must(path, "status", "--porcelain", "--untracked-files=no")
    if dirty:
        say("Note: these tracked changes are NOT committed and will not ship:\n  " +
            dirty.replace("\n", "\n  "))

    subjects = [git_must(path, "log", "-1", "--format=%s", c) for c in commits]
    problems, note = rows_unready(branch, subjects + [args.title or ""])
    if note:
        say(note)
    if problems:
        say("Refusing (HK-57): a row this ships says nothing about what it waits on once it merges, so it would hold "
            "every release cut. In %s:\n  %s\nThen run ship.py again." % (WORKLIST, "\n  ".join(problems)))
        return 1

    if repo in PRIVATE_REPOS:
        # The budget line where the decision to open one more PR build is made. Cache only: never waits.
        say("\n".join(budget_summary(load_minutes(), now_utc())[0]))

    checks = None
    if repo in QUEUE_REPOS:
        try:
            before = [e for e in load_queue() if e.get("branch") == branch]
        except (RuntimeError, ValueError) as e:
            say("Refusing: %s." % e)
            return 1
        checks, refusal = qa_checks_of(args.qa, args.no_qa_check, before[0].get("qa_checks") if before else None)
        if refusal:
            say("Refusing: %s Nothing was pushed or queued." % refusal)
            return 1
    if repo in QUEUE_REPOS and not args.now:
        return cmd_queue_branch(args, path, repo, branch, commits, sha, checks)

    if repo == "RapidReconciler-UI":
        bodies = git_must(path, "log", "origin/main..HEAD", "--format=%B")
        say("Release-Note trailer: %s" % ("present" if re.search(r"(?m)^Release-Note:", bodies)
                                          else "none, so no release-notes entry"))

    rc, out, err = git(path, "push", "-u", "origin", "HEAD:refs/heads/%s" % branch, timeout=300)
    if rc != 0:
        say("Push refused: %s" % first_line(err or out))
        return 1

    existing, _ = gh_json("pr", "list", "-R", "%s/%s" % (OWNER, repo), "--head", branch,
                          "--state", "open", "--json", "number,autoMergeRequest")
    if existing:
        pr = existing[0]["number"]
        say("Reusing open PR #%s." % pr)
        if existing[0].get("autoMergeRequest"):
            # Re-armed below against the new head sha.
            gh("pr", "merge", str(pr), "-R", "%s/%s" % (OWNER, repo), "--disable-auto")
    else:
        if args.title:
            title = args.title
        elif len(commits) == 1:
            title = git_must(path, "log", "-1", "--format=%s", sha)
        else:
            say("%d commits: pass --title, because the PR title becomes the squash commit's "
                "subject on main." % len(commits))
            return 1
        if args.body_file:
            body = Path(args.body_file).read_text(encoding="utf-8")
        else:
            subjects = git_must(path, "log", "--reverse", "origin/main..HEAD", "--format=- %s")
            body = "Commits:\n\n" + subjects
        if "Generated with [Claude Code]" not in body:
            body = body.rstrip() + FOOTER
        if checks is not None:
            body = body.rstrip() + "\n\n" + qa_block(checks)
        fd, tmp = tempfile.mkstemp(suffix=".md")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(body)
        try:
            rc, out, err = gh("pr", "create", "-R", "%s/%s" % (OWNER, repo), "--base", "main",
                              "--head", branch, "--title", title, "--body-file", tmp,
                              *(["--label", "no-qa-check"] if checks == [] else []), timeout=120)
        finally:
            os.unlink(tmp)
        if rc != 0:
            say("PR create failed: %s" % first_line(err or out))
            return 1
        pr = first_line(out).rstrip("/").rsplit("/", 1)[-1]
        say("Opened %s" % first_line(out))

    required, rerr = required_checks(repo)
    allowed, aerr = auto_merge_allowed(repo)
    if rerr or aerr:
        say("Could not read the repo's merge rules (%s); waiting in the foreground." % (rerr or aerr))
        required, allowed = required or [], False

    say("Waiting for checks to register on %s ..." % sha[:7])
    runs, problem = settle(repo, pr, sha)
    if problem:
        if "conflicts" in problem:
            say("STOP: %s. Rebase the branch on origin/main and ship again." % problem)
            return 2
        if required:
            say("STOP: %s, but main requires %s. Something is wrong with the workflows; "
                "#%s is left open." % (problem, ", ".join(required), pr))
            return 3
        if not args.no_checks_expected:
            say("STOP: %s. This repo's PR gates are path-filtered, so that may be correct for this "
                "diff. Read the PR-triggered workflows' paths: filters, and when none matches, re-run "
                "with --no-checks-expected to merge. #%s is left open." % (problem, pr))
            return 3
    state, failing, _ = verdict(runs)
    if state == "fail":
        say("STOP: check(s) already failed on #%s: %s." % (pr, ", ".join(failing)))
        return 2

    mode, reason = choose_mode(required, allowed, advisory(runs, required))
    if mode == "auto":
        rc, out, err = gh("pr", "merge", str(pr), "-R", "%s/%s" % (OWNER, repo), "--auto",
                          "--squash", "--match-head-commit", sha, timeout=120)
        if rc != 0:
            say("Could not turn on auto-merge (%s); waiting in the foreground." % first_line(err or out))
        else:
            view, _ = pr_view(repo, pr)
            say("Auto-merge is on for #%s: %s. Nothing more to wait for here; the sync task "
                "fast-forwards Dev and the main clone after it merges, and a red check leaves the "
                "PR open (open-prs.py marks it FAILING)." % (pr, reason))
            if view and view.get("state") == "MERGED":
                say("(It has already merged.)")
            sync_repo_quietly(repo)
            return 0
    else:
        say("Foreground: %s." % reason)
    rc = land_foreground(repo, pr, sha, branch, required or [], args.timeout_min, path)
    if rc == 0:
        sync_repo_quietly(repo)
    return rc


# --------------------------------------------------------------------------- the ship queue (VLC-445)


def queue_upsert(entries, entry):
    """-> the entries with `entry` in place of any for its branch. A re-queue keeps the first queued_at, so the band's
    queue's age measures how long the row has waited, not when its last fix was pushed."""
    out, kept_at = [], None
    for e in entries:
        if e.get("branch") == entry["branch"]:
            kept_at = e.get("queued_at")
        else:
            out.append(e)
    if kept_at:
        entry = dict(entry, queued_at=kept_at)
    return out + [entry]


def queue_rows(entries):
    """-> (row IDs, count). An entry naming no row counts as one, so it is never invisible to the threshold."""
    rows, loose = [], 0
    for e in entries:
        ids = e.get("rows") or []
        if not ids:
            loose += 1
        for r in ids:
            if r not in rows:
                rows.append(r)
    return rows, len(rows) + loose


def queue_recommends(entries, now):
    """-> the recommendation sentence, or None. Same rule as VALC's page (ShipQueueService.recommend). VLC-458: per
    batch, and only Batch 1 ships, so only its rows count."""
    if not entries:
        return None
    rows, n = queue_rows(queue_batches(entries)[0][1])
    return "Batch 1 holds %d rows" % n if n >= RECOMMEND_ROWS else None


# VLC-458 / HK-60 (owner 2026-12-21: "So when we work the list, we no longer have to stop once the queue is full. We
# can stage multiple queues to save time. These should be \"smart batches\". For example, all of the sales work being
# done in the other session should be it's own batch."). Every entry names its batch; a Release ships Batch 1 only.
# VALC: ShipQueueService.DEFAULT_BATCH and Queue.batches(). Keep the name and the order rule in step.
DEFAULT_BATCH = "queue"
BATCH_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")


def batch_of(e):
    return (e.get("batch") or "").strip() or DEFAULT_BATCH


def queue_batches(entries):
    """-> [(name, [entries])] in shipping order: by the earliest queued_at among a batch's entries (a re-queue keeps its
    first), then by where the batch first appears in the file. Entries keep file order inside a batch, the order a
    Release merges them in."""
    by, order = {}, []
    for e in entries:
        n = batch_of(e)
        if n not in by:
            by[n] = []
            order.append(n)
        by[n].append(e)

    def key(n):
        ts = [parse_iso(e["queued_at"]) for e in by[n] if e.get("queued_at")]
        return (0, min(ts), order.index(n)) if ts else (1, None, order.index(n))
    return [(n, by[n]) for n in sorted(order, key=lambda n: (key(n)[0], key(n)[1] or now_utc(), key(n)[2]))]


def choose_batch(entries, branch, requested, stacked_on):
    """-> (batch name, None) or (None, refusal). `stacked_on` is [entry] of the queued branches this one's tip carries.

    Kept simple on purpose: the session names the batch (--batch), since it knows what its work belongs with; a batch
    derived from the worklist's chunks would be one batch per row. Two cases need no name: a branch queued before keeps
    its batch, and a branch stacked on a queued branch joins that branch's batch, which it must, because it carries
    those commits and would ship them early (an earlier batch) or after a Release already did (a later one)."""
    if requested is not None and not BATCH_NAME_RE.match(requested):
        return None, ("--batch %r is not a batch name: lower-case letters, digits and dashes, like release-band or sales."
                      % requested)
    inherited = sorted({batch_of(e) for e in stacked_on})
    if len(inherited) > 1:
        return None, ("this branch carries queued branches of %d batches (%s), so no single batch can ship it whole. "
                      "Rebuild it on one of them." % (len(inherited), ", ".join(inherited)))
    if inherited:
        if requested and requested != inherited[0]:
            return None, ("this branch carries %s, queued in batch %r, so it ships in that batch; --batch %s would ship "
                          "those commits apart from it." % (", ".join(e["branch"] for e in stacked_on), inherited[0],
                                                             requested))
        return inherited[0], None
    if requested:
        return requested, None
    mine = [e for e in entries if e.get("branch") == branch]
    if mine:
        return batch_of(mine[0]), None
    names = [n for n, _ in queue_batches(entries)]
    return None, ("name the batch this branch ships in: --batch NAME. %s A batch ships whole, one per Release, in "
                  "the order it was started; related rows go together (the sales session's work in one, the "
                  "release band's in another)." % (("Queued now: %s." % ", ".join(names)) if names else
                                                   "Nothing is queued, so any name starts Batch 1."))


def batch_neighbours(entries, branch, batch):
    """-> (before, after): [(branch, sha)] that ship before this branch, and after it, in shipping order. This branch
    goes at the end of its batch (queue_upsert puts a re-queue last; a new batch is started now, so it is last)."""
    rest = [e for e in entries if e.get("branch") != branch]
    mine = [e for e in entries if e.get("branch") == branch]
    # Its own entry orders its batch too: a re-queue keeps its first queued_at (queue_upsert), a new one is now.
    me = dict(mine[0] if mine else {"branch": branch, "sha": "", "queued_at": now_utc().isoformat()}, batch=batch)
    order = [n for n, _ in queue_batches(rest + [me])]
    by = dict(queue_batches(rest))
    before, after, seen = [], [], False
    for n in order:
        es = [(e["branch"], e["sha"]) for e in by.get(n, [])]
        if not seen:
            before += es
        else:
            after += es
        if n == batch:
            seen = True
    return before, after


def batch_shipped(prs):
    """Merged PRs (number, headRefName, headRefOid, body) -> {queued branch: [(batch PR, queued sha, batch head)]}."""
    out = {}
    for p in prs or []:
        if not str(p.get("headRefName") or "").startswith(BATCH_PREFIX):
            continue
        for m in BATCH_MARK.finditer(p.get("body") or ""):
            out.setdefault(m.group(1), []).append((p["number"], m.group(2), p.get("headRefOid")))
    return out


def queue_prune(entries, shipped, merged):
    """-> (entries still queued, [(entry, PR number)] that shipped). An entry ships when a merged batch carried its
    exact sha, or when its own PR merged at that sha (shipped with --now after queueing). A branch pushed again after
    the batch was built carries commits nobody merged, so it stays queued."""
    keep, gone = [], []
    for e in entries:
        hit = [n for n, s, _h in shipped.get(e["branch"], []) if s == e["sha"]] or \
              [n for n, s in (merged or {}).get(e["branch"], []) if s == e["sha"]]
        if hit:
            gone.append((e, hit[0]))
        else:
            keep.append(e)
    return keep, gone


def missing_verify_lines(rows, worklist_text):
    """-> {row: problem} for the live rows whose WORKLIST section would still hold VALC's Release once queued.

    HK-57's refusal (rows_unready) has already run: every live ◐ row here says SOMETHING about what happens after it
    merges. For a queued row only one answer works. A queued change merges when a Release merges its batch, so its
    `**Verify after:**` line must name release:valc, the line that turns the row status:verifying so
    DevelopmentPlanService.holdsRelease skips it (VLC-362). A More to ship line or a Yours cell passes HK-57 and still
    holds that very Release. The section and its Verify after line are read by worklist-to-issues.py's own parser, the
    one VALC's issue sync uses. Rows that are not live (closed, or no such row) are not judged."""
    m = bookkeeping().issues_module()
    live, sections = m.parse((worklist_text or "").replace("\r\n", "\n"))
    live_ids = {r["id"] for r in live}
    out = {}
    for r in rows:
        if r not in live_ids:
            continue
        v = m.verify_after(sections.get(r))
        if not v:
            out[r] = "has no **Verify after:** line, so it still holds VALC's Release (VLC-362)"
        elif not v.startswith("release:valc"):
            out[r] = ("reads **Verify after:** %s; a queued change reaches the dev box only when a Release merges its "
                      "batch, so release:valc is the event" % v.split()[0])
    return out


def load_queue():
    try:
        data = json.loads(QUEUE_FILE.read_text(encoding="utf-8"))
        return [e for e in data.get("entries") or [] if e.get("branch") and e.get("sha")]
    except FileNotFoundError:
        return []


def save_queue(entries):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = QUEUE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps({"entries": entries, "written": now_utc().isoformat()}, indent=1), encoding="utf-8")
    os.replace(str(tmp), str(QUEUE_FILE))


def with_queue(change):
    """Run change(entries) -> (entries, result) under the queue lock, writing the entries back. -> result, or raises."""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    deadline = time.time() + 30
    while True:
        try:
            fd = os.open(str(QUEUE_LOCK), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, str(os.getpid()).encode())
            os.close(fd)
            break
        except FileExistsError:
            try:
                if time.time() - QUEUE_LOCK.stat().st_mtime > 120:
                    QUEUE_LOCK.unlink()
                    continue
            except FileNotFoundError:
                continue
            if time.time() > deadline:
                raise RuntimeError("the queue lock %s has been held for 30 s" % QUEUE_LOCK)
            time.sleep(0.5)
    try:
        entries, result = change(load_queue())
        save_queue(entries)
        return result
    finally:
        try:
            QUEUE_LOCK.unlink()
        except FileNotFoundError:
            pass


def queue_summary(entries, now):
    rows, n = queue_rows(entries)
    if not entries:
        return "Ship queue: nothing queued for VALC's next Release."
    oldest = min(parse_iso(e["queued_at"]) for e in entries)
    hours = int((now - oldest).total_seconds() // 3600)
    rec = queue_recommends(entries, now)
    batches = queue_batches(entries)
    staged = "; ".join("Batch %d %s: %s" % (i + 1, name, ", ".join(queue_rows(es)[0]) or "%d branch(es)" % len(es))
                       for i, (name, es) in enumerate(batches))
    return ("Ship queue: %d row(s) queued for VALC's Releases (%s), %d branch(es), oldest %s. %s %s"
            % (n, ", ".join(rows) or "no row IDs", len(entries), "%dh" % hours if hours < 48 else "%dd" % (hours // 24),
               staged + ".",
               ("VALC's Valc Release page recommends Release and Deploy: %s." % rec) if rec
               else "Each Release ships Batch 1 as one PR; the Valc Release page recommends it once Batch 1 holds %d rows."
               % RECOMMEND_ROWS))


# HK-59 (owner 2026-12-21: "Do we need to shore up testing to prevent these failures?", then "No button or
# checkboxes. Better testing is the way to go."). Two batches failed that day although every branch had passed alone.
# #1294 went red on a suite VLC-447 added that lifts, by name, a function VLC-449 changed to call a new one: each
# branch passed apart, and only the merge met both. #1298 was built without VLC-449 because GitHub's /merges answered
# 409 to it: another queued branch had been merged into it, so it had two merge bases with the batch, and local
# `git merge` called the same merge clean (measured on a probe branch: the four one-base merges 201, that one 409).
# So before a branch is queued, this builds the tree VALC's Release will build and runs on it what CI would.
BATCH_SUITE_TIMEOUT = 1500   # seconds for run-all.js on the selected suites


def remove_tree(path):
    """rmtree that also removes git's read-only object files on Windows; ignore_errors alone left every self-test's
    throwaway repo in %TEMP% (2026-12-21, nine of them)."""
    import stat

    def writable_then_retry(func, p, *_):
        try:
            os.chmod(p, stat.S_IWRITE)
            func(p)
        except OSError:
            pass
    if sys.version_info >= (3, 12):
        shutil.rmtree(str(path), onexc=writable_then_retry)
    else:
        shutil.rmtree(str(path), onerror=writable_then_retry)
GIT_IDENT = ["-c", "user.name=ship.py", "-c", "user.email=ship.py@localhost"]


# HK-61: batch #1307 passed every node suite here and went red on three Java tests, at ~10 billed minutes. So the batch
# test runs the Java tests the batch reaches too: `test`, never `package` (the live service holds the jar open), offline,
# and always with -Dtest, so it is one narrowed run and not the full suite.
JAVA_TEST_TIMEOUT = 900      # seconds for Maven to compile the tree and run the selected classes
JAVA_MAIN, JAVA_TEST, JAVA_RESOURCES = "src/main/java/", "src/test/java/", "src/main/resources/"
MVN = None                   # the command that runs Maven, as a list; None finds mvn on PATH (the self-test sets it)
JDK_HOMES = ["C:/Program Files/Eclipse Adoptium/jdk-*", "C:/Development/jdk-*"]
# Surefire's own default class names.
JAVA_TEST_CLASS = re.compile(r"^(?:Test\w*|\w*(?:Test|Tests|TestCase))$")
# A drive letter written in a Java string, as a pattern ("^[A-Za-z]:[...") or as a path ("C:\\x").
JAVA_DRIVE_LETTER = re.compile(r'"[^"\n]*(?:\[A-Za-z\]|\[a-zA-Z\]|\[A-Z\]|(?<![A-Za-z])[A-Z]):(?:\\\\|/|\[)')
JAVA_REAL_PATH = re.compile(r"@TempDir|createTemp(?:File|Directory)|toAbsolutePath|getAbsolutePath|getCanonicalPath|toRealPath")


def java_tests_for(changed, sources):
    """-> sorted test class names. `changed` is the batch's file list, `sources` {path: text} of src/test/java. A test
    runs when the batch changes it, when it names a class the batch changes (main code or a test helper), or when it
    names a resource file the batch changes (a page it renders, a migration it applies)."""
    words, files = set(), set()
    for f in changed:
        if f.endswith(".java") and f.startswith((JAVA_MAIN, JAVA_TEST)):
            words.add(Path(f).stem)
        elif f.startswith(JAVA_RESOURCES):
            files.add(f.rsplit("/", 1)[-1])
    if not words and not files:
        return []
    parts = [r"\b(?:%s)\b" % "|".join(sorted(map(re.escape, words)))] if words else []
    parts += [r"(?<![\w.-])%s(?![\w-])" % re.escape(f) for f in sorted(files)]
    named = re.compile("|".join(parts))
    return sorted({Path(f).stem for f, text in sources.items()
                   if JAVA_TEST_CLASS.match(Path(f).stem) and (f in changed or named.search(text))})


def java_windows_only(changed, tests, mains):
    """-> [(test class, main class)]: a test the batch changes that builds a real path and names a class holding a
    drive-letter rule. It passes on this Windows box and can fail on CI's Linux, which is what broke #1307. A flag, not a
    refusal: the test may well guard for it."""
    drive = [Path(f).stem for f, text in mains.items() if JAVA_DRIVE_LETTER.search(text)]
    return [(Path(f).stem, m) for f, text in sorted(tests.items())
            if f in changed and JAVA_REAL_PATH.search(text) for m in sorted(drive) if re.search(r"\b%s\b" % re.escape(m), text)]


def java_home_for(release, homes=None):
    """-> the JDK to build with: the one whose major version is the pom's, else the lowest newer one, else None. The
    box's JAVA_HOME is the agent's JDK 21 and VALC needs 25 (\"release version 25 not supported\", 2026-12-22)."""
    if homes is None:
        import glob
        homes = [os.environ.get("JAVA_HOME") or ""] + [h for g_ in JDK_HOMES for h in sorted(glob.glob(g_))]
    found = []
    for h in homes:
        try:
            m = re.search(r'JAVA_VERSION="(?:1\.)?(\d+)', (Path(h) / "release").read_text(encoding="utf-8")) if h else None
        except OSError:
            m = None
        if m and int(m.group(1)) >= release:
            found.append((int(m.group(1)), str(h)))
    return min(found, key=lambda x: x[0])[1] if found else None


def java_env(work):
    """-> (env, problem): the JDK the tree's pom asks for."""
    m = re.search(r"<java\.version>\s*(\d+)", (work / "pom.xml").read_text(encoding="utf-8", errors="replace"))
    if not m:
        return {}, None
    home = java_home_for(int(m.group(1)))
    if not home:
        return {}, "its pom needs JDK %s and none was found (JAVA_HOME, %s)" % (m.group(1), ", ".join(JDK_HOMES))
    return {"JAVA_HOME": home}, None


def java_sources(work, rel):
    root = Path(work) / rel
    return {f.relative_to(work).as_posix(): f.read_text(encoding="utf-8", errors="replace") for f in root.rglob("*.java")}


def maven_errors(text):
    """-> what a failed Maven run said, as indented lines; its last lines when it named no error."""
    errors = []
    for l in text.splitlines():
        l = l.strip()
        if l.startswith("[ERROR]") and len(l) > 8 and l not in errors and not re.search(
                r"Tests run:|<<< |To see the full|Re-run Maven|For more information|\[Help \d+\]|^\[ERROR\] (?:Failures|Errors):|"
                r"See .*surefire|-> \[|dump", l):
            errors.append(l)
    return ["  " + e[:240] for e in errors[:8]] or ["  " + l[:240] for l in text.strip().splitlines()[-4:]]


def java_batch_test(work, changed, log_file=None, tree=None, passed_file=None):
    """-> (ok, lines). Compiles the batch tree and runs the Java tests the batch reaches (HK-61)."""
    lines = []
    if not (work / "pom.xml").exists() or not any(
            f == "pom.xml" or f.startswith((JAVA_MAIN, JAVA_TEST, JAVA_RESOURCES)) for f in changed):
        return True, lines
    tests = java_sources(work, JAVA_TEST)
    names = java_tests_for(changed, tests)
    compiles = any(f == "pom.xml" or f.endswith(".java") for f in changed)
    if not names and not compiles:
        lines.append("no Java test names a file the batch changes.")
        return True, lines
    for test, main in java_windows_only(changed, tests, java_sources(work, JAVA_MAIN)):
        lines.append("!! %s builds a real file path and uses %s, which has a drive-letter rule. It can pass on this "
                     "Windows box and fail on CI's Linux, as batch #1307 did; no run here can show it. Check it." % (test, main))
    if tree and names:
        # The same Java, resources and pom: these classes already compiled and passed (HK-64).
        kept = java_still_passed(work, tree, passed_file) & set(names)
        if kept == set(names):
            lines.append("%d Java test class(es) keep their pass: no Java, resource or pom file changed since." % len(kept))
            return True, lines
    env, problem = java_env(work)
    if problem:
        return False, lines + ["cannot run the batch's Java tests: %s." % problem]
    mvn = MVN or [shutil.which("mvn") or "mvn"]
    goal = ["test", "-Dtest=" + ",".join(names), "-Dsurefire.failIfNoSpecifiedTests=true"] if names else ["test-compile"]
    started = time.time()
    rc, out, err = run(mvn + ["-B", "-o"] + goal, cwd=str(work), env_extra=env, timeout=JAVA_TEST_TIMEOUT)
    text = (out or "") + (err or "")
    where = ""
    if log_file:
        try:
            Path(log_file).write_text(text, encoding="utf-8")
            where = "Full output: %s" % log_file
        except OSError:
            pass
    what = "%d Java test class(es)" % len(names) if names else "the Java compile"
    if rc != 0:
        if rc == 124:
            return False, lines + ["%s did not finish in %d s. %s" % (what, JAVA_TEST_TIMEOUT * PATIENCE, where)]
        return False, lines + ["%s failed on the batch tree:" % what] + maven_errors(text) + ([where] if where else [])
    if not names:
        lines.append("the batch tree's Java compiles (%d s); no Java test names a file it changes." % (time.time() - started))
        return True, lines
    # The last "Tests run:" line is surefire's total; a run that executed nothing must not read as a pass.
    totals = re.findall(r"Tests run: (\d+), Failures: \d+, Errors: \d+, Skipped: (\d+)", text)
    ran, skipped = (int(totals[-1][0]), int(totals[-1][1])) if totals else (0, 0)
    if not ran:
        return False, lines + ["Maven passed but reported no test run for %s. %s" % (what, where)]
    lines.append("%s passed on the batch tree: %d test(s), %d skipped (%d s)." % (what, ran, skipped, time.time() - started))
    passed_save(passed_file, "java", names, tree)
    return True, lines


# HK-65: the v8.0.43 batch (Valc #1395) passed everything here and went red on EntraSignInRecordWiringTest, 11 minutes into
# its build. src/saml, src/entra and src/oidc compile only under their Maven profiles, so no run above sees them. This is
# CI's `all profiles` leg with the tree's own chooser and checker, so the two run the same classes.
PROFILE_LEG = ".github/scripts/profile_leg_tests.py"
PROFILE_ROOTS = ("src/saml/", "src/entra/", "src/oidc/")
PROFILE_INPUTS = ("pom.xml", PROFILE_LEG, JAVA_MAIN, JAVA_TEST, JAVA_RESOURCES) + PROFILE_ROOTS


def profile_leg_test(work, changed, aux, log_file=None, tree=None, passed_file=None):
    """-> (ok, lines). Compiles the batch tree with the sign-in profiles and runs the tests CI's `all profiles` leg runs.
    It starts with `clean`, so it runs after the dependency scan: the scan's jar must not hold profile classes."""
    if not (work / PROFILE_LEG).exists() or not any(f.startswith(PROFILE_INPUTS) for f in changed):
        return True, []
    if tree and java_still_passed(work, tree, passed_file, "profiles", PROFILE_INPUTS):
        return True, ["the sign-in tests keep their pass: no Java, resource or pom file changed since."]
    env, problem = java_env(work)
    if problem:
        return False, ["cannot run the sign-in tests: %s." % problem]
    script, chosen = [sys.executable, str(work / PROFILE_LEG)], aux / "profile-tests.txt"
    rc, out, err = run(script + ["select", "--out", str(chosen)], cwd=str(work), timeout=60)
    names = (out or "").strip()
    if rc != 0 or not names:
        return False, ["the sign-in tests could not be chosen: %s" % first_line(err or out)]
    started = time.time()
    rc, out, err = run((MVN or [shutil.which("mvn") or "mvn"])
                       + ["-B", "-o", "clean", "test", "-Psaml,entra,oidc", "-Dtest=" + names,
                          "-Dsurefire.failIfNoSpecifiedTests=true"], cwd=str(work), env_extra=env, timeout=JAVA_TEST_TIMEOUT)
    text = (out or "") + (err or "")
    where = []
    if log_file:
        try:
            Path(log_file).write_text(text, encoding="utf-8")
            where = ["Full output: %s" % log_file]
        except OSError:
            pass
    if rc == 124:
        return False, ["the sign-in tests did not finish in %d s." % (JAVA_TEST_TIMEOUT * PATIENCE)] + where
    if rc != 0:
        return False, ["the sign-in tests (saml, entra, oidc) failed on the batch tree:"] + maven_errors(text) + where
    rc, out, err = run(script + ["check", "--list", str(chosen)], cwd=str(work), timeout=60)
    said = [l.strip() for l in ((out or "") + (err or "")).splitlines() if l.strip()]
    if rc != 0:
        return False, ["Maven passed, but not every sign-in test ran:"] + ["  " + l[:240] for l in said[:6]] + where
    passed_save(passed_file, "profiles", ["all"], tree)
    return True, ["the sign-in tests passed on the batch tree: %s (%d s)." % (said[0] if said else "", time.time() - started)]


# HK-63: batch #1320 spent a build to report two library holes a local scan finds in seconds. So a batch that changes a
# library, or the baseline of accepted holes, is scanned here with the gate's own command, version and gate script.
# `package` is safe HERE only: the batch tree is a throwaway, not the clone whose jar the live service holds open.
SCAN_INPUTS = ("pom.xml", ".trivyignore.yaml")
SCAN_ACTION, SCAN_GATE = ".github/actions/dep-scan/action.yml", ".github/scripts/gate_dep_scan.py"
TRIVY = None                 # the command that runs Trivy, as a list; None finds it (the self-test sets it)


def trivy_for(version):
    """-> (command, problem): the scanner at exactly the gate's version. Another version finds a different set."""
    kept = STATE_DIR / "tools" / ("trivy-" + version) / "trivy.exe"
    cmd = TRIVY or ([str(kept)] if kept.exists() else [shutil.which("trivy") or "trivy"])
    rc, out, err = run(cmd + ["--version"], timeout=60)
    m = re.search(r"Version:\s*(\S+)", out or "")
    if rc != 0 or not m:
        return None, "Trivy %s is not at %s and none on PATH runs" % (version, kept)
    if m.group(1) != version:
        return None, "Trivy on PATH is %s and the gate uses %s; put that release at %s" % (m.group(1), version, kept)
    return cmd, None


def dependency_scan(work, changed):
    """-> (ok, lines). Builds the batch tree's jar and puts it through the tree's own dependency gate."""
    if not any(f in SCAN_INPUTS for f in changed) or not (work / SCAN_ACTION).exists():
        return True, []

    def cannot(why):
        return False, ["the batch changes a library or the scan baseline and was NOT scanned: %s." % why]
    m = re.search(r"(?ms)^  trivy-version:.*?^    default:\s*'?([\d.]+)", (work / SCAN_ACTION).read_text(encoding="utf-8"))
    if not m:
        return cannot("%s names no Trivy version" % SCAN_ACTION)
    version = m.group(1)
    trivy, problem = trivy_for(version)
    if problem:
        return cannot(problem)
    env, problem = java_env(work)
    if problem:
        return cannot(problem)
    started = time.time()
    rc, out, err = run((MVN or [shutil.which("mvn") or "mvn"]) + ["-B", "-o", "-q", "-DskipTests", "package"],
                       cwd=str(work), env_extra=env, timeout=JAVA_TEST_TIMEOUT)
    if rc != 0:
        said = [l.strip()[:240] for l in ((out or "") + (err or "")).splitlines() if l.strip()]
        ok, lines = cannot("its jar did not build")
        return ok, lines + ["  " + l for l in said[:4]]
    import zipfile
    jar, libs = None, 0
    for j in sorted((work / "target").glob("*.jar")):
        with zipfile.ZipFile(j) as z:
            n = sum(1 for e in z.namelist() if e.startswith("BOOT-INF/lib/") and e.endswith(".jar"))
        if n > libs:
            jar, libs = j, n
    if libs < 10:       # the gate's own floor: a jar without its libraries scans clean
        return cannot("no jar under target/ holds its libraries (%d found)" % libs)
    report = work / "target" / "gated.json"
    rc, out, err = run(trivy + ["rootfs", "--scanners", "vuln", "--severity", "CRITICAL,HIGH", "--ignorefile",
                                ".trivyignore.yaml", "--format", "json", "--output", str(report), str(jar)],
                       cwd=str(work), timeout=600)
    if rc != 0 or not report.exists():
        last = [l.strip() for l in (err or out).splitlines() if l.strip()][-1:]
        return cannot("Trivy failed (exit %d): %s" % (rc, last[0][:240] if last else "no message"))
    rc, out, err = run([sys.executable, str(work / SCAN_GATE), str(report), jar.name, version, str(libs),
                        str(work / "target" / "scan.md"), str(work / "target" / "scan.txt"), ""],
                       cwd=str(work), timeout=60, env_extra={"PYTHONIOENCODING": "utf-8"})
    said = [l.rstrip() for l in (out or err).splitlines() if l.strip()]
    if rc != 0:
        return False, ["the dependency gate refuses the batch's jar, as it would refuse the batch PR:"] \
            + ["  " + l[:240] for l in said[:12]]
    return True, ["the dependency gate passes the batch's jar: %d libraries, Trivy %s (%d s)."
                  % (libs, version, time.time() - started)]


def wait_for_suite_slot(max_wait=900, poll=30):
    """-> a note, or None. Waits while another full suite (a Maven test run, or a run-all.js) runs on the box: six at
    once starved it on 2026-11-11 ([[feedback_parallel_agents_box_load]]). It reads the build lock's own process scan
    (Tools/build-lock-hook.py), so the two agree on what a suite is; that hook in turn sees this run-all.js in the
    process table and holds other sessions back while it runs."""
    if os.name != "nt":
        return None
    try:
        import importlib.util
        spec = importlib.util.spec_from_file_location("build_lock_hook",
                                                      str(Path(__file__).with_name("build-lock-hook.py")))
        hook = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(hook)
    except Exception as e:
        return "the build lock could not be read (%s: %s), so the suites ran without waiting." % (type(e).__name__, e)
    waited, deadline = 0, time.time() + max_wait
    while True:
        try:
            busy = hook.running_suites()
        except Exception as e:
            return "the build lock's process scan failed (%s), so the suites ran without waiting." % e
        if not busy:
            return "waited %d s for another suite on the box to finish." % waited if waited else None
        if time.time() >= deadline:
            raise TimeoutError("another suite has run on this box for %d s (pid %s, %s); try again when it ends."
                               % (max_wait, busy[0][0], busy[0][1]))
        if not waited:
            say("  another suite is running on this box (pid %s, %s); waiting for it, up to %d s."
                % (busy[0][0], busy[0][1], max_wait))
        time.sleep(poll)
        waited += poll


# HK-64 (2026-12-26): on a throttled box the whole batch test takes over two hours, and a red suite used to cost all of it
# again. A suite keeps its pass from an earlier batch tree while nothing it reads has changed since. The tree's own
# selector answers that (the one CI trusts), and only a suite whose reads the trace gate found clean is recorded. The Java
# tests keep theirs only while no Java, resource or pom file changed at all: their selection goes by name, not by a trace.
PASSED_FILE = STATE_DIR / "batch-passed.json"
PASSED_DAYS = 7
SUITE_MAP = ".github/scripts/js-suite-map.txt"


def passed_load(passed_file):
    """-> {"js": {suite: [tree, when]}, "java": {test class: [tree, when]}, "profiles": {"all": ...}}, without what is too old to trust."""
    try:
        d = json.loads(Path(passed_file).read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        d = {}
    limit = time.time() - PASSED_DAYS * 86400
    return {k: {n: v for n, v in (d.get(k) or {}).items() if v[1] >= limit} for k in ("js", "java", "profiles")}


def passed_save(passed_file, kind, names, tree):
    if not passed_file or not tree or not names:
        return
    d = passed_load(passed_file)
    d[kind].update({n: [tree, time.time()] for n in names})
    tmp = Path(str(passed_file) + ".tmp")
    tmp.write_text(json.dumps(d, indent=1, sort_keys=True), encoding="utf-8")
    os.replace(str(tmp), str(passed_file))


def map_lines(text):
    return {l.partition(":")[0].strip(): sorted(l.partition(":")[2].split())
            for l in (text or "").splitlines() if l.strip() and not l.lstrip().startswith("#")}


def tree_changes(work, old, new):
    """-> the files that differ between two trees, or None when git cannot say (an old tree may have been pruned)."""
    out = git_out(work, "diff", "--name-only", old, new)
    return None if out is None else [f for f in out.splitlines() if f.strip()]


def suites_still_passed(work, aux, tree, suites, passed_file, selector):
    """-> the suites among `suites` that passed on an earlier tree and that nothing changed since reaches."""
    by_tree, kept = {}, set()
    for n, (old, _) in passed_load(passed_file)["js"].items():
        if n in suites:
            by_tree.setdefault(old, set()).add(n)
    for i, (old, names) in enumerate(sorted(by_tree.items())):
        changed = tree_changes(work, old, tree)
        if changed is None:
            continue
        if SUITE_MAP in changed:
            # The selector runs everything when its map changes. What a suite read is what counts: its own line.
            was, now = (map_lines(git_out(work, "show", "%s:%s" % (t, SUITE_MAP))) for t in (old, tree))
            names = {n for n in names if n in now and was.get(n) == now[n]}
            changed = [f for f in changed if f != SUITE_MAP]
        if changed:
            out_file = aux / ("since-%d.txt" % i)
            rc, out, err = run([sys.executable, str(selector), "select", str(out_file)], cwd=str(work),
                               stdin_text="\n".join(changed) + "\n", timeout=120)
            if rc != 0 or not out_file.exists():
                continue
            names = names - {l.strip() for l in out_file.read_text(encoding="utf-8").splitlines()}
        kept |= names
    return kept


def java_still_passed(work, tree, passed_file, kind="java", inputs=("pom.xml", JAVA_MAIN, JAVA_TEST, JAVA_RESOURCES)):
    """-> the Java test classes that passed on an earlier tree with the same Java, resource and pom files."""
    same = {}

    def unchanged(old):
        if old not in same:
            changed = tree_changes(work, old, tree)
            same[old] = changed is not None and not any(f.startswith(inputs) for f in changed)
        return same[old]
    return {n for n, (old, _) in passed_load(passed_file)[kind].items() if unchanged(old)}


def batch_tree_check(path, others, sha, label, work_dir, node_modules=None, log_file=None, fetch=True,
                     wait_slot=None, after=(), passed_file=None):
    """-> (ok, lines). `others` is [(branch, sha)] in queue order without this branch; `sha` is this branch's tip.
    HK-60: `others` is every branch that ships before this one (the batches ahead and its own batch's earlier
    branches), and `after` the batches behind it, in shipping order, so one tree is what each later Release builds in
    turn: a later batch this branch breaks is caught here too, and reported as left out.

    Builds origin/main + others + this one + after in a throwaway worktree at `work_dir`, merging them as ShipBatchService
    does: a queued branch GitHub would refuse, or that conflicts, is left out (VALC leaves it out too) and this one is
    refused. Then it selects suites with the tree's own .github/scripts/js_suite_inputs.py from the tree's diff
    against origin/main (CI diffs the batch PR's merge commit against its first parent: the same files), runs them
    with the tree's own src/test/js/run-all.js, and, where the tree has the tracer, runs CI's read-trace gate.
    HK-61: before the node suites it compiles the tree and runs the Java tests the batch reaches (java_batch_test).
    HK-65: then CI's sign-in tests, which compile only under the saml, entra and oidc profiles (profile_leg_test)."""
    if fetch:
        rc, out, err = git(path, "fetch", "-q", "origin", timeout=300)
        if rc != 0:
            return False, ["could not fetch origin: %s" % first_line(err or out)]
    work = Path(work_dir)
    if work.exists():
        git(path, "worktree", "remove", "--force", str(work))
        remove_tree(str(work))
    rc, out, err = git(path, "worktree", "add", "-q", "--detach", str(work), "origin/main", timeout=600)
    if rc != 0:
        return False, ["could not make the batch worktree: %s" % first_line(err or out)]
    aux = Path(tempfile.mkdtemp(prefix="ship-batch-"))
    try:
        return _batch_tree_check(work, aux, list(others), sha, label, node_modules, log_file, wait_slot, list(after),
                                 passed_file)
    finally:
        git(path, "worktree", "remove", "--force", str(work), timeout=300)
        remove_tree(str(work))
        git(path, "worktree", "prune")
        remove_tree(str(aux))


def _batch_tree_check(work, aux, others, sha, label, node_modules, log_file, wait_slot=None, after=(), passed_file=None):
    lines = []
    for name, s in others + [(label, sha)] + list(after):
        mine = name == label and s == sha
        if git_out(work, "cat-file", "-e", s + "^{commit}") is None:
            if mine:
                return False, lines + ["%s: its tip %s is not in this repository." % (name, s[:8])]
            lines.append("left out, as VALC will leave it out: %s (its queued commit %s is not on origin)" % (name, s[:8]))
            continue
        bases = merge_bases(work, s)
        if len(bases) > 1:
            why = ("it has %d merge bases with the branches merged before it (%s), and GitHub's merge refuses that "
                   "(409), so VALC leaves it out. Merging one queued branch into another does this"
                   % (len(bases), ", ".join(b[:8] for b in bases)))
            if mine:
                return False, lines + ["%s: %s. Rebuild it as plain commits: stack it on the other branch's tip, or "
                                       "wait until main has that branch and rebase onto origin/main." % (name, why)]
            lines.append("left out, as VALC will leave it out: %s: %s." % (name, why))
            continue
        rc, out, err = run(["git", "-C", str(work)] + GIT_IDENT + ["merge", "--no-edit", "-q", s], timeout=300)
        if rc != 0:
            files = (git_out(work, "diff", "--name-only", "--diff-filter=U") or "").split()
            git(work, "merge", "--abort")
            why = "it conflicts with main or a branch merged before it%s" % (
                " (%s)" % ", ".join(files[:6]) if files else "")
            if mine:
                return False, lines + ["%s: %s. Rebase it on origin/main and ship.py it again." % (name, why)]
            lines.append("left out, as VALC will leave it out: %s: %s." % (name, why))
            continue

    changed = git_out(work, "diff", "--name-only", "origin/main", "HEAD")
    if changed is None:
        return False, lines + ["could not diff the batch tree against origin/main."]
    files = [f for f in changed.splitlines() if f.strip()]
    tree = git_out(work, "rev-parse", "HEAD^{tree}") if passed_file else None
    tree = tree.strip() if tree else None
    if wait_slot:
        try:
            note = wait_slot()
        except TimeoutError as e:
            return False, lines + [str(e)]
        if note:
            lines.append(note)
    # HK-61: Java first. It is the shorter run, so a red one is known sooner.
    ok, said = java_batch_test(work, files, log_file=str(log_file)[:-4] + "-java.log" if log_file else None,
                               tree=tree, passed_file=passed_file)
    lines += said
    if not ok:
        return False, lines
    ok, said = dependency_scan(work, files)      # HK-63
    lines += said
    if not ok:
        return False, lines
    ok, said = profile_leg_test(work, files, aux, log_file=str(log_file)[:-4] + "-profiles.log" if log_file else None,
                                tree=tree, passed_file=passed_file)      # HK-65
    lines += said
    if not ok:
        return False, lines
    selector = work / ".github" / "scripts" / "js_suite_inputs.py"
    if not selector.exists():
        lines.append("this tree has no suite selector, so no node suite runs (CI would run none either).")
        return True, lines
    suites_file = aux / "js-suites.txt"
    rc, out, err = run([sys.executable, str(selector), "select", str(suites_file)], cwd=str(work),
                       stdin_text=changed + "\n", timeout=120)
    if rc != 0 or not suites_file.exists():
        return False, lines + ["the suite selector failed: %s" % first_line(err or out)]
    suites = [l.strip() for l in suites_file.read_text(encoding="utf-8").splitlines() if l.strip()]
    if not suites:
        lines.append("no node suite reads a file the batch changes (CI would run none).")
        return True, lines
    if tree:
        kept = suites_still_passed(work, aux, tree, set(suites), passed_file, selector)
        if kept:
            lines.append("%d suite(s) keep their pass from an earlier batch tree: nothing they read changed since." % len(kept))
            suites = [n for n in suites if n not in kept]
            if not suites:
                return True, lines
            suites_file.write_text("".join(n + "\n" for n in suites), encoding="utf-8")
    if (work / "package.json").exists() and not (node_modules and Path(node_modules).is_dir()):
        return False, lines + ["cannot run the %d suite(s): no node_modules at %s (run `npm ci` in the main clone)."
                               % (len(suites), node_modules)]
    # Two at a time: one at a time ran all 183 suites in ~16 minutes (measured 2026-12-21); CI runs one per core, but
    # this box is also the SQL server and a burstable VM ([[feedback_low_diagnostic_footprint]]).
    env = {"RUN_ALL_ONLY": ",".join(suites), "RUN_ALL_JOBS": os.environ.get("SHIP_BATCH_JOBS", "2")}
    if node_modules:
        env["NODE_PATH"] = str(node_modules)
    tracer = work / ".github" / "scripts" / "trace_js_reads.js"
    trace_file = aux / "js-reads.tsv"
    if tracer.exists():
        env["JS_READ_TRACE"] = str(trace_file)
        env["NODE_OPTIONS"] = '--require "%s"' % str(tracer).replace("\\", "/")
    started = time.time()
    rc, out, err = run(["node", "src/test/js/run-all.js"], cwd=str(work), env_extra=env, timeout=BATCH_SUITE_TIMEOUT)
    text = (out or "") + (err or "")
    if log_file:
        try:
            Path(log_file).write_text(text, encoding="utf-8")
        except OSError:
            log_file = None
    where = " Full output: %s" % log_file if log_file else ""
    if rc != 0:
        if rc == 124:
            return False, lines + ["the %d suite(s) did not finish in %d s.%s" % (len(suites), BATCH_SUITE_TIMEOUT * PATIENCE, where)]
        failed = [l.strip() for l in text.splitlines() if l.strip().startswith("FAILED: ")]
        errors = []
        for l in text.splitlines():
            if re.search(r"\b(Reference|Type|Syntax|Range)Error\b", l) and l.strip() not in errors:
                errors.append(l.strip()[:200])
        bad = {f.split(": ", 1)[1].strip() for f in failed}
        good = [n for n in suites if n not in bad]
        # Only a finished run that named its failures, all of them suites it was given, says the rest passed.
        if tree and good and bad and bad <= set(suites):
            clean = True
            if tracer.exists():
                good_file = aux / "js-passed.txt"
                good_file.write_text("".join(n + "\n" for n in good), encoding="utf-8")
                clean = run([sys.executable, str(selector), "check-trace", str(trace_file), str(work), str(good_file)],
                            cwd=str(work), timeout=120)[0] == 0
            if clean:
                passed_save(passed_file, "js", good, tree)
        return False, lines + ["%d suite(s) ran on the batch tree and %s failed:" % (len(suites), len(failed) or "some")] \
            + ["  " + f for f in failed] + ["  " + e for e in errors[:3]] + ([where.strip()] if where else [])
    if tracer.exists():
        rc, out, err = run([sys.executable, str(selector), "check-trace", str(trace_file), str(work), str(suites_file)],
                           cwd=str(work), timeout=120)
        if rc != 0:
            return False, lines + ["the suites passed, but a suite read a file its js-suite-map line lacks, which CI's "
                                   "read-trace gate fails:"] + ["  " + l for l in (out + err).strip().splitlines()[-8:]]
    passed_save(passed_file, "js", suites, tree)
    lines.append("%d suite(s) passed on the batch tree (%d s)%s." % (len(suites), time.time() - started,
                                                                     ", read-trace gate clean" if tracer.exists() else ""))
    return True, lines


# --------------------------------------------------------------------------- VLC-460: the Valc Release page's Preview

# VLC-460 (owner 2026-12-21: "Since the dev page is local, why do I need torelease anything to see the changes? Can't
# we just update locally first, let me approve it for relase?"). The dev VALC is rebuilt from the main clone, which a
# queued branch reaches only when a Release merges it. So this keeps Batch 1 merged onto origin/main, exactly as
# VALC's Release merges it, in a worktree of its own, and records what it holds in PREVIEW_FILE. The page's Preview
# rebuilds the dev VALC from that tree (rebuild-restart-valc.ps1 -Source): no PR, no Actions minutes. Git runs here,
# as the owner; the SYSTEM rebuild only compiles. VALC: ValcPreviewService reads the file; keep the keys in step.
PREVIEW_DIR = STATE_DIR / "valc-preview"
PREVIEW_FILE = STATE_DIR / "valc-preview.json"
VALC_MIGRATIONS = "src/main/resources/db/migration/"


def write_preview(rec):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = PREVIEW_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(rec, indent=1), encoding="utf-8")
    os.replace(str(tmp), str(PREVIEW_FILE))


def prepare_preview(path=None, fetch=False):
    """Keeps PREVIEW_DIR at origin/main + Batch 1 -> one line saying what it did. Never raises."""
    try:
        return _prepare_preview(Path(path) if path else WORKSPACE / "RapidReconciler-Valc", fetch)
    except GitFailed as e:
        # The tree may be half built, so no record stands for it; the next sync tries again.
        try:
            PREVIEW_FILE.unlink()
        except OSError:
            pass
        return "preview: ERROR %s" % e
    except Exception as e:
        return "preview: ERROR %s" % e


def _prepare_preview(path, fetch):
    batches = queue_batches(load_queue())
    if not batches:
        if PREVIEW_FILE.exists():
            PREVIEW_FILE.unlink()
        return "preview: nothing queued"
    if fetch:
        git_must(path, "fetch", "-q", "origin", timeout=300)
    name, es = batches[0]
    want = [{"branch": e["branch"], "sha": e["sha"]} for e in es]
    rows = []
    for e in es:
        for r in e.get("rows") or []:
            if r not in rows:
                rows.append(r)
    main = git_out(path, "rev-parse", "origin/main")
    try:
        old = json.loads(PREVIEW_FILE.read_text(encoding="utf-8"))
    except Exception:
        old = None
    if (old and old.get("entries") == want and old.get("main") == main
            and (not old.get("ok") or git_out(PREVIEW_DIR, "rev-parse", "HEAD") == old.get("head"))):
        return "preview: Batch 1's tree is current (%s)" % name
    # The SYSTEM rebuild may be compiling this very tree.
    if rebuild_building():
        return "preview: a VALC rebuild is running, so Batch 1's tree is left as it is"
    rec = {"ok": False, "batch": name, "entries": want, "rows": rows, "main": main, "tree": str(PREVIEW_DIR),
           "migrations": [], "written": now_utc().isoformat()}
    if not (PREVIEW_DIR / ".git").exists():
        git(path, "worktree", "prune")
        rc, out, err = git(path, "worktree", "add", "-q", "--detach", str(PREVIEW_DIR), "origin/main", timeout=600)
        if rc != 0:
            rec["why"] = "could not make the preview worktree: %s" % first_line(err or out)
            write_preview(rec)
            return "preview: " + rec["why"]
    else:
        git(PREVIEW_DIR, "merge", "--abort")
        rc, out, err = git(PREVIEW_DIR, "checkout", "-q", "--detach", "--force", "origin/main", timeout=600)
        if rc != 0:
            rec["why"] = "could not reset the preview worktree to origin/main: %s" % first_line(err or out)
            write_preview(rec)
            return "preview: " + rec["why"]
        git(PREVIEW_DIR, "clean", "-fdq")   # not -x: target\ (the SYSTEM build's) stays, and its clean empties it
    left = []
    for e in es:
        b, s = e["branch"], e["sha"]
        if git_out(PREVIEW_DIR, "cat-file", "-e", s + "^{commit}") is None:
            left.append("%s (its queued commit %s is not on origin)" % (b, s[:8]))
            continue
        bases = merge_bases(PREVIEW_DIR, s)
        if len(bases) > 1:
            left.append("%s (%d merge bases, which GitHub's merge refuses)" % (b, len(bases)))
            continue
        rc, out, err = run(["git", "-C", str(PREVIEW_DIR)] + GIT_IDENT + ["merge", "--no-edit", "-q", s], timeout=300)
        if rc != 0:
            git(PREVIEW_DIR, "merge", "--abort")
            left.append("%s (it conflicts with main or a branch merged before it)" % b)
    if left:
        rec["why"] = "VALC's Release would leave out " + "; ".join(left)
        write_preview(rec)
        return "preview: " + rec["why"]
    added = git_must(PREVIEW_DIR, "diff", "--name-only", "--diff-filter=A", "origin/main", "HEAD", "--", VALC_MIGRATIONS)
    rec.update(ok=True, head=git_must(PREVIEW_DIR, "rev-parse", "HEAD"),
               migrations=[l.rsplit("/", 1)[-1] for l in added.splitlines() if l.strip()])
    write_preview(rec)
    return "preview: Batch 1 (%s: %s) is ready to preview at %s%s" % (
        name, ", ".join(rows) or "no rows", rec["head"][:8],
        "; it adds a migration, so VALC will not preview it" if rec["migrations"] else "")


def cmd_queue_branch(args, path, repo, branch, commits, sha, checks):
    """`ship` in a queued repo: push the branch, open NO pull request (so no build), and queue it for VALC's Release."""
    existing, err = gh_json("pr", "list", "-R", "%s/%s" % (OWNER, repo), "--head", branch, "--state", "open",
                            "--json", "number")
    if err:
        say("Refusing: could not tell whether %s has an open PR (%s). A push to an open PR is a build." % (branch, err))
        return 1
    if existing:
        say("Refusing to queue: #%s is open for %s, and every push to it is a build. Ship it with --now, or close the "
            "PR and queue the branch." % (existing[0]["number"], branch))
        return 1
    if args.title:
        title = args.title
    elif len(commits) == 1:
        title = git_must(path, "log", "-1", "--format=%s", sha)
    else:
        say("%d commits: pass --title. The batch merges this branch under that title, and the batch's squash commit on "
            "main lists it." % len(commits))
        return 1
    subjects = git_must(path, "log", "--reverse", "origin/main..HEAD", "--format=%s")
    rows = rows_named(title, subjects, branch=branch)
    queued = [e for e in load_queue() if e.get("repo", repo) == repo]
    # HK-60: the batch. A queued branch whose tip this branch carries decides it (see choose_batch).
    stacked = [e for e in queued if e["branch"] != branch
               and git(path, "merge-base", "--is-ancestor", e["sha"], sha)[0] == 0]
    batch, refusal = choose_batch(queued, branch, getattr(args, "batch", None), stacked)
    if refusal:
        say("Refusing to queue %s: %s Nothing was pushed or queued." % (branch, refusal))
        return 1
    # VLC-455 (owner 2026-12-21: "Then don't add half built items to the queue. Seems like a simple solution."): a row
    # without its release:valc Verify after line is not finished, so it is not queued. Until then this was a `!!` after
    # the push, and a half-built row then held VALC's Release from wherever it was being built.
    try:
        holding = missing_verify_lines(rows, WORKLIST.read_text(encoding="utf-8"))
    except Exception as e:
        say("Refusing to queue %s: whether its rows are finished could not be read (%s: %s). Nothing was pushed or "
            "queued." % (branch, type(e).__name__, e))
        return 1
    if holding:
        for r, problem in holding.items():
            say("  %s %s." % (r, problem))
        say("Refusing to queue %s: the queue carries finished rows only (VLC-455). Write `**Verify after:** release:valc "
            "<what to check>` on each row's section, run the worklist sync, and ship.py again. Nothing was pushed or "
            "queued." % branch)
        return 1
    # The Valc Release page's line per row reads these (VLC-458); a stacked branch's own commits only, so a row is listed once.
    own = git_must(path, *(["log", "--reverse", "--format=%s", "origin/main..HEAD"] + ["^" + e["sha"] for e in stacked]))
    own_subjects = [s for s in own.splitlines() if s.strip()][:40]
    if getattr(args, "no_batch_test", False):
        say("!! --no-batch-test: this branch is queued WITHOUT building and testing the batch it joins (HK-59). "
            "A clash with another queued branch will surface only as a red batch PR, at ~10 billed minutes.")
    else:
        others, after = batch_neighbours(queued, branch, batch)
        say("Testing the batches VALC's Releases would build: origin/main + %d queued branch(es) ahead of this one in "
            "batch order + this one (batch %s) + %d behind it (HK-59, HK-60)." % (len(others), batch, len(after)))
        common = git_out(path, "rev-parse", "--path-format=absolute", "--git-common-dir")
        main_clone = Path(common).parent if common else None
        safe = re.sub(r"[^\w.-]", "_", branch)
        ok, lines = batch_tree_check(path, others, sha, branch, STATE_DIR / ("batch-check-%d" % os.getpid()),
                                     node_modules=main_clone / "node_modules" if main_clone else None,
                                     log_file=STATE_DIR / ("batch-check-%s.log" % safe),
                                     wait_slot=wait_for_suite_slot, after=after, passed_file=PASSED_FILE)
        for line in lines:
            say("  " + line)
        if not ok:
            say("Refusing to queue %s: the batch VALC's Release would build with it fails, so it would cost a red "
                "batch PR. Nothing was pushed or queued." % branch)
            return 1
    rc, out, err = git(path, "push", "-u", "origin", "HEAD:refs/heads/%s" % branch, timeout=300)
    if rc != 0:
        say("Push refused: %s. Nothing was queued (a re-queue after a rewrite is never forced)." % first_line(err or out))
        return 1
    entry = {"repo": repo, "branch": branch, "sha": sha, "title": title, "rows": rows,
             "commits": len(commits), "queued_at": now_utc().isoformat(), "batch": batch, "subjects": own_subjects,
             "qa_checks": checks}
    def add(es):
        es = queue_upsert(es, entry)
        return es, es
    try:
        entries = with_queue(add)
    except RuntimeError as e:
        say("Pushed %s, but it was NOT queued: %s. Run ship.py again." % (branch, e))
        return 1
    say("Queued %s @ %s in batch %s: %s%s. No pull request, so no build." % (
        branch, sha[:7], batch, title, "" if rows else " (it names no row ID; it counts as one row)"))
    say(queue_summary(entries, now_utc()))
    say(prepare_preview(path))
    say("The session is done: VALC's Release merges the queue as one PR, and the sync task deletes this branch and "
        "reports the worktree once that PR merges.")
    return 0


def cmd_queue(args):
    if args.drop:
        def drop(es):
            keep = [e for e in es if e["branch"] != args.drop]
            return keep, len(es) - len(keep)
        n = with_queue(drop)
        say("Dropped %s from the queue." % args.drop if n else "%s was not queued." % args.drop)
        if n:
            say("Its branch is still on origin; ship it again, or delete it, as the row needs.")
            say(prepare_preview())
    entries = load_queue()
    for i, (name, es) in enumerate(queue_batches(entries)):
        say("Batch %d: %s%s" % (i + 1, name, "  (ships next)" if i == 0 else ""))
        for e in es:
            say("  %s @ %s  %s  [%s]  queued %s" % (e["branch"], e["sha"][:7], e.get("title", ""),
                                                   ", ".join(e.get("rows") or []) or "no row", e.get("queued_at", "?")[:16]))
    say(queue_summary(entries, now_utc()))
    return 0


def sync_repo_quietly(repo):
    """Run one repo's sync right away, so the main clone catches up without waiting for the task."""
    try:
        sync(only=repo, dry_run=False, quiet=True)
    except Exception as e:  # never let the tidy-up mask the ship result
        say("(sync after ship failed: %s)" % e)


# --------------------------------------------------------------------------- sync

def rebuild_building():
    try:
        return VALC_REBUILD_STATUS.read_text(encoding="utf-8", errors="replace").splitlines()[0].strip() == "building"
    except Exception:
        return False


def sync_one(repo, dirname, dry_run):
    path = WORKSPACE / dirname
    r = {"fetched": False, "dev": None, "clone": None, "deleted": [], "kept": [],
         "worktrees": [], "alarms": [], "errors": []}
    if not (path / ".git").exists():
        r["errors"].append("no clone at %s" % path)
        return r

    rc, out, err = git(path, "fetch", "--prune", "-q", "origin", timeout=300)
    if rc != 0:
        r["errors"].append("fetch failed: %s" % first_line(err or out))
        return r
    r["fetched"] = True

    # Dev follows main on GitHub: a plain push, which GitHub refuses unless it is a fast-forward.
    main = git_out(path, "rev-parse", "origin/main")
    dev = git_out(path, "rev-parse", "origin/Dev")
    if main and dev:
        if dev == main:
            r["dev"] = "current"
        elif git(path, "merge-base", "--is-ancestor", dev, main)[0] == 0:
            if dry_run:
                r["dev"] = "would fast-forward to %s" % main[:7]
            else:
                rc, out, err = git(path, "push", "-q", "origin", "%s:refs/heads/Dev" % main, timeout=180)
                if rc == 0:
                    r["dev"] = "fast-forwarded to %s" % main[:7]
                else:
                    r["errors"].append("Dev push refused: %s" % first_line(err or out))
        else:
            r["errors"].append("Dev (%s) has commits main (%s) lacks; not synced, never forced" % (dev[:7], main[:7]))

    # The main clone.
    cur = git_out(path, "branch", "--show-current")
    if cur not in ("Dev", "main"):
        r["clone"] = "on %s; left alone" % (cur or "a detached HEAD")
    elif dirname == "RapidReconciler-Valc" and rebuild_building():
        r["clone"] = "VALC rebuild in progress; skipped this pass"
    else:
        head = git_out(path, "rev-parse", "HEAD")
        target = git_out(path, "rev-parse", "origin/%s" % cur)
        if not target:
            r["clone"] = "no origin/%s" % cur
        elif head == target:
            r["clone"] = "current"
        elif git(path, "merge-base", "--is-ancestor", head, target)[0] != 0:
            r["errors"].append("main clone %s has commits origin/%s lacks; not fast-forwarded" % (cur, cur))
        else:
            n = git_out(path, "rev-list", "--count", "HEAD..%s" % target) or "?"
            if dry_run:
                r["clone"] = "would fast-forward %s commit(s) to %s" % (n, target[:7])
            else:
                rc, out, err = git(path, "merge", "--ff-only", "-q", target)
                if rc == 0:
                    r["clone"] = "fast-forwarded %s commit(s) to %s" % (n, target[:7])
                else:
                    r["errors"].append("main clone fast-forward refused: %s" % first_line(err or out))

    # VLC-445: branches a merged batch PR carried. They never had a PR of their own, so they are matched to the batch
    # by the sha VALC wrote in its body, their queue entries go, and their origin copies are deleted (the repo setting
    # deletes only a PR's own head, the batch branch).
    shipped, batch_head = {}, {}
    if repo in QUEUE_REPOS:
        prs, err = gh_json("pr", "list", "-R", "%s/%s" % (OWNER, repo), "--state", "merged", "--limit", "40",
                           "--json", "number,headRefName,headRefOid,body")
        if err:
            r["errors"].append("could not list merged PRs for the ship queue: %s" % err)
        else:
            shipped = batch_shipped(prs)
            batch_head = {p["number"]: p["headRefOid"] for p in prs if p["headRefName"].startswith(BATCH_PREFIX)}
            own = {}
            for p in prs:
                own.setdefault(p["headRefName"], []).append((p["number"], p["headRefOid"]))
            gone = []
            if dry_run:
                gone = queue_prune(load_queue(), shipped, own)[1]
            else:
                try:
                    gone = with_queue(lambda es: queue_prune(es, shipped, own))
                except (RuntimeError, ValueError) as e:
                    r["errors"].append("ship queue not pruned: %s" % e)
            for e, num in gone:
                b = e["branch"]
                r["deleted"].append("queue entry %s (shipped in #%s)%s" % (b, num, " (would)" if dry_run else ""))
                remote = git_out(path, "rev-parse", "--verify", "-q", "refs/remotes/origin/%s" % b)
                if remote != e["sha"]:
                    if remote:
                        r["kept"].append("origin/%s: tip %s is not the %s #%s shipped" % (b, remote[:7], e["sha"][:7], num))
                    continue
                if dry_run:
                    r["deleted"].append("origin/%s (would delete)" % b)
                elif git(path, "push", "-q", "origin", "--delete", b, timeout=120)[0] == 0:
                    r["deleted"].append("origin/%s" % b)
                else:
                    r["errors"].append("could not delete origin/%s" % b)

    # Local branches.
    if not dry_run:
        git(path, "worktree", "prune")
    try:
        checked_out, _ = parse_worktrees(git_must(path, "worktree", "list", "--porcelain"))
        refs = git_must(path, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/claude/")
    except GitFailed as e:
        r["errors"].append("branch cleanup skipped: %s" % e)
        return r
    local = [line.split() for line in refs.splitlines() if line.strip()]
    if local:
        merged, err = merged_prs(repo)
        if err:
            r["errors"].append("could not list merged PRs: %s" % err)
            return r
        for b, hits in shipped.items():
            for num, sha, _head in hits:
                merged.setdefault(b, []).append((num, sha))
        own_failing = failing_checks_on(repo)

        def failing(num, oid):
            # A queued branch's own sha was never built; the batch's head carries the checks that gated it.
            return own_failing(num, batch_head.get(num, oid))
        for name, oid in local:
            action, reason = branch_decision(name, oid, checked_out.get(name), merged, failing)
            if action == "delete":
                if dry_run:
                    r["deleted"].append("%s (would delete; %s)" % (name, reason))
                elif git(path, "branch", "-D", name)[0] == 0:
                    r["deleted"].append(name)
                else:
                    r["errors"].append("could not delete %s" % name)
            elif action == "keep":
                r["kept"].append("%s: %s" % (name, reason))
            elif action == "alarm":
                r["alarms"].append("%s: %s" % (name, reason))
            elif action == "worktree":
                r["worktrees"].append(reason)
    return r


def acquire_lock():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(str(LOCK_FILE), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return True
    except FileExistsError:
        try:
            if time.time() - LOCK_FILE.stat().st_mtime > LOCK_STALE_SECONDS:
                LOCK_FILE.unlink()
                return acquire_lock()
        except FileNotFoundError:
            return acquire_lock()
        return False


def release_lock():
    try:
        LOCK_FILE.unlink()
    except FileNotFoundError:
        pass


def append_log(lines):
    try:
        old = LOG_FILE.read_text(encoding="utf-8").splitlines() if LOG_FILE.exists() else []
        LOG_FILE.write_text("\n".join((old + lines)[-LOG_KEEP_LINES:]) + "\n", encoding="utf-8")
    except Exception:
        pass


def sync(only=None, dry_run=False, quiet=False):
    if not acquire_lock():
        if not quiet:
            say("Another sync is running (%s); skipped." % LOCK_FILE)
        return 0
    try:
        results = {}
        for repo, dirname in REPOS:
            if only and only not in (repo, dirname):
                continue
            results[repo] = sync_one(repo, dirname, dry_run)
        stamp = now_utc().isoformat()
        log = ["[%s]%s" % (stamp, " dry-run" if dry_run else "")]
        for repo, r in results.items():
            log.append("  %s: dev=%s clone=%s deleted=%d kept=%d worktrees=%d alarms=%d errors=%d" % (
                repo, r["dev"], r["clone"], len(r["deleted"]), len(r["kept"]), len(r["worktrees"]),
                len(r["alarms"]), len(r["errors"])))
            labels = {"errors": "ERROR", "alarms": "ALARM", "kept": "kept",
                      "deleted": "deleted", "worktrees": "archivable"}
            for k, label in labels.items():
                for item in r[k]:
                    log.append("    %s: %s" % (label, item))
        if not quiet:
            say("\n".join(log))
        if not dry_run and not only:
            # The Actions budget line's data. Never allowed to fail the sync itself.
            try:
                refresh_minutes()
            except Exception as e:
                log.append("  actions-minutes: ERROR %s" % e)
            # HK-57: the PRs naming each row, for the worklist hook's stale-row check. Same rule.
            try:
                write_row_prs()
            except Exception as e:
                log.append("  row-prs: ERROR %s" % e)
            # VLC-460: Batch 1's tree for the Valc Release page's Preview, after the fetch above. Never raises.
            log.append("  " + prepare_preview())
            # UI-271: the documentation site, deployed from here because its App Service is private. Never raises.
            log.append("  " + docs_deployer().step())
        if not dry_run:
            append_log(log)
            # A one-repo run (after a ship) merges into the last full state rather than replacing it.
            state = load_state() or {}
            repos = dict(state.get("repos") or {})
            repos.update(results)
            last = stamp if not only else state.get("last_run", stamp)
            STATE_FILE.write_text(json.dumps({"last_run": last, "repos": repos}, indent=1), encoding="utf-8")
        bad = any(r["errors"] or r["alarms"] for r in results.values())
        return 1 if bad else 0
    finally:
        release_lock()


def docs_deployer():
    import docs_site_deploy
    return docs_site_deploy.Deployer(WORKSPACE / "RapidReconciler-AI", STATE_DIR)


def cmd_docs(args):
    """The documentation site: what is live, or (--now) deploy it this minute."""
    import docs_site_deploy
    d = docs_deployer()
    if args.now:
        if not acquire_lock():
            say("A sync is running (%s); it deploys the documentation site itself. Try again in a minute." % LOCK_FILE)
            return 1
        try:
            say(d.step(force=True))
        finally:
            release_lock()
    say(docs_site_deploy.status_line(d.load()) or "Docs site: no pass has run yet.")
    return 1 if d.load().get("error") else 0


def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None


# --------------------------------------------------------------------------- Actions minutes tally

def gh_lines(path, jq, timeout=120):
    """`gh api --paginate PATH -q JQ` where JQ emits one compact JSON object per line -> (list, error)."""
    rc, out, err = gh("api", "--paginate", path, "-q", jq, timeout=timeout)
    if rc != 0:
        return None, first_line(err or out) or "gh exit %d" % rc
    try:
        return [json.loads(l) for l in out.splitlines() if l.strip()], None
    except json.JSONDecodeError as e:
        return None, "unparseable JSON from gh: %s" % e


def list_month_runs(repo, since):
    return gh_lines("repos/%s/%s/actions/runs?created=%%3E%%3D%s&per_page=100"
                    % (OWNER, repo, since.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
                    ".workflow_runs[] | {id, name, event, created_at, run_attempt, status}")


def run_billed(repo, run_id):
    jobs, err = gh_lines("repos/%s/%s/actions/runs/%s/jobs?filter=all&per_page=100" % (OWNER, repo, run_id),
                         ".jobs[] | {started_at, completed_at, labels, steps: (.steps | length)}")
    if err:
        return None, err
    return sum(job_billed(j) for j in jobs), None


def load_minutes():
    try:
        return json.loads(MINUTES_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None


def refresh_minutes(force=False, time_box=MINUTES_TIME_BOX):
    """Bring _ship/actions-minutes.json up to date: list the month's runs in each private repo, then bill
    the completed ones not billed yet (or re-run since), oldest first, until time_box seconds pass. What
    is left is picked up by the next pass and shown as 'not tallied yet' meanwhile."""
    now = now_utc()
    # GitHub's month starts at 00:00 UTC, 7 or 8 pm Eastern: until Eastern midnight, "today" began before it.
    start = min(month_bounds(now)[0], eastern_midnight(now))
    cache = load_minutes()
    if not cache or cache.get("month") != now.strftime("%Y-%m"):
        cache = {"month": now.strftime("%Y-%m"), "runs": {}}
    try:
        if not force and (now - parse_iso(cache["listed_at"])).total_seconds() < MINUTES_REFRESH_MINUTES * 60:
            # VLC-477: the runs are fresh, but the US Eastern day may have turned since, or this tally may be from a
            # ship.py that wrote no figures.
            if cache.get("figures") != budget_figures(cache, now):
                write_minutes(cache, now)
            return cache
    except Exception:
        pass
    t0 = time.monotonic()
    errors, todo = [], []
    for repo in PRIVATE_REPOS:
        listed, err = list_month_runs(repo, start)
        if err:
            errors.append("%s: %s" % (repo, err))
            continue
        for x in listed:
            key = "%s/%s" % (repo, x["id"])
            r = cache["runs"].get(key) or {"billed": None}
            if r.get("attempt") != x.get("run_attempt"):
                r["billed"] = None    # a re-run adds jobs: bill the run again
            r.update({"repo": repo, "workflow": x.get("name"), "event": x.get("event"),
                      "created": x.get("created_at"), "attempt": x.get("run_attempt"), "status": x.get("status")})
            cache["runs"][key] = r
            if r["billed"] is None and r["status"] == "completed":
                todo.append((r["created"], repo, x["id"], key))
    for _created, repo, run_id, key in sorted(todo):
        if time.monotonic() - t0 > time_box:
            break
        billed, err = run_billed(repo, run_id)
        if err:
            errors.append("%s run %s: %s" % (repo, run_id, err))
            break
        cache["runs"][key]["billed"] = billed
    cache["listed_at"] = now.isoformat()
    cache["errors"] = errors
    write_minutes(cache, now)
    return cache


def write_minutes(cache, now):
    """The tally file, with the figures VALC's Valc Release page draws (budget_figures)."""
    cache["figures"] = budget_figures(cache, now)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = MINUTES_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(cache, indent=0), encoding="utf-8")
    os.replace(str(tmp), str(MINUTES_FILE))


def cmd_status(_args):
    now = now_utc()
    lines, _alarm = render_status(load_state(), now)
    lines += budget_summary(load_minutes(), now)[0]
    try:
        queued = load_queue()
        if queued:
            lines.append(queue_summary(queued, now))
    except Exception as e:   # a SessionStart hook must not fail
        lines.append("!! SHIP QUEUE %s is unreadable: %s" % (QUEUE_FILE, e))
    try:
        import docs_site_deploy
        docs = docs_site_deploy.status_line(docs_deployer().load())
        if docs:
            lines.append(docs)
    except Exception as e:
        lines.append("!! DOCS SITE status is unreadable: %s" % e)
    say("\n".join(lines))
    return 0   # a SessionStart hook must not fail; the !! line is the signal


def cmd_minutes(args):
    cache = refresh_minutes(force=args.refresh) if args.refresh else load_minutes()
    say("\n".join(budget_summary(cache, now_utc())[0]))
    return 0


def cmd_install_task(_args):
    main_clone_script = WORKSPACE / "RapidReconciler-AI" / "Tools" / "ship.py"
    if not main_clone_script.exists():
        say("Refusing: %s does not exist yet. The task runs the MAIN CLONE's copy, so install it "
            "after ship.py has merged and the main clone has it." % main_clone_script)
        return 1
    pyw = Path(sys.executable).with_name("pythonw.exe")
    if not pyw.exists():
        say("Refusing: no pythonw.exe beside %s (python.exe would flash a console every %d min)."
            % (sys.executable, TASK_MINUTES))
        return 1
    ps = (
        "$ErrorActionPreference='Stop';"
        "$a=New-ScheduledTaskAction -Execute '%s' -Argument '\"%s\" sync --quiet';"
        "$t=New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes %d);"
        "$p=New-ScheduledTaskPrincipal -UserId \"$env:USERDOMAIN\\$env:USERNAME\" -LogonType Interactive -RunLevel Limited;"
        "$s=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable "
        "-ExecutionTimeLimit (New-TimeSpan -Minutes 4) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries;"
        "Register-ScheduledTask -TaskName '%s' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null;"
        "$x=Get-ScheduledTask -TaskName '%s';"
        "'state=' + $x.State + ' every=' + $x.Triggers[0].Repetition.Interval + ' user=' + $x.Principal.UserId"
    ) % (pyw, main_clone_script, TASK_MINUTES, TASK_NAME, TASK_NAME)
    rc, out, err = run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], timeout=120)
    say((out or err).strip())
    return rc


# --------------------------------------------------------------------------- self-test

def self_test():
    print("ship.py --self-test")
    global PATIENCE
    asked = PATIENCE
    slow = [sys.executable, "-c", "import time; time.sleep(3)"]
    PATIENCE = 1
    cut = run(slow, timeout=1)
    PATIENCE = 40
    waited = run(slow, timeout=1)
    PATIENCE = asked   # the rest runs with what the caller gave
    if (cut[0], cut[2], waited[0]) != (124, "timed out after 1s", 0):
        print("FAIL patience: %r then %r" % (cut, waited))
        return 1
    fails = []

    def check(label, got, want):
        if got == want:
            print("  ok    %s" % label)
        else:
            print("  FAIL  %s: got %r, want %r" % (label, got, want))
            fails.append(label)

    # --- remote parsing
    check("UI remote with .git", github_repo_from_url("https://github.com/RapidReconciler/RapidReconciler-UI.git")[0],
          "RapidReconciler-UI")
    check("Agent remote without .git", github_repo_from_url("https://github.com/RapidReconciler/RapidReconciler-Agent")[0],
          "RapidReconciler-Agent")
    check("Bitbucket refused", github_repo_from_url("https://bitbucket.org/getgsi/rr-common.git")[0], None)
    check("foreign GitHub owner refused", github_repo_from_url("https://github.com/someone/RapidReconciler-UI")[0], None)

    # --- verdicts
    R = lambda n, s, c=None: {"name": n, "status": s, "conclusion": c}
    check("all green passes", verdict([R("a", "completed", "success"), R("b", "completed", "skipped")])[0], "pass")
    check("pending is pending", verdict([R("a", "completed", "success"), R("b", "in_progress")])[0], "pending")
    check("red fails fast while others run", verdict([R("a", "in_progress"), R("b", "completed", "failure")])[:2],
          ("fail", ["b"]))
    check("cancelled fails", verdict([R("a", "completed", "cancelled")])[0], "fail")
    check("completed with no conclusion fails", verdict([R("a", "completed", None)])[0], "fail")

    # --- advisory + mode
    runs = [R("build and test", "in_progress"), R("scan report", "queued"), R("cards", "in_progress"),
            R("fingerprint", "completed", "skipped")]
    check("advisory ignores required and passed", advisory(runs, ["build and test", "scan report"]), ["cards"])
    check("no required checks -> foreground", choose_mode([], True, [])[0], "foreground")
    check("auto-merge off -> foreground", choose_mode(["build"], False, [])[0], "foreground")
    check("advisory present -> foreground", choose_mode(["build"], True, ["cards"])[0], "foreground")
    check("clean -> auto", choose_mode(["build"], True, [])[0], "auto")

    # --- worktree parsing
    porcelain = ("worktree C:/source/repos/RapidReconciler-AI\nHEAD aaa\nbranch refs/heads/Dev\n\n"
                 "worktree C:/source/repos/_wt/x\nHEAD bbb\nbranch refs/heads/claude/x-1\n\n"
                 "worktree C:/gone\nHEAD ccc\nbranch refs/heads/claude/gone-2\nprunable gitdir file points to non-existent location\n")
    wt, prunable = parse_worktrees(porcelain)
    check("worktree branches parsed", wt.get("claude/x-1"), "C:/source/repos/_wt/x")
    check("prunable worktree noticed", prunable, ["C:/gone"])

    # --- branch decisions
    merged = {"claude/a-1": [(10, "1111111aaaa")], "claude/b-2": [(11, "2222222bbbb")]}
    green = lambda n, o: []
    red = lambda n, o: ["build and test"]
    unknown = lambda n, o: None
    check("unmerged branch left alone", branch_decision("claude/z-9", "x", None, merged, green)[0], "leave")
    check("merged + same tip + free -> delete", branch_decision("claude/a-1", "1111111aaaa", None, merged, green)[0], "delete")
    check("merged but tip differs -> keep", branch_decision("claude/a-1", "9999999", None, merged, green)[0], "keep")
    check("merged, checked out -> worktree", branch_decision("claude/a-1", "1111111aaaa", "C:/wt", merged, green)[0], "worktree")
    check("merged past red -> alarm", branch_decision("claude/b-2", "2222222bbbb", None, merged, red)[0], "alarm")
    check("checks unreadable -> keep", branch_decision("claude/b-2", "2222222bbbb", None, merged, unknown)[0], "keep")

    # --- status rendering
    now = now_utc()
    iso = lambda m: datetime.fromtimestamp(now.timestamp() - m * 60, timezone.utc).isoformat()
    check("never ran alarms", render_status(None, now)[1], True)
    check("fresh clean is quiet", render_status({"last_run": iso(3), "repos": {"X": {}}}, now)[1], False)
    check("stale alarms", render_status({"last_run": iso(45), "repos": {}}, now)[1], True)
    check("error alarms", render_status({"last_run": iso(1), "repos": {"X": {"errors": ["e"]}}}, now)[1], True)
    check("merged past red alarms", render_status({"last_run": iso(1), "repos": {"X": {"alarms": ["a"]}}}, now)[1], True)
    lines, _ = render_status({"last_run": iso(2), "repos": {"X": {"worktrees": ["w1", "w2"]}}}, now)
    check("archivable worktrees counted", any("2 worktree(s)" in l for l in lines), True)

    # --- the ship queue (VLC-445)
    check("queue rows: HK-57's reader takes a lower-case branch, as cmd_queue_branch passes it",
          rows_named("VLC-441: grace", "VLC-441 fix\nhk-57: tool", branch="claude/vlc-444-6004e15e"),
          ["VLC-444", "VLC-441", "HK-57"])
    a1 = {"branch": "claude/a-1", "sha": "a" * 40, "queued_at": "2026-12-18T10:00:00+00:00", "rows": ["VLC-1"]}
    a2 = dict(a1, sha="b" * 40, queued_at="2026-12-20T10:00:00+00:00")
    b1 = {"branch": "claude/b-2", "sha": "c" * 40, "queued_at": "2026-12-20T11:00:00+00:00", "rows": []}
    up = queue_upsert([a1, b1], a2)
    check("re-queue replaces the branch's entry", [e["branch"] for e in up], ["claude/b-2", "claude/a-1"])
    check("re-queue takes the new sha", up[-1]["sha"], "b" * 40)
    check("re-queue keeps the first queued_at (the queue's age)", up[-1]["queued_at"], a1["queued_at"])
    check("rows: an entry naming none counts as one", queue_rows([a1, b1]), (["VLC-1"], 2))
    check("rows: a row two branches name counts once", queue_rows([a1, dict(b1, rows=["VLC-1"])]), (["VLC-1"], 1))
    t20 = parse_iso("2026-12-20T12:00:00Z")
    fresh = [dict(a1, queued_at="2026-12-20T09:00:00+00:00", rows=["VLC-%d" % i for i in range(4)])]
    check("recommend: 4 rows, 3 hours old -> no", queue_recommends(fresh, t20), None)
    check("recommend: 5 rows -> yes",
          queue_recommends([dict(fresh[0], rows=["VLC-%d" % i for i in range(5)])], t20), "Batch 1 holds 5 rows")
    check("recommend: 1 row, 30 days old -> no (VLC-448: age never recommends)",
          queue_recommends([dict(a1, queued_at="2026-11-20T12:00:00+00:00")], t20), None)
    check("recommend: CONTROL, 5 rows 30 days old -> yes",
          queue_recommends([dict(a1, queued_at="2026-11-20T12:00:00+00:00", rows=["VLC-%d" % i for i in range(5)])], t20),
          "Batch 1 holds 5 rows")
    check("recommend: empty queue -> no", queue_recommends([], t20), None)

    # --- batches (VLC-458, HK-60)
    band1 = {"branch": "claude/band-1", "sha": "1" * 40, "queued_at": "2026-12-21T09:00:00+00:00", "rows": ["VLC-449"],
             "batch": "release-band"}
    sales1 = {"branch": "claude/sales-1", "sha": "2" * 40, "queued_at": "2026-12-21T10:00:00+00:00", "rows": ["VLC-452"],
              "batch": "sales"}
    old = {"branch": "claude/old", "sha": "3" * 40, "queued_at": "2026-12-21T11:00:00+00:00", "rows": ["VLC-1"]}
    band2 = dict(band1, branch="claude/band-2", sha="4" * 40, queued_at="2026-12-21T12:00:00+00:00", rows=["VLC-458"])
    qb = [sales1, band1, old, band2]
    check("batches: shipping order by the batch's first queued_at, then file order",
          [n for n, _ in queue_batches(qb)], ["release-band", "sales", "queue"])
    check("batches: an entry with no batch is in 'queue'", batch_of(old), "queue")
    check("batches: entries keep file order inside a batch",
          [e["branch"] for e in queue_batches(qb)[0][1]], ["claude/band-1", "claude/band-2"])
    check("recommend: Batch 1 only, 3 + 4 rows in two batches -> no",
          queue_recommends([dict(band1, rows=["VLC-1", "VLC-2", "VLC-3"]),
                            dict(sales1, rows=["VLC-4", "VLC-5", "VLC-6", "VLC-7"])], t20), None)
    check("recommend: CONTROL, the same 7 rows in one batch -> yes",
          queue_recommends([dict(band1, rows=["VLC-1", "VLC-2", "VLC-3"]),
                            dict(sales1, rows=["VLC-4", "VLC-5", "VLC-6", "VLC-7"], batch="release-band")], t20),
          "Batch 1 holds 7 rows")
    check("choose: --batch names it", choose_batch(qb, "claude/new", "sales", []), ("sales", None))
    check("choose: a re-queue keeps its batch", choose_batch(qb, "claude/sales-1", None, []), ("sales", None))
    check("choose: a branch stacked on a queued one joins its batch", choose_batch(qb, "claude/new", None, [band2]),
          ("release-band", None))
    nb, why = choose_batch(qb, "claude/new", "sales", [band2])
    check("choose: --batch apart from the branch it carries is refused", (nb, "carries claude/band-2" in (why or "")),
          (None, True))
    nb, why = choose_batch(qb, "claude/new", None, [band2, sales1])
    check("choose: carrying branches of two batches is refused", (nb, "2 batches" in (why or "")), (None, True))
    nb, why = choose_batch(qb, "claude/new", None, [])
    check("choose: unnamed and new is refused, listing the batches", (nb, "--batch NAME" in (why or ""),
          "release-band, sales, queue" in (why or "")), (None, True, True))
    check("choose: a name that is not one is refused", choose_batch(qb, "claude/new", "Sales Work!", [])[0], None)
    check("neighbours: a new sales branch goes after band and sales, before 'queue'",
          batch_neighbours(qb, "claude/new", "sales"),
          ([("claude/band-1", "1" * 40), ("claude/band-2", "4" * 40), ("claude/sales-1", "2" * 40)],
           [("claude/old", "3" * 40)]))
    check("neighbours: a new batch goes last", batch_neighbours(qb, "claude/new", "ai")[1], [])
    check("neighbours: a re-queued band branch is tested with the batches behind it",
          batch_neighbours(qb, "claude/band-1", "release-band"),
          ([("claude/band-2", "4" * 40)], [("claude/sales-1", "2" * 40), ("claude/old", "3" * 40)]))
    body = ("Queued changes.\n\n<!-- ship-queue\nship-queue: claude/a-1 %s\nship-queue: claude/b-2 %s\n-->\n"
            % ("a" * 40, "c" * 40))
    prs = [{"number": 900, "headRefName": "claude/batch-20261220-1500", "headRefOid": "f" * 40, "body": body},
           {"number": 899, "headRefName": "claude/vlc-1-x", "headRefOid": "d" * 40,
            "body": "ship-queue: claude/z-9 %s" % ("e" * 40)}]
    sh = batch_shipped(prs)
    check("batch body: both queued branches read", sorted(sh), ["claude/a-1", "claude/b-2"])
    check("batch body: with the batch PR, the queued sha and the batch head", sh["claude/a-1"], [(900, "a" * 40, "f" * 40)])
    check("batch body: a mark in a non-batch PR's body is ignored", "claude/z-9" in sh, False)
    keep, gone = queue_prune([a1, a2, b1], sh, {})
    check("prune: the shipped sha goes", [(e["branch"], e["sha"][0], n) for e, n in gone],
          [("claude/a-1", "a", 900), ("claude/b-2", "c", 900)])
    check("prune: a branch pushed again after the batch stays", [(e["branch"], e["sha"][0]) for e in keep], [("claude/a-1", "b")])
    keep, gone = queue_prune([b1], {}, {"claude/b-2": [(950, "c" * 40)]})
    check("prune: shipped with --now (its own PR merged at that sha) goes", (len(keep), gone[0][1]), (0, 950))
    keep, gone = queue_prune([b1], {}, {"claude/b-2": [(950, "9" * 40)]})
    check("prune: CONTROL, its own PR merged a different sha -> stays", (len(keep), gone), (1, []))
    # The worklist's real shape (an index, then sections), read by worklist-to-issues.py's parser as HK-57's is.
    wl = ("## Index — 3 live items\n\n### 3. VALC &nbsp;&middot;&nbsp; 3 live\n\n"
          "| ID | Status | Summary | Ref |\n|---|---|---|---|\n"
          "| [VLC-1](#vlc-1--a) | ◐ | a | — |\n| [VLC-2](#vlc-2--b) | ◐ | b | — |\n"
          "| [VLC-3](#vlc-3--c) | ◐ | c | — |\n\n---\n\n"
          "### VLC-1 — a\n\n**Verify after:** release:valc the band\n\n---\n\n"
          "### VLC-2 — b\n\n**More to ship:** the UI half\n\n---\n\n"
          "### VLC-3 — c\n\n**Verify after:** rebuild the page\n\n---\n")
    mv = missing_verify_lines(["VLC-1", "VLC-2", "VLC-3", "VLC-9"], wl)
    check("verify lines: release:valc is fine", "VLC-1" in mv, False)
    check("verify lines: More to ship passes HK-57 but still holds the Release", "still holds" in mv.get("VLC-2", ""), True)
    check("verify lines: rebuild is the wrong event for a queued change", "release:valc is the event" in mv.get("VLC-3", ""), True)
    check("verify lines: a row that is not live is not judged", "VLC-9" in mv, False)
    check("verify lines: CONTROL, VLC-2 given release:valc is fine",
          missing_verify_lines(["VLC-2"], wl.replace("**More to ship:** the UI half", "**Verify after:** release:valc x")),
          {})
    check("VLC-471: a Valc change that does not say what QA checks is refused", qa_checks_of(None, False)[0], None)
    check("VLC-471: its lines, on one line each", qa_checks_of(["Sales:  a\n b | ready", "c --> | READY"], False), (["Sales: a b", "c"], None))
    check("VLC-471: nothing to see is an empty list, not a missing one", qa_checks_of(None, True), ([], None))
    check("VLC-471: both at once is refused", "contradict" in qa_checks_of(["a | ready"], True)[1], True)
    check("HK-68: a check that does not say whether QA can run it is refused", "does not say" in qa_checks_of(["Sales: a"], False)[1], True)
    check("HK-68: a setup step stays on the tester's line", qa_checks_of(["Sales: a | first: email a signed copy in"], False),
          (["Sales: a (first: email a signed copy in)"], None))
    check("HK-68: waiting is not a setup step", "not something to wait for" in qa_checks_of(["Sales: a | first: wait for a deal"], False)[1], True)
    check("HK-68: anything else after the | is refused", 'goes "ready"' in qa_checks_of(["Sales: a | maybe"], False)[1], True)
    stuck = "App Approval, a bundle not yet rolled out: Deploy on Roll out starts the rollout with no refusal"
    check("HK-68: v8.0.47's Deploy check is refused, even called ready", "needs an app bundle" in (qa_checks_of([stuck + " | ready"], False)[1] or ""), True)
    check("HK-68: and as a setup step", "needs an app bundle" in (qa_checks_of(["App Approval: Deploy | first: publish a new bundle"], False)[1] or ""), True)
    check("HK-68: and when a re-queue keeps it", "needs an app bundle" in (qa_checks_of(None, False, [stuck])[1] or ""), True)
    fine = ["App Approval: every band stays closed until you open it, also after Next step", "Release history: the newest bundle is first"]
    check("HK-68: CONTROL, a check on a page that names bundles is fine", qa_checks_of([f + " | ready" for f in fine], False), (fine, None))
    check("VLC-471: a re-queue keeps what it said, none included", (qa_checks_of(None, False, ["a"])[0], qa_checks_of(None, False, [])[0]), (["a"], []))
    check("VLC-471: the block", (qa_block(["a", "b"]), qa_block([])), ("<!-- qa-checks\n- a\n- b\n-->\n", "<!-- qa-checks\n-->\n"))
    global QUEUE_FILE, QUEUE_LOCK
    real_q, real_l = QUEUE_FILE, QUEUE_LOCK
    qdir = tempfile.mkdtemp()
    try:
        QUEUE_FILE, QUEUE_LOCK = Path(qdir) / "q.json", Path(qdir) / "q.lock"
        check("queue file: missing reads as empty", load_queue(), [])
        with_queue(lambda es: (queue_upsert(es, a1), None))
        with_queue(lambda es: (queue_upsert(es, b1), None))
        check("queue file: two writes under the lock round-trip", [e["branch"] for e in load_queue()],
              ["claude/a-1", "claude/b-2"])
        check("queue file: the lock is released", QUEUE_LOCK.exists(), False)
        summary = queue_summary(load_queue(), t20)
        check("queue summary names the rows, the batches and the threshold",
              ("2 row(s) queued for VALC's Releases (VLC-1)" in summary, "Batch 1 queue: VLC-1" in summary,
               "once Batch 1 holds 5 rows" in summary), (True, True, True))
    finally:
        QUEUE_FILE, QUEUE_LOCK = real_q, real_l
        import shutil
        remove_tree(qdir)

    # --- HK-61: which Java tests a batch reaches, and what only Linux would fail
    T, M = JAVA_TEST + "x/", JAVA_MAIN + "x/"
    src = {T + "FooTest.java": "Foo f;", T + "FooLiveTest.java": "new Foo()", T + "FoodTest.java": "Food f;",
           T + "Helper.java": "Foo f;", T + "PageTest.java": 'render("help-page.html")', T + "UsesHelperTest.java": "Helper h;"}
    check("java tests: a changed class runs the tests that name it, never a helper or a longer name",
          java_tests_for([M + "Foo.java"], src), ["FooLiveTest", "FooTest"])
    check("java tests: a changed test runs itself", java_tests_for([T + "FoodTest.java"], src), ["FoodTest"])
    check("java tests: a changed test helper runs the tests that use it", java_tests_for([T + "Helper.java"], src), ["UsesHelperTest"])
    check("java tests: a changed page runs the test that names it", java_tests_for([JAVA_RESOURCES + "static/docs/help-page.html"], src),
          ["PageTest"])
    check("java tests: a node suite or a doc runs none", java_tests_for(["src/test/js/test-a.js", "docs/a.md"], src), [])
    # #1307's own two lines: the rule in ValcRebuild and the path in ValcPreviewServiceTest.
    rule = {M + "ValcRebuild.java": r'Pattern SAFE_PATH = Pattern.compile("^[A-Za-z]:[\\/][\w\\/.-]+$");',
            M + "Plain.java": 'String url = "http://localhost:8080/x"; String s = "Note: a/b";'}
    real = {T + "ValcPreviewServiceTest.java": 'dir = Path.of("target").toAbsolutePath(); ValcRebuild.SAFE_PATH.matcher(x); Plain p;'}
    check("java linux: #1307's test is flagged against its drive-letter rule, and a URL is not a drive letter",
          java_windows_only(list(real), real, rule), [("ValcPreviewServiceTest", "ValcRebuild")])
    check("java linux: control, the same test unchanged by the batch is not flagged", java_windows_only([], real, rule), [])
    with tempfile.TemporaryDirectory() as jd:
        for n_, v_ in (("j8", "1.8.0_491"), ("j21", "21.0.11"), ("j25", "25.0.2")):
            (Path(jd) / n_).mkdir()
            (Path(jd) / n_ / "release").write_text('JAVA_VERSION="%s"' % v_, encoding="utf-8")
        homes = ["", str(Path(jd) / "gone")] + [str(Path(jd) / n_) for n_ in ("j21", "j8", "j25")]
        check("java home: VALC's 25 is found although JAVA_HOME is the agent's 21",
              Path(java_home_for(25, homes) or "none").name, "j25")
        check("java home: none new enough is None", java_home_for(26, homes), None)

    # --- HK-63: the dependency gate on the batch's jar, with stand-ins for Maven, Trivy and the tree's gate script
    global MVN, TRIVY
    with tempfile.TemporaryDirectory() as sd:
        tree, real_tools = Path(sd) / "tree", (MVN, TRIVY)
        for rel, text in {
                "pom.xml": "<project/>",
                SCAN_ACTION: "inputs:\n  jar:\n    default: '1'\n  trivy-version:\n    description: x\n    default: '0.74.0'\n",
                SCAN_GATE: "import json, sys\nv = json.load(open(sys.argv[1]))\nprint(v or 'ok')\nsys.exit(1 if v else 0)\n",
                "mvn.py": "import os, sys, zipfile\nassert 'package' in sys.argv and '-DskipTests' in sys.argv\n"
                          "os.makedirs('target', exist_ok=True)\nz = zipfile.ZipFile('target/app.jar', 'w')\n"
                          "for i in range(int(open('libs.txt').read())): z.writestr('BOOT-INF/lib/l%d.jar' % i, '')\nz.close()\n",
                "trivy.py": "import json, sys\nif '--version' in sys.argv: print('Version: ' + open('%s').read()); sys.exit()\n"
                            "found = open('found.txt').read()\nif found == 'BROKEN': sys.exit('FATAL no database')\n"
                            "json.dump(found, open(sys.argv[sys.argv.index('--output') + 1], 'w'))\n"
                            % (tree / "version.txt").as_posix()}.items():
            (tree / rel).parent.mkdir(parents=True, exist_ok=True)
            (tree / rel).write_text(text, encoding="utf-8")

        def scan(found="", libs="12", version="0.74.0", changed=("pom.xml",)):
            for n_, v_ in (("found", found), ("libs", libs), ("version", version)):
                (tree / (n_ + ".txt")).write_text(v_, encoding="utf-8")
            ok_, said_ = dependency_scan(tree, list(changed))
            return ok_, "\n".join(said_)
        MVN, TRIVY = [sys.executable, str(tree / "mvn.py")], [sys.executable, str(tree / "trivy.py")]
        try:
            hole = "CRITICAL CVE-1 tomcat@11.0.26 fixed in 11.0.29"
            ok_s, t_s = scan(hole)
            check("HK-63: a vulnerable library refuses the batch and is named with its hole and fix", (ok_s, hole in t_s), (False, True))
            ok_s, t_s = scan(hole, changed=(".trivyignore.yaml",))
            check("HK-63: a change to the baseline alone is scanned too", ok_s, False)
            ok_s, t_s = scan()
            check("HK-63: control, a clean jar passes and says it was scanned", (ok_s, "12 libraries, Trivy 0.74.0" in t_s), (True, True))
            check("HK-63: control, a batch that changes no library is not scanned", scan(hole, changed=("page.html",)), (True, ""))
            for label, kw, why in (("a scanner that cannot run", {"found": "BROKEN"}, "FATAL no database"),
                                   ("a jar without its libraries", {"libs": "3"}, "no jar under target/"),
                                   ("another Trivy version", {"version": "0.77.0"}, "is 0.77.0 and the gate uses 0.74.0")):
                ok_s, t_s = scan(**kw)
                check("HK-63: %s refuses and is never read as clean" % label,
                      (ok_s, "NOT scanned" in t_s, why in t_s), (False, True, True))
            TRIVY = [str(tree / "no-such-trivy.exe")]
            ok_s, t_s = scan()
            check("HK-63: a missing scanner refuses and says so", (ok_s, "NOT scanned" in t_s), (False, True))
        finally:
            MVN, TRIVY = real_tools

    # --- HK-59: the batch test, on a throwaway repo shaped like the two failures of 2026-12-21
    bt = Path(tempfile.mkdtemp(prefix="ship-hk59-"))
    try:
        origin, w = bt / "origin.git", bt / "w"

        def g(*a):
            rc_, out_, err_ = run(["git", "-C", str(w)] + GIT_IDENT + list(a), timeout=120)
            if rc_ != 0:
                raise RuntimeError("self-test git %s: %s" % (" ".join(a), first_line(err_ or out_)))
            return out_.strip()

        def put(rel, text):
            f = w / rel
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(text.encode("utf-8"))

        def commit(branch, start, files, msg, merge=None):
            g("switch", "-q", "-C", branch, start)
            if merge:
                g("merge", "--no-edit", "-q", merge)
            for rel, text in files.items():
                put(rel, text)
            g("add", "-A")
            g("commit", "-q", "-m", msg)
            return g("rev-parse", "HEAD")

        run(["git", "init", "-q", "--bare", str(origin)])
        run(["git", "init", "-q", str(w)])
        g("remote", "add", "origin", str(origin))
        # The tree's own selector and runner, cut down to their interfaces: select every suite; run RUN_ALL_ONLY.
        put(".github/scripts/js_suite_inputs.py",
            "import os, sys\nif sys.argv[1:2] == ['select']:\n    sys.stdin.read()\n"
            "    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'test', 'js')\n"
            "    names = sorted(f for f in os.listdir(d) if f.startswith('test-') and f.endswith('.js'))\n"
            "    open(sys.argv[2], 'w').write(''.join(n + '\\n' for n in names))\n")
        put("src/test/js/run-all.js",
            "const cp = require('child_process'), path = require('path');\n"
            "const only = (process.env.RUN_ALL_ONLY || '').split(',').filter(Boolean); const failed = [];\n"
            "for (const n of only) { const r = cp.spawnSync(process.execPath, [path.join(__dirname, n)], "
            "{encoding: 'utf8'}); process.stdout.write((r.stdout || '') + (r.stderr || '')); "
            "if (r.status !== 0) failed.push(n); }\n"
            "console.log(only.length + ' suite(s), ' + failed.length + ' failed');\n"
            "for (const n of failed) console.log('  FAILED: ' + n);\nprocess.exitCode = failed.length ? 1 : 0;\n")
        put("page.html", "<script>\nfunction b() { return 1; }\n</script>\n")
        put("src/test/js/test-base.js", "console.log('ok');\n")
        put("pom.xml", "<project/>\n")
        put("src/main/java/x/Foo.java", "class Foo {}\n")
        put("src/test/java/x/FooTest.java", "class FooTest { Foo f; }\n")
        put("src/test/java/x/OtherTest.java", "class OtherTest { /* FAIL: never selected */ }\n")
        g("add", "-A")
        g("commit", "-q", "-m", "main")
        g("branch", "-M", "main")
        # VLC-447's shape: a suite that lifts b() out of the page by name.
        sa = commit("a", "main", {"src/test/js/test-a.js":
                                  "const fs = require('fs'), path = require('path');\n"
                                  "const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'page.html'), 'utf8');\n"
                                  "const m = src.match(/function b\\(\\) \\{[^\\n]*\\}/);\n"
                                  "const b = new Function(m[0] + '; return b;')();\n"
                                  "if (b() !== 1) { console.log('b() should be 1'); process.exit(1); }\n"}, "a")
        # VLC-449's shape: b() now calls a new function, which that suite does not lift.
        sb = commit("b", "main", {"page.html": "<script>\nfunction c() { return 1; }\nfunction b() { return c(); }\n"
                                               "</script>\n"}, "b")
        sc = commit("c", "main", {"page.html": "<script>\nfunction b() { return 2; }\n</script>\n"}, "c")
        sp = commit("p", "main", {"p.txt": "p\n"}, "p")
        sq = commit("q", "main", {"q.txt": "q\n"}, "q")
        sd = commit("d", "q", {"d.txt": "d\n"}, "d: q with p merged in", merge="p")     # the #1298 shape
        sd2 = commit("d2", "q", {"d.txt": "d\n"}, "d2: plain commits on q")
        g("switch", "-q", "main")
        g("push", "-q", "origin", "main", "a", "b", "c", "p", "q", "d", "d2")

        def bt_run(others, label, sha_):
            ok_, lines_ = batch_tree_check(w, others, sha_, label, bt / "batch")
            return ok_, "\n".join(lines_)

        ok1, t1 = bt_run([("a", sa)], "b", sb)
        check("batch test: #1294 reproduced (a queued branch's suite meets this branch's change)",
              (ok1, "FAILED: test-a.js" in t1, "c is not defined" in t1), (False, True, True))
        check("batch test: control, the same branch alone passes", bt_run([], "b", sb)[0], True)
        check("batch test: control, the queued branch alone passes", bt_run([], "a", sa)[0], True)
        check("batch test: the other order fails the same way", bt_run([("b", sb)], "a", sa)[0], False)
        ok2, t2 = bt_run([("p", sp), ("q", sq)], "d", sd)
        check("batch test: #1298 reproduced (two merge bases, which GitHub's merge refuses)",
              (ok2, "2 merge bases" in t2), (False, True))
        check("batch test: control, the same change as plain commits passes", bt_run([("p", sp), ("q", sq)], "d2", sd2)[0],
              True)
        ok3, t3 = bt_run([("b", sb)], "c", sc)
        check("batch test: a conflict refuses and names the file", (ok3, "conflicts" in t3, "page.html" in t3),
              (False, True, True))
        ok4, t4 = bt_run([("b", sb), ("c", sc)], "p", sp)
        check("batch test: a queued branch that conflicts is left out, as VALC leaves it out, and this one passes",
              (ok4, "left out" in t4 and "c:" in t4, "" if ok4 else t4), (True, True, ""))
        def busy():
            raise TimeoutError("another suite has run on this box for 900 s")
        ok5, t5 = batch_tree_check(w, [], sb, "b", bt / "batch", wait_slot=busy)
        t5 = "\n".join(t5)
        check("batch test: a box busy past the wait refuses rather than running a second suite",
              (ok5, "900 s" in t5), (False, True))
        ok6, t6 = batch_tree_check(w, [], sb, "b", bt / "batch", wait_slot=lambda: "waited 30 s for another suite")
        t6 = "\n".join(t6)
        check("batch test: a wait that ended runs the suites and says it waited", (ok6, "waited 30 s" in t6), (True, True))
        # HK-60: a branch of an earlier batch is tested with the batches behind it, so it cannot break a later one.
        ok7, t7 = batch_tree_check(w, [], sb, "b", bt / "batch", after=[("a", sa)])
        t7 = "\n".join(t7)
        check("batch test: a later batch this branch breaks fails it (HK-60)", (ok7, "FAILED: test-a.js" in t7),
              (False, True))
        check("batch test: control, a later batch it does not break passes",
              batch_tree_check(w, [], sp, "p", bt / "batch", after=[("a", sa)])[0], True)
        # HK-64: a suite keeps its pass while nothing it reads changed, and never when something did. The stand-in
        # selector picks a suite when its own file changed or it names a changed file.
        put(".github/scripts/js_suite_inputs.py",
            "import os, sys\nif sys.argv[1:2] == ['select']:\n    ch = [l.strip() for l in sys.stdin if l.strip()]\n"
            "    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'test', 'js')\n"
            "    names = sorted(f for f in os.listdir(d) if f.startswith('test-') and f.endswith('.js'))\n"
            "    hit = lambda n: any(c.endswith('/' + n) or c.rsplit('/', 1)[-1] in open(os.path.join(d, n)).read() for c in ch)\n"
            "    open(sys.argv[2], 'w').write(''.join(n + '\\n' for n in names if hit(n)))\n")
        reads = ("const fs = require('fs'), path = require('path');\nconst t = fs.readFileSync(path.join(__dirname, '..', "
                 "'..', '..', '%s'), 'utf8');\nif (/BAD/.test(t)) { process.exit(1); }\n")
        k1 = commit("k1", "main", {".github/scripts/js_suite_inputs.py": (w / ".github/scripts/js_suite_inputs.py").read_text(encoding="utf-8"),
                                   "one.txt": "ok\n", "two.txt": "BAD\n",
                                   "src/test/js/test-one.js": reads % "one.txt",
                                   "src/test/js/test-two.js": reads % "two.txt"}, "k1")
        k2 = commit("k2", "k1", {"two.txt": "ok\n"}, "k2: two is fixed")
        k3 = commit("k3", "k2", {"one.txt": "BAD\n"}, "k3: one breaks")
        g("switch", "-q", "main")
        g("push", "-q", "origin", "k1", "k2", "k3")
        kept_file = bt / "passed.json"

        def kp(sha_, file_=kept_file):
            ok_, l_ = batch_tree_check(w, [], sha_, "k", bt / "batch", passed_file=file_)
            return ok_, "\n".join(l_)
        okk, tk = kp(k1)
        check("batch test: a red run records what passed and never what failed (HK-64)",
              (okk, sorted(passed_load(kept_file)["js"])), (False, ["test-one.js"]))
        okk, tk = kp(k1)
        check("batch test: the same tree again still fails: a red suite is never carried", (okk, "FAILED: test-two.js" in tk),
              (False, True))
        okk, tk = kp(k2)
        check("batch test: after the fix only the red suite runs", (okk, "1 suite(s) keep their pass" in tk,
                                                                     "1 suite(s) passed on the batch tree" in tk), (True, True, True))
        okk, tk = kp(k3)
        check("batch test: a kept suite whose input then breaks runs again and fails", (okk, "FAILED: test-one.js" in tk),
              (False, True))
        check("batch test: control, with no record every selected suite runs",
              "2 suite(s) passed on the batch tree" in kp(k2, None)[1], True)
        old = json.loads(kept_file.read_text(encoding="utf-8"))
        kept_file.write_text(json.dumps({"js": {n: [v[0], v[1] - PASSED_DAYS * 86400 - 60] for n, v in old["js"].items()}}),
                             encoding="utf-8")
        check("batch test: a pass older than %d days is not kept" % PASSED_DAYS, passed_load(kept_file)["js"], {})
        # HK-61: #1307's shape, a Java test that fails on the batch tree. The stand-in Maven runs a class by reading it:
        # a class whose source says FAIL fails. The selection, the refusal and the report are the shipped code.
        fake = bt / "mvn.py"
        fake.write_text(
            "import os, pathlib, sys\n"
            "t = [a[7:] for a in sys.argv if a.startswith('-Dtest=')]\n"
            "if 'package' in sys.argv or 'verify' in sys.argv or '-o' not in sys.argv: sys.exit(9)\n"
            "prof = '-Psaml,entra,oidc' in sys.argv\n"
            "if prof and 'clean' not in sys.argv: sys.exit(8)\n"
            "roots = ['src/test/java'] + (['src/entra/test/java'] if prof else [])\n"
            "src = {p.stem: p.read_text() for r in roots for p in pathlib.Path(r).rglob('*.java')}\n"
            "names = t[0].split(',') if t else []\n"
            "if prof: open('ran.txt', 'w').write('' if any('UNREPORTED' in src[n] for n in names) else ' '.join(names))\n"
            "bad = [n for n in names if 'FAIL' in src[n]]\n"
            "for n in bad: print('[ERROR]   %s.reads:12 expected: <1> but was: <2>' % n)\n"
            "run = 0 if any('NOTHING' in src[n] for n in names) else len(names)\n"
            "if names and run: print('Tests run: %d, Failures: %d, Errors: 0, Skipped: 0' % (run, len(bad)))\n"
            "sys.exit(1 if bad else 0)\n", encoding="utf-8")
        real_mvn, MVN = MVN, [sys.executable, str(fake)]
        try:
            foo, footest = "src/main/java/x/Foo.java", "src/test/java/x/FooTest.java"
            sr = commit("jr", "main", {footest: "class FooTest { Foo f; /* FAIL */ }\n"}, "jr")
            sn = commit("jn", "main", {footest: "class FooTest { Foo f; /* NOTHING */ }\n"}, "jn")
            sm = commit("jm", "main", {foo: "class Foo { int a; }\n"}, "jm")
            g("switch", "-q", "main")
            g("push", "-q", "origin", "jr", "jn", "jm")
            okj, tj = bt_run([], "jr", sr)
            check("batch test: a changed Java test that fails refuses the branch and is named (HK-61)",
                  (okj, "FooTest.reads:12" in tj, "Java test class(es) failed" in tj), (False, True, True))
            okj, tj = bt_run([], "jm", sm)
            check("batch test: control, a changed class runs its own test, not a failing one that never names it",
                  (okj, "1 Java test class(es) passed on the batch tree: 1 test(s)" in tj), (True, True))
            okj, tj = bt_run([], "jn", sn)
            check("batch test: a Maven run that ran no test is not a pass", (okj, "reported no test run" in tj), (False, True))
            jf = bt / "passed-java.json"
            jp = commit("jp", "jm", {"notes.txt": "n\n"}, "jp: jm and a text file")
            jq = commit("jq", "jp", {"src/main/java/x/Bar.java": "class Bar {}\n"}, "jq: another class")
            g("switch", "-q", "main")
            g("push", "-q", "origin", "jp", "jq")
            batch_tree_check(w, [], sm, "jm", bt / "batch", passed_file=jf)
            tj = "\n".join(batch_tree_check(w, [], jp, "jp", bt / "batch", passed_file=jf)[1])
            check("batch test: Java keeps its pass while no Java, resource or pom file changed (HK-64)",
                  ("keep their pass" in tj, "passed on the batch tree: 1 test" in tj), (True, False))
            tj = "\n".join(batch_tree_check(w, [], jq, "jq", bt / "batch", passed_file=jf)[1])
            check("batch test: any Java change runs the Java tests again",
                  ("keep their pass" in tj, "passed on the batch tree: 1 test" in tj), (False, True))
            okj, tj = batch_tree_check(w, [], sp, "p", bt / "batch", after=[("jr", sr)])
            check("batch test: a later batch's failing Java test is caught too", okj, False)
            # HK-65: #1395's shape. The change is in src/main, the test that goes red is under src/entra, which only the
            # profiles compile. The stand-in chooser picks every class there, as the tree's real one does.
            leg = ("import pathlib, sys\n"
                   "names = [p.stem for p in pathlib.Path('src/entra/test/java').rglob('*Test.java')]\n"
                   "if sys.argv[1] == 'select':\n    open(sys.argv[3], 'w').write('\\n'.join(names)); print(','.join(names))\n"
                   "else:\n    ran = open('ran.txt').read().split()\n"
                   "    print('chosen %d, reported %d' % (len(names), len(ran))); sys.exit(0 if set(names) <= set(ran) else 1)\n")
            entra = "src/entra/test/java/x/SignInTest.java"
            s1 = commit("s1", "main", {PROFILE_LEG: leg, entra: "class SignInTest { }\n", foo: "class Foo { int s; }\n"}, "s1")
            s2 = commit("s2", "s1", {entra: "class SignInTest { /* FAIL */ }\n"}, "s2: only a sign-in test")
            s3 = commit("s3", "s1", {entra: "class SignInTest { /* UNREPORTED */ }\n"}, "s3")
            s4 = commit("s4", "s1", {"notes.txt": "n\n"}, "s4: s1 and a text file")
            g("switch", "-q", "main")
            g("push", "-q", "origin", "s1", "s2", "s3", "s4")
            pf = bt / "passed-profiles.json"

            def sign_in(label, sha_, file_=None):
                ok_, l_ = batch_tree_check(w, [], sha_, label, bt / "batch", passed_file=file_)
                return ok_, "\n".join(l_)
            oks, ts = sign_in("s2", s2)
            check("batch test: #1395 reproduced (a failing sign-in test refuses the branch and is named, HK-65)",
                  (oks, "sign-in tests" in ts, "SignInTest.reads:12" in ts), (False, True, True))
            oks, ts = sign_in("s3", s3)
            check("batch test: a sign-in test that never ran is not a pass", (oks, "not every sign-in test ran" in ts), (False, True))
            oks, ts = sign_in("s1", s1, pf)
            check("batch test: control, passing sign-in tests pass and say so", (oks, "sign-in tests passed" in ts), (True, True))
            oks, ts = sign_in("s4", s4, pf)
            check("batch test: the sign-in tests keep their pass while no Java, resource or pom file changed",
                  (oks, "sign-in tests keep their pass" in ts), (True, True))
            oks, ts = sign_in("s2", s2, pf)
            check("batch test: a change under src/entra alone runs them again", (oks, "SignInTest.reads:12" in ts), (False, True))
        finally:
            MVN = real_mvn
        # --- HK-62: a git call that failed is not an empty answer. cmd_ship itself, on this repo.
        global git
        real_git, here = git, os.getcwd()

        def ship_with(broken, rc_=128, msg="fatal: unable to create thread"):
            def fake(path_, *a_, timeout=180):
                if a_[0] == broken:
                    return rc_, "", msg
                if a_[0] == "fetch":
                    return 0, "", ""
                if a_[0] == "remote":
                    return 0, "https://github.com/%s/RapidReconciler-UI.git" % OWNER, ""
                return real_git(path_, *a_, timeout=timeout)
            globals()["git"] = fake
            said_ = io.StringIO()
            try:
                with contextlib.redirect_stdout(said_):
                    rc2 = cmd_ship(argparse.Namespace(title=None, body_file=None, now=False))
            finally:
                globals()["git"] = real_git
            return rc2, said_.getvalue()
        g("switch", "-q", "-C", "claude/HK-0-abc", "main")
        os.chdir(str(w))
        try:
            rc_n, said_n = ship_with(None)
            check("HK-62: control, a branch with nothing on it still says Nothing to ship",
                  (rc_n, "Nothing to ship: claude/HK-0-abc" in said_n), (1, True))
            for broken, rc_b in (("rev-list", 128), ("rev-list", 124), ("fetch", 128), ("status", 128)):
                if broken == "status":
                    commit("claude/HK-0-abc", "main", {"z.txt": "z\n"}, "z")
                rc_n, said_n = ship_with(broken, rc_b)
                check("HK-62: git %s failing (exit %d) stops the run, names the call and git's message" % (broken, rc_b),
                      (rc_n, "`git %s" % broken in said_n, "unable to create thread" in said_n, "Nothing to ship" in said_n),
                      (1, True, True, False))
        finally:
            os.chdir(here)
            g("switch", "-q", "main")
        check("batch test: the throwaway worktree is removed",
              ((bt / "batch").exists(), len(g("worktree", "list").splitlines())), (False, 1))

        # --- VLC-460: Batch 1's tree for the Valc Release page's Preview, on the same repo
        global PREVIEW_DIR, PREVIEW_FILE, VALC_REBUILD_STATUS   # QUEUE_FILE and QUEUE_LOCK are declared above
        real_pv = (PREVIEW_DIR, PREVIEW_FILE, QUEUE_FILE, QUEUE_LOCK, VALC_REBUILD_STATUS)
        PREVIEW_DIR, PREVIEW_FILE = bt / "valc-preview", bt / "valc-preview.json"
        QUEUE_FILE, QUEUE_LOCK, VALC_REBUILD_STATUS = bt / "q.json", bt / "q.lock", bt / "rebuild.status"
        try:
            sm = commit("m", "main", {"src/main/resources/db/migration/V999__x.sql": "select 1;\n"}, "m")
            g("switch", "-q", "main")
            g("push", "-q", "origin", "m")

            def qe(branch, sha_, batch, at, rows):
                return {"branch": branch, "sha": sha_, "batch": batch, "queued_at": at, "rows": rows}

            def pv(entries):
                QUEUE_FILE.write_text(json.dumps({"entries": entries}), encoding="utf-8")
                line = _prepare_preview(w, True)
                rec = json.loads(PREVIEW_FILE.read_text(encoding="utf-8")) if PREVIEW_FILE.exists() else None
                return line, rec

            line, rec = pv([qe("a", sa, "one", "2026-12-21T10:00:00+00:00", ["VLC-1"]),
                            qe("q", sq, "two", "2026-12-21T09:00:00+00:00", ["VLC-3"]),
                            qe("p", sp, "one", "2026-12-21T11:00:00+00:00", ["VLC-2"])])
            check("preview: Batch 1 is the batch queued first, and only it is merged",
                  (rec["ok"], rec["batch"], [e["branch"] for e in rec["entries"]], (PREVIEW_DIR / "q.txt").exists(),
                   (PREVIEW_DIR / "p.txt").exists()), (True, "two", ["q"], True, False))
            line, rec = pv([qe("a", sa, "one", "2026-12-21T10:00:00+00:00", ["VLC-1"]),
                            qe("p", sp, "one", "2026-12-21T11:00:00+00:00", ["VLC-2"])])
            check("preview: the tree is main + Batch 1 in queue order, with its rows and no migration",
                  (rec["ok"], rec["rows"], rec["migrations"], (PREVIEW_DIR / "p.txt").exists(),
                   (PREVIEW_DIR / "src/test/js/test-a.js").exists(), (PREVIEW_DIR / "q.txt").exists(),
                   rec["head"] == git_out(PREVIEW_DIR, "rev-parse", "HEAD")),
                  (True, ["VLC-1", "VLC-2"], [], True, True, False, True))
            line2, _ = pv([qe("a", sa, "one", "2026-12-21T10:00:00+00:00", ["VLC-1"]),
                           qe("p", sp, "one", "2026-12-21T11:00:00+00:00", ["VLC-2"])])
            check("preview: an unchanged queue leaves the tree alone", "is current" in line2, True)
            line, rec = pv([qe("b", sb, "one", "2026-12-21T10:00:00+00:00", ["VLC-4"]),
                            qe("c", sc, "one", "2026-12-21T11:00:00+00:00", ["VLC-5"])])
            check("preview: a branch the Release would leave out makes the batch unpreviewable, and says which",
                  (rec["ok"], "leave out c" in rec.get("why", "")), (False, True))
            line, rec = pv([qe("m", sm, "one", "2026-12-21T10:00:00+00:00", ["VLC-6"])])
            check("preview: a batch adding a migration names it (VALC refuses to preview it)",
                  (rec["ok"], rec["migrations"]), (True, ["V999__x.sql"]))
            VALC_REBUILD_STATUS.write_text("building\n", encoding="utf-8")
            line, rec2 = pv([qe("p", sp, "one", "2026-12-21T10:00:00+00:00", ["VLC-2"])])
            check("preview: the tree is not touched while a rebuild is running", ("rebuild is running" in line,
                  rec2["entries"][0]["branch"]), (True, "m"))
            VALC_REBUILD_STATUS.write_text("ok\n", encoding="utf-8")
            line, rec = pv([])
            check("preview: an empty queue removes the record", (rec, "nothing queued" in line), (None, True))
        finally:
            PREVIEW_DIR, PREVIEW_FILE, QUEUE_FILE, QUEUE_LOCK, VALC_REBUILD_STATUS = real_pv
    except Exception as e:
        check("batch test: ran (%s: %s)" % (type(e).__name__, e), False, True)
    finally:
        remove_tree(str(bt))

    # --- Actions minutes: billing one job
    J = lambda secs, labels=("ubuntu-latest",), steps=5: {
        "started_at": "2026-12-18T10:00:00Z",
        "completed_at": datetime.fromtimestamp(parse_iso("2026-12-18T10:00:00Z").timestamp() + secs,
                                               timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "labels": list(labels), "steps": steps}
    check("linux 61 s bills 2 minutes (rounded up per job)", job_billed(J(61)), 2)
    check("linux 8 s bills 1 minute", job_billed(J(8)), 1)
    check("windows 30 s bills one Windows minute, $0.010/$0.006", round(job_billed(J(30, ["windows-latest"])), 3),
          round(10 / 6, 3))
    check("self-hosted is free", job_billed(J(600, ["self-hosted", "dev-box"])), 0.0)
    check("zero-step job (billing refusal) is free", job_billed(J(30, steps=0)), 0.0)
    check("never-started job is free", job_billed({"started_at": None, "completed_at": None, "steps": 0}), 0.0)

    # --- Actions minutes: the budget line. 18 Dec 12:00 UTC, 13.5 days left in December.
    t = parse_iso("2026-12-18T12:00:00Z")
    mid = parse_iso("2026-12-18T00:00:00Z")
    def cache_of(per_day_valc, per_day_other, days=17):
        runs = {}
        for d in range(days):
            day = "2026-12-%02dT09:00:00Z" % (d + 1)
            runs["v%d" % d] = {"repo": VALC_PR[0], "workflow": VALC_PR[1], "event": VALC_PR[2],
                               "created": day, "billed": per_day_valc}
            runs["o%d" % d] = {"repo": "RapidReconciler-DB", "workflow": "x", "event": "push",
                               "created": day, "billed": per_day_other}
        runs["today"] = {"repo": VALC_PR[0], "workflow": VALC_PR[1], "event": VALC_PR[2],
                         "created": "2026-12-18T08:00:00Z", "billed": None, "status": "in_progress"}
        return {"month": "2026-12", "listed_at": "2026-12-18T11:55:00Z", "runs": runs}
    lines, alarm = budget_summary(cache_of(50, 10), t, mid, accepted=False)          # 1,020 used, 60/day: on course
    check("on course: no alarm", alarm, False)
    check("on course: used and left stated", "1,020 of 3,000 used; 1,980 left" in lines[0], True)
    check("on course: Valc PR builds today counted (an in-progress run counts)", "builds today: 1." in lines[1], True)
    check("on course: untallied run noted", any("1 run(s) not tallied yet" in l for l in lines), True)
    lines, alarm = budget_summary(cache_of(120, 20), t, mid, accepted=False)         # 2,380 used, 140/day: runs out early
    check("over pace: alarms", (alarm, lines[0].startswith("!! ACTIONS MINUTES")), (True, True))
    # 620 left at 120/day (the last 7 days hold 6 of the synthetic days) = 5.2 days after 18 Dec noon.
    check("over pace: names the run-out day", "uses it up about Dec 23" in lines[0], True)
    check("over pace: allows fewer Valc builds a day", "allows about 0 a day" in lines[1], True)
    # The release floor (owner 2026-12-20). 2,380 used: 620 left, 370 above the floor.
    check("release floor: how far above 250 left", "run until 250 are left (370 to go)" in lines[2], True)
    # Today's spend: the synthetic days end on the 17th and the 18th's one run is not billed yet.
    check("spend today: nothing billed today is 0", "today (US Eastern) 0 billed of the 60/day cap" in lines[2], True)
    spent = cache_of(50, 10)
    spent["runs"]["rel"] = {"repo": "RapidReconciler-Valc", "workflow": "release", "event": "push",
                            "created": "2026-12-18T10:00:00Z", "billed": 5}
    spent["runs"]["eve"] = {"repo": "RapidReconciler-Broker", "workflow": "build", "event": "pull_request",
                            "created": "2026-12-18T04:00:00Z", "billed": 3}       # 23:00 EST on the 17th
    check("spend today: counts the Eastern day only (5, not 8)",
          "today (US Eastern) 5 billed" in budget_summary(spent, t, accepted=False)[0][2], True)
    # VLC-477: the figures VALC's Valc Release page draws are the ones the lines print.
    fig = budget_figures(spent, t)
    said = " ".join(budget_summary(spent, t, accepted=False)[0])
    check("figures: 1,028 used, 5 today, 1,722 to go",
          (fig["used"], fig["today"], fig["left"], fig["to_go"]), (1028, 5, 1972, 1722))
    check("figures: the lines print the same ones",
          ("%s of %s used" % (fmt_n(fig["used"]), fmt_n(fig["included"])) in said,
           "%s billed of the %d/day cap" % (fmt_n(fig["today"]), fig["day_cap"]) in said,
           "%d are left (%s to go)" % (fig["release_floor"], fmt_n(fig["to_go"])) in said), (True, True, True))
    check("figures: nothing to go below the floor is 0, never negative",
          budget_figures(cache_of(150, 20), t)["to_go"], 0)
    check("figures: none without a tally, or from last month's",
          (budget_figures(None, t), budget_figures(dict(spent, month="2026-11"), t)), (None, None))
    real = {k: globals()[k] for k in ("MINUTES_FILE", "STATE_DIR", "now_utc")}
    with tempfile.TemporaryDirectory() as td:
        try:
            tally = Path(td) / "actions-minutes.json"
            globals().update(STATE_DIR=Path(td), MINUTES_FILE=tally, now_utc=lambda: t)
            tally.write_text(json.dumps(spent), encoding="utf-8")     # as a ship.py before VLC-477 wrote it
            refresh_minutes()                                                # listed 5 minutes ago: no GitHub read
            check("figures: written beside the tally, with nothing listed again",
                  load_minutes().get("figures"), fig)
            nxt = parse_iso("2026-12-19T05:01:00Z")                          # 00:01 EST on the 19th
            held = dict(load_minutes(), listed_at="2026-12-19T04:58:00Z")
            tally.write_text(json.dumps(held), encoding="utf-8")
            globals()["now_utc"] = lambda: nxt
            refresh_minutes()
            check("figures: today starts again when the Eastern day turns", load_minutes()["figures"]["today"], 0)
        finally:
            globals().update(real)
    # US Eastern midnight, from the DST rule. 2026: DST 8 March to 1 November.
    em = lambda s: eastern_midnight(parse_iso(s)).strftime("%Y-%m-%dT%H:%MZ")
    check("eastern: 22:00 EST is still the 19th", em("2026-12-20T03:00:00Z"), "2026-12-19T05:00Z")
    check("eastern: midnight EST starts the 20th", em("2026-12-20T05:00:00Z"), "2026-12-20T05:00Z")
    check("eastern: summer is EDT", em("2026-07-04T03:59:00Z"), "2026-07-03T04:00Z")
    check("eastern: DST start day, noon EDT, midnight was EST", em("2026-03-08T16:00:00Z"), "2026-03-08T05:00Z")
    check("eastern: the day after DST starts", em("2026-03-09T16:00:00Z"), "2026-03-09T04:00Z")
    check("eastern: DST end day, noon EST, midnight was EDT", em("2026-11-01T17:00:00Z"), "2026-11-01T04:00Z")
    check("eastern: the day after DST ends", em("2026-11-02T17:00:00Z"), "2026-11-02T05:00Z")
    late = cache_of(50, 10)
    late["runs"]["late"] = {"repo": VALC_PR[0], "workflow": VALC_PR[1], "event": VALC_PR[2],
                            "created": "2026-12-18T03:00:00Z", "billed": 8}   # 22:00 EST on the 17th
    check("eastern: by default a build at 22:00 EST the night before is not today",
          "builds today: 1." in budget_summary(late, t, accepted=False)[0][1], True)
    check("eastern: CONTROL, counted from UTC midnight it would be",
          "builds today: 2." in budget_summary(late, t, mid, accepted=False)[0][1], True)
    lines, alarm = budget_summary(cache_of(170, 20), t, mid, accepted=False)         # 3,230 used: past it
    check("past the allowance: alarms and says so", (alarm, "past the allowance" in lines[0]), (True, True))
    check("no tally yet is a line, not an alarm", budget_summary(None, t, accepted=False)[1], False)
    # HK-66: 00:38 UTC on 1 January is 19:38 EST on 31 December, the last evening of the owner's day.
    ny = parse_iso("2027-01-01T00:38:43Z")
    empty = {"month": "2027-01", "runs": {}, "listed_at": "2027-01-01T00:38:43Z", "errors": []}
    fig = budget_figures(empty, ny)
    check("new month, every repository read, no runs: 0 used and 3,000 left",
          fig and (fig["used"], fig["left"], fig["today"]), (0, 3000, 0))
    lines, alarm = budget_summary(empty, ny, accepted=False)
    check("new month, no runs: the line says 0 used, no alarm", ("0 of 3,000 used" in lines[0], alarm), (True, False))
    unread = dict(empty, errors=["RapidReconciler-Valc: HTTP 502"])
    check("new month, a repository unread: no figures, and the line names it",
          (budget_figures(unread, ny), "RapidReconciler-Valc: HTTP 502" in budget_summary(unread, ny, accepted=False)[0][0]),
          (None, True))
    check("new month, never listed: no figures", budget_figures({"month": "2027-01", "runs": {}}, ny), None)
    eve = dict(empty, runs={"v": {"repo": VALC_PR[0], "workflow": VALC_PR[1], "event": VALC_PR[2],
                                  "created": "2026-12-31T18:00:00Z", "billed": 8},
                            "n": {"repo": "RapidReconciler-Valc", "workflow": "release", "event": "push",
                                  "created": "2027-01-01T00:20:00Z", "billed": 3}})
    fig = budget_figures(eve, ny)
    lines = budget_summary(eve, ny, accepted=False)[0]
    check("new month, same Eastern day: today counts the afternoon before, the month does not",
          (fig["used"], fig["today"], "3 of 3,000 used" in lines[0], "11 billed" in lines[-1]), (3, 11, True, True))
    real = {k: globals()[k] for k in ("MINUTES_FILE", "STATE_DIR", "now_utc", "list_month_runs")}
    with tempfile.TemporaryDirectory() as td:
        try:
            asked_since = []
            globals().update(STATE_DIR=Path(td), MINUTES_FILE=Path(td) / "m.json", now_utc=lambda: ny,
                             list_month_runs=lambda repo, since: (asked_since.append(since), ([], None))[1])
            refresh_minutes()
            check("new month: the sync lists from Eastern midnight and writes figures of 0",
                  (asked_since[0].isoformat(), load_minutes()["figures"]["used"]), ("2026-12-31T05:00:00+00:00", 0))
            noon = parse_iso("2027-01-09T17:00:00Z")
            del asked_since[:]
            globals()["now_utc"] = lambda: noon
            refresh_minutes()
            check("later in the month: it lists from the 1st", asked_since[0].isoformat(), "2027-01-01T00:00:00+00:00")
        finally:
            globals().update(real)
    check("last month's tally is not read as this month's",
          "tally is for 2026-11" in budget_summary(dict(cache_of(1, 1), month="2026-11"), t, accepted=False)[0][0], True)
    # Overage accepted (owner 2026-12-18): 2,380 used + 120/day x 13.5 days = 4,000, 1,000 past = $6.00.
    lines, alarm = budget_summary(cache_of(120, 20), t, mid, accepted=True)
    check("accepted: over pace is not an alarm", (alarm, lines[0].startswith("!!")), (False, False))
    check("accepted: says so and gives the projected cost",
          ("overage accepted" in lines[0], "about 4,000 for the month" in lines[0], "about $6.00 past" in lines[0]),
          (True, True, True))
    check("accepted: no daily Valc allowance offered", "allows about" in " ".join(lines), False)
    check("accepted, on course: inside the allowance",
          "inside the allowance" in budget_summary(cache_of(50, 10), t, mid, accepted=True)[0][0], True)
    global OVERAGE_ACCEPTED_FILE
    real = OVERAGE_ACCEPTED_FILE
    fd, tmp = tempfile.mkstemp(suffix=".txt")
    os.close(fd)
    try:
        OVERAGE_ACCEPTED_FILE = Path(tmp)
        Path(tmp).write_text("2026-11\n2026-12\n", encoding="utf-8")
        check("accepted file: a listed month is accepted", overage_accepted(t), True)
        check("accepted file: an unlisted month is not",
              overage_accepted(parse_iso("2027-01-02T00:00:00Z")), False)
        check("accepted file: read when accepted is not given", budget_summary(cache_of(120, 20), t, mid)[1], False)
        OVERAGE_ACCEPTED_FILE = Path(tmp + ".missing")
        check("accepted file: missing means not accepted", overage_accepted(t), False)
    finally:
        OVERAGE_ACCEPTED_FILE = real
        os.unlink(tmp)

    # --- HK-57: a row this ships says what it waits on once it merges
    check("rows from branch, subjects and title, once each",
          rows_named("Starting state (VLC-441, VLC-442)", "ui #1380 only", "x (HK-057)", branch="claude/vlc-441-abc1234"),
          ["VLC-441", "VLC-442", "HK-57"])
    check("a branch naming no row names none", rows_named("ship.py: Eastern day", branch="claude/ship-eastern-88eb649"), [])
    # HK-58: a passing mention names no row. The first is the subject that queued UI-211 on VLC-446's branch
    # (2026-12-21); the others are real subjects from main, each with the rows its PR shipped.
    for subject, want in [
            ("The VALC Docker Release band's queue line reads \"Queued rows (...)\"; Build List item 2 holds only "
             "UI-211 (VLC-446)", ["VLC-446"]),
            ("Support Center counts Troubleshooting Step 2's agent-log verdict, over VLC-205's two days (VLC-180) (#459)",
             ["VLC-180"]),
            ("fix(reconcile): the batch header outranks the document type, which is what DAC-45 decided (DAC-75) (#148)",
             ["DAC-75"]),
            ("Build List: E23 dates the VLC-336 go-ahead to 15 December, so the assistant stops putting it first (#947)",
             []),
            ("Fleet rollouts one at a time with Pause/Resume/Cancel (VLC-350); drafter reads sent replies, 403 playbook "
             "(VLC-349) (#986)", ["VLC-350", "VLC-349"]),
            ("QA checks of VALC 8.0.27: Starting before a broker's first beat (VLC-441, VLC-443, VLC-423) (#1282)",
             ["VLC-441", "VLC-443", "VLC-423"]),
            ("Services jar declares the oldest broker it runs under (RR-Min-Broker-Version) (VLC-132) [skip-release] (#160)",
             ["VLC-132"]),
            ("Docs: broker 2.10.0's LOG_DAYS / LOG_DAY (VLC-226), and the Audit export (VLC-194) (#979)",
             ["VLC-226", "VLC-194"]),
            ("Two rows at once (VLC-1; UI-2 and HK-3)", ["VLC-1", "UI-2", "HK-3"]),
            ("VLC-291 phases 2-3: Cut release, and QA's checks gate Prod", ["VLC-291"]),
            ("AI reads move into the panel on Home and In Transit (UI-284, part 2)", ["UI-284"]),
            ("fix(dac): DAC-13 is finished, the schema builds with zero SQL71558 (chunk 16)", ["DAC-13"]),
            ("fix(db): model Deleted_Rows_F0911 + round-trip CK_RPurgeLog_direction (DAC-22/23)", ["DAC-22"]),
            ("fix(dac): the V8 procedures would not resolve on a case-sensitive server (DAC-13 chunk 6)", ["DAC-13"]),
            ("Build List dates for VLC-345 to 347 (#973)", []),
            ("VLC-447's band test lifts queueRowsList, which VLC-449's queue list calls (VLC-449)", ["VLC-449"]),
            ("VLC-447\u2019s band test, typographic apostrophe (VLC-449)", ["VLC-449"]),
            ("VLC-1, VLC-447's test (VLC-449)", ["VLC-1", "VLC-449"])]:
        check("HK-58 names only what it ships: %s" % subject[:60], rows_named(subject), want)
    wl = ("## Index — 2 live items\n\n### 1. Housekeeping &nbsp;&middot;&nbsp; 2 live\n\n"
          "| ID | Status | Summary | Ref |\n|---|---|---|---|\n"
          "| [HK-30](#hk-30--a) | ◐ | a | — |\n| [HK-31](#hk-31--b) | ⏸ | b | — |\n\n---\n\n"
          "### HK-30 — a\n\n**Waiting on:** the merge\n\n---\n\n### HK-31 — b\n\n**Waiting on:** item 9\n\n---\n")
    probs, note = rows_unready("claude/hk-30-abc", [], wl)
    check("a ◐ row with no after-merge line is refused", (len(probs), note, "HK-30 is ◐" in (probs or [""])[0]),
          (1, None, True))
    for label, text in (("Verify after", wl.replace("the merge\n", "the cut\n**Verify after:** release:ui check\n")),
                        ("More to ship", wl.replace("the merge\n", "PR 2\n**More to ship:** the server half\n")),
                        ("a Yours cell", wl.replace("| ◐ | a | — |", "| ◐ | a | Yours: look |"))):
        check("%s lets the row ship" % label, (text != wl, rows_unready("claude/hk-30-abc", [], text)), (True, ([], None)))
    check("a blocked row ships", rows_unready("claude/hk-31-abc", [], wl), ([], None))
    check("a row that is not live ships (closed, or no such row)", rows_unready("claude/hk-99-abc", [], wl), ([], None))
    probs, note = rows_unready("claude/hk-30-abc", ["x"], 12345)    # unreadable text: a note, never a silent pass
    check("an unreadable worklist is a note naming the rows", (probs, "HK-30" in (note or "")), ([], True))
    m = row_prs({"RapidReconciler-Valc": [
        {"number": 1274, "title": "Starting state (VLC-441)", "headRefName": "claude/vlc-441-a", "state": "MERGED"},
        {"number": 1280, "title": "More", "headRefName": "claude/vlc-441-b", "state": "OPEN"},
        {"number": 1279, "title": "Dropped (VLC-441)", "headRefName": "x", "state": "CLOSED"}],
        "RapidReconciler-Broker": [{"number": 37, "title": "2.18.1 (VLC-442)", "headRefName": "y", "state": "MERGED"}]})
    check("row PR map: merged, open, closed ignored", m,
          {"VLC-441": {"merged": ["Valc#1274"], "open": ["Valc#1280"]}, "VLC-442": {"merged": ["Broker#37"], "open": []}})

    # --- live, read-only: the real API shapes these functions parse (a zero is not a result).
    # CI runs --self-test --offline: the runner has no gh at the dev box's path.
    if "--offline" in sys.argv:
        print("  (live half skipped: --offline)")
        print("\n" + ("SELF-TEST PASSED" if not fails else "%d SELF-TEST FAILURE(S)" % len(fails)))
        return 1 if fails else 0
    req, err = required_checks("RapidReconciler-UI")
    check("live: UI ruleset read includes callsites", (err, "callsites" in (req or [])), (None, True))
    merged_ui, err = merged_prs("RapidReconciler-UI")
    check("live: merged UI PRs listed", (err, bool(merged_ui)), (None, True))
    if merged_ui:
        num, oid = sorted((p for v in merged_ui.values() for p in v), reverse=True)[0]
        runs, err = check_runs("RapidReconciler-UI", oid)
        check("live: newest merged UI PR #%s has check runs" % num, (err, bool(runs)), (None, True))
        if runs:
            check("live: and they read as passed", verdict(runs)[0], "pass")
    allowed, err = auto_merge_allowed("RapidReconciler-UI")
    check("live: allow_auto_merge readable", (err, isinstance(allowed, bool)), (None, True))
    vruns, err = list_month_runs("RapidReconciler-Valc", datetime.fromtimestamp(now.timestamp() - 14 * 86400, timezone.utc))
    check("live: Valc has Actions runs in the last 14 days", (err, bool(vruns)), (None, True))   # not "this month": HK-66
    done = [x for x in (vruns or []) if x.get("status") == "completed"]
    if done:
        billed, err = run_billed("RapidReconciler-Valc", done[0]["id"])
        check("live: a completed Valc run bills from its jobs", (err, billed is not None), (None, True))

    print("\n" + ("SELF-TEST PASSED" if not fails else "%d SELF-TEST FAILURE(S)" % len(fails)))
    return 1 if fails else 0


# --------------------------------------------------------------------------- main

def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if "--self-test" in argv:
        if "--patience" in argv:
            globals()["PATIENCE"] = int(argv[argv.index("--patience") + 1])
        return self_test()
    ap = argparse.ArgumentParser(prog="ship.py", description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("ship")
    for p in (ap, s):
        p.add_argument("--title")
        p.add_argument("--body-file")
        p.add_argument("--timeout-min", type=int, default=105)
        p.add_argument("--no-checks-expected", action="store_true")
        p.add_argument("--now", action="store_true",
                       help="in a queued repo (Valc), open the PR at once instead of queueing for VALC's Release")
        p.add_argument("--no-batch-test", action="store_true",
                       help="queue without building and testing the batch it joins (HK-59); says so loudly")
        p.add_argument("--qa", action="append", metavar="CHECK",
                       help="Valc: one thing a tester opens and sees on QA, a line of QA's checklist; repeat it (VLC-471). End it "
                            "with '| ready' or '| first: <setup>' (HK-68)")
        p.add_argument("--no-qa-check", action="store_true",
                       help="Valc: nothing this changes shows on QA, so its checklist leaves it out")
        p.add_argument("--batch", metavar="NAME",
                       help="in a queued repo (Valc), the batch this branch ships in, like release-band or sales "
                            "(HK-60); a re-queue or a branch stacked on a queued one keeps its batch")
        p.add_argument("--patience", type=int, default=1, choices=range(1, 41), metavar="N",
                       help="give every command N times its usual time limit, for a slow dev box; no test is skipped")
    q = sub.add_parser("queue")
    q.add_argument("--drop", metavar="BRANCH")
    y = sub.add_parser("sync")
    y.add_argument("--repo")
    y.add_argument("--dry-run", action="store_true")
    y.add_argument("--quiet", action="store_true")
    sub.add_parser("status")
    m = sub.add_parser("minutes")
    m.add_argument("--refresh", action="store_true")
    sub.add_parser("install-task")
    d = sub.add_parser("docs")
    d.add_argument("--now", action="store_true", help="deploy the documentation site now, even after a recent failure")
    a = ap.parse_args(argv)
    if a.cmd == "sync":
        return sync(only=a.repo, dry_run=a.dry_run, quiet=a.quiet)
    if a.cmd == "status":
        return cmd_status(a)
    if a.cmd == "minutes":
        return cmd_minutes(a)
    if a.cmd == "install-task":
        return cmd_install_task(a)
    if a.cmd == "queue":
        return cmd_queue(a)
    if a.cmd == "docs":
        return cmd_docs(a)
    global PATIENCE
    PATIENCE = a.patience
    return cmd_ship(a)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
