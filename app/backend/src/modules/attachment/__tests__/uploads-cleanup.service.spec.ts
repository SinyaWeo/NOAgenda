import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import type { DataSource } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import { UploadsCleanupService } from '../uploads-cleanup.service';

const DAY = 24 * 60 * 60 * 1000;
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('UploadsCleanupService.sweep', () => {
  let dir: string;
  let attachments: string[];
  let avatars: string[];
  let svc: UploadsCleanupService;
  const now = Date.now();

  const put = async (name: string, ageDays: number) => {
    await writeFile(join(dir, name), 'x');
    const at = (now - ageDays * DAY) / 1000;
    await utimes(join(dir, name), at, at);
  };
  const files = async (folder = '') =>
    (await readdir(join(dir, folder), { withFileTypes: true })).filter((f) => f.isFile()).map((f) => f.name);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'uploads-'));
    await mkdir(join(dir, 'avatars'));
    attachments = [];
    avatars = [];
    svc = new UploadsCleanupService(
      asMock<DataSource>({
        query: async (sql: string) => (sql.includes('FROM users') ? avatars : attachments).map((path) => ({ path })),
      }),
    );
    jest.spyOn((svc as unknown as { logger: { log: () => void } }).logger, 'log').mockImplementation();
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('sets aside old files without a row, and leaves known, young and foreign ones', async () => {
    attachments = [`uploads/${id(1)}.txt`];
    avatars = [`/uploads/avatars/avatar-1-${id(2)}.png`];
    await put(`${id(1)}.txt`, 30);
    await put(`${id(3)}.txt`, 30);
    await put(`${id(4)}.txt`, 0.5);
    await put('README.md', 30);
    await put(`avatars/avatar-1-${id(2)}.png`, 30);
    await put(`avatars/avatar-1-${id(5)}.png`, 30);
    expect(await svc.sweep(dir, now)).toEqual({ setAside: 2, back: 0, deleted: 0 });
    expect((await files()).sort()).toEqual([`${id(1)}.txt`, `${id(4)}.txt`, 'README.md'].sort());
    expect(await files('avatars')).toEqual([`avatar-1-${id(2)}.png`]);
    expect((await files('orphaned')).sort()).toEqual([`${id(3)}.txt`, `avatar-1-${id(5)}.png`]);
  });

  it('puts a file back when its row is there again, and deletes one after 7 days, not before', async () => {
    await put(`${id(3)}.txt`, 30);
    await put(`${id(4)}.txt`, 30);
    await put(`avatars/avatar-1-${id(5)}.png`, 30);
    await svc.sweep(dir, now);
    attachments = [`uploads/${id(3)}.txt`];
    avatars = [`/uploads/avatars/avatar-1-${id(5)}.png`];
    expect(await svc.sweep(dir, now + 6 * DAY)).toEqual({ setAside: 0, back: 2, deleted: 0 });
    expect(await files()).toEqual([`${id(3)}.txt`]);
    expect(await files('avatars')).toEqual([`avatar-1-${id(5)}.png`]);
    expect(await svc.sweep(dir, now + 8 * DAY)).toEqual({ setAside: 0, back: 0, deleted: 1 });
    expect(await files('orphaned')).toEqual([]);
  });

  it('touches no file when the database cannot be read', async () => {
    await put(`${id(3)}.txt`, 30);
    const broken = new UploadsCleanupService(
      asMock<DataSource>({ query: jest.fn().mockRejectedValue(new Error('x')) }),
    );
    await expect(broken.sweep(dir, now)).rejects.toThrow('x');
    expect(await files()).toEqual([`${id(3)}.txt`]);
  });
});
