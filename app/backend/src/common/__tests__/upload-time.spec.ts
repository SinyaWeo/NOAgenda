import { readFileSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..', '..', '..', '..');
const SLOWEST = 20 * 1024; // bytes a second: a poor mobile connection

describe('time for a file on a slow connection', () => {
  const caddy = readFileSync(join(ROOT, 'docker', 'Caddyfile'), 'utf8');
  const minutes = (name: string) => Number(new RegExp(`^\\s*${name} (\\d+)m$`, 'm').exec(caddy)?.[1]);
  const main = readFileSync(join(ROOT, 'app', 'backend', 'src', 'main.ts'), 'utf8');
  const backend = Number(/UPLOAD_LIMIT_MS = (\d+) \* 60_000/.exec(main)?.[1]);

  it('is enough for the largest upload, and to download it again', () => {
    const needed = (10 * 1024 * 1024) / SLOWEST / 60;
    expect(minutes('read_body')).toBeGreaterThan(needed);
    expect(minutes('write')).toBeGreaterThan(needed);
  });

  it('ends at the proxy first, which can still answer, and not in the backend', () => {
    expect(backend).toBeGreaterThan(minutes('read_body'));
  });
});
