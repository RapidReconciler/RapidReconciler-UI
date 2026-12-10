#!/usr/bin/env python3
"""PreToolUse hook: one full test run on this box at a time.

Why it exists: on 2026-11-11 three sessions ran full Maven suites, the 79 Node
suites and repeated worklist syncs at once. The box sat at 100% CPU for hours,
GitHub TLS handshakes timed out, and the load only dropped when the owner killed
Claude in Task Manager. The memory rule "max 2 agent builds at once" was in
every session's context the whole time and nobody followed it. So it gets a
gate.

What it blocks: a Bash or PowerShell command that would START a full suite while
another full suite is already running anywhere on the box, from any session.

A full suite is:
  * Maven (`mvn`, `mvnw`, `mvn.cmd`) with a test, verify, install or package
    goal, unless the run is narrowed with `-Dtest=` or skips tests
    (`-DskipTests`, `-Dmaven.test.skip`).
  * `node ... run-all.js` (the Valc JS suites).

What it deliberately lets through: compile and test-compile, a targeted
`-Dtest=` run, and every command that is not a suite. A gate that fires on
those would be one you learn to route around.

How "already running" is decided: by reading the live process table, never a
lock file, so a crashed run cannot leave a stale lock behind. Maven's launcher
puts the goals on the JVM command line (mvn.cmd line 181:
`%CLASSWORLDS_LAUNCHER% %MAVEN_ARGS% %MAVEN_CMD_LINE_ARGS%`), so the same
classifier that reads the new command reads the running ones.

One gap the process table cannot close on its own: two sessions asking within
the same few seconds, before either JVM exists. So an allowed run leaves a
short-lived claim (CLAIM_SECONDS) that blocks OTHER sessions only.

Known blind spot: processes running as SYSTEM report a NULL command line to a
non-admin reader, so a suite started by a service (not by a session) is
invisible here. Every session-started run is visible.

Exit 0 = allow. Exit 2 = block, and stderr goes back to the model.
`--self-test` spawns a real process the detector must find.
"""

import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime

CLAIM_FILE = r"C:\source\repos\.build-lock-claim.json"
CLAIM_SECONDS = 45

# A goal is a whole token: `test-compile` must not read as `test`.
GOAL = re.compile(r"(?<![\w:.\-=])(?:test|verify|install|package|surefire:test)(?![\w:\-])", re.I)
NARROWED = re.compile(r"-Dtest=|-DskipTests|-Dmaven\.test\.skip", re.I)
LAUNCHER = "org.codehaus.plexus.classworlds.launcher.Launcher"

# Only the word in COMMAND position counts. The first cut matched `mvn` anywhere,
# so a command that merely quoted `mvn -o test` inside a JSON string (this hook's
# own pipe-test, 2026-11-11) was classed as a suite and left a claim that blocked
# the next call. Segments split on shell separators; inside each, leading
# wrappers are peeled off before the first word is read.
SEGMENT_SPLIT = re.compile(r"&&|\|\||[;|\n(){}]")
WRAPPERS = re.compile(
    r"""^(?:
        \s+
      | [A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)   # VAR=value
      | (?:export|exec|time|nice|call|then|do|else)\b
      | timeout\s+\S+
      | cmd(?:\.exe)?\s+/[cCkK]
      | &                                               # PowerShell call operator
    )""",
    re.X,
)
FIRST_WORD = re.compile(r"""^(?:"([^"]+)"|'([^']+)'|(\S+))""")


def _command_word(segment: str):
    """(basename of the program a segment runs, the rest of the segment)."""
    s = segment
    while True:
        m = WRAPPERS.match(s)
        if not m or not m.group(0):
            break
        s = s[m.end():]
    m = FIRST_WORD.match(s)
    if not m:
        return "", ""
    word = next(g for g in m.groups() if g is not None)
    base = re.split(r"[\\/]", word)[-1].lower()
    return base, s[m.end():]


def classify_command(cmd: str):
    """Return a short label if this command starts a full suite, else None."""
    if not cmd:
        return None
    for segment in SEGMENT_SPLIT.split(cmd):
        prog, rest = _command_word(segment)
        if prog in ("node", "node.exe") and re.search(r"(?:^|[\s\"'/\\])[^\s\"']*run-all\.js\b", rest):
            return "node run-all.js"
        if prog in ("mvn", "mvnw", "mvn.cmd", "mvnw.cmd"):
            goal = GOAL.search(rest)
            if goal and not NARROWED.search(rest):
                return "mvn " + goal.group(0)
    return None


