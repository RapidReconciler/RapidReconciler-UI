#!/usr/bin/env python3
"""Tests for build_docs_site.py (UI-271): the documentation site's publish list.

Every refusal has an arm that makes it fire, because a check that has only ever
run on a clean tree prints "built" whether it works or not. Two kinds of arm:

  * the REAL repository with one publish entry taken away, which must name the
    file that would 404 (the closure check, and the V8 release's links);
  * a small git fixture for the content checks (github.io, front matter, file
    types, untracked files), where the V8 measurement does not apply.

    python .github/scripts/test_build_docs_site.py
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_docs_site as b  # noqa: E402

REAL_ROOT = b.ROOT


def run_build(out):
    err, std = io.StringIO(), io.StringIO()
    with contextlib.redirect_stderr(err), contextlib.redirect_stdout(std):
        code = b.build(out)
    return code, std.getvalue(), err.getvalue()


class Patched(unittest.TestCase):
    """Restores the module's globals after each test."""

    def setUp(self):
        self._saved = (b.ROOT, list(b.PUBLISH), list(b.TOOLS_FILES), b.v8_links_unpublished)
        self.tmp = tempfile.mkdtemp(prefix='docs-site-test-')
        self.out = os.path.join(self.tmp, 'site')

    def tearDown(self):
        b.ROOT, b.PUBLISH[:], b.TOOLS_FILES[:], b.v8_links_unpublished = (
            self._saved[0], self._saved[1], self._saved[2], self._saved[3])
        shutil.rmtree(self.tmp, ignore_errors=True)


