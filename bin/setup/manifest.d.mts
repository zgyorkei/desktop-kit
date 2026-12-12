// Types for manifest.mjs.
import type { Role, Runner } from './core.mjs';

export interface CatalogEntry { id: string; name: string; repo: string; folder: string; summary?: string }
export interface Catalog { schema: 1; apps: CatalogEntry[] }
export interface Ask { id: string; label: string; kind: 'text' | 'https' | 'database' | 'path'; from?: string; default?: string; optional: boolean }
export interface ServiceEntry { module: string; roles?: Role[]; build?: string[][]; leased?: true }
export interface VariableEntry { name: string; kind: 'plain' | 'keyfile' | 'secret'; value?: string; optional: boolean; note?: string }
export interface Manifest {
  schema: 1; app: string; name: string; repo: string; ask: Ask[]; install: string[][]; services: ServiceEntry[]; origins: string[];
  variables: VariableEntry[]; lease?: { app: string; project?: string; database?: string };
}

export const MANIFEST_FILE: string;
export const STEP_PROGRAMS: string[];
export function sameRepo(a: string, b: string): boolean;
export function validateCatalog(raw: unknown): Catalog;
export function loadCatalog(kitDir: string): Catalog;
export function placeholders(text: string): string[];
export function fillTemplate(text: string, answers: Record<string, string | undefined> | undefined): string;
export function validateManifest(raw: unknown, entry?: CatalogEntry): Manifest;
export function readManifest(folder: string, entry?: CatalogEntry): Manifest | null;
export function manifestFromGit(folder: string, entry: CatalogEntry | undefined, run: Runner): Promise<Manifest | null>;
export function servicesFor(manifest: Manifest, role: Role): ServiceEntry[];
