/**
 * What the browser keeps and does by itself: typed text, late answers, several windows, changes made offline, and
 * app updates. Run by e2e/run.sh after ui.mjs, against the same throwaway stack. Every test has its own browser context,
 * so they run four at a time (`node state.mjs <name>...` runs some). They share three accounts.
 */
import { BASE, PW, ok, sleep, until, api, browser, account, signIn, start, run } from './common.mjs';
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';

const task = async (token, title, more = {}) => (await api('POST', '/tasks', { title, ...more }, token)).body.id;
const tasks = async (token) => (await api('GET', '/tasks', undefined, token)).body;
const titles = async (token) => (await tasks(token)).map((t) => t.title);
const queued = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('noa.outbox.')).flatMap((k) => JSON.parse(localStorage.getItem(k))).length);
/** The same and those that were being sent when their page went away. */
const kept = async (page) => (await queued(page)) + (await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('noa.outboxSending.')).length));
const box = (page) => page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
async function capture(page, text) {
  await box(page).fill(text);
  await page.keyboard.press('Escape'); // the suggestion list of "#" and "+"
  await box(page).press('Control+Enter');
}
const ideas = async (token) => (await api('GET', '/ideas', undefined, token)).body.map((i) => i.text);
const signOut = async (page) => { await page.locator('#user-menu-btn').click(); await page.getByRole('menuitem', { name: /log ?out|sign out/i }).click(); };
/** Whether it is shown, now or soon: a page is drawn a moment after its address has changed. */
const appears = (locator) => locator.waitFor({ timeout: 8000 }).then(() => true, () => false);
const toast = async (page) => (await page.locator('.toast-stack').innerText()).replace(/\s+/g, ' ');

