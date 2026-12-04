/**
 * What the site looks like inside JupyterLab.
 *
 * The rule for this file: it draws nothing of its own. JupyterLab already has a place for
 * "what is the state of this thing" (the status bar), for "something happened" (the
 * notification centre), for "answer me" (a dialog) and for "show me a page" (a dialog with
 * a body). Using those is what makes publishing feel like part of the app rather than a
 * web page that has landed on top of it.
 *
 * The services come in as arguments because a federated extension must take them from the
 * shared scope rather than bundle a second copy of apputils: two copies would mean two
 * token identities, and a dialog opened against the wrong one simply never appears.
 */
export type SitePhase = 'ready' | 'pending' | 'working' | 'failed' | 'signed-out';
export interface SiteState {
    phase: SitePhase;
    /** The one line in the status bar. */
    label: string;
    /** The tooltip: what was published, when, and anything that went wrong. */
    detail: string;
}
export interface NoticeAction {
    label: string;
    run: () => void;
}
export interface PreviewPage {
    path: string;
    html: string;
}
export interface SiteUi {
    /** Update the status bar. Partial updates keep whatever was there. */
    set(patch: Partial<SiteState>): void;
    /** Say something in the notification centre. Never blocks. */
    notify(level: 'info' | 'success' | 'warning' | 'error', message: string, actions?: NoticeAction[]): void;
    /** A question that needs an answer. Resolves false when dismissed. */
    ask(options: {
        title: string;
        body: string;
        accept: string;
        reject?: string;
    }): Promise<boolean>;
    /**
     * Something to read, with an optional link, and optional follow-up buttons. `say`
     * resolves after the dialog closes; a clicked action runs once it has.
     */
    say(options: {
        title: string;
        body: string;
        link?: {
            href: string;
            text: string;
        };
        actions?: NoticeAction[];
    }): Promise<void>;
    /** One line of text from the person. Resolves null when they cancel. */
    askText(options: {
        title: string;
        body: string;
        placeholder?: string;
        accept?: string;
    }): Promise<string | null>;
    /** Look at rendered pages without publishing anything. */
    preview(options: {
        title: string;
        pages: PreviewPage[];
    }): void;
}
interface Services {
    app: any;
    apputils: any;
    Widget: any;
    /** The status bar service, injected as a token rather than found on the app object. */
    statusBar?: any;
    /** What a click on the status bar item does. */
    onClick: () => void;
}
export declare function createSiteUi(services: Services): SiteUi;
export {};
//# sourceMappingURL=site-ui.d.ts.map