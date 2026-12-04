"""Ship the app and its notebooks. Render nothing.

Pages used to be made here with nbconvert. That cannot work for what this site actually
is: a site created in a browser has no build, so its pages cannot come from one. The
build's job is to ship an editor and the notebooks it opens; every page is rendered from
that drive -- through the same renderers the editor uses -- at the moment it is published.
See `jupyterlab-publish/src/site-render.ts`.
"""

from pathlib import Path

from jupyterlite_core.addons.base import BaseAddon


class WikiPageAddon(BaseAddon):
    """Copy the app's own scripts into the build."""

    __all__ = ["build"]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._template_dir = Path(__file__).parent / "templates"

    def build(self, manager):
        src = self._template_dir / "wiki_behavior.js"
        dest = manager.output_dir / "static" / "wiki_behavior.js"

        yield self.task(
            name="copy:wiki_behavior.js",
            doc="copy the site behaviour script to static",
            file_dep=[src],
            targets=[dest],
            actions=[
                (self.copy_one, [src, dest]),
            ],
        )
