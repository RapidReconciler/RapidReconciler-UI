#!/usr/bin/env python3
"""Build the documentation site from a publish list, not the repository (UI-271).

GitHub Pages publishes the whole UI repository, internal plans, CLAUDE.md and
scripts included. GSI ruled on 18 November 2026 that the site moves to an Azure
App Service and serves a list of folders instead. This script is that list.

    python .github/scripts/build_docs_site.py --out _site

It copies every file the list names into --out, adds web.config (the App
Service is Windows/IIS) and docs-site-manifest.json (what the deploy workflow
checks the live site against), then REFUSES to finish when:

  * a published page loads or links a file that exists in the repository but
    is not published: after the cutover that link is a 404 nobody tested.
    Fix it by publishing the file (add it to PUBLISH) or by removing the link.
  * a link a V8 UI release sends to docs-base-url is not published (the
    packager's own measurement of the V8 surface, package_v8_release.py).
  * a published file still names rapidreconciler.github.io, which stops
    answering once Pages is off.
  * anything outside the allowed web file types got in (a .py, .md, .ps1 ...).
  * a published HTML page starts with Jekyll front matter: Pages ran Jekyll,
    the App Service does not, so such a page would ship its raw '---' block.
  * a published page loads or links a file the repository does not have at
    all: a broken link or image on Pages and on the App Service alike (UI-272
    cleared the 35 that had piled up while this was only printed).

The one exception is a reference into a private path (a '_' or dot segment,
the NEVER rule), which the site never publishes by design: the Export
Analyzer's dev-only fixtures under Tools/_test_corpus/ are gitignored and the
page falls through when they are absent. Those are listed, not fatal.

--check-only builds into a temporary folder and deletes it, which is what the
pull-request check runs.
"""
import argparse
import datetime
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OLD_HOST = 'rapidreconciler.github.io'

# What the site publishes. A folder entry publishes every file under it whose
# extension is in WEB_TYPES (so a folder's .py or .md never ships); a file entry
# publishes that one file. Order is irrelevant. Keep each line's reason.
PUBLISH = [
    # Landing pages
    '404.html',                       # IIS serves it for every 404 (web.config)
    'rapidreconciler-help.html',      # the customer cover page; also the site root
    'rapidreconciler-hub.html',       # internal staff hub
    'rapidreconciler-launchpad.html', # post-sign-in launchpad
    'release-notes.html',             # linked from the cover page
    # Content folders
    'RRUniversity/',                  # customer knowledge base
    'HelpDesk/',                      # Help Desk, Connection Check, log analyzer
    'Scenarios/',                     # Help Desk scenario pages + their index
    'GSIRRTech/',                     # install + product engineering docs
    'GSIRRSales/',                    # prep + provisioning docs customers fill in
    'Compliance/',                    # SOC 2 PDFs, public on purpose (owner 2026-11-02)
    'Images/',                        # screenshots and logos the docs load
    # One file of the V8 app, not the app: V8 is served per environment from a
    # tagged release on its own App Service. The Connection Check reads the
    # environments' hosts from it, and the Transaction Variance doc its column
    # dictionary (window.RRV8.TXN_COLUMNS).
    'RRV8/config.js',
]

# Shared page chrome and the in-browser tools under Tools/. Only the files the
# published pages load, each named because the closure check found a published
# page referencing it: Tools/ also holds scripts, hooks and test corpora.
TOOLS_FILES = [
    'Tools/doc-chrome.js',                  # every doc page's header
    'Tools/doc-header.css',
    'Tools/welcome-banner.css',             # the landing pages' banner
    'Tools/tour.css',                       # the 90-second tours
    'Tools/tour.js',
    'Tools/playbook.css',                   # RRUniversity/agent-upgrade.html
    'Tools/local-network-panel.css',        # the Local Network Access panel
    'Tools/local-network-panel.js',
    'Tools/task-manager-panel.css',         # the Task Manager services panel
    'Tools/task-manager-panel.js',
    'Tools/doc-print.css',                  # loaded by doc-chrome.js
    'Tools/rr-seal.js',                     # sealing for rr-installation-prep and server-migration (VLC-392)
    'Tools/testing-banner.js',              # "For internal testing only" on the sales docs, from a test VALC's link
    'Tools/analysis-workbook.html',         # the Export Analyzer (cover page card)
    'Tools/analyzer-engine.js',             # loaded by analysis-workbook.html
    'Tools/how-to-use-export-analyzer.html',
]

