import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'fs/promises';
import { basename, join, resolve } from 'path';
import { DataSource } from 'typeorm';
import { sniffBuffer } from '../../common/file-sniff';
import { stripImageMetadata } from '../../common/image-metadata';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A file is written before its row, so a young one may just be on its way in. */
const YOUNG_MS = DAY_MS;
/** How long a file without a row is set aside before it is deleted. */
const KEEP_MS = 7 * DAY_MS;
const SET_ASIDE = 'orphaned';
/** Only names the app itself gives (a UUID, for avatars after `avatar-<user>-`): anything else is not ours to touch. */
const UPLOAD = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\.[a-z0-9]*)?$/;
const AVATAR = /^avatar-\w+-[0-9a-f-]{36}\.\w+$/;

/**
 * Files nothing in the database points to any more (the server stopped between a deletion and removing its files). They
 * are first set aside in `uploads/orphaned`, and come back when a row turns up again (a database restored from a
 * backup), so a mistake can be undone for a week. In production only: a developer's database is not always the one
 * the files belong to.
 */
@Injectable()
export class UploadsCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadsCleanupService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly ds: DataSource) {}

  onModuleInit() {
    if (process.env.NODE_ENV !== 'production') return;
    const dir = resolve(process.cwd(), 'uploads');
    const run = () =>
      this.sweep(dir).catch((e: Error) => this.logger.warn(`Cleaning up the uploaded files failed: ${e.message}`));
    void this.stripAvatars(join(dir, 'avatars')).then(run);
    this.timer = setInterval(run, DAY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep(dir: string, now = Date.now()): Promise<{ setAside: number; back: number; deleted: number }> {
    const done = { setAside: 0, back: 0, deleted: 0 };
    const aside = join(dir, SET_ASIDE);
    await mkdir(aside, { recursive: true });
    // The files first, then the rows: a file that is listed and still has no row really has none.
    const [uploads, avatars, waiting] = await Promise.all([list(dir), list(join(dir, 'avatars')), list(aside)]);
    const known = new Set<string>();
    for (const r of await this.ds.query<{ path: string }[]>('SELECT path FROM attachments'))
      known.add(basename(r.path));
    for (const r of await this.ds.query<{ path: string }[]>(
      'SELECT avatarUrl AS path FROM users WHERE avatarUrl IS NOT NULL',
    ))
      known.add(basename(r.path));

    for (const [folder, names, ours] of [
      [dir, uploads, UPLOAD],
      [join(dir, 'avatars'), avatars, AVATAR],
    ] as const) {
      for (const name of names) {
        if (!ours.test(name) || known.has(name)) continue;
        const file = join(folder, name);
        const info = await stat(file).catch(() => null);
        if (!info?.isFile() || now - info.mtimeMs < YOUNG_MS) continue;
        await rename(file, join(aside, name));
        await utimes(join(aside, name), now / 1000, now / 1000); // counts from now
        done.setAside++;
      }
    }
    for (const name of waiting) {
      const avatar = AVATAR.test(name);
      if (!avatar && !UPLOAD.test(name)) continue;
      const file = join(aside, name);
      if (known.has(name)) {
        await rename(file, join(dir, avatar ? 'avatars' : '', name));
        done.back++;
        continue;
      }
      const info = await stat(file).catch(() => null);
      if (!info || now - info.mtimeMs < KEEP_MS) continue;
      await unlink(file);
      done.deleted++;
    }
    if (done.setAside || done.back || done.deleted) {
      this.logger.log(
        `Uploaded files without a row: ${done.setAside} set aside, ${done.back} put back, ${done.deleted} deleted`,
      );
    }
    return done;
  }

  /** Avatars uploaded before metadata was removed on upload. One without any stays untouched. */
  async stripAvatars(dir: string): Promise<number> {
    let changed = 0;
    for (const name of await list(dir)) {
      if (!AVATAR.test(name)) continue;
      const file = join(dir, name);
      try {
        const before = await readFile(file);
        const after = stripImageMetadata(before, sniffBuffer(before));
        if (!after || after.equals(before)) continue;
        await writeFile(`${file}.tmp`, after);
        await rename(`${file}.tmp`, file);
        changed++;
      } catch (e) {
        this.logger.warn(`Could not clean the avatar ${name}: ${(e as Error).message}`);
      }
    }
    if (changed) this.logger.log(`Removed the metadata of ${changed} avatar${changed === 1 ? '' : 's'}`);
    return changed;
  }
}

const list = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);