def classify_process(name: str, cmdline: str):
    """Same rule, applied to a running process's command line."""
    if not cmdline:
        return None
    lname = (name or "").lower()
    if lname == "node.exe" and re.search(r"run-all\.js", cmdline, re.I):
        return "node run-all.js"
    if lname in ("java.exe", "javaw.exe") and LAUNCHER in cmdline:
        args = cmdline.split(LAUNCHER, 1)[1]
        goal = GOAL.search(args)
        if goal and not NARROWED.search(args):
            return "mvn " + goal.group(0)
    return None


def running_suites():
    """Every full suite running on the box: [(pid, label, started, cmdline)]."""
    ps = (
        "Get-CimInstance Win32_Process -Filter \"Name='java.exe' OR Name='javaw.exe' OR Name='node.exe'\" | "
        "ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; name=$_.Name; "
        "started=$(if ($_.CreationDate) { $_.CreationDate.ToString('yyyy-MM-dd HH:mm:ss') } else { '' }); "
        "cmd=$_.CommandLine } } | ConvertTo-Json -Compress"
    )
    out = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
        capture_output=True, text=True, timeout=25,
    )
    if out.returncode != 0:
        raise RuntimeError("process scan failed: " + out.stderr.strip()[:300])
    text = out.stdout.strip()
    if not text:
        return []
    rows = json.loads(text)
    if isinstance(rows, dict):
        rows = [rows]
    found = []
    for r in rows:
        label = classify_process(r.get("name"), r.get("cmd") or "")
        if label and r.get("pid") != os.getpid():
            found.append((r["pid"], label, r.get("started", ""), r.get("cmd") or ""))
    return found


