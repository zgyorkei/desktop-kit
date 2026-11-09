import path from 'node:path';

// Where the app's secret files are read from (oauth-client.json, app-config.json, .env), and a dev run's own
// profile. Secrets are never packaged, so the installer is safe to copy around: a packaged app reads them from its
// data folder; a dev run reads the gitignored files in its dev folder, or its separate profile's.

export interface SecretPlace {
  /** app.isPackaged */
  packaged: boolean;
  /** app.getPath('userData'), after any dev profile is set. */
  userData: string;
  /** The dev folder holding the gitignored secret files. */
  devDir: string;
  /** A dev run with its own profile (devProfile): it reads that profile's files, as the packaged app would. */
  devProfile?: boolean;
}

/** The path of a secret file by its name. */
export function secretPath(name: string, p: SecretPlace): string {
  return p.packaged || p.devProfile ? path.join(p.userData, name) : path.join(p.devDir, name);
}

/**
 * A dev run's own profile, so it can run beside the installed app without touching its data: <PREFIX>_USER_DATA, the
 * folder used instead of the app's data folder, and <PREFIX>_PORT, the port instead of the default (1025 to 65535).
 * Both ignored when packaged.
 */
export function devProfile(o: { packaged: boolean; env: NodeJS.ProcessEnv; prefix: string; port: number }): { userData?: string; port: number } {
  if (o.packaged) return { port: o.port };
  const dir = o.env[`${o.prefix}_USER_DATA`]?.trim();
  const n = Number(o.env[`${o.prefix}_PORT`]);
  return { ...(dir ? { userData: path.resolve(dir) } : {}), port: Number.isInteger(n) && n > 1024 && n < 65536 ? n : o.port };
}
