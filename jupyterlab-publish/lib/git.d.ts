/**
 * A real git repository for the files in this notebook drive, in the browser.
 *
 * isomorphic-git does the object format, trees and commits. Its filesystem is a small
 * in-memory POSIX adapter: the working tree is materialised from the JupyterLite
 * contents API one file at a time, while the repository itself lives in OPFS so a
 * commit survives a reload and is invisible to the file browser.
 *
 * Nothing here is GitHub. The point is a local history of the files you edit -- commit,
 * see what changed, get a file back -- and the objects travel as blobs when the site is
 * published.
 */
export declare const DEFAULT_AUTHOR: {
    name: string;
    email: string;
};
export interface CommitInfo {
    oid: string;
    short: string;
    message: string;
    at: string;
    /** True when this commit is the one that changed the file asked about. */
    touched?: boolean;
}
export interface CommitResult extends CommitInfo {
    changed: string[];
    /** Files that were already identical, so the commit was a no-op for them. */
    unchanged: number;
}
declare class MemoryFS {
    files: Map<string, Uint8Array<ArrayBufferLike>>;
    dirs: Set<string>;
    normalise(path: string): string;
    parentOf(path: string): string;
    ensureDir(path: string): void;
    entry(path: string): {
        mtimeMs: number;
        ctimeMs: number;
        uid: number;
        gid: number;
        dev: number;
        type: string;
        mode: number;
        size: number;
        ino: number;
        isDirectory: () => boolean;
        isFile: () => boolean;
        isSymbolicLink: () => boolean;
    };
    readFile(path: string, options?: any): Promise<any>;
    writeFile(path: string, data: any): Promise<void>;
    unlink(path: string): Promise<void>;
    readdir(path: string): Promise<string[]>;
    mkdir(path: string): Promise<void>;
    rmdir(path: string): Promise<void>;
    stat(path: string): Promise<{
        mtimeMs: number;
        ctimeMs: number;
        uid: number;
        gid: number;
        dev: number;
        type: string;
        mode: number;
        size: number;
        ino: number;
        isDirectory: () => boolean;
        isFile: () => boolean;
        isSymbolicLink: () => boolean;
    }>;
    lstat(path: string): Promise<{
        mtimeMs: number;
        ctimeMs: number;
        uid: number;
        gid: number;
        dev: number;
        type: string;
        mode: number;
        size: number;
        ino: number;
        isDirectory: () => boolean;
        isFile: () => boolean;
        isSymbolicLink: () => boolean;
    }>;
    readlink(path: string): Promise<void>;
    symlink(_target: string, path: string): Promise<void>;
    chmod(): Promise<void>;
    rename(from: string, to: string): Promise<void>;
}
interface Repo {
    git: any;
    fs: MemoryFS;
    restored: number;
}
export declare function getRepo(): Promise<Repo>;
/** The bytes of one file, as the contents API would hand them over. */
export interface WorkingFile {
    path: string;
    text: string;
}
/**
 * Commit one file. Everything else in the repository stays as it was, so a commit is
 * "this notebook, right now" and the history of a file is the history of that file.
 */
export declare function commitFile(file: WorkingFile, { message, author }?: {
    message?: string;
    author?: typeof DEFAULT_AUTHOR;
}): Promise<CommitResult>;
/** Commits, newest first, with the ones that touched `path` marked. */
export declare function history(path?: string, depth?: number): Promise<CommitInfo[]>;
/**
 * The committed text of one file, so it can be put back into the drive.
 * Returns null when the file is not in the repository at all.
 */
export declare function committedText(path: string): Promise<string | null>;
/** How many objects the repository holds, for the "is anything committed" case. */
export declare function repoStats(): Promise<{
    commits: number;
    objects: number;
    restored: number;
}>;
export {};
//# sourceMappingURL=git.d.ts.map