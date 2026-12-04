"""Refresh an existing build without running `jupyter lite build`.

There is very little left to do: the build copies one script and nothing else. What this
also does is clear the pages an earlier version of the build wrote, because a stale page
is worse than a missing one -- it looks published, and the site would serve it from the
assets for any path the published tree does not name.

    python -m jupyterlite_wiki_addon.regenerate docs
"""

from pathlib import Path
import sys

from jupyterlite_core.manager import LiteManager

from .addon import WikiPageAddon


def _run(task):
    """Execute a task's actions. The doit cache is not consulted: this is a forced run."""
    for action in task["actions"]:
        func, args, *rest = action
        kwargs = rest[0] if rest else {}
        func(*args, **kwargs)


def main(argv=None):
    argv = sys.argv if argv is None else argv
    output_dir = Path(argv[1] if len(argv) > 1 else "docs").resolve()

    manager = LiteManager(output_dir=str(output_dir))
    addon = WikiPageAddon(manager)

    for task in addon.build(manager):
        _run(task)

    # What the old build left behind: rendered pages and the file list that named them.
    # Pages are now blobs named by one pointer, so these are not just unnecessary -- they
    # are a second copy of the site that would drift.
    removed = 0
    wiki = output_dir / "wiki"
    if wiki.is_dir():
        for page in wiki.rglob("*.html"):
            page.unlink()
            removed += 1
        for directory in sorted((p for p in wiki.rglob("*") if p.is_dir()), reverse=True):
            if not any(directory.iterdir()):
                directory.rmdir()

    listing = output_dir / "site-files.json"
    if listing.exists():
        listing.unlink()
        removed += 1

    print(f"[regenerate] done: {output_dir} ({removed} stale file(s) removed)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