/** The app under another address, where the service worker can change (`release`) or nothing is answered any more (`silent`). */
async function relayed() {
  const relay = { release: '', silent: false, close: () => { proxy.close(); proxy.closeAllConnections(); } };
  const proxy = createServer((req, res) => {
    if (relay.silent) return;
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
          res.end(worker ? Buffer.concat([...out, Buffer.from(relay.release)]) : Buffer.concat(out));
        });
      });
      up.on('error', () => { res.writeHead(502); res.end(); });
      up.end(Buffer.concat(chunks));
    });
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  relay.origin = `http://localhost:${proxy.address().port}`;
  return relay;
}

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
    await page.locator('#login-username').waitFor(); // several requests may lead there, so not by the address
    ok('a session that ended keeps the waiting change and says so', await appears(page.getByTestId('waiting-changes')) && (await queued(page)) === 1);
    ok('...but none of the saved data', (await until(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('noa-data-')).length), (n) => n === 0)) === 0);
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
    await page.locator('.toast-stack').getByText('Inbox').first().waitFor(); // until the page has its answer, a second Enter sends nothing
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
    const relay = await relayed(), { origin } = relay;
    try {
      const { username } = await account('main');
      const ctx = await browser.newContext({ locale: 'en-US' }); const page = await ctx.newPage(); page.setDefaultTimeout(15000);
      await page.goto(`${origin}/user/login`); await signIn(page, username, origin);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller); await page.reload(); await box(page).waitFor();
      const other = await ctx.newPage(); await other.goto(`${origin}/dashboard`); await box(other).waitFor(); await sleep(1000);
      await box(other).fill('Half an hour of typing');
      relay.release = '\n// next release';
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
      await page.evaluate(() => { window.beforeUpdate = true; });
      await page.locator('.toast-stack button', { hasText: 'Reload' }).click();
      ok('"Reload" for a new version reloads that window', await until(() => page.evaluate(() => !window.beforeUpdate).catch(() => false), Boolean));
      const said = await until(() => toast(other), (t) => /another window/.test(t));
      ok('...while another one keeps its text and says so', (await box(other).inputValue()) === 'Half an hour of typing' && /another window/.test(said), said);
    } finally {
      relay.close();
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

  async typedWhileSaving() {
    const { page, token } = await start();
    const id = await task(token, 'Typing on');
    await page.goto(`${BASE}/tasks/${id}`);
    const slow = (glob, status) => page.route(glob, async (r) => {
      if (r.request().method() !== 'POST') return r.continue();
      await sleep(1200);
      return status ? r.fulfill({ status, json: { message: 'x' } }) : r.continue();
    });
    const answer = (end) => page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(end));
    const comment = page.getByPlaceholder(/comment/i).first(); await comment.waitFor();
    await slow('**/comments');
    let answered = answer('/comments');
    await comment.fill('the first'); await comment.press('Control+Enter'); await sleep(200); await comment.fill('the second'); await answered; await sleep(500);
    ok('what is typed while a comment is being saved stays', (await comment.inputValue()) === 'the second');
    await page.unroute('**/comments'); await slow('**/comments', 500);
    answered = answer('/comments');
    await comment.press('Control+Enter'); await sleep(200); await comment.fill('and a third'); await answered; await sleep(500);
    ok('...and the text of a refused one comes back beside it', /the second\s+and a third/.test(await comment.inputValue()), await comment.inputValue());

    await slow('**/tasks');
    const subtask = page.getByPlaceholder(/subtask/i).first();
    answered = answer('/tasks');
    await subtask.fill('Only one'); await subtask.press('Enter'); await subtask.press('Enter'); await answered; await sleep(2000);
    const children = (await api('GET', `/nodes/${id}/children`, undefined, token)).body;
    ok('Enter pressed twice adds one subtask', children.length === 1, `${children.length}`);

    await page.goto(`${BASE}/dashboard`); await box(page).waitFor(); await page.waitForLoadState('networkidle');
    answered = answer('/tasks');
    await capture(page, 'Quick one'); await sleep(200);
    const locked = !(await box(page).isEditable());
    if (!locked) await box(page).fill('next thought');
    await answered; await sleep(800);
    ok('quick add keeps what is typed meanwhile', locked || (await box(page).inputValue()) === 'next thought');
  },

  async busyServer() {
    const { page, ctx, token } = await start();
    await box(page).waitFor(); await page.waitForLoadState('networkidle');
    await ctx.setOffline(true); await capture(page, 'Sent to a busy server'); await until(() => queued(page), (n) => n === 1);
    let refusals = 0;
    await page.route('**/tasks', (r) => (r.request().method() === 'POST' && refusals++ === 0 ? r.fulfill({ status: 409, json: { statusCode: 409, code: 'BUSY', message: 'x' } }) : r.continue()));
    await ctx.setOffline(false);
    await until(async () => refusals, (n) => n > 0);
    ok('a change that met another one on the server waits', (await queued(page)) === 1 && (await page.getByTestId('outbox-refused').count()) === 0);
    const sent = await until(() => titles(token), (t) => t.includes('Sent to a busy server'), 45000);
    ok('...and is sent again', sent.filter((t) => t === 'Sent to a busy server').length === 1);
  },

  async silentConnection() {
    // Connected, but nothing is answered: a train, a hotel Wi-Fi.
    const relay = await relayed();
    try {
      const { username, token } = await account('main');
      const title = `Seen before ${Date.now()}`; await task(token, title);
      const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'UTC' }); const page = await ctx.newPage(); page.setDefaultTimeout(25000);
      await page.goto(`${relay.origin}/user/login`); await signIn(page, username, relay.origin);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      const list = () => page.locator('main').getByText(title).first();
      await page.goto(`${relay.origin}/tasks`); await list().waitFor(); await sleep(1000);
      await page.locator('a[href="/dashboard"]').first().click(); await box(page).waitFor(); await sleep(1000);
      relay.silent = true;
      await page.locator('a[href="/tasks"]').first().click();
      ok('without answers the saved list is shown', await list().waitFor().then(() => true, () => false));
      ok('...and the page says it is offline', await page.getByTestId('offline-banner').isVisible());
      const opened = Date.now();
      await page.goto(`${relay.origin}/tasks`, { waitUntil: 'commit' });
      ok('...opening the app again works too', (await list().waitFor().then(() => true, () => false)) && Date.now() - opened < 22000, `${Date.now() - opened} ms`);
      relay.silent = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      ok('...until answers come again', await page.getByTestId('offline-banner').waitFor({ state: 'detached' }).then(() => true, () => false));
    } finally {
      relay.close();
    }
  },

  async closedWhileSending() {
    const { page, ctx, token } = await start();
    const mark = Date.now().toString(36), lines = [`Close one ${mark}`, `Close two ${mark}`];
    await box(page).waitFor(); await page.waitForLoadState('networkidle');
    let asked = 0;
    await page.route('**/api/tasks', (r) => { if (r.request().method() !== 'POST') return r.continue(); asked++; });
    await box(page).fill(lines.join('\n')); await page.getByRole('button', { name: 'Add as Tasks', exact: true }).click();
    await until(async () => asked, (n) => n === 1);
    await page.close();
    const next = await ctx.newPage(); await next.goto(`${BASE}/dashboard`);
    const mine = async () => (await titles(token)).filter((t) => t.endsWith(mark)).sort();
    const saved = await until(mine, (t) => t.length >= 2); await sleep(1000);
    ok('tasks whose window was closed while they were being sent are sent by the next one, once', (await mine()).join() === lines.join(), saved.join());
    ok('...and nothing of them stays on the device', await next.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('noa.outbox'))));
  },

  async accountMix() {
    // A silent connection: what one person was sending when they signed out must not be saved by the next one.
    const { page } = await start(), second = await account('guest');
    await box(page).waitFor(); await page.waitForLoadState('networkidle');
    let asked = 0;
    await page.route('**/api/ideas', (r) => { if (r.request().method() !== 'POST') return r.continue(); asked++; });
    const text = `Private to the first ${Date.now()}`;
    await box(page).fill(text); await page.getByRole('button', { name: 'Add as Idea', exact: true }).click();
    await until(async () => asked, (n) => n === 1);
    await signOut(page); await page.getByRole('button', { name: /anyway/i }).click();
    await page.locator('#login-username').waitFor(); await sleep(1500);
    await signIn(page, second.username);
    await page.unroute('**/api/ideas'); await sleep(12000);
    ok("an idea sent when its author signed out does not become the next one's", !(await ideas(second.token)).includes(text));
    ok('...and nothing of it stays on the device', await page.evaluate((t) => !JSON.stringify({ ...localStorage }).includes(t), text));
  },

  async order() {
    const { page, token } = await start();
    const id = await task(token, 'List', { isChecklist: true });
    for (const title of ['X', 'Y']) await api('POST', `/tasks/${id}/checklist`, { title }, token);
    await page.goto(`${BASE}/tasks/${id}`);
    const tick = page.locator('main input[type=checkbox]'); await tick.nth(1).waitFor(); await page.waitForLoadState('networkidle');
    await page.route('**/api/**', () => {});
    // X makes the app find out that there is no connection; until then the first tick of Y waits for its answer.
    await tick.nth(0).click(); await sleep(5000); await tick.nth(1).click(); await sleep(6500); await tick.nth(1).click();
    await until(() => queued(page), (n) => n === 3);
    await page.unroute('**/api/**'); await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await until(() => queued(page), (n) => n === 0); await sleep(500);
    const now = (await api('GET', `/tasks/${id}/checklist`, undefined, token)).body, items = now.items ?? now;
    ok('changes made on a silent connection are saved in the order they were made', items[0].done === true && items[1].done === false, JSON.stringify(items));
  },

  async endedElsewhere() {
    const { page, username, token } = await start('expired');
    await box(page).waitFor(); await page.waitForLoadState('networkidle');
    await page.context().clearCookies(); // the same as ended in another place, for this session only
    await page.evaluate(() => localStorage.setItem('access_token', 'expired'));
    const text = `Typed after the end ${Date.now()}`;
    await box(page).fill(text); await page.getByRole('button', { name: 'Add as Idea', exact: true }).click();
    await page.locator('#login-username').waitFor(); await sleep(1000); // several requests may lead there
    ok('what was typed after the session had ended waits on the device', await appears(page.getByTestId('waiting-changes')) && (await kept(page)) === 1);
    await signIn(page, username);
    const saved = await until(() => ideas(token), (l) => l.includes(text)); await sleep(500);
    ok('...and is saved once after signing in again', saved.filter((t) => t === text).length === 1 && (await kept(page)) === 0);
  },

  async firstVisit() {
    const relay = await relayed();
    try {
      const { username } = await account('main');
      const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'UTC' }); const page = await ctx.newPage(); page.setDefaultTimeout(25000);
      await page.goto(`${relay.origin}/user/login`); await signIn(page, username, relay.origin);
      await page.waitForFunction(() => !!navigator.serviceWorker.controller); await sleep(1000);
      await page.close(); relay.silent = true;
      // Also deeper addresses than the one the page was saved from, such as a link in an email.
      for (const path of ['/dashboard', '/projects/5', '/user/settings/profile']) {
        const next = await ctx.newPage(); await next.goto(`${relay.origin}${path}`, { waitUntil: 'commit', timeout: 20000 }).catch(() => {});
        ok(`the app opens without a connection right after the first visit (${path})`, await next.locator('#user-menu-btn').waitFor({ timeout: 20000 }).then(() => true, () => false)); await next.close();
      }
    } finally {
      relay.close();
    }
  },

  async lateRefresh() {
    const { page, ctx } = await start();
    await box(page).waitFor(); await page.waitForLoadState('networkidle');
    // The server renews the session, but its answer takes longer than a sign-out waits. (route.fetch would store the cookie at once.)
    let asked = 0;
    await page.route('**/api/auth/refresh', async (r) => {
      asked++;
      const { cookie } = await r.request().allHeaders();
      const res = await fetch(r.request().url(), { method: 'POST', headers: { cookie, origin: BASE } }), body = await res.text();
      await sleep(13000);
      await r.fulfill({ status: res.status, body, headers: { 'content-type': 'application/json', 'set-cookie': res.headers.getSetCookie().join('\n') } }).catch(() => {});
    });
    await page.evaluate(() => localStorage.setItem('access_token', 'expired'));
    await page.locator('a[href="/tasks"]').first().click(); await until(async () => asked, (n) => n > 0);
    await signOut(page); await page.waitForURL(/user\/login/, { timeout: 20000 }); await sleep(5000);
    ok('a late answer to a refresh does not undo a sign-out', !(await page.evaluate(() => localStorage.getItem('access_token'))));
    await page.unroute('**/api/auth/refresh');
    const next = await ctx.newPage(); await next.goto(`${BASE}/dashboard`);
    ok('...nor does opening the app again', await next.waitForURL(/user\/login/, { timeout: 10000 }).then(() => true, () => false), next.url());
  },

  async slowUpload() {
    const { page, token } = await start();
    const id = await task(token, 'With a file');
    let sent = 0;
    await page.route('**/attachments/upload**', async (r) => { sent++; await sleep(2500); await r.continue(); });
    await page.goto(`${BASE}/tasks/${id}`);
    await page.getByRole('button', { name: /Edit attachments/ }).first().click();
    const input = page.locator('input[type=file]'); await input.waitFor({ state: 'attached' });
    await input.setInputFiles({ name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('a plan') });
    await page.getByTestId('uploading').getByText('Uploading “plan.txt”').waitFor();
    ok('an upload says that it is under way, and a second one has to wait', await input.isDisabled());
    await page.getByRole('button', { name: 'plan.txt', exact: true }).or(page.getByText('plan.txt', { exact: true })).first().waitFor();
    ok('...until it is done', (await until(() => page.getByTestId('uploading').innerText(), (t) => !t)) === '' && (await input.isEnabled()) && sent === 1);
  },
};

await run(tests, 'state');
