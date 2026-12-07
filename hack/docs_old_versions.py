"""
Keep the older docs versions on gh-pages in step with master.

    python3 hack/docs_old_versions.py GHPAGES_DIR

hack/docs-sync-blog.sh runs this after it has copied master's blog into every
version. For each deployed version it:

- replaces stylesheets/extra.css with master's. Every version already links
  that file, so this one copy gives them all the same look.
- fixes the blog's links to pages the version doesn't have. The blog is built
  with master's navigation, so in v0.17.0 it links to pages that were only
  added in later releases. Those links now go to the latest release, or to
  master if the page isn't released yet.
- adds a page for each year in the blog archive that opens the blog. The menus
  in v0.17.0 to v1.0.1 link to the archive by year, and it's by month now.

The versions' own docs pages are never edited.
"""
import argparse
import re
import shutil
import sys
from pathlib import Path
from posixpath import join, normpath, relpath

THEME = Path('stylesheets') / 'extra.css'
# Where to look for a page that a version doesn't have, in this order.
FALLBACKS = ('latest', 'master')
# A relative link to a page, like ../splitbrain/#dns. Absolute URLs, root-relative
# paths and bare fragments don't match.
PAGE_LINK = re.compile(r'href="(?![a-zA-Z][a-zA-Z0-9+.-]*:|/|#)([^"#?]+/)([#?][^"]*)?"')
# archive/<year>/index.html, so ../../ is the blog.
YEAR_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>K8GB Blog</title>
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=../../">
</head>
<body><a href="../../">K8GB Blog</a></body>
</html>
"""


class OldVersionsError(Exception):
    """An expected failure with a message meant for the person running the sync."""


def has_page(root, page):
    return (root / page / 'index.html').is_file()


def fix_links(html, root, version, page_dir):
    """Point links to pages `version` doesn't have at a version that does."""
    def fix(match):
        target = normpath(join(page_dir, match[1]))
        if has_page(root, target) or not target.startswith(f'{version}/'):
            return match[0]
        page = target.removeprefix(f'{version}/')
        for fallback in FALLBACKS:
            if has_page(root, f'{fallback}/{page}'):
                return f'href="{relpath(f"{fallback}/{page}", page_dir)}/{match[2] or ""}"'
        return match[0]
    return PAGE_LINK.sub(fix, html)


def add_year_pages(blog):
    for year in (blog / 'archive').glob('[0-9]*/'):
        page = year / 'index.html'
        if not page.exists():
            page.write_text(YEAR_PAGE, encoding='utf-8')


def update(root):
    """Update every version under `root`. Returns how many versions there are."""
    root = Path(root)
    theme = root / 'master' / THEME
    if not theme.is_file():
        raise OldVersionsError(f'no theme to copy, {theme} does not exist')

    versions = sorted(path for path in root.glob('v*') if path.is_dir() and not path.is_symlink())
    for version in versions:
        if (version / THEME).is_file():
            shutil.copyfile(theme, version / THEME)
        add_year_pages(version / 'blog')
        for page in (version / 'blog').rglob('*.html'):
            html = page.read_text(encoding='utf-8')
            fixed = fix_links(html, root, version.name, page.parent.relative_to(root).as_posix())
            if fixed != html:
                page.write_text(fixed, encoding='utf-8')
    return len(versions)


def main():
    parser = argparse.ArgumentParser(description='Give the older docs versions the theme and working blog links.')
    parser.add_argument('ghpages_dir', type=Path)
    args = parser.parse_args()
    try:
        count = update(args.ghpages_dir)
    except OldVersionsError as error:
        sys.exit(f'ERROR: {error}')
    print(f'Updated the theme and blog links in {count} version(s)')


if __name__ == '__main__':
    main()
