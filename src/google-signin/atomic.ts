// The session file is written by the kit's one atomic write (store/files.ts): to a temporary file, flushed, then a
// rename retried while Windows holds the target.
export { writeFileAtomicSync } from '../store/files';
