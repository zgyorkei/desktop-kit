// access: a git call that fails for lack of access (no login on the mini PC, a private repository) told apart from one
// that fails for the network or anything else, the two variables that keep git from asking, and one line of git's error
// with no credential in it.
import { describe, expect, it } from 'vitest';
import { NO_PROMPT, firstLine, isAccessFailure } from '../bin/setup/access.mjs';

describe('isAccessFailure: what git says when it has no right to read a repository', () => {
  const access = [
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "fatal: could not read Password for 'https://github.com': terminal prompts disabled",
    'remote: Repository not found.\nfatal: repository \'https://github.com/zgyorkei/budget-tracker/\' not found',
    "fatal: repository 'https://github.com/zgyorkei/smakmal/' not found",
    'fatal: Authentication failed for \'https://github.com/zgyorkei/smakmal/\'',
    'remote: Invalid username or password.\nfatal: Authentication failed',
    'git@github.com: Permission denied (publickey).\r\nfatal: Could not read from remote repository.',
    'remote: Permission to zgyorkei/smakmal.git denied to someone.',
    "fatal: unable to access 'https://github.com/x/y/': The requested URL returned error: 403",
    "fatal: unable to access 'https://github.com/x/y/': The requested URL returned error: 404",
    'remote: HTTP Basic: Access denied',
    'Please make sure you have the correct access rights\nand the repository exists.',
    'fatal: could not authenticate to the server',
    'git@github.com: Permission denied (publickey,gssapi-keyex,gssapi-with-mic).\nfatal: Could not read from remote repository.',
    'git@host: Permission denied, please try again.',
  ];
  it.each(access)('is a lack of access: %s', (text) => {
    expect(isAccessFailure(text)).toBe(true);
  });

  const other = [
    "fatal: unable to access 'https://github.com/x/y/': Could not resolve host: github.com",
    "fatal: unable to access 'https://github.com/x/y/': Failed to connect to github.com port 443 after 21000 ms: Timed out",
    'ssh: connect to host github.com port 22: Connection timed out',
    'fatal: Not possible to fast-forward, aborting.',
    'error: Your local changes to the following files would be overwritten by merge:',
    "fatal: unable to access 'https://github.com/x/y/': The requested URL returned error: 500",
    'fatal: not a git repository (or any of the parent directories): .git',
    // a local error that says Permission denied (a file held open on Windows, a read-only folder): no sign of lack of access
    "error: unable to unlink old 'src/app.js': Permission denied",
    "fatal: Unable to create 'C:/repo/.git/index.lock': Permission denied",
    'error: cannot open .git/FETCH_HEAD: Permission denied',
    '',
  ];
  it.each(other)('is not: %j', (text) => {
    expect(isAccessFailure(text)).toBe(false);
  });

  it('no text is no failure of access', () => {
    expect(isAccessFailure(undefined)).toBe(false);
  });
});

describe('NO_PROMPT: the only variables a call that must not ask is given', () => {
  it('git asks nothing at a terminal and the Git Credential Manager opens no window; nothing else is in it', () => {
    expect(NO_PROMPT).toEqual({ GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
    expect(Object.isFrozen(NO_PROMPT)).toBe(true);
  });
});

describe('firstLine: one line of git\'s error for a report', () => {
  it('is the first line that has text, trimmed', () => {
    expect(firstLine('\n  \r\nfatal: no\nmore text')).toBe('fatal: no');
    expect(firstLine('')).toBe('');
    expect(firstLine(undefined)).toBe('');
  });

  it('never shows a credential that is in a URL', () => {
    expect(firstLine("fatal: unable to access 'https://someone:s3cr3t@github.com/x/y/': Failed")).toBe("fatal: unable to access 'https://github.com/x/y/': Failed");
    expect(firstLine('fatal: unable to access http://ghp_abcdef@host/x')).toBe('fatal: unable to access http://host/x');
    expect(firstLine("fatal: unable to access 'https://github.com/x/y/': Failed")).toBe("fatal: unable to access 'https://github.com/x/y/': Failed");
  });
});
