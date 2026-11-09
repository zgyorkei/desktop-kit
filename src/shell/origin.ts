// The app's own page, and the checks every IPC channel and every navigation make against it. Compared as parsed
// origins, never as a string prefix: "http://localhost:4732" is a prefix of "http://localhost:47321", and
// "http://localhost:47321.evil.example" starts with "http://localhost:47321".

/** The origin the web app is served from: http://localhost:<port> (the origin keys its Firebase session and storage). */
export const appOrigin = (port: number): string => `http://localhost:${port}`;

/** Whether a URL is on that origin. */
export function sameOrigin(url: string | undefined | null, origin: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

/** Whether a URL is an http(s) address the user's browser may open. */
export const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** An IPC event, as far as the check needs it (Electron's IpcMainInvokeEvent and IpcMainEvent). */
export interface SenderEvent { senderFrame?: { url: string } | null }

/** Throws unless the event comes from the app's own page. */
export function assertFromApp(event: SenderEvent, origin: string): void {
  if (!sameOrigin(event.senderFrame?.url, origin)) throw new Error('Unexpected sender');
}
