/** What the browser tests share: the stack's address, API calls, accounts and signing in. */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

export const BASE = process.env.BASE_URL || 'https://localhost:8443';
/** Other than under BASE only when run by hand against a local dev server, then with
    E2E_USERS (`main:alice,guest:bob`, accounts that exist) and E2E_PASSWORD. */
const API = process.env.API_URL || `${BASE}/api`;
export const MP = process.env.MAILPIT_URL || 'http://127.0.0.1:8126';
export const ARTIFACTS = process.env.ARTIFACTS_DIR || path.resolve('artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });
export const PW = process.env.E2E_PASSWORD || 'browser state pass 1';
const score = { pass: 0, fail: 0 };
export const ok = (name, cond, extra = '') => { cond ? score.pass++ : score.fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : `  ${extra}`)); };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The value once `test` accepts it, or the last one after `wait` ms. */
export async function until(read, test, wait = 12000) {
  const end = Date.now() + wait;
  for (;;) {
    const v = await read();
    if (test(v) || Date.now() > end) return v;
    await sleep(wait > 30000 ? 3000 : 500);
  }
}
export async function api(method, url, body, token) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status === 429) throw new Error(`${method} ${url}: too many requests in a minute (is another run just before this one?)`);
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
export const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });

const accounts = {};
/** The account of that name, registered at its first use. */
export const account = (name) => (accounts[name] ??= register(name));
async function register(prefix) {
  const existing = process.env.E2E_USERS?.match(new RegExp(`${prefix}:([^,]+)`))?.[1];
  if (existing) return { username: existing, token: (await api('POST', '/auth/login', { username: existing, password: PW })).body.access_token };
  const username = prefix + Math.random().toString(16).slice(2, 8), email = `${username}@example.com`;
  const made = await api('POST', '/users', { username, email, password: PW, acceptTerms: true, inviteCode: 'e2e-invite-code', language: 'en', timezone: 'UTC' });
  if (made.status !== 201) throw new Error(`registering failed: ${JSON.stringify(made)}`);
  const token = await until(async () => {
    const list = (await (await fetch(`${MP}/api/v1/messages?limit=200`)).json()).messages;
    const mail = list.find((m) => m.To[0].Address === email && m.Subject.includes('Confirm'));
    return mail && (await (await fetch(`${MP}/api/v1/message/${mail.ID}`)).json()).Text.match(/verify-email\?token=([0-9a-f]+)/)?.[1];
  }, Boolean);
  // Only so many confirmations a minute (LOGIN_RATE_LIMIT): the scripts run one after another, each with its own accounts.
  const verified = await until(() => api('POST', '/auth/email/verify', { token }).catch((err) => ({ status: 429, body: err.message })), (r) => r.status !== 429, 70000);
  if (verified.status >= 300) throw new Error(`confirming the email failed: ${JSON.stringify(verified)}`);
  return { username, token: (await api('POST', '/auth/login', { username, password: PW })).body.access_token };
}
export async function signIn(page, username, base = BASE) {
  await page.fill('#login-username', username);
  await page.fill('#login-password', PW);
  await page.click('button[type=submit]');
  await page.waitForURL(/dashboard/);
  await page.waitForSelector('#user-menu-btn');
  if (base === BASE) await page.waitForLoadState('networkidle');
}
export async function start(name = 'main', options = {}) {
  const a = await account(name);
  // In UTC, as the accounts are: elsewhere the app asks about the time zone (first-hour.mjs tests that).
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'UTC', ...options });
  const page = await ctx.newPage(); page.setDefaultTimeout(15000);
  await page.goto(`${BASE}/user/login`);
  await signIn(page, a.username);
  return { ...a, ctx, page };
}

/** Phone and tablet for `start()`, and a finger on such a page (a mouse test never shows what a touch does). */
export const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const TABLET = { viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true };
export async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  return {
    async drag([x0, y0], [x1, y1], { hold = 0, steps = 12 } = {}) {
      await send('touchStart', [x0, y0]);
      await sleep(hold);
      for (let i = 1; i <= steps; i++) { await send('touchMove', [x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps]); await sleep(16); }
      await send('touchEnd');
    },
    async tap(point, hold = 40) { await send('touchStart', point); await sleep(hold); await send('touchEnd'); },
  };
}
/** The middle of an element on the screen. */
export const middle = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

/** Run the tests named on the command line (all without any), four at a time, and end the process. */
export async function run(tests, name) {
  const only = process.argv.slice(2);
  const queue = Object.entries(tests).filter(([test]) => !only.length || only.includes(test));
  async function worker() {
    for (let next; (next = queue.shift()); ) {
      try { await next[1](); } catch (err) { ok(`${next[0]}: ran to the end`, false, String(err?.message ?? err).split('\n').slice(0, 4).join(' ')); }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (score.fail) {
    let i = 0;
    for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: path.join(ARTIFACTS, `${name}-${i++}.png`) }).catch(() => {});
  }
  // An answer still being made up for a page must not end the process with an error of its own.
  for (const c of browser.contexts()) for (const p of c.pages()) await p.unrouteAll({ behavior: 'ignoreErrors' });
  await browser.close();
  console.log(`\n${score.pass}/${score.pass + score.fail} passed`);
  process.exit(score.fail ? 1 : 0);
}
