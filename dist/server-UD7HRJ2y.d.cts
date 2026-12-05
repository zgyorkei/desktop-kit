import http from 'node:http';

/** A connect-style handler (an express app is one): it answers, or calls next(). */
type ApiHandler = (req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void;
interface LocalServerOptions {
    port: number;
    /** The built web app (its index.html and assets). */
    webDir: string;
    /** Mounted on /api: requests under it go there, and one it does not answer is a JSON 404, never the page. */
    api?: ApiHandler;
}
/** The file under webDir a request path names, or undefined when it is outside it or not a file. */
declare function staticFile(webDir: string, urlPath: string): string | undefined;
/** The request handler, on its own for tests: static files, the API on /api, and the page for the app's routes. */
declare function localHandler(o: Pick<LocalServerOptions, 'webDir' | 'api'>): http.RequestListener;
/** Starts the server on 127.0.0.1 and resolves with it once it listens. */
declare function startLocalServer(o: LocalServerOptions): Promise<http.Server>;

export { staticFile as a, localHandler as l, startLocalServer as s };
export type { ApiHandler as A, LocalServerOptions as L };