def read_claim():
    try:
        with open(CLAIM_FILE, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_claim(session_id, label):
    try:
        with open(CLAIM_FILE, "w", encoding="utf-8") as f:
            json.dump({"ts": time.time(), "session_id": session_id, "label": label}, f)
    except OSError:
        pass  # the process table is still the real gate


def block(lines):
    print("\n".join(lines), file=sys.stderr)
    return 2


def decide(payload):
    if payload.get("tool_name") not in ("Bash", "PowerShell"):
        return 0
    cmd = (payload.get("tool_input") or {}).get("command")
    label = classify_command(cmd if isinstance(cmd, str) else "")
    if not label:
        return 0
    session = payload.get("session_id") or ""

    try:
        busy = running_suites()
    except Exception as exc:  # noqa: BLE001 -- a broken scan must not block work
        print(f"build-lock: could not read the process table ({exc}); allowing.", file=sys.stderr)
        return 0

    if busy:
        lines = [
            f"BLOCKED by the build lock: this command starts a full test suite ({label}),",
            "and one is already running on this box. Only one full suite runs at a time:",
            "on 2026-11-11 three at once held the box at 100% CPU for hours.",
            "",
            "Running now:",
        ]
        for pid, plabel, started, cmdline in busy:
            lines.append(f"  PID {pid}  {plabel}  started {started}")
            lines.append(f"    {cmdline[-160:]}")
        lines += [
            "",
            "Do one of these instead:",
            f"  * wait for it: a BACKGROUND loop that exits when PID {busy[0][0]} is gone, then rerun this;",
            "  * run only the tests you changed, with -Dtest=ClassA,ClassB (not gated);",
            "  * if that PID is a leftover nobody is using, tell the owner. Do not kill another session's run.",
        ]
        return block(lines)

    claim = read_claim()
    if claim and claim.get("session_id") != session:
        age = time.time() - float(claim.get("ts", 0))
        if 0 <= age < CLAIM_SECONDS:
            return block([
                f"BLOCKED by the build lock: another session started a full suite ({claim.get('label')})",
                f"{int(age)}s ago and its process has not appeared yet. Retry in {CLAIM_SECONDS - int(age)}s;",
                "if it is running by then, you will be told its PID.",
            ])

    write_claim(session, label)
    return 0


def main() -> int:
    if "--self-test" in sys.argv:
        return self_test()
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0
    return decide(payload)


# --------------------------------------------------------------------------- self-test

def self_test() -> int:
    failures = []

    def check(name, got, want):
        ok = got == want
        print(f"  {'ok  ' if ok else 'FAIL'} {name}: got {got!r}, want {want!r}")
        if not ok:
            failures.append(name)

    print("classifier, commands:")
    cases = [
        ("cd x && mvn -o test > log 2>&1", "mvn test"),
        ("timeout 600 mvn -q -o test", "mvn test"),
        ("./mvnw verify", "mvn verify"),
        ("mvn.cmd -o package", "mvn package"),
        ("mvn -q -o test -Dtest=FooTest", None),
        ("mvn -q -o compile test-compile", None),
        ("mvn -o package -DskipTests", None),
        ("NODE_PATH=x node src/test/js/run-all.js > out.log", "node run-all.js"),
        ("node src/test/js/foo.test.js", None),
        ("git status && ls", None),
        ("grep -n mvnTest pom.xml", None),
        # command position, not mention -- the false positive found live
        ("printf '%s' '{\"tool_input\":{\"command\":\"mvn -o test\"}}' > in.json", None),
        ("echo \"run mvn test later\"", None),
        ("grep -c 'mvn -o test' notes.md", None),
        ("export JAVA_HOME=/c/jdk && mvn -o test", "mvn test"),
        ("JAVA_HOME=/c/jdk mvn -o test", "mvn test"),
        ("(cd x && mvn -o test)", "mvn test"),
        ("cd x; timeout 600 mvn -q -o test | tail -5", "mvn test"),
        ("& \"C:\\maven\\bin\\mvn.cmd\" -o verify", "mvn verify"),
        ("/c/Development/maven-bin/apache-maven-3.9.9/bin/mvn -o install", "mvn install"),
        ("cd /c/wt && NODE_PATH=C:/x/node_modules node src/test/js/run-all.js > log", "node run-all.js"),
    ]
    for cmd, want in cases:
        check(cmd, classify_command(cmd), want)

    print("classifier, running JVM command lines:")
    jvm = ('"C:\\jdk\\bin\\java.exe" -classpath "x\\plexus-classworlds-2.8.0.jar" '
           f'"-Dclassworlds.conf=x\\m2.conf" {LAUNCHER} -q -o test')
    check("maven JVM running test", classify_process("java.exe", jvm), "mvn test")
    check("maven JVM running -Dtest", classify_process("java.exe", jvm + " -Dtest=A"), None)
    check("agent jar JVM", classify_process("java.exe", "java -jar rr-agent.jar"), None)

    # Behaviour, not files: spawn a REAL process whose command line names run-all.js
    # and require the live process scan to find it, then require the hook to block.
    import tempfile
    tmp = tempfile.mkdtemp(prefix="buildlock-")
    script = os.path.join(tmp, "run-all.js")
    with open(script, "w", encoding="utf-8") as f:
        f.write("setTimeout(() => {}, 60000);\n")

    print("live process table:")
    before = [b for b in running_suites()]
    if before:
        print(f"  SKIP: a real suite is running already ({before[0][:3]}); the block arm would prove nothing.")
        return 1 if failures else 0

    proc = subprocess.Popen(["node", script])
    try:
        found = []
        for _ in range(20):
            found = [b for b in running_suites() if b[0] == proc.pid]
            if found:
                break
            time.sleep(0.5)
        check("scan finds the spawned run-all.js (control)", bool(found), True)

        old_stderr = sys.stderr
        try:
            sys.stderr = open(os.devnull, "w")
            rc = decide({"tool_name": "Bash", "session_id": "selftest-b",
                         "tool_input": {"command": "mvn -o test"}})
        finally:
            sys.stderr.close()
            sys.stderr = old_stderr
        check("hook blocks a second suite while one runs", rc, 2)
        rc = decide({"tool_name": "Bash", "session_id": "selftest-b",
                     "tool_input": {"command": "mvn -o test -Dtest=OnlyThis"}})
        check("hook allows a targeted run meanwhile", rc, 0)
    finally:
        proc.kill()
        proc.wait()

    gone = [b for b in running_suites() if b[0] == proc.pid]
    check("spawned process is gone after kill", gone, [])
    # Leave no claim from the self-test behind, so a real session is not held up.
    try:
        claim = read_claim()
        if claim and str(claim.get("session_id", "")).startswith("selftest"):
            os.remove(CLAIM_FILE)
    except OSError:
        pass
    rc = decide({"tool_name": "Bash", "session_id": "selftest-c",
                 "tool_input": {"command": "mvn -o test"}})
    check("hook allows the suite once nothing runs", rc, 0)
    try:
        os.remove(CLAIM_FILE)
    except OSError:
        pass

    print("PASS" if not failures else f"FAILED: {failures}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
