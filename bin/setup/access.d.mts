/** The variables (RunOptions.extraEnv) of a git call that must never ask anything: no prompt, no credential window. */
export const NO_PROMPT: Readonly<Record<string, string>>;
/** Whether the output of a failed git command says the repository cannot be read for lack of access. */
export function isAccessFailure(text: string | undefined): boolean;
/** The first non-empty line of a git error, with any credentials in a URL removed. */
export function firstLine(text: string | undefined): string;