WEB_TYPES = {
    '.html', '.css', '.js', '.json', '.png', '.jpg', '.jpeg', '.gif', '.svg',
    '.ico', '.webp', '.pdf', '.xlsx', '.woff', '.woff2', '.ttf', '.mp4',
}

# Never published, even if a listed folder contains one.
NEVER = re.compile(r'(^|/)(_[^/]*|\.[^/]*)(/|$)')   # _private and dot paths

REF_EXT = r'(?:html?|css|js|json|png|jpe?g|gif|svg|ico|webp|pdf|xlsx|woff2?|ttf|mp4|md|py|ps1|txt|csv)'
ATTR_RE = re.compile(r'''\b(?:href|src|data-src|poster|action)\s*=\s*(["'])(.*?)\1''', re.I | re.S)
CSS_URL_RE = re.compile(r'''url\(\s*(["']?)([^"')]+)\1\s*\)''', re.I)
JS_LIT_RE = re.compile(r'''(["'`])((?:\.{1,2}/|/)?[A-Za-z0-9_][A-Za-z0-9_\-./]*\.''' + REF_EXT + r''')(?:[?#][^"'`]*)?\1''')
SKIP_SCHEME = re.compile(r'^(?:[a-z][a-z0-9+.\-]*:|//|#|\$\{|\{\{)', re.I)


def rel(path):
    return os.path.relpath(path, ROOT).replace(os.sep, '/')


def tracked_files():
    """Files git tracks: an untracked or ignored file must never publish."""
    out = subprocess.run(['git', '-C', ROOT, 'ls-files', '-z'], check=True,
                         capture_output=True).stdout.decode('utf-8')
    return {p for p in out.split('\0') if p}


def selected(repo_files):
    picked = set()
    unknown = []
    for entry in PUBLISH + TOOLS_FILES:
        if entry.endswith('/'):
            hits = {p for p in repo_files if p.startswith(entry)}
            if not hits:
                unknown.append(entry)
            picked |= {p for p in hits
                       if os.path.splitext(p)[1].lower() in WEB_TYPES
                       and not NEVER.search(p[len(entry):])}
        elif entry in repo_files:
            picked.add(entry)
        else:
            unknown.append(entry)
    return picked, unknown


def refs_in(path, text):
    ext = os.path.splitext(path)[1].lower()
    found = []
    if ext in ('.html', '.htm'):
        found += [m.group(2) for m in ATTR_RE.finditer(text)]
        found += [m.group(2) for m in CSS_URL_RE.finditer(text)]
        found += [m.group(2) for m in JS_LIT_RE.finditer(text)]
    elif ext == '.css':
        found += [m.group(2) for m in CSS_URL_RE.finditer(text)]
    elif ext == '.js':
        found += [m.group(2) for m in JS_LIT_RE.finditer(text)]
    return found


def resolve(base_dir, ref):
    ref = ref.strip()
    if not ref or SKIP_SCHEME.match(ref):
        return None
    # A script building markup ('<a href="' + x + '">') or a bare word (an
    # element id, a variable name) is not a path to a file.
    if re.search(r'''[\s'"+()\\^]''', ref) or ('.' not in ref and '/' not in ref):
        return None
    ref = re.split(r'[?#]', ref, maxsplit=1)[0]
    if not ref:
        return None
    if ref.startswith('/'):
        ref = ref[1:]
        if ref.startswith('RapidReconciler-UI/'):   # old Pages project prefix
            ref = ref[len('RapidReconciler-UI/'):]
        target = posixpath.normpath(ref)
    else:
        target = posixpath.normpath(posixpath.join(base_dir, ref))
    if target.startswith('..') or target in ('.', ''):
        return None
    return target


