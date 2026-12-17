#!/usr/bin/env python3
"""ship.py -- land a change on main without anybody sitting on CI.

    python Tools/ship.py [ship] [--title T] [--body-file F] [--timeout-min N]
                                      run from a worktree, after `git commit`
    python Tools/ship.py sync [--repo NAME] [--dry-run] [--quiet]
    python Tools/ship.py status       one line for the SessionStart hook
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
             archived. Worktrees belong to sessions; sync never removes one.

         Why a task and not the VALC rebuild script: the rebuild runs as SYSTEM,
         which has no GitHub credential to fetch with, and git run as SYSTEM in
         the owner's clone would leave SYSTEM-owned files. Why not a GitHub
         Action for the Dev sync: it bills a minute per merge on the private
         repos; a local push is free.

  status the sink (hard rule 5). Prints `!! SHIP SYNC ...` when the task has not
         run in 20 minutes, when any repo reported an error, or when a branch was
         merged past a failing check. Wired as a SessionStart hook.

State lives in C:/source/repos/_ship/ (outside every repo, like HANDOFF.md).
"""
import argparse
import json
import os
import re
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

TASK_NAME = "RR Ship Sync"
TASK_MINUTES = 5
STALE_MINUTES = 20
LOCK_STALE_SECONDS = 600
LOG_KEEP_LINES = 2000

PASSING = {"success", "skipped", "neutral"}
NO_WINDOW = 0x08000000 if os.name == "nt" else 0   # CREATE_NO_WINDOW: the task runs every 5 min in the owner's session
FOOTER = "\n\n\U0001F916 Generated with [Claude Code](https://claude.com/claude-code)\n"


# --------------------------------------------------------------------------- process helpers

def run(cmd, cwd=None, timeout=180):
    env = dict(os.environ)
    # Never let a credential prompt open from an unattended run.
    env.update({"GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"})
    try:
        p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=timeout, creationflags=NO_WINDOW, env=env)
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


def cmd_ship(args):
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

    git(path, "fetch", "-q", "origin", "main")
    commits = (git_out(path, "rev-list", "--reverse", "origin/main..HEAD") or "").split()
    if not commits:
        say("Nothing to ship: %s has no commits that origin/main lacks." % branch)
        return 1
    sha = commits[-1]
    dirty = git_out(path, "status", "--porcelain", "--untracked-files=no")
    if dirty:
        say("Note: these tracked changes are NOT committed and will not ship:\n  " +
            dirty.replace("\n", "\n  "))

    if repo == "RapidReconciler-UI":
        bodies = git_out(path, "log", "origin/main..HEAD", "--format=%B") or ""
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
            title = git_out(path, "log", "-1", "--format=%s", sha)
        else:
            say("%d commits: pass --title, because the PR title becomes the squash commit's "
                "subject on main." % len(commits))
            return 1
        if args.body_file:
            body = Path(args.body_file).read_text(encoding="utf-8")
        else:
            subjects = git_out(path, "log", "--reverse", "origin/main..HEAD", "--format=- %s") or ""
            body = "Commits:\n\n" + subjects
        if "Generated with [Claude Code]" not in body:
            body = body.rstrip() + FOOTER
        fd, tmp = tempfile.mkstemp(suffix=".md")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(body)
        try:
            rc, out, err = gh("pr", "create", "-R", "%s/%s" % (OWNER, repo), "--base", "main",
                              "--head", branch, "--title", title, "--body-file", tmp, timeout=120)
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

    # Local branches.
    if not dry_run:
        git(path, "worktree", "prune")
    checked_out, _ = parse_worktrees(git_out(path, "worktree", "list", "--porcelain") or "")
    refs = git_out(path, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads/claude/") or ""
    local = [line.split() for line in refs.splitlines() if line.strip()]
    if local:
        merged, err = merged_prs(repo)
        if err:
            r["errors"].append("could not list merged PRs: %s" % err)
            return r
        failing = failing_checks_on(repo)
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


def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None


def cmd_status(_args):
    lines, _alarm = render_status(load_state(), now_utc())
    say("\n".join(lines))
    return 0   # a SessionStart hook must not fail; the !! line is the signal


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

    print("\n" + ("SELF-TEST PASSED" if not fails else "%d SELF-TEST FAILURE(S)" % len(fails)))
    return 1 if fails else 0


# --------------------------------------------------------------------------- main

def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if "--self-test" in argv:
        return self_test()
    ap = argparse.ArgumentParser(prog="ship.py", description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd")
    s = sub.add_parser("ship")
    for p in (ap, s):
        p.add_argument("--title")
        p.add_argument("--body-file")
        p.add_argument("--timeout-min", type=int, default=105)
        p.add_argument("--no-checks-expected", action="store_true")
    y = sub.add_parser("sync")
    y.add_argument("--repo")
    y.add_argument("--dry-run", action="store_true")
    y.add_argument("--quiet", action="store_true")
    sub.add_parser("status")
    sub.add_parser("install-task")
    a = ap.parse_args(argv)
    if a.cmd == "sync":
        return sync(only=a.repo, dry_run=a.dry_run, quiet=a.quiet)
    if a.cmd == "status":
        return cmd_status(a)
    if a.cmd == "install-task":
        return cmd_install_task(a)
    return cmd_ship(a)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
