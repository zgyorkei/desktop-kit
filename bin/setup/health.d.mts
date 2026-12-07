// Types for health.mjs.
export interface Health {
  ok?: boolean; service: string; version?: string; machine?: { id?: string; name?: string }; startedAt?: string;
  lease?: { mode?: string; preferred?: boolean; apps?: Record<string, { holds?: boolean; holder?: { name?: string }; expiresAt?: string; role?: string }> };
  services?: { name: string; app?: string; kind?: string; state: string; since?: string; error?: string; note?: string }[];
}
export type HealthReader = (home: string) => Promise<Health | null>;
export const DEFAULT_PORT: number;
export function servicePort(home: string): number;
export function readHealth(home: string, timeoutMs?: number): Promise<Health | null>;
export function settled(health: Health | null): { ok: boolean; done: boolean; failed: string[] };
export function waitHealthy(o: { home: string; health?: HealthReader; timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number }): Promise<{ ok: boolean; health: Health | null; failed: string[]; reason: string }>;
export function describeHealth(h: Health | null): string[];