def closure_report(bundle, repo_files):
    """Every reference from a published file, sorted into three bins."""
    pages_loading = {}   # script -> dirs of the pages that load it
    texts = {}
    for p in sorted(bundle):
        if os.path.splitext(p)[1].lower() in ('.html', '.htm', '.css', '.js'):
            with open(os.path.join(ROOT, p), encoding='utf-8', errors='replace') as f:
                texts[p] = f.read()
    for p, text in texts.items():
        if p.endswith(('.html', '.htm')):
            for r in refs_in(p, text):
                t = resolve(posixpath.dirname(p), r)
                if t and t.endswith('.js'):
                    pages_loading.setdefault(t, set()).add(posixpath.dirname(p))
    missing, broken = {}, {}
    for p, text in texts.items():
        bases = [posixpath.dirname(p)]
        if p.endswith('.js'):
            # A path inside a script resolves against the PAGE that runs it.
            bases = sorted(pages_loading.get(p, set())) + bases
        for r in refs_in(p, text):
            targets = [t for t in (resolve(b, r) for b in bases) if t]
            if not targets:
                continue
            if any(t in bundle for t in targets):
                continue
            in_repo = [t for t in targets if t in repo_files]
            if in_repo:
                missing.setdefault(in_repo[0], set()).add(p)
            elif p.endswith(('.html', '.htm', '.css')) or r.startswith(('./', '../')):
                # JS literals that match nothing are mostly not paths at all
                # (a dotted identifier, a filename shown as text); only count
                # the ones written as a relative path.
                broken.setdefault(targets[0], set()).add(p)
    return missing, broken


def v8_links_unpublished(bundle):
    """Links a V8 release sends to the docs site that the site would not serve.

    package_v8_release.py measures the V8 surface and lists every link that
    leaves the zip (`outside`): a file, or a folder a script builds URLs under.
    The shipped copy points each at docs-base-url, so each must be published.
    """
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import package_v8_release
    outside = package_v8_release.measure_detail(ROOT)['outside']
    gone = []
    for t in outside:
        if t.endswith('/'):
            if not any(p.startswith(t) for p in bundle):
                gone.append(t)
        elif t not in bundle:
            gone.append(t)
    return gone


def web_config():
    # The 404 page is responseMode="File". ExecuteURL runs the page as a request of its own, which
    # succeeds, so every missing page answered 200 (measured on the live site, 2026-12-24).
    # Access-Control-Allow-Origin: V8's sign-in page is another origin and reads release-notes.html
    # for its What's new. GitHub Pages sent "*"; without it V8 kept its built-in July notes.
    return '''<?xml version="1.0" encoding="UTF-8"?>
<!-- Generated by .github/scripts/build_docs_site.py (UI-271). The documentation
     site's App Service is Windows/IIS and serves these static files only. -->
<configuration>
  <system.webServer>
    <defaultDocument enabled="true">
      <files>
        <clear />
        <add value="rapidreconciler-help.html" />
      </files>
    </defaultDocument>
    <staticContent>
      <remove fileExtension=".json" />
      <mimeMap fileExtension=".json" mimeType="application/json" />
      <remove fileExtension=".woff" />
      <mimeMap fileExtension=".woff" mimeType="font/woff" />
      <remove fileExtension=".woff2" />
      <mimeMap fileExtension=".woff2" mimeType="font/woff2" />
      <remove fileExtension=".webp" />
      <mimeMap fileExtension=".webp" mimeType="image/webp" />
      <remove fileExtension=".mp4" />
      <mimeMap fileExtension=".mp4" mimeType="video/mp4" />
    </staticContent>
    <httpErrors errorMode="Custom" existingResponse="Replace">
      <remove statusCode="404" />
      <error statusCode="404" path="404.html" responseMode="File" />
    </httpErrors>
    <httpProtocol>
      <customHeaders>
        <remove name="Access-Control-Allow-Origin" />
        <add name="Access-Control-Allow-Origin" value="*" />
      </customHeaders>
    </httpProtocol>
  </system.webServer>
</configuration>
'''


def head_sha():
    try:
        return subprocess.run(['git', '-C', ROOT, 'rev-parse', 'HEAD'], check=True,
                              capture_output=True, text=True).stdout.strip()
    except Exception:
        return 'unknown'