class RealRepository(Patched):

    def test_the_repository_builds_and_publishes_only_the_list(self):
        code, std, err = run_build(self.out)
        self.assertEqual(code, 0, err)
        published = set()
        for d, _, files in os.walk(self.out):
            for f in files:
                published.add(os.path.relpath(os.path.join(d, f), self.out).replace(os.sep, '/'))
        for must in ('rapidreconciler-help.html', '404.html', 'RRV8/config.js',
                     'HelpDesk/connection-check.html', 'GSIRRSales/rr-installation-prep.html',
                     'Tools/doc-chrome.js', 'Tools/analysis-workbook.html',
                     'Compliance/SOC2-Type2-Report.pdf', 'web.config', 'docs-site-manifest.json'):
            self.assertIn(must, published)
        for never in ('CLAUDE.md', 'CNAME', 'index.md', '_config.yml', 'v8-release.properties',
                      'Tools/open-prs.py', 'Tools/hard-rules.md', 'RRV8/home.html',
                      'RRUniversity/build-search-index.py'):
            self.assertNotIn(never, published)
        for p in published:
            self.assertFalse(p.startswith(('docs/', 'AnalysisGuides/', '.github/', 'Tools/_')), p)
            self.assertNotIn(os.path.splitext(p)[1].lower(), ('.py', '.md', '.ps1', '.yml'), p)

    def test_no_published_page_links_a_file_that_does_not_exist(self):
        # UI-272. The only references left without a file are the analyzer's
        # gitignored fixtures, under a private path the site never publishes.
        repo_files = b.tracked_files()
        bundle, _ = b.selected(repo_files)
        missing, broken = b.closure_report(bundle, repo_files)
        self.assertEqual(missing, {})
        self.assertEqual(sorted(t for t in broken if not b.NEVER.search(t)), [])
        self.assertTrue(broken, 'control: the analyzer fixtures should still be seen')

    def test_the_manifest_names_the_commit_it_was_built_from(self):
        os.environ.pop('GITHUB_SHA', None)
        code, _, err = run_build(self.out)
        self.assertEqual(code, 0, err)
        with open(os.path.join(self.out, 'docs-site-manifest.json'), encoding='utf-8') as f:
            m = json.load(f)
        head = subprocess.run(['git', '-C', REAL_ROOT, 'rev-parse', 'HEAD'],
                              capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(m['commit'], head)
        self.assertGreater(m['files'], 100)

    def test_the_root_document_is_a_published_page(self):
        code, _, err = run_build(self.out)
        self.assertEqual(code, 0, err)
        tree = ET.parse(os.path.join(self.out, 'web.config'))
        docs = [e.get('value') for e in tree.findall('.//defaultDocument/files/add')]
        self.assertEqual(docs, ['rapidreconciler-help.html'])
        self.assertTrue(os.path.isfile(os.path.join(self.out, docs[0])))
        errs = [e for e in tree.iter('error') if e.get('statusCode') == '404']
        self.assertEqual(len(errs), 1)
        self.assertTrue(os.path.isfile(os.path.join(self.out, errs[0].get('path').lstrip('/'))))
        # ExecuteURL served the page with a 200 on the live site (2026-12-24); File keeps the 404.
        self.assertEqual(errs[0].get('responseMode'), 'File')
        # V8's sign-in page, another origin, reads release-notes.html for its What's new.
        self.assertEqual([(e.get('name'), e.get('value')) for e in tree.findall('.//customHeaders/add')],
                         [('Access-Control-Allow-Origin', '*')])

    def test_a_loaded_file_left_off_the_list_refuses_and_is_named(self):
        b.TOOLS_FILES[:] = [t for t in b.TOOLS_FILES if t != 'Tools/doc-chrome.js']
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('Tools/doc-chrome.js', err)
        self.assertIn('would 404 after the cutover', err)
        self.assertFalse(os.path.exists(self.out), 'a refused build must not leave a site')

    def test_a_v8_release_link_left_off_the_list_refuses_and_is_named(self):
        b.PUBLISH[:] = [e for e in b.PUBLISH if e != 'RRUniversity/']
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('A V8 UI release rewrites these links', err)
        self.assertIn('RRUniversity/administrator-start-here.html', err)


class Fixture(Patched):
    """A throwaway git repository with only what each test needs."""

    def make(self, files, untracked=()):
        root = os.path.join(self.tmp, 'repo')
        os.makedirs(root)
        for path, text in list(files.items()) + [(p, 'x') for p in untracked]:
            full = os.path.join(root, *path.split('/'))
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
        subprocess.run(['git', 'init', '-q', root], check=True)
        subprocess.run(['git', '-C', root, 'add', '--'] + list(files), check=True)
        b.ROOT = root
        b.v8_links_unpublished = lambda bundle: []
        return root

    def test_a_published_file_naming_github_io_refuses(self):
        self.make({'Docs/a.html': '<a href="https://rapidreconciler.github.io/RapidReconciler-UI/x.html">x</a>'})
        b.PUBLISH[:] = ['Docs/']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('Docs/a.html', err)
        self.assertIn('rapidreconciler.github.io', err)

    def test_jekyll_front_matter_refuses(self):
        self.make({'Docs/a.html': '---\ntitle: x\n---\n<p>x</p>'})
        b.PUBLISH[:] = ['Docs/']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('front matter', err)

    def test_a_folder_publishes_web_files_only_and_skips_private_paths(self):
        self.make({'Docs/a.html': '<p>a</p>', 'Docs/build.py': 'print(1)', 'Docs/notes.md': '# n',
                   'Docs/_corpus/b.html': '<p>b</p>', 'Docs/img/c.png': 'png'},
                  untracked=['Docs/untracked.html'])
        b.PUBLISH[:] = ['Docs/']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 0, err)
        self.assertTrue(os.path.isfile(os.path.join(self.out, 'Docs', 'a.html')))
        self.assertTrue(os.path.isfile(os.path.join(self.out, 'Docs', 'img', 'c.png')))
        for gone in ('build.py', 'notes.md', '_corpus', 'untracked.html'):
            self.assertFalse(os.path.exists(os.path.join(self.out, 'Docs', gone)), gone)

    def test_a_file_entry_of_a_non_web_type_refuses(self):
        self.make({'secret.py': 'x = 1'})
        b.PUBLISH[:] = ['secret.py']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('secret.py', err)

    def test_an_entry_naming_nothing_refuses(self):
        self.make({'Docs/a.html': '<p>a</p>'})
        b.PUBLISH[:] = ['Docs/', 'Gone/']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('Gone/', err)

    def test_a_link_to_a_file_the_repository_does_not_have_refuses(self):
        # UI-272: 35 of these sat in the published docs while the check only
        # printed them. An image and a page, so both attribute kinds fire.
        self.make({'Docs/a.html': '<img src="../Images/gone.jpeg"><a href="b.html#x">b</a>'})
        b.PUBLISH[:] = ['Docs/']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('do not exist in the repository', err)
        self.assertIn('Images/gone.jpeg  <- Docs/a.html', err)
        self.assertIn('Docs/b.html  <- Docs/a.html', err)
        self.assertFalse(os.path.exists(self.out), 'a refused build must not leave a site')

    def test_a_reference_into_a_private_path_is_listed_not_fatal(self):
        # The analyzer's gitignored dev fixtures live under Tools/_test_corpus/.
        self.make({'Docs/a.html': "<script>const u = '../Tools/_corpus/f.xlsx';</script>"})
        b.PUBLISH[:] = ['Docs/']
        b.TOOLS_FILES[:] = []
        code, std, err = run_build(self.out)
        self.assertEqual(code, 0, err)
        self.assertIn('private path', std)
        self.assertIn('Tools/_corpus/f.xlsx', std)

    def test_a_script_path_resolves_against_the_page_that_loads_it(self):
        # The script lives in Lib/ but fetches 'data/index.json' for a page in
        # Docs/, so the file it needs is Docs/data/index.json.
        self.make({'Docs/a.html': '<script src="../Lib/s.js"></script>',
                   'Lib/s.js': "fetch('data/index.json')",
                   'Docs/data/index.json': '{}'})
        b.PUBLISH[:] = ['Docs/a.html', 'Lib/s.js']
        b.TOOLS_FILES[:] = []
        code, _, err = run_build(self.out)
        self.assertEqual(code, 1)
        self.assertIn('Docs/data/index.json', err)
        b.PUBLISH.append('Docs/data/index.json')
        code, _, err = run_build(self.out)
        self.assertEqual(code, 0, err)


if __name__ == '__main__':
    unittest.main(verbosity=2)
