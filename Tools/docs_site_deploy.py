#!/usr/bin/env python3
"""Deploys the documentation site to its App Service from the dev box (UI-271).

    python Tools/ship.py docs            what is live, and what would happen
    python Tools/ship.py docs --now      deploy now, even after a recent failure
    python Tools/docs_site_deploy.py --self-test

WHY THE DEV BOX, not GitHub Actions. The App Service (RapidRec-App-Docs) has public
access off: its site and its Kudu answer only on a private endpoint, 10.4.4.71. A
GitHub-hosted runner cannot reach that, and a self-hosted runner must not serve the
UI repository while it is public, because a fork's pull request could run code on it.
So `ship.py sync`, the task that already runs here every 5 minutes, calls step().

THE SIGN-IN is this VM's managed identity: no password, publish profile or secret. It
needs Website Contributor on that one App Service.

ONE PASS, cheapest question first, because it runs every 5 minutes:
  1. is origin/main's commit already live, or already known to change nothing? stop.
  2. did this commit fail in the last RETRY_MINUTES? stop.
  3. does Kudu accept the sign-in? a 401/403 stops here, before anything is built.
  4. build origin/main in a worktree of its own (_ship/docs-site-src) with the publish
     list, .github/scripts/build_docs_site.py, which refuses a broken site.
  5. same bytes as the site already serves? record that and stop.
  6. zip, upload, wait for Kudu to stop, then ask THE SITE which commit it serves. Kudu
     finishing is not proof of a deploy (its docs name no failure signal for the poll).
     Then check the pages that must answer 200 and the private ones that must be 404.

The state file is the sink: `ship.py status`, a SessionStart hook, prints status_line().
"""
import hashlib
import http.client
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

SITE = "https://rapidrec-app-docs.azurewebsites.net"
SCM = "https://rapidrec-app-docs.scm.azurewebsites.net"
IMDS = "http://169.254.169.254"
TOKEN_RESOURCE = "https://management.azure.com/"

MANIFEST = "docs-site-manifest.json"
MUST_SERVE = ["", "rapidreconciler-help.html", "HelpDesk/connection-check.html",
              "GSIRRSales/rr-installation-prep.html", "RRV8/config.js", "Scenarios/scenarios-index.json"]
# V8's sign-in page, another origin, reads this for its What's new, so any site must be allowed to.
CROSS_SITE = "release-notes.html"
MUST_NOT_SERVE = ["CLAUDE.md", "docs/plans/", "Tools/open-prs.py", "v8-release.properties"]

RETRY_MINUTES = 30      # the same commit is not retried sooner after a failure
# The sync task is killed at 4 minutes, so every wait here is bounded well inside that.
BUILD_TIMEOUT = 60
UPLOAD_TIMEOUT = 60
KUDU_WAIT = 60
POLL_TIMEOUT = 15
LIVE_WAIT = 30
NO_WINDOW = 0x08000000 if os.name == "nt" else 0


class DeployError(Exception):
    """A failure to report. `waiting` marks the one expected before the first deploy: no role yet."""

    def __init__(self, message, waiting=False):
        super().__init__(message)
        self.waiting = waiting


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the Authorization header to wherever it points."""

    def redirect_request(self, *args, **kwargs):
        return None


# No proxy: the metadata address and the private endpoint are both reached directly.
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def http_call(url, headers=None, data=None, timeout=15, method=None):
    """-> (status, headers, body bytes). A refusal is a status; only no answer at all raises."""
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with OPENER.open(req, timeout=timeout) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        with e:
            return e.code, e.headers, e.read()
    except (OSError, http.client.HTTPException) as e:
        raise DeployError("no answer from %s: %s" % (urllib.parse.urlsplit(url).netloc, getattr(e, "reason", None) or e))


def tree_digest(folder):
    """One hash over every file's path and bytes. The manifest is left out: it names the commit and the time."""
    h = hashlib.sha256()
    folder = Path(folder)
    for p in sorted(folder.rglob("*"), key=lambda p: p.relative_to(folder).as_posix()):
        if p.is_file() and p.name != MANIFEST:
            h.update(p.relative_to(folder).as_posix().encode() + b"\0")
            h.update(hashlib.sha256(p.read_bytes()).digest())
    return h.hexdigest()


