/**
 * What the browser keeps and does by itself: typed text, late answers, several windows, changes made offline, and
 * app updates. Run by e2e/run.sh after ui.mjs, against the same throwaway stack. Every test has its own browser context,
 * so they run four at a time (`node state.mjs <name>...` runs some). They share three accounts, because the API lets
 * one address confirm only 10 emails a minute.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'https://localhost:8443';
const MP = process.env.MAILPIT_URL || 'http://127.0.0.1:8126';
const ARTIFACTS = process.env.ARTIFACTS_DIR || path.resolve('artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });
const PW = 'browser state pass 1';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : `  ${extra}`)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The value once `test` accepts it, or the last one after `wait` ms. */
async function until(read, test, wait = 12000) {
  const end = Date.now() + wait;
  for (;;) {
    const v = await read();
    if (test(v) || Date.now() > end) return v;
    await sleep(500);
  }
}
async function api(method, url, body, token) {
  const res = await fetch(`${BASE}/api${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status === 429) throw new Error(`${method} ${url}: too many requests in a minute (is another run just before this one?)`);
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });

const accounts = {};
/** The account of that name, registered at its first use. */
const account = (name) => (accounts[name] ??= register(name));
async function register(prefix) {
  const username = prefix + Math.random().toString(16).slice(2, 8), email = `${username}@example.com`;
  const made = await api('POST', '/users', { username, email, password: PW, acceptTerms: true, inviteCode: 'e2e-invite-code', language: 'en', timezone: 'UTC' });
  if (made.status !== 201) throw new Error(`registering failed: ${JSON.stringify(made)}`);
  const token = await until(async () => {
    const list = (await (await fetch(`${MP}/api/v1/messages?limit=200`)).json()).messages;
    const mail = list.find((m) => m.To[0].Address === email && m.Subject.includes('Confirm'));
    return mail && (await (await fetch(`${MP}/api/v1/message/${mail.ID}`)).json()).Text.match(/verify-email\?token=([0-9a-f]+)/)?.[1];
  }, Boolean);
  const verified = await api('POST', '/auth/email/verify', { token });
  if (verified.status >= 300) throw new Error(`confirming the email failed: ${JSON.stringify(verified)}`);
  return { username, token: (await api('POST', '/auth/login', { username, password: PW })).body.access_token };
}
async function signIn(page, username, base = BASE) {
  await page.fill('#login-username', username);
  await page.fill('#login-password', PW);
  await page.click('button[type=submit]');
  await page.waitForURL(/dashboard/);
  await page.waitForSelector('#user-menu-btn');
  if (base === BASE) await page.waitForLoadState('networkidle');
}
async function start(name = 'main') {
  const a = await account(name);
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/user/login`);
  await signIn(page, a.username);
  return { ...a, ctx, page };
}
const task = async (token, title, more = {}) => (await api('POST', '/tasks', { title, ...more }, token)).body.id;
const tasks = async (token) => (await api('GET', '/tasks', undefined, token)).body;
const titles = async (token) => (await tasks(token)).map((t) => t.title);
const queued = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('noa.outbox.')).flatMap((k) => JSON.parse(localStorage.getItem(k))).length);
const box = (page) => page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
async function capture(page, text) {
  await box(page).fill(text);
  await page.keyboard.press('Escape'); // the suggestion list of "#" and "+"
  await box(page).press('Control+Enter');
}
const toast = async (page) => (await page.locator('.toast-stack').innerText()).replace(/\s+/g, ' ');

