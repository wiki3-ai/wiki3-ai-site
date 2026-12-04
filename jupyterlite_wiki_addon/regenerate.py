"""Regenerate the wiki pages in place, without rebuilding the JupyterLite app.

`jupyter lite build` re-copies the whole app shell: minutes of work, and a diff full of
new build hashes, when all that changed was a page template. This runs the same tasks the
addon's own hooks register -- static assets, page conversion, index pages, and the publish
file list -- against an existing build.

    python -m jupyterlite_wiki_addon.regenerate docs

It is a convenience for working on the templates; CI still runs a full build.
"""

from pathlib import Path
import sys

from jupyterlite_core.manager import LiteManager

from .addon import WikiPageAddon


def _run(task):
    """Execute a task's actions. The doit cache is not consulted, so every task runs --
    which is the point: this is a forced regeneration, not an incremental build."""
    for action in task["actions"]:
        func, args, *rest = action
        kwargs = rest[0] if rest else {}
        func(*args, **kwargs)


def main(argv=None):
    argv = sys.argv if argv is None else argv
    output_dir = Path(argv[1] if len(argv) > 1 else "docs").resolve()

    manager = LiteManager(output_dir=str(output_dir))
    addon = WikiPageAddon(manager)

    # `build` copies the static assets; `post_build` regenerates the pages and the list of
    # files a publish ships.
    for task in addon.build(manager):
        _run(task)
    for task in addon.post_build(manager):
        _run(task)

    print(f"[regenerate] done: {output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