def zip_tree(folder, target):
    folder = Path(folder)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(folder.rglob("*")):
            if p.is_file():
                z.write(p, p.relative_to(folder).as_posix())   # at the root of the zip, which is wwwroot


def parse_time(s):
    try:
        return datetime.fromisoformat(s)
    except (TypeError, ValueError):
        return None


class Deployer:
    def __init__(self, clone, state_dir, site=SITE, scm=SCM, imds=IMDS, now=None, poll=3):
        self.clone, self.state_dir = Path(clone), Path(state_dir)
        self.site, self.scm, self.imds, self.poll = site, scm, imds, poll
        self.now = now or (lambda: datetime.now(timezone.utc))
        self.state_file = self.state_dir / "docs-site.json"
        self.src = self.state_dir / "docs-site-src"
        self.work = self.state_dir / "docs-site-build"

    # ---- state
    def load(self):
        try:
            return json.loads(self.state_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save(self, state):
        self.state_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.state_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, indent=1), encoding="utf-8")
        os.replace(tmp, self.state_file)

    # ---- the box
    def git(self, path, *args, timeout=60):
        try:
            p = subprocess.run(["git", "-C", str(path)] + list(args), capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=timeout, creationflags=NO_WINDOW)
        except subprocess.TimeoutExpired:
            raise DeployError("git %s timed out after %ds" % (args[0], timeout))
        if p.returncode != 0:
            raise DeployError("git %s failed: %s" % (args[0], (p.stderr or p.stdout).strip()[:300]))
        return p.stdout.strip()

    def build(self, sha):
        """The site for `sha`, built from a clean checkout of it. The main clone may hold local edits."""
        if not (self.src / ".git").exists():
            self.git(self.clone, "worktree", "prune")
            self.git(self.clone, "worktree", "add", "-q", "--detach", str(self.src), sha)
        else:
            self.git(self.src, "checkout", "-q", "--detach", "--force", sha)
        shutil.rmtree(self.work, ignore_errors=True)
        out = self.work / "site"
        env = {k: v for k, v in os.environ.items() if k != "GITHUB_SHA"}   # the manifest names the checkout's commit
        exe = Path(sys.executable)
        if exe.name.lower() == "pythonw.exe":      # the task's interpreter has no stdout or stderr to report through
            exe = exe.with_name("python.exe")
        try:
            p = subprocess.run([str(exe), str(self.src / ".github" / "scripts" / "build_docs_site.py"),
                                "--out", str(out)], capture_output=True, text=True, encoding="utf-8",
                               errors="replace", timeout=BUILD_TIMEOUT, creationflags=NO_WINDOW, env=env)
        except subprocess.TimeoutExpired:
            raise DeployError("the site build timed out after %ds" % BUILD_TIMEOUT)
        if p.returncode != 0:
            raise DeployError("the publish list refused %s: %s" % (sha[:7], (p.stderr or p.stdout).strip()[:600]))
        built = json.loads((out / MANIFEST).read_text(encoding="utf-8"))["commit"]
        if built != sha:
            raise DeployError("the built site names commit %s, not %s" % (built[:7], sha[:7]))
        return out

    # ---- the App Service
    def live_commit(self):
        """The commit the site says it serves; None when it serves something that is not ours (a placeholder)."""
        code, _, body = http_call("%s/%s" % (self.site, MANIFEST), {"Cache-Control": "no-cache"})
        if code == 404:
            return None
        if code != 200:
            raise DeployError("the site answered HTTP %d for its manifest" % code)
        try:
            return json.loads(body)["commit"]
        except (ValueError, KeyError, TypeError):
            return None

    def token(self):
        q = urllib.parse.urlencode({"api-version": "2018-02-01", "resource": TOKEN_RESOURCE})
        code, _, body = http_call("%s/metadata/identity/oauth2/token?%s" % (self.imds, q), {"Metadata": "true"})
        if code != 200:
            raise DeployError("this VM's managed identity gave no token (HTTP %d)" % code)
        return json.loads(body)["access_token"]

    def refused(self, code, body=b""):
        if code in (401, 403):
            return DeployError("Kudu refused this VM's managed identity (HTTP %d). It needs Website Contributor on "
                               "the App Service RapidRec-App-Docs" % code, waiting=True)
        return DeployError("Kudu answered HTTP %d: %s" % (code, body.decode("utf-8", "replace").strip()[:300]))

    def check_sign_in(self, token):
        code, _, body = http_call(self.scm + "/api/deployments", {"Authorization": "Bearer " + token})
        if code != 200:
            raise self.refused(code, body)

    def push(self, token, zip_path):
        auth = {"Authorization": "Bearer " + token}
        code, headers, body = http_call(self.scm + "/api/zipdeploy?isAsync=true",
                                        dict(auth, **{"Content-Type": "application/zip"}),
                                        data=Path(zip_path).read_bytes(), timeout=UPLOAD_TIMEOUT, method="POST")
        if code == 200:
            return
        if code != 202:
            raise self.refused(code, body)
        status = urllib.parse.urljoin(self.scm + "/", headers.get("Location") or "")
        if not headers.get("Location"):
            raise DeployError("Kudu took the upload but named no status URL to follow")
        if urllib.parse.urlsplit(status)[:2] != urllib.parse.urlsplit(self.scm)[:2]:
            raise DeployError("Kudu's status URL is on another host, so the sign-in was not sent to it")
        end = time.monotonic() + KUDU_WAIT
        while True:
            try:
                code, _, body = http_call(status, auth, timeout=POLL_TIMEOUT)
            except DeployError:
                code = 202      # busy unpacking, Kudu held this for over 15 s on the first real deploy, which had worked
            if code == 200:
                return
            if code != 202:
                raise self.refused(code, body)
            if time.monotonic() > end:
                raise DeployError("Kudu was still deploying after %ds" % KUDU_WAIT)
            time.sleep(self.poll)

    def verify(self, sha):
        end = time.monotonic() + LIVE_WAIT
        while True:
            live = self.live_commit()
            if live == sha:
                break
            if time.monotonic() > end:
                raise DeployError("after the deploy the site serves %s, not %s" % ((live or "no manifest")[:12], sha[:7]))
            time.sleep(self.poll)
        wrong = []
        for paths, want in ((MUST_SERVE, 200), (MUST_NOT_SERVE, 404)):
            for p in paths:
                code = http_call("%s/%s" % (self.site, p))[0]
                if code != want:
                    wrong.append("/%s answers %d, not %d" % (p, code, want))
        code, headers, _ = http_call("%s/%s" % (self.site, CROSS_SITE), {"Origin": "https://v8.example.test"})
        if code != 200 or headers.get("Access-Control-Allow-Origin") != "*":
            wrong.append("V8 cannot read /%s for its What's new (HTTP %d, no Access-Control-Allow-Origin)"
                         % (CROSS_SITE, code))
        if wrong:
            raise DeployError("%s is live but wrong: %s" % (sha[:7], "; ".join(wrong)))

    # ---- one pass
    def step(self, force=False):
        """-> one line for the sync log. Never raises: this must not fail the sync it runs in."""
        state = self.load()
        sha = None
        try:
            sha = self.git(self.clone, "rev-parse", "origin/main")
            line, clear = self._step(state, sha, force)
            if clear:
                state.pop("error", None)
        except Exception as e:
            waiting = getattr(e, "waiting", False) and not state.get("commit")
            old = state.get("error") or {}
            state["error"] = {"commit": sha, "message": str(e) or type(e).__name__, "waiting": waiting,
                              "at": self.now().isoformat(),
                              "since": old.get("since") if old.get("message") == str(e) else self.now().isoformat()}
            line = "%s: %s" % ("waiting" if waiting else "ERROR", state["error"]["message"])
        try:
            self.save(state)
        except OSError as e:
            line += " (state not saved: %s)" % e
        return "docs site: " + line

    def _step(self, state, sha, force):
        """-> (line, whether an earlier failure is over). Updates `state`."""
        err = state.get("error") or {}
        # A sign-in refusal is asked again every pass: it costs one request, and a grant should take effect at once.
        at = parse_time(err.get("at"))
        if (not force and not err.get("waiting") and err.get("commit") == sha and at
                and self.now() - at < timedelta(minutes=RETRY_MINUTES)):
            return "%s failed at %s UTC, retried after %d min: %s" % (
                sha[:7], at.strftime("%H:%M"), RETRY_MINUTES, err["message"]), False
        live = self.live_commit()
        if live == sha and not force:
            if err.get("commit") == sha:
                self.verify(sha)          # it went live and failed its checks: serving the commit does not clear that
            if state.get("commit") != sha:
                state["digest"] = None    # deployed by something else, so the digest held is another commit's
            state.update(commit=sha, same_as=None)
            return "current at %s" % sha[:7], True
        if not force and live and live == state.get("commit") and state.get("same_as") == sha:
            return "current (%s changed no published file since %s)" % (sha[:7], live[:7]), True
        token = self.token()
        self.check_sign_in(token)
        try:
            out = self.build(sha)
            digest = tree_digest(out)
            if not force and live and live == state.get("commit") and digest == state.get("digest"):
                state["same_as"] = sha
                return "current (%s changed no published file since %s)" % (sha[:7], live[:7]), True
            zip_path = self.work / "site.zip"
            zip_tree(out, zip_path)
            self.push(token, zip_path)
            self.verify(sha)
        finally:
            shutil.rmtree(self.work, ignore_errors=True)
        state.update(commit=sha, digest=digest, same_as=None, deployed_at=self.now().isoformat())
        return "deployed %s" % sha[:7], True