const tests = {
  async lateAnswer() {
    const { page, token } = await start();
    const a = await task(token, 'Task AAA', { description: 'text of A' });
    const b = await task(token, 'Task BBB', { parentTaskId: a, description: 'text of B' });
    await page.goto(`${BASE}/tasks/${a}`);
    await page.route(`**/api/tasks/${a}`, async (r) => { if (r.request().method() === 'PUT') await sleep(2500); await r.continue(); });
    await page.getByRole('button', { name: 'Edit title' }).click();
    await page.getByRole('textbox', { name: 'Edit title' }).fill('Task AAA renamed');
    await page.keyboard.press('Enter');
    await page.locator(`a[href="/tasks/${b}"]`).first().click();
    await page.getByRole('heading', { name: 'Task BBB' }).waitFor();
    await page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/tasks/${a}`));
    await sleep(500);
    ok('a slow save does not show the earlier task on the next one', (await page.locator('h1').first().innerText()) === 'Task BBB');
    ok('...and was saved', (await api('GET', `/tasks/${a}`, undefined, token)).body.title === 'Task AAA renamed');
  },

  async typedText() {
    const { page, ctx, token } = await start();
    const id = await task(token, 'Shopping');
    await page.goto(`${BASE}/tasks`);
    await page.locator(`a[href="/tasks/${id}"]`).first().click(); // inside the app, not a full load
    const comment = page.getByPlaceholder(/comment/i).first();
    await comment.fill('A long comment');
    await ctx.setOffline(true); await sleep(500); await ctx.setOffline(false); await sleep(2500);
    ok('a short loss of connection keeps the text being typed', (await comment.inputValue().catch(() => 'gone')) === 'A long comment');
    await page.getByRole('button', { name: /theme/i }).first().click(); await sleep(1500);
    ok('switching the theme keeps it too', (await comment.inputValue().catch(() => 'gone')) === 'A long comment');
  },

  async outdatedPage() {
    const { page, ctx, token } = await start();
    const id = await task(token, 'Milk');
    await page.goto(`${BASE}/tasks/${id}`); await page.getByRole('heading', { name: 'Milk' }).waitFor();
    await page.locator('a[href="/tasks"]').first().click(); await page.locator(`a[href="/tasks/${id}"]`).first().waitFor();
    await ctx.setOffline(true);
    await page.locator(`a[href="/tasks/${id}"]`).first().click(); await page.getByRole('heading', { name: 'Milk' }).waitFor();
    await ctx.setOffline(false);
    ok('back online the page says it may show older data', /may show older data/.test(await until(() => toast(page), (t) => /older/.test(t))));
  },

  async otherAccount() {
    const first = await start(), second = await account('guest');
    const other = await first.ctx.newPage(); await other.goto(`${BASE}/terms`);
    // What the sign-in pages do when another account signs in in a second window.
    await other.evaluate(async ([username, password]) => {
      const res = await fetch('/api/auth/login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
      localStorage.setItem('access_token', (await res.json()).access_token);
    }, [second.username, PW]);
    const shown = await until(async () => { await first.page.click('#user-menu-btn').catch(() => {}); return (await first.page.locator('body').innerText().catch(() => '')); }, (t) => t.includes(`${second.username}@example.com`) || t.includes(second.username));
    ok('when another account signs in, the other windows change to it', shown.includes(second.username), shown.slice(0, 300));
  },

  async lateSignOut() {
    const { page } = await start();
    await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'access_token', oldValue: 'x', newValue: null })));
    await sleep(500);
    ok('a sign-out heard of late does not end the present session', await page.evaluate(() => localStorage.getItem('access_token') !== null) && (await page.locator('#user-menu-btn').isVisible()));
  },

  async expired() {
    const { page, ctx, token, username } = await start('expired');
    await ctx.setOffline(true); await capture(page, 'Written on the plane'); await until(() => queued(page), (n) => n === 1);
    for (const s of (await api('GET', '/user/sessions', undefined, token)).body) if (!s.current) await api('DELETE', `/user/sessions/${s.id}`, undefined, token);
    await page.evaluate(() => localStorage.setItem('access_token', 'expired'));
    await ctx.setOffline(false);
    await page.waitForURL(/user\/login/);
    ok('a session that ended keeps the waiting change and says so', await page.getByTestId('waiting-changes').isVisible() && (await queued(page)) === 1);
    ok('...but none of the saved data', await page.evaluate(async () => (await caches.keys()).every((k) => !k.startsWith('noa-data-'))));
    await signIn(page, username);
    const now = await until(() => titles(token), (t) => t.includes('Written on the plane'));
    ok('...and it is sent after signing in again', now.includes('Written on the plane'), now.join());
  },

  async expiredOther() {
    const { page, ctx } = await start(); const second = await account('guest');
    await ctx.setOffline(true); await capture(page, 'Private to the first'); await until(() => queued(page), (n) => n === 1);
    await page.evaluate(() => localStorage.setItem('access_token', 'expired'));
    await ctx.clearCookies(); await ctx.setOffline(false);
    await page.waitForURL(/user\/login/);
    await signIn(page, second.username); await sleep(1500);
    ok('another account signing in deletes the waiting change instead of sending it', (await queued(page)) === 0 && !(await titles(second.token)).includes('Private to the first'));
  },

  async fullStorage() {
    const { page, ctx } = await start();
    await ctx.setOffline(true);
    await page.evaluate(() => { let n = 1 << 20, i = 0; while (n > 0) { try { localStorage.setItem(`fill${i++}`, 'x'.repeat(n)); } catch { n >>= 1; } } });
    await capture(page, 'No room for this');
    const said = await until(() => toast(page), (t) => /no room/.test(t));
    ok('with full storage the app says so and keeps the text', /no room/.test(said) && (await box(page).inputValue()) === 'No room for this', said);
  },

  async refused() {
    const { page, ctx, token } = await start();
    const project = (await api('POST', '/projects', { name: 'Plan' }, token)).body.id;
    await page.reload(); await box(page).waitFor(); await page.waitForLoadState('networkidle');
    await ctx.setOffline(true); await capture(page, 'Long thought +Plan'); await until(() => queued(page), (n) => n === 1);
    await api('PATCH', `/projects/${project}/archive`, {}, token);
    await ctx.setOffline(false);
    const panel = page.getByTestId('outbox-refused');
    await panel.waitFor(); await page.reload(); await panel.waitFor();
    ok('the text of a change the server refused is shown, also after a reload', (await panel.innerText()).includes('Long thought'));
    await panel.getByRole('button').click();
    ok('...until dismissed', !(await panel.isVisible()));
  },

  async labels() {
    const { page, ctx, token } = await start();
    await api('POST', '/labels', { title: 'garden', color: '#00aa00' }, token);
    await page.reload(); await box(page).waitFor(); await page.waitForLoadState('networkidle');
    await capture(page, 'Water plants #garden');
    await until(() => titles(token), (t) => t.includes('Water plants'));
    await ctx.setOffline(true); await capture(page, 'Mow #garden'); await until(() => queued(page), (n) => n === 1);
    await ctx.setOffline(false);
    await until(() => titles(token), (t) => t.includes('Mow'));
    for (const title of ['Water plants', 'Mow']) {
      const found = (await tasks(token)).filter((t) => t.title === title);
      const labels = found[0] ? (await api('GET', `/tasks/${found[0].id}/labels`, undefined, token)).body : [];
      ok(`quick add ${title === 'Mow' ? 'offline' : 'online'} creates the task once, with its label`, found.length === 1 && labels[0]?.label?.title === 'garden', JSON.stringify(labels));
    }
  },

  async projectForm() {
    const { page, token } = await start();
    const id = (await api('POST', '/projects', { name: 'Shared', description: 'old text' }, token)).body.id;
    await page.goto(`${BASE}/projects/${id}/edit`); await page.waitForSelector('#proj-name');
    await api('PUT', `/projects/${id}`, { description: 'rewritten meanwhile' }, token);
    await page.fill('#proj-name', 'Shared 2'); await page.locator('form button[type=submit]').first().click();
    await page.waitForURL(new RegExp(`/projects/${id}$`));
    const now = (await api('GET', `/projects/${id}`, undefined, token)).body;
    ok('renaming a project leaves a description changed meanwhile alone', now.name === 'Shared 2' && now.description === 'rewritten meanwhile', `${now.name}: ${now.description}`);
    await page.goto(`${BASE}/projects/${id}/edit`); await page.waitForSelector('#proj-name');
    await page.getByRole('button', { name: /delete/i }).first().click(); await page.getByTestId('confirm-accept').waitFor();
    await page.goBack(); await sleep(800);
    ok('a question asked on one page is closed when leaving it', !(await page.getByTestId('confirm-accept').isVisible()));
  },

  async redirect() {
    const { username } = await account('main');
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' }); const page = await ctx.newPage();
    await page.goto(`${BASE}/user/login?redirect=${encodeURIComponent('/\t/evil.example')}`);
    await signIn(page, username);
    ok('a crafted sign-in link leads to the dashboard', new URL(page.url()).pathname === '/dashboard', page.url());
  },

  async update() {
    // A proxy in front of the stack serves a changed service worker, as a new release would.
    let release = '';
    const proxy = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const headers = { ...req.headers, host: new URL(BASE).host, 'accept-encoding': 'identity' };
        delete headers['if-none-match']; delete headers['if-modified-since'];
        const up = httpsRequest(BASE + req.url, { method: req.method, headers, rejectUnauthorized: false }, (r) => {
          const out = [];
          r.on('data', (c) => out.push(c));
          r.on('end', () => {
            const h = { ...r.headers };
            for (const k of ['content-length', 'transfer-encoding', 'strict-transport-security']) delete h[k];
            const worker = req.url === '/service-worker.js';
            res.writeHead(r.statusCode, worker ? { ...h, 'cache-control': 'no-cache' } : h);
            res.end(worker ? Buffer.concat([...out, Buffer.from(release)]) : Buffer.concat(out));
          });
        });
        up.on('error', () => { res.writeHead(502); res.end(); });
        up.end(Buffer.concat(chunks));
      });
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const origin = `http://localhost:${proxy.address().port}`;
    try {
      const { username } = await account('main');
      const ctx = await browser.newContext({ locale: 'en-US' }); const page = await ctx.newPage(); page.setDefaultTimeout(15000);
      await page.goto(`${origin}/user/login`); await signIn(page, username, origin);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller); await page.reload(); await box(page).waitFor();
      const other = await ctx.newPage(); await other.goto(`${origin}/dashboard`); await box(other).waitFor(); await sleep(1000);
      await box(other).fill('Half an hour of typing');
      release = '\n// next release';
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
      await page.evaluate(() => { window.beforeUpdate = true; });
      await page.locator('.toast-stack button', { hasText: 'Reload' }).click();
      ok('"Reload" for a new version reloads that window', await until(() => page.evaluate(() => !window.beforeUpdate).catch(() => false), Boolean));
      const said = await until(() => toast(other), (t) => /another window/.test(t));
      ok('...while another one keeps its text and says so', (await box(other).inputValue()) === 'Half an hour of typing' && /another window/.test(said), said);
    } finally {
      proxy.close(); proxy.closeAllConnections();
    }
  },
  async longTrash() {
    const { ctx, page } = await start();
    // 201 deleted tasks, answered in pages the way the API does: the interface asks for the older ones by the last entry shown.
    const entry = (n) => ({ id: 900000 - n, type: 'task', title: `Deleted ${n}`, parentId: null, deletedAt: new Date(Date.UTC(2026, 0, 2) - n * 1000).toISOString(), deletedBy: { id: 1, username: 'me' }, purgeAt: '2026-02-01T00:00:00.000Z', canPurge: true });
    const all = Array.from({ length: 201 }, (_, n) => entry(n));
    await page.route(/\/api\/trash(\?|$)/, (r) => {
      const q = new URL(r.request().url()).searchParams, last = all.findIndex((e) => String(e.id) === q.get('beforeId') && e.deletedAt === q.get('before'));
      return r.fulfill({ json: all.slice(last + 1, last + 201) });
    });
    await page.route(/\/api\/ideas\/trash(\?|$)/, (r) => r.fulfill({ json: [] }));
    await page.goto(`${BASE}/trash`);
    const rows = page.locator('[data-trash-type]'), older = page.getByRole('button', { name: 'Show older' });
    await older.waitFor();
    ok('a long trash says that there is more', (await rows.count()) === 200, String(await rows.count()));
    await older.click(); await page.getByText('Deleted 200', { exact: false }).waitFor();
    ok('"Show older" adds the rest and goes away', (await rows.count()) === 201 && (await older.count()) === 0, String(await rows.count()));
    await ctx.close();
  },
};

const only = process.argv.slice(2);
const queue = Object.entries(tests).filter(([name]) => !only.length || only.includes(name));
async function worker() {
  for (let next; (next = queue.shift()); ) {
    try { await next[1](); } catch (err) { ok(`${next[0]}: ran to the end`, false, String(err?.message ?? err).split('\n').slice(0, 4).join(' ')); }
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
if (fail) {
  let i = 0;
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(ARTIFACTS, `state-${i++}.png`) }).catch(() => {});
}
await browser.close();
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
