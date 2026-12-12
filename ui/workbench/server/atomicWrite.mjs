// Spec 09 T9.8 (C1): write a private file atomically. The temp file is created 0600 (owner only) in the same
// directory, flushed to disk, then renamed over the target, so a crash never leaves a half-written file and the
// file is never readable by group/other at any moment, whatever the umask.
import {openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync} from 'node:fs';
import {dirname, basename, join} from 'node:path';
import {randomBytes} from 'node:crypto';

export function writeFileAtomic(file, data, mode = 0o600) {
  const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  const fd = openSync(tmp, 'wx', mode);
  try {
    writeFileSync(fd, typeof data === 'string' ? data : String(data)); // loops until every byte is written (writeSync may write part)
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    try { unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
  closeSync(fd);
  try { renameSync(tmp, file); } catch (e) { try { unlinkSync(tmp); } catch { /* gone */ } throw e; }
}
