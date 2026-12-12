// Types for seven-zip.mjs.
export const SEVEN_ZIP: string;
export const MIN_7ZIP: [number, number];
export function parse7zipVersion(output: string): [number, number] | null;
export function atLeast(v: readonly [number, number], min?: readonly [number, number]): boolean;
export function locate7zip(o?: { candidate?: string; exists?: (p: string) => boolean; run?: (file: string, args: string[]) => string }): { ok: true; exe: string; version: string } | { ok: false; problem: string };
