import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { feedVersion } from '../update/versions';

/** The app's update feed: its site's folder (desktop-kit/update/server answers there) and its channel. */
export interface UpdateFeedOptions {
  url: string;
  channel?: string;
}

/**
 * electron-builder's publish entry for the feed. With it, a build writes <channel>.yml and the installer's blockmap
 * beside the installer and app-update.yml into the app; `publish: 'never'` keeps electron-builder from uploading.
 */
export function feedPublishConfig(f: UpdateFeedOptions) {
  return [{ provider: 'generic' as const, url: f.url.replace(/\/+$/, ''), ...(f.channel ? { channel: f.channel } : {}), useMultipleRangeRequest: false }];
}

/**
 * electron-builder 26 only: 27 removes ELECTRON_BUILDER_7ZIP_PATH (setting it fails the build), and the installed
 * 7-Zip 26.03+ reaches electron-builder only through it.
 */
export function assertElectronBuilder26(version: string): void {
  const major = Number(/^(\d+)\./.exec(version)?.[1]);
  if (major !== 26) {
    throw new Error(
      `electron-builder ${version}: desktop-kit builds with electron-builder 26 only. Version 27 removes ELECTRON_BUILDER_7ZIP_PATH, the only way to give it the installed 7-Zip 26.03+; pin "electron-builder": "^26" in the app.`
    );
  }
}

export interface FeedFile {
  name: string;
  size: number;
  /** base64, as the feed file states it */
  sha512: string;
}

const FEED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/**
 * The installer's name with its version in it ("SmakMal-Setup.exe" for 0.2.0: "SmakMal-Setup-0.2.0.exe"): electron-
 * updater finds the previous version's blockmap by putting the old version where the new one is in the name, so a
 * name without its version would compare the new installer with itself.
 */
export function versionedName(name: string, version: string): string {
  const clean = name.replace(/\s+/g, '-');
  if (clean.includes(version)) return clean;
  const ext = /\.(exe|dmg|zip)$/i.exec(clean)?.[0] ?? '';
  const base = ext ? clean.slice(0, -ext.length) : clean;
  const out = `${base}-${version}${ext}`;
  if (!FEED_NAME.test(out)) throw new Error(`"${name}" cannot be a feed file name (letters, digits, dot, dash and underscore only)`);
  return out;
}

const sha512Of = (file: string): string => crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');

export interface CollectFeedOptions {
  /** The build folder buildInstaller made (it holds <channel>.yml, the installer and its blockmap). */
  buildDir: string;
  /** Where the feed's files go, for the user to upload to the app's private storage. */
  outDir: string;
  channel?: string;
}

/**
 * The feed's files from one build, into `outDir`: <channel>.yml, the installer and its blockmap, renamed with the
 * version (versionedName) and the yml rewritten to match; each file checked against the yml's sha512 and size. It
 * uploads nothing: the upload to private storage is the user's step (keep the earlier versions' blockmaps there).
 */
export function collectFeed(o: CollectFeedOptions): { version: string; yml: string; files: FeedFile[] } {
  const channel = o.channel ?? 'latest';
  const buildDir = path.resolve(o.buildDir);
  const outDir = path.resolve(o.outDir);
  if (outDir.toLowerCase() === buildDir.toLowerCase()) throw new Error('collectFeed: outDir must not be the build folder');
  const ymlPath = path.join(buildDir, `${channel}.yml`);
  if (!fs.existsSync(ymlPath)) throw new Error(`collectFeed: no ${channel}.yml in ${buildDir}; was the installer built with InstallerOptions.update?`);
  const lines = fs.readFileSync(ymlPath, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const version = feedVersion(lines.join('\n'));
  if (!version) throw new Error(`collectFeed: ${channel}.yml names no version`);

  // the files list: "  - url: X" then "    sha512: ..." and "    size: ..."
  const entries: { url: string; sha512?: string; size?: number }[] = [];
  const unquote = (v: string) => v.trim().replace(/^(['"])(.*)\1$/, '$2');
  for (const line of lines) {
    const start = /^\s*-\s*url:\s*(.+)$/.exec(line);
    if (start) {
      entries.push({ url: unquote(start[1]) });
      continue;
    }
    const field = /^\s{2,}(sha512|size):\s*(.+)$/.exec(line);
    const last = entries[entries.length - 1];
    if (field && last) {
      if (field[1] === 'sha512') last.sha512 = unquote(field[2]);
      else last.size = Number(unquote(field[2]));
    }
  }
  if (!entries.length) throw new Error(`collectFeed: ${channel}.yml lists no files`);

  fs.mkdirSync(outDir, { recursive: true });
  const renamed = new Map<string, string>();
  const files: FeedFile[] = [];
  for (const e of entries) {
    const src = path.join(buildDir, e.url);
    if (path.dirname(src) !== buildDir || !fs.existsSync(src)) throw new Error(`collectFeed: ${e.url}, named in ${channel}.yml, is not in ${buildDir}`);
    const size = fs.statSync(src).size;
    const sha512 = sha512Of(src);
    if (e.sha512 !== sha512 || (e.size !== undefined && e.size !== size)) throw new Error(`collectFeed: ${e.url} does not match ${channel}.yml (sha512 or size): rebuild`);
    const name = versionedName(e.url, version);
    renamed.set(e.url, name);
    fs.copyFileSync(src, path.join(outDir, name));
    files.push({ name, size, sha512 });
    if (fs.existsSync(`${src}.blockmap`)) {
      fs.copyFileSync(`${src}.blockmap`, path.join(outDir, `${name}.blockmap`));
      const b = path.join(outDir, `${name}.blockmap`);
      files.push({ name: `${name}.blockmap`, size: fs.statSync(b).size, sha512: sha512Of(b) });
    }
  }

  const yml = lines
    .map((line) => {
      const m = /^(\s*-?\s*(?:url|path):\s*)(.+)$/.exec(line);
      const to = m ? renamed.get(unquote(m[2])) : undefined;
      return m && to ? `${m[1]}${to}` : line;
    })
    .join('\n');
  fs.writeFileSync(path.join(outDir, `${channel}.yml`), yml);
  files.unshift({ name: `${channel}.yml`, size: Buffer.byteLength(yml), sha512: crypto.createHash('sha512').update(yml).digest('base64') });
  return { version, yml, files };
}
