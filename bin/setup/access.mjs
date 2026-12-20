// A git command that fails for lack of access, told apart from one that fails for any other reason. On the mini PC there
// is no GitHub login (and none is ever put there by this program), so for a private repository a clone, a fetch and a pull
// fail: that is a state to report (the app is skipped, the others go on), not a broken run. Node built-ins only.

/**
 * The variables a git call that must never ask anything gets (RunOptions.extraEnv): no terminal prompt, no Git Credential
 * Manager window (a scheduled task and an ssh session have nobody to answer; without these the call could wait for ever).
 * Only these two: the rest of the environment is the program's own, never copied into a call.
 */
export const NO_PROMPT = Object.freeze({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });

const ACCESS = [
  /could not read (Username|Password)/i,
  /terminal prompts disabled/i,
  /Authentication failed/i,
  /Invalid username or password/i,
  /could not authenticate/i,
  /Repository not found/i,
  /repository '[^']*' not found/i,
  // ssh's refusals only: "Permission denied (publickey)" (a list of methods follows) and "Permission denied, please try
  // again". Never the bare words: git prints them for a local error too ("unable to unlink old 'x': Permission denied",
  // an index.lock, FETCH_HEAD), and a pull that failed locally may have left the tree half updated: that is a failure.
  /Permission denied \([a-z][a-z,-]*\)/i,
  /Permission denied, please try again/i,
  /Permission to \S+ denied/i,
  /Access denied/i,
  /\(publickey\)/i,
  /requested URL returned error: (401|403|404)/i,
  /HTTP Basic: access denied/i,
  /make sure you have the correct access rights/i,
];

/**
 * Whether the output of a failed git command (stderr, stdout) says the repository cannot be read from this machine for
 * lack of access: no login, no permission, or a private repository that GitHub answers as "not found". A network error
 * (no route, DNS, timeout) is not one: it says nothing about access.
 */
export function isAccessFailure(text) {
  const t = String(text ?? '');
  return ACCESS.some((re) => re.test(t));
}

/** The first non-empty line of a git error, for one line of a report (credentials in a URL are never shown). */
export function firstLine(text) {
  const l = String(text ?? '').split(/\r?\n/).map((x) => x.trim()).find(Boolean) ?? '';
  return l.replace(/(https?:\/\/)[^/\s@]+@/gi, '$1');
}
