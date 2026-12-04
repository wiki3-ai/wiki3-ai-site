(function () {
  const body = document.body;
  const status = document.getElementById('wiki-share-status');

  // ---- theme --------------------------------------------------------------
  // A page carries the content and its own stylesheet; the JupyterLab theme it links is
  // the light one unless the reader's system says otherwise.
  const applyTheme = (isDark) => {
    body.classList.toggle('jp-mod-dark', isDark);
    body.classList.toggle('jp-mod-light', !isDark);
    body.setAttribute('data-jp-theme-light', String(!isDark));
    body.setAttribute('data-jp-theme-name', isDark ? 'JupyterLab Dark' : 'JupyterLab Light');
  };
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  applyTheme(media.matches);
  if (media.addEventListener) {
    media.addEventListener('change', (event) => applyTheme(event.matches));
  } else if (media.addListener) {
    media.addListener((event) => applyTheme(event.matches));
  }

  const announce = (message) => {
    if (!status) return;
    status.textContent = message;
    window.setTimeout(() => {
      status.textContent = '';
    }, 2500);
  };

  // ---- publishing ---------------------------------------------------------
  // A page is not where a site is published from, and it cannot be: publishing means
  // rendering every notebook on the drive, and the renderers and the drive both live in
  // the editor. So this button opens the editor and asks it to publish -- the same
  // command the palette offers, so a site with no pages yet can still be published.
  const PUBLISH_APP = '/lab/index.html?wiki3=publish';

  body.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-publish]');
    if (!trigger) return;
    event.preventDefault();
    announce('Opening the editor to publish…');
    // Published pages name the drafting origin: that is where the drive being edited
    // lives. Opening the editor on a published host would publish *its* copy instead.
    const draft = trigger.getAttribute('data-publish-origin') || '';
    const target = draft ? draft.replace(/\/+$/, '') + PUBLISH_APP : PUBLISH_APP;
    // A new tab keeps the page the reader was on; a blocked popup still gets them there.
    const opened = window.open(target, '_blank');
    if (!opened) window.location.assign(target);
  });
})();
