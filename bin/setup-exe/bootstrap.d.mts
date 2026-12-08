// Types for bootstrap.mjs (the exe's code; its tests use the tar reader and the tag parsing).
export interface TarEntry { name: string; type: 'file' | 'dir' | 'symlink' | 'link' | 'other'; mode: number; data: Buffer }
export const KIT_REPO: string;
export const DEFAULT_FOLDER: string;
export const USAGE: string;
export function ARCHIVE(tag: string): string;
export function readTar(buffer: Buffer): TarEntry[];
export function safeRelative(name: string): string | null;
export function stripTop(entries: TarEntry[]): TarEntry[];
export function extractTo(entries: TarEntry[], folder: string): { files: number; skipped: number };
export function tagsFromLsRemote(output: string): string[];
export function download(url: string, o?: { get?: unknown; maxBytes?: number; redirects?: number }): Promise<Buffer>;
export function ownVersion(): Promise<string | undefined>;
export function handOverEnv(env: Record<string, string | undefined>, git: string | undefined): Record<string, string | undefined>;
export function main(argv: string[], io?: {
  out?: (l: string) => void; err?: (l: string) => void;
  run?: (program: string, args: string[], options?: { cwd?: string; inherit?: boolean }) => Promise<{ code: number; stdout: string; stderr: string }>;
  handOver?: (program: string, args: string[], cwd: string, env?: Record<string, string | undefined>) => Promise<number>;
  download?: (url: string) => Promise<Buffer>;
  exists?: (p: string) => boolean; execPath?: string; isSea?: boolean; env?: Record<string, string | undefined>;
}): Promise<number>;
