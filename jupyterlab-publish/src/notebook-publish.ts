/**
 * Export the open notebook as a page, and publish it from this page.
 *
 * Rendering goes through the panel's own rendermime, which is why the exported page
 * looks like the notebook instead of a second-rate re-implementation of it.
 *
 * Nothing in the notebook UI calls this. Rendering and publishing belong to the site --
 * a collection of pages is published, not a notebook someone happens to have open -- so
 * the caller is the site's publish path, not a toolbar button.
 */

import { cellsToHtml, wrapHtml, NOTEBOOK_CSS, CellSource } from './notebook-html';
import { publishFiles, BundleFile, Wiki3Options, Wiki3Result } from './wiki3-publish';

/**
 * The little that `renderModel` reads from a MIME model. Constructing this instead of
 * importing MimeModel keeps rendermime out of the federated bundle: the host already
 * has it, and pulling a second copy in would bloat the extension for no gain.
 */
const mimeModel = (mimeType: string, value: unknown, trusted: boolean) => ({
  data: { [mimeType]: value },
  metadata: {},
  trusted,
});

/** Build the site files for a notebook panel. No network, no side effects. */
export async function exportNotebook(panel: any): Promise<{ files: BundleFile[]; title: string; path: string }> {
  const rendermime = panel.content.rendermime;
  if (!rendermime) throw new Error('This notebook has no MIME renderer, so it cannot be exported.');

  const render = async (mimeType: string, data: Record<string, unknown>, trusted: boolean): Promise<string | null> => {
    const renderer = rendermime.createRenderer(mimeType);
    try {
      await renderer.renderModel(mimeModel(mimeType, data[mimeType], trusted) as any);
      const html = renderer.node.innerHTML.trim();
      return html || null;
    } finally {
      renderer.dispose();
    }
  };

  const cells: CellSource[] = (panel.content.widgets || []).map((widget: any) => widget.model.toJSON());
  const body = await cellsToHtml(cells, render);

  const path: string = panel.context?.path || 'notebook.ipynb';
  const title = path.replace(/\.ipynb$/i, '').split('/').pop() || 'Notebook';

  const files: BundleFile[] = [
    { path: '/index.html', text: wrapHtml({ title, body, source: path }) },
    { path: '/notebook.css', text: NOTEBOOK_CSS, type: 'text/css' },
    // The source travels with the page, so the published site is not a dead end.
    { path: `/${title}.ipynb`, text: JSON.stringify(panel.model?.toJSON?.() ?? {}, null, 2), type: 'application/json' },
  ];

  return { files, title, path };
}

export async function publishNotebook(panel: any, options: Wiki3Options = {}): Promise<Wiki3Result & { title: string }> {
  options.onStatus?.('Rendering the notebook…');
  const { files, title } = await exportNotebook(panel);
  const result = await publishFiles(files, { ...options, workerName: options.workerName || title });
  return { ...result, title };
}
