"""
Tests for hack/docs_old_versions.py. Run with:
    python3 -m unittest discover -s hack -p 'test_docs_*.py'
"""
import tempfile
import unittest
from pathlib import Path

import docs_old_versions


def write(path, text=''):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding='utf-8')


class DeployedTreeTest(unittest.TestCase):
    """A small gh-pages tree: v1 is old, v2 is latest, master has the newest pages and theme."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for page in ('v1/intro', 'v2/intro', 'v2/splitbrain', 'master/intro', 'master/splitbrain', 'master/brand-new'):
            write(self.root / page / 'index.html', 'page')
        for version, theme in (('v1', 'old theme'), ('v2', 'old theme'), ('master', 'new theme')):
            write(self.root / version / 'stylesheets' / 'extra.css', theme)
        (self.root / 'latest').symlink_to('v2')
        self.blog = self.root / 'v1' / 'blog' / 'index.html'
        self.post = self.root / 'v1' / 'blog' / '2026' / 'post' / 'index.html'

    def run_on_blog(self, html, page=None):
        page = page or self.blog
        write(page, html)
        docs_old_versions.update(self.root)
        return page.read_text(encoding='utf-8')

    def test_page_the_version_lacks_goes_to_latest(self):
        self.assertEqual(self.run_on_blog('<a class="md-nav__link" href="../splitbrain/">'),
                         '<a class="md-nav__link" href="../../latest/splitbrain/">')

    def test_page_latest_lacks_too_goes_to_master(self):
        self.assertEqual(self.run_on_blog('<a href="../brand-new/">'), '<a href="../../master/brand-new/">')

    def test_depth_and_fragment_are_kept_in_posts(self):
        self.assertEqual(self.run_on_blog('<a href="../../../splitbrain/#dns">', self.post),
                         '<a href="../../../../latest/splitbrain/#dns">')

    def test_links_that_work_stay_as_they_are(self):
        write(self.post, 'post')
        html = ('<a href="../intro/"> <a href="2026/post/"> <a href="./"> <a href=".."> <a href="#top"> '
                '<a href="/splitbrain/"> <a href="https://k8gb.io/v1/splitbrain/"> <a href="mailto:a@example.com">')
        self.assertEqual(self.run_on_blog(html), html)

    def test_page_no_version_has_stays_as_it_is(self):
        self.assertEqual(self.run_on_blog('<a href="../nowhere/">'), '<a href="../nowhere/">')

    def test_only_blog_pages_change(self):
        own_page = self.root / 'v1' / 'intro' / 'index.html'
        write(own_page, '<a href="../splitbrain/">')
        self.run_on_blog('')
        self.assertEqual(own_page.read_text(encoding='utf-8'), '<a href="../splitbrain/">')

    def test_running_twice_changes_nothing_more(self):
        once = self.run_on_blog('<a href="../splitbrain/">')
        docs_old_versions.update(self.root)
        self.assertEqual(self.blog.read_text(encoding='utf-8'), once)

    def test_archive_year_without_a_page_opens_the_blog(self):
        write(self.root / 'v1' / 'blog' / 'archive' / '2025' / '12' / 'index.html', 'December 2025')
        docs_old_versions.update(self.root)
        year = self.root / 'v1' / 'blog' / 'archive' / '2025' / 'index.html'
        self.assertIn('http-equiv="refresh" content="0; url=../../"', year.read_text(encoding='utf-8'))

    def test_archive_year_with_a_page_keeps_it(self):
        year = self.root / 'v1' / 'blog' / 'archive' / '2025' / 'index.html'
        write(year, 'all of 2025')
        docs_old_versions.update(self.root)
        self.assertEqual(year.read_text(encoding='utf-8'), 'all of 2025')

    def test_every_version_gets_masters_theme(self):
        docs_old_versions.update(self.root)
        for version in ('v1', 'v2', 'master'):
            self.assertEqual((self.root / version / 'stylesheets' / 'extra.css').read_text(encoding='utf-8'), 'new theme')

    def test_version_without_the_stylesheet_gets_none(self):
        write(self.root / 'v0' / 'intro' / 'index.html', 'page')
        docs_old_versions.update(self.root)
        self.assertFalse((self.root / 'v0' / 'stylesheets').exists())

    def test_missing_master_theme_is_an_error(self):
        (self.root / 'master' / 'stylesheets' / 'extra.css').unlink()
        with self.assertRaisesRegex(docs_old_versions.OldVersionsError, 'master/stylesheets/extra.css'):
            docs_old_versions.update(self.root)


if __name__ == '__main__':
    unittest.main()