def build(out, verbose=True):
    repo_files = tracked_files()
    bundle, unknown = selected(repo_files)
    errors = []
    if unknown:
        errors.append('PUBLISH names nothing the repository tracks:\n  '
                      + '\n  '.join(unknown))
    bad_type = sorted(p for p in bundle if os.path.splitext(p)[1].lower() not in WEB_TYPES)
    if bad_type:
        errors.append('Not a web file type, refusing to publish:\n  ' + '\n  '.join(bad_type))
    front = []
    for p in sorted(bundle):
        if p.endswith(('.html', '.htm')):
            with open(os.path.join(ROOT, p), 'rb') as f:
                if f.read(4).lstrip(b'\xef\xbb\xbf').startswith(b'---'):
                    front.append(p)
    if front:
        errors.append('Jekyll front matter (Pages rendered these; the App Service will not):\n  '
                      + '\n  '.join(front))
    v8_missing = v8_links_unpublished(bundle)
    if v8_missing:
        errors.append('A V8 UI release rewrites these links to docs-base-url '
                      '(v8-release.properties), so the site must publish them:\n  '
                      + '\n  '.join(v8_missing))
    leaked = []
    for p in sorted(bundle):
        if os.path.splitext(p)[1].lower() in ('.html', '.htm', '.js', '.css', '.json'):
            with open(os.path.join(ROOT, p), encoding='utf-8', errors='replace') as f:
                if OLD_HOST in f.read():
                    leaked.append(p)
    if leaked:
        errors.append('%s stops answering once Pages is off; these published files still '
                      'name it:\n  %s' % (OLD_HOST, '\n  '.join(leaked)))
    missing, broken = closure_report(bundle, repo_files)
    if missing:
        lines = ['%s  <- %s' % (t, ', '.join(sorted(s)[:3]) + (' +%d' % (len(s) - 3) if len(s) > 3 else ''))
                 for t, s in sorted(missing.items())]
        errors.append('%d file(s) a published page loads or links are NOT published, so they '
                      'would 404 after the cutover. Publish them or remove the link:\n  %s'
                      % (len(missing), '\n  '.join(lines)))
    private = {t: s for t, s in broken.items() if NEVER.search(t)}
    absent = {t: s for t, s in broken.items() if t not in private}
    if absent:
        lines = ['%s  <- %s' % (t, ', '.join(sorted(s)[:3]) + (' +%d' % (len(s) - 3) if len(s) > 3 else ''))
                 for t, s in sorted(absent.items())]
        errors.append('%d file(s) a published page loads or links do not exist in the repository, '
                      'so they 404 today. Point the link at the file that replaced it, add the '
                      'file, or remove the link:\n  %s' % (len(absent), '\n  '.join(lines)))

    if verbose:
        print('docs site: %d files published from %d tracked' % (len(bundle), len(repo_files)))
        if private:
            print('docs site: %d reference(s) into a private path, never published by design '
                  '(not fatal):' % len(private))
            for t, s in sorted(private.items()):
                print('  %s  <- %s' % (t, ', '.join(sorted(s)[:2])))
    if errors:
        for e in errors:
            print('ERROR: ' + e, file=sys.stderr)
        return 1

    if os.path.exists(out):
        shutil.rmtree(out)
    for p in sorted(bundle):
        dst = os.path.join(out, *p.split('/'))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copyfile(os.path.join(ROOT, p), dst)
    with open(os.path.join(out, 'web.config'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(web_config())
    manifest = {
        'commit': os.environ.get('GITHUB_SHA') or head_sha(),
        'built': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'files': len(bundle),
    }
    with open(os.path.join(out, 'docs-site-manifest.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')
    if verbose:
        print('docs site: built %s (commit %s)' % (out, manifest['commit'][:12]))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--out', default=os.path.join(ROOT, '_site'))
    ap.add_argument('--check-only', action='store_true',
                    help='build into a temporary folder and delete it')
    args = ap.parse_args(argv)
    if args.check_only:
        tmp = tempfile.mkdtemp(prefix='docs-site-')
        try:
            return build(os.path.join(tmp, 'site'))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    return build(os.path.abspath(args.out))


if __name__ == '__main__':
    sys.exit(main())