def status_line(state):
    """The SessionStart line, or None before the first pass has run."""
    err = state.get("error")
    if err:
        if err.get("waiting"):
            return "Docs site: not deployed yet. %s (UI-271)." % err["message"]
        return "!! DOCS SITE NOT DEPLOYED (since %s UTC): %s" % ((err.get("since") or "?")[:16].replace("T", " "), err["message"])
    if state.get("commit"):
        return "Docs site: serving main at %s." % (state.get("same_as") or state["commit"])[:7]
    return None


# --------------------------------------------------------------------------- self-test
# A fake App Service, Kudu and metadata endpoint on localhost, a real git repository and a real (tiny) build script:
# every arm runs step() end to end over HTTP. Nothing here reaches Azure or the real clone.

FAKE_BUILD = '''
import json, os, shutil, subprocess, sys
root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
out = sys.argv[sys.argv.index("--out") + 1]
if os.path.exists(os.path.join(root, "REFUSE")):
    sys.exit("ERROR: refused by the list")
shutil.copytree(os.path.join(root, "site"), out)
sha = subprocess.run(["git", "-C", root, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
json.dump({"commit": sha}, open(os.path.join(out, "docs-site-manifest.json"), "w"))
'''


def self_test():
    import io
    import tempfile
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    fails = []

    def check(label, ok, detail=""):
        print("  %s  %s%s" % ("ok  " if ok else "FAIL", label, "" if ok else ": %s" % (detail,)))
        if not ok:
            fails.append(label)

    class Fake:
        def reset(self):
            self.files, self.kudu, self.uploads, self.polls = {}, 200, 0, 0
            self.location, self.ignore_upload, self.auth_seen, self.slow = None, False, [], 0
            self.cross_site = {"Access-Control-Allow-Origin": "*"}
    fake = Fake()
    fake.reset()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def answer(self, code, body=b"", **headers):
            self.send_response(code)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header("Content-Length", str(len(body)))
            try:
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                pass          # the client stopped waiting (the slow arm)

        def do_GET(self):
            path = self.path.split("?")[0]
            if path.startswith("/metadata/"):
                return self.answer(200 if self.headers.get("Metadata") == "true" else 400, b'{"access_token": "T"}')
            if path.startswith("/api/"):
                fake.auth_seen.append(self.headers.get("Authorization"))
                if path == "/api/deployments":
                    return self.answer(fake.kudu, b"[]")
                fake.polls += 1
                if fake.slow:
                    fake.slow -= 1
                    time.sleep(0.6)
                return self.answer(202 if fake.polls < 3 else 200)
            name = path.lstrip("/") or "rapidreconciler-help.html"
            self.answer(200, fake.files[name], **fake.cross_site) if name in fake.files else self.answer(404)

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            fake.uploads += 1
            if not fake.ignore_upload:
                with zipfile.ZipFile(io.BytesIO(body)) as z:
                    fake.files = {n: z.read(n) for n in z.namelist()}
            self.answer(202, Location=fake.location or base + "/api/deployments/latest")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    base = "http://127.0.0.1:%d" % server.server_port
    threading.Thread(target=server.serve_forever, daemon=True).start()
    tmp = Path(tempfile.mkdtemp(prefix="docs-deploy-test-"))
    global LIVE_WAIT, POLL_TIMEOUT
    saved, LIVE_WAIT, POLL_TIMEOUT = (LIVE_WAIT, POLL_TIMEOUT), 0.2, 0.3
    try:
        repo = tmp / "repo"

        def g(*args):
            return subprocess.run(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@localhost"]
                                  + list(args), check=True, capture_output=True, text=True).stdout.strip()

        def commit(path, text):
            p = repo / path
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding="utf-8")
            g("add", "-A")
            g("commit", "-q", "-m", path)
            g("update-ref", "refs/remotes/origin/main", "HEAD")
            return g("rev-parse", "HEAD")

        repo.mkdir()
        g("init", "-q")
        for p in MUST_SERVE + [CROSS_SITE]:
            if p:
                (repo / "site" / p).parent.mkdir(parents=True, exist_ok=True)
                (repo / "site" / p).write_text("page", encoding="utf-8")
        first = commit(".github/scripts/build_docs_site.py", FAKE_BUILD)

        clock = [datetime(2026, 12, 24, 1, 0, tzinfo=timezone.utc)]
        dep = Deployer(repo, tmp / "_ship", base, base, base, now=lambda: clock[0], poll=0.01)

        fake.kudu = 403
        line = dep.step()
        check("403 before the first deploy waits, and builds nothing",
              "waiting" in line and "Website Contributor" in line and not dep.src.exists(), line)
        check("and its status line does not alarm", (status_line(dep.load()) or "").startswith("Docs site: not deployed"),
              status_line(dep.load()))

        fake.kudu = 200
        line = dep.step()
        check("the grant takes effect on the very next pass", line == "docs site: deployed " + first[:7], line)
        check("the zip's root is the site's root", "rapidreconciler-help.html" in fake.files, sorted(fake.files))
        check("every Kudu call carried the token", set(fake.auth_seen) == {"Bearer T"}, fake.auth_seen)
        check("the build folder is removed", not dep.work.exists())
        line = dep.step()
        check("a second pass uploads nothing", "current" in line and fake.uploads == 1, (line, fake.uploads))

        second = commit("Tools/x.py", "not published")
        line = dep.step()
        check("a commit that changes no published file is not deployed",
              "changed no published file" in line and fake.uploads == 1, line)
        check("status names the newer commit", second[:7] in status_line(dep.load()), status_line(dep.load()))

        third = commit("site/new.html", "new")
        line = dep.step()
        check("a changed page deploys", line.endswith("deployed " + third[:7]) and "new.html" in fake.files, line)
        (repo / "site" / "new.html").unlink()
        fourth = commit("site/other.html", "other")
        dep.step()
        check("a page taken out is not in the next zip", "new.html" not in fake.files and "other.html" in fake.files)

        fake.polls, fake.slow = 0, 2
        fourth = commit("site/slow.html", "slow")
        line = dep.step()
        check("a status request Kudu holds open is not a failed deploy",
              line.endswith("deployed " + fourth[:7]) and fake.slow == 0, (line, fake.slow))

        commit("REFUSE", "x")
        line = dep.step()
        check("a refused build is reported, and the old site stays",
              "refused by the list" in line and json.loads(fake.files[MANIFEST])["commit"] == fourth, line)
        check("and it alarms at session start", status_line(dep.load()).startswith("!! DOCS SITE"), status_line(dep.load()))
        line = dep.step()
        check("the same commit is not retried at once", "retried after" in line, line)
        check("and the alarm stays up meanwhile", status_line(dep.load()).startswith("!! DOCS SITE"))
        (repo / "REFUSE").unlink()

        # Kudu says finished while the site still serves the old commit
        fake.ignore_upload = True
        commit("site/six.html", "six")
        line = dep.step()
        check("Kudu finishing is not taken as proof", "after the deploy the site serves" in line, line)
        fake.ignore_upload = False
        clock[0] += timedelta(minutes=RETRY_MINUTES + 1)
        line = dep.step()
        check("it retries after the pause and clears", "deployed" in line and "error" not in dep.load(), line)

        # a private file served: live, but wrong, and still wrong on the next look
        seventh = commit("site/CLAUDE.md", "private")
        line = dep.step()
        check("a private file being served fails the deploy", "/CLAUDE.md answers 200, not 404" in line, line)
        clock[0] += timedelta(minutes=RETRY_MINUTES + 1)
        line = dep.step()
        check("serving the right commit does not clear that", "/CLAUDE.md answers 200, not 404" in line, line)
        (repo / "site" / "CLAUDE.md").unlink()

        fake.cross_site = {}
        commit("site/header.html", "header")
        line = dep.step()
        check("a site V8 cannot read the release notes from fails the deploy", "V8 cannot read /release-notes.html" in line, line)
        fake.reset()

        fake.location = "http://localhost:%d/api/steal" % server.server_port      # another host name
        commit("site/eight.html", "eight")
        seen = len(fake.auth_seen)
        line = dep.step()
        check("the token is never sent to another host", "another host" in line and len(fake.auth_seen) == seen + 1, line)

        fake.location, fake.kudu = None, 403
        commit("site/nine.html", "nine")
        line = dep.step()
        check("a 403 AFTER a deploy is an alarm, not a wait",
              "ERROR" in line and status_line(dep.load()).startswith("!! DOCS SITE"), line)

        gone = Deployer(repo, tmp / "_ship2", "http://127.0.0.1:1", base, base, poll=0.01)
        line = gone.step()
        check("an unreachable site is an error line, not an exception", "no answer from" in line, line)
        check("no state, no status line", status_line({}) is None)
    finally:
        LIVE_WAIT, POLL_TIMEOUT = saved
        server.shutdown()
        server.server_close()
        subprocess.run(["git", "-C", str(tmp / "repo"), "worktree", "remove", "--force", str(tmp / "_ship" / "docs-site-src")],
                       capture_output=True)

        def writable(func, p, _):
            os.chmod(p, 0o600)       # git's object files are read-only on Windows
            func(p)
        shutil.rmtree(tmp, onexc=writable) if sys.version_info >= (3, 12) else shutil.rmtree(tmp, onerror=writable)
    print("SELF-TEST PASSED" if not fails else "%d SELF-TEST FAILURE(S)" % len(fails))
    return 1 if fails else 0


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        sys.exit(self_test())
    sys.exit("Run it through ship.py, which holds the sync lock: python Tools/ship.py docs [--now]")
