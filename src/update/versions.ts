/** A version's parts: major.minor.patch and an optional pre-release (1.2.0-beta.1). */
function parse(v: string): { nums: number[]; pre: string | null } | null {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(v.trim());
  if (!m) return null;
  return { nums: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)], pre: m[4] ?? null };
}

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b`; a pre-release is older than its release. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) throw new Error(`desktop-kit/update: not a version: ${!pa ? a : b}`);
  for (let i = 0; i < 3; i++) if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1;
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/** The `version:` of an electron-builder feed file (latest.yml, latest-mac.yml); null when it has none. */
export function feedVersion(yml: string): string | null {
  const m = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(yml.replace(/\r\n/g, '\n'));
  return m ? m[1] : null;
}
