import { readFileSync } from 'fs';
import { join } from 'path';

const REPO = join(__dirname, '../../../../..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** The images are built from `app/backend` and `app/frontend` alone, so each has its own copy of the licence. */
describe('the licence', () => {
  it.each(['app/backend', 'app/frontend'])('goes into the image of %s, the same as in the repository', (app) => {
    expect(read(`${app}/LICENSE`)).toBe(read('LICENSE'));
    const lastStage = read(`${app}/Dockerfile`)
      .split(/^FROM /m)
      .at(-1)!;
    expect(lastStage).toMatch(/^COPY .*\bLICENSE\b/m);
  });
});
