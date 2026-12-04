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

        # The two stylesheets a page is made of, both taken from what already existed:
        # JupyterLab's component CSS as nbconvert inlined it, and the toolbar styling from
        # the addon template that produced the nbconvert-era pages. A page links these, so
        # nothing about how it looks is written into the browser bundle.
        assets = [
            (Path(__file__).parent / "static" / name, manager.output_dir / "static" / name)
            for name in ("wiki.css", "jupyterlab-pygments.css", "jupyterlab.css")
        ]
        # The index page's markup is a template here, not code in the browser bundle.
        assets.append(
            (self._template_dir / "wiki_index.html.j2", manager.output_dir / "static" / "wiki-index.j2")
        )
        # And the bar a notebook page carries, so no page markup lives in the bundle.
        assets.append(
            (self._template_dir / "wiki_nav.html.j2", manager.output_dir / "static" / "wiki-nav.j2")
        )

        for asset_src, asset_dest in assets:
            name = asset_src.name

            yield self.task(
                name=f"copy:{name}",
                doc=f"copy {name} to static",
                file_dep=[asset_src],
                targets=[asset_dest],
                actions=[
                    (self.copy_one, [asset_src, asset_dest]),
                ],
            )
