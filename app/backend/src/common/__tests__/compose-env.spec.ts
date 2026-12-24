import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * The production container gets only the variables docker-compose.prod.yml lists. A setting the code reads that is missing
 * there does nothing, silently, whatever the env file says. So every one is passed on, or listed here with the reason.
 */
const NOT_PASSED: Record<string, string> = {
  ALLOW_DEMO_SEED: 'given by docker/demo-reset.sh for one call only',
  COOKIE_SECURE: 'only for plain-http setups, which production is not',
  DB_PORT: 'the database is a container of the same stack',
  DB_MIGRATIONS_RUN: 'the default (on in production) is right',
  DB_SYNCHRONIZE: 'must stay off in production',
  DELETION_REQUEST_LIMIT: 'for the tests',
  LOGIN_RATE_LIMIT: 'for the tests',
  REGISTRATION_RATE_LIMIT: 'for the tests',
};

const SRC = join(__dirname, '..', '..');
const ROOT = join(SRC, '..', '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

const read = new Set(
  sources(SRC).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/\b(?:process\.env|env)\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]),
  ),
);
const compose = readFileSync(join(ROOT, 'docker', 'docker-compose.prod.yml'), 'utf8');
const backend = compose.slice(compose.indexOf('\n  backend:'), compose.indexOf('\n  frontend:'));
const passed = new Map([...backend.matchAll(/^ {6}([A-Z][A-Z0-9_]+): (.*)$/gm)].map((m) => [m[1], m[2]]));

describe('settings in docker-compose.prod.yml', () => {
  it('finds the settings on both sides', () => {
    expect(read.size).toBeGreaterThan(30);
    expect(passed.size).toBeGreaterThan(30);
  });

  it('passes on every setting the backend reads', () => {
    expect([...read].filter((name) => !passed.has(name) && !(name in NOT_PASSED)).sort()).toEqual([]);
  });

  it('has no stale exceptions and passes on nothing the backend does not read', () => {
    expect(Object.keys(NOT_PASSED).filter((name) => !read.has(name) || passed.has(name))).toEqual([]);
    expect([...passed.keys()].filter((name) => !read.has(name))).toEqual([]);
  });

  it('describes every optional setting in DEPLOYMENT.md', () => {
    const docs = readFileSync(join(ROOT, 'DEPLOYMENT.md'), 'utf8');
    const reference = docs.slice(docs.indexOf('## Configuration reference'), docs.indexOf('## Local development'));
    const optional = [...passed].filter(([name, value]) => value === `\${${name}:-}`).map(([name]) => name);
    expect(optional.length).toBeGreaterThan(15);
    expect(optional.filter((name) => !reference.includes(`\`${name}\``))).toEqual([]);
  });
});
