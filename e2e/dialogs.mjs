/**
 * The less-used dialogs: what is shown only once (recovery codes, new tokens and links) is not lost by a stray key or
 * click, nothing is sent twice, wrong dates are refused, webhooks are changed and paused, and a visitor of a public link
 * is told the truth. Run by e2e/run.sh after pages.mjs, against the same throwaway stack (`node dialogs.mjs <name>...`
 * runs some). Linking a single sign-on account is in ui.mjs, next to the rest of it.
 */
import { createHmac } from 'node:crypto';
import { BASE, PW, ok, sleep, until, api, account, browser, start, run } from './common.mjs';

const make = async (token, path, body, method = 'POST') => {
  const res = await api(method, path, body, token);
  if (res.status >= 300) throw new Error(`${method} ${path}: ${JSON.stringify(res)}`);
  return res.body;
};
const read = async (token, path) => (await api('GET', path, undefined, token)).body;
const seen = (locator, timeout = 8000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const gone = (locator) => locator.first().waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false);
const accept = async (page) => { await page.getByTestId('confirm-accept').click(); await gone(page.getByTestId('confirm-accept')); };
/** What the open question says; it is answered with Cancel. */
const decline = async (page) => {
  const dialog = page.locator('dialog[open]').filter({ has: page.getByTestId('confirm-accept') });
  if (!(await seen(dialog))) return 'nothing asked';
  const said = await dialog.innerText();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await gone(page.getByTestId('confirm-accept'));
  return said;
};
/** Answers the password question before a token is made, if it comes. */
const step = async (page) => {
  if (await seen(page.locator('#step-up-password'), 2500)) { await page.fill('#step-up-password', PW); await page.getByTestId('step-up-confirm').click(); await gone(page.locator('#step-up-password')); }
};
/** Requests of that kind take longer, as on a slow connection. */
const slow = (page, url, method, ms) => page.route(url, async (r) => { if (r.request().method() === method) await sleep(ms); await r.continue(); });
const codesShown = (page) => page.getByTestId('recovery-codes');
const mark = Math.random().toString(16).slice(2, 7);

function totp(secret, shift = 0) {
  let bits = '';
  for (const c of secret.replace(/\s|=/g, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))), msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + shift));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** From the password to the recovery codes, on the security page or at the gate. */
async function setUpMfa(page) {
  await page.fill('#mfa-setup-password', PW);
  await page.getByTestId('mfa-setup-start').click();
  const secret = await page.getByTestId('mfa-secret').innerText();
  await page.fill('#mfa-setup-code', totp(secret));
  await page.getByTestId('mfa-setup-enable').click();
  await codesShown(page).waitFor();
  return secret;
}

const tests = {
  /** Turning 2FA on, an older tab, and moving to a new phone: one after another, on an account of its own. */
  async twoFactor() {
    const { page, ctx, username } = await start('phone');
    await page.goto(`${BASE}/user/settings/security`);
    await page.getByTestId('mfa-start').click();
    const other = await ctx.newPage(); other.setDefaultTimeout(15000);
    await other.goto(`${BASE}/user/settings/api-tokens`); await other.getByLabel('Token Name').waitFor();
    const old = await setUpMfa(page);
    await page.locator('a[href="/dashboard"]').first().click();
    ok('the menu asks before recovery codes nobody saved are gone', (await decline(page)).includes('recovery codes') && await seen(codesShown(page)));
    await page.locator('#user-menu-btn').click(); await page.getByRole('menuitem', { name: 'Logout' }).click();
    ok('...and so does signing out', (await decline(page)).includes('recovery codes') && await seen(codesShown(page)));

    // The other tab still believes that 2FA is off.
    await other.getByLabel('Token Name').fill('from the other tab');
    await other.getByRole('button', { name: 'Create', exact: true }).click();
    await other.locator('#step-up-password, #step-up-code').first().waitFor();
    if (await other.locator('#step-up-password').count()) { await other.fill('#step-up-password', PW); await other.getByTestId('step-up-confirm').click(); }
    ok('a tab from before 2FA was turned on asks for the code after all', await seen(other.locator('#step-up-code')));
    await other.close();

    const first = await codesShown(page).innerText();
    await page.getByTestId('recovery-codes-done').click();
    await page.getByTestId('mfa-replace').click();
    await page.fill('#mfa-setup-password', PW); await page.fill('#mfa-replace-code', '000000');
    await page.getByTestId('mfa-setup-start').click();
    ok('a new phone needs a code from the old one', await seen(page.getByRole('main').getByRole('alert')) && (await page.getByTestId('mfa-secret').count()) === 0);
    await page.fill('#mfa-replace-code', first.match(/[a-z0-9]{4,}-[a-z0-9-]+/i)[0]);
    await page.getByTestId('mfa-setup-start').click();
    const secret = await page.getByTestId('mfa-secret').innerText();
    ok('...a recovery code will do, and the new secret is another one', secret !== old);
    await page.fill('#mfa-setup-code', totp(secret));
    await page.getByTestId('mfa-setup-enable').click();
    ok('the new app is confirmed with new recovery codes', await seen(codesShown(page)) && (await codesShown(page).innerText()) !== first);
    await page.getByTestId('recovery-codes-done').click();
    const signIn = async (code) => {
      const { body } = await api('POST', '/auth/login', { username, password: PW });
      return (await api('POST', '/auth/login/code', { mfaToken: body.mfaToken, code })).status;
    };
    ok('the old app no longer signs in, the new one does', (await signIn(totp(old, 1))) === 401 && (await signIn(totp(secret, 1))) === 200);
  },

  async gate() {
    const g = await start('gate'), o = await account('owner');
    const uid = (await read(g.token, '/users/me')).id;
    const set = await make(o.token, '/user/mfa/setup', { password: PW });
    await make(o.token, '/user/mfa/enable', { code: totp(set.secret) });
    const team = await make(o.token, '/teams', { name: `Safe ${mark}` });
    await make(o.token, `/teams/${team.id}`, { requireMfa: true }, 'PUT');
    await make(o.token, '/team-members', { teamId: team.id, userId: uid });
    const { page, ctx } = g;
    await page.goto(`${BASE}/dashboard`); await page.getByTestId('mfa-gate').waitFor();
    await setUpMfa(page);
    await ctx.setOffline(true); await sleep(1500); await ctx.setOffline(false); await sleep(4000);
    ok('a short loss of connection leaves the recovery codes of the required setup', await seen(codesShown(page), 1000));
    await page.getByTestId('recovery-codes-done').click();
    ok('...and "saved" opens the app', await seen(page.locator('#user-menu-btn')) && (await page.getByTestId('mfa-gate').count()) === 0);
  },

  async apiTokens() {
    const { page, token, ctx } = await start();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${BASE}/user/settings/api-tokens`);
    const name = page.getByLabel('Token Name'), create = page.getByRole('button', { name: 'Create', exact: true });
    const named = async (n) => (await read(token, '/tokens')).filter((x) => x.name === n);
    const shown = page.locator('code.token-value');
    await name.fill(`First ${mark}`); await create.click(); await step(page); await shown.first().waitFor();
    const url = /\/tokens$/;
    await slow(page, url, 'POST', 500);
    await name.fill(`Twice ${mark}`); await name.press('Enter'); await name.press('Enter');
    await until(() => shown.count(), (n) => n === 2); await sleep(1200);
    ok('Enter twice makes one token', (await named(`Twice ${mark}`)).length === 1);
    ok('...and a new one leaves the one before on the page', (await shown.count()) === 2);
    await page.unroute(url);

    await page.locator('a[href="/dashboard"]').first().click();
    ok('leaving with a token that was not copied asks', (await decline(page)).includes('not copied') && page.url().endsWith('/api-tokens'));
    for (const i of [0, 1]) await page.getByRole('button', { name: 'Copy token' }).nth(i).click();
    ok('Copy copies it', (await page.evaluate(() => navigator.clipboard.readText())) === (await shown.last().innerText()));

    for (const [what, day] of [['in the past', '2020-01-01'], ['with too many digits in the year', '202666-01-01']]) {
      await name.fill(`Wrong ${mark}`);
      // As a browser that ignores the field's limits would send it.
      await page.locator('#token-expiry').evaluate((el, v) => { el.form.noValidate = true; el.type = 'text'; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, day);
      await create.click();
      ok(`an expiry ${what} is refused`, await seen(page.getByText('must be in the future')) && (await named(`Wrong ${mark}`)).length === 0);
      await page.locator('.toast-stack').getByRole('button').first().click().catch(() => {});
    }
    await page.locator('a[href="/dashboard"]').first().click();
    ok('once copied, leaving asks nothing', await page.waitForURL(/dashboard/).then(() => true, () => false));
  },

  async calendarLink() {
    const { page, token } = await start('guest');
    await page.goto(`${BASE}/user/settings/calendar`);
    const before = (await read(token, '/calendar-feeds')).length;
    await slow(page, /\/calendar-feeds$/, 'POST', 500);
    await page.fill('#feed-name', `Mine ${mark}`);
    await page.getByRole('button', { name: 'Create', exact: true }).evaluate((b) => { b.click(); b.click(); });
    await page.getByTestId('feed-url').waitFor(); await sleep(1200);
    ok('a double click makes one calendar link', (await read(token, '/calendar-feeds')).length === before + 1);
    ok('its box names it', await seen(page.getByText(`“Mine ${mark}” created`)));
    await page.getByRole('button', { name: 'Revoke' }).last().click(); await accept(page);
    ok('revoking it takes its address away', await gone(page.getByTestId('feed-url')));
  },

  async publicLink() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: `Linked ${mark}` });
    await page.goto(`${BASE}/projects/${project.id}/edit`);
    await page.getByRole('button', { name: 'Public link' }).click();
    await page.getByTestId('share-create').click(); await accept(page);
    const address = page.getByTestId('share-url'); await address.waitFor();
    const url = await address.innerText();
    await page.keyboard.press('Escape');
    ok('Escape does not throw a new public link away unasked', (await decline(page)).includes('not copied') && await seen(address));
    await page.keyboard.press('Escape'); await accept(page);
    ok('...but closes once agreed', await gone(address));

    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' }), visitor = await ctx.newPage();
    const answer = (status, body) => (r) => r.fulfill({ status, json: body });
    await visitor.route(/\/shared$/, (r) => (r.request().method() === 'POST' ? answer(503, { message: 'x' })(r) : r.continue()));
    await visitor.goto(url);
    const failed = visitor.getByTestId('shared-unavailable');
    ok('a server that does not answer is no dead link', await seen(failed) && !/expired|revoked/.test(await visitor.locator('body').innerText()));
    await visitor.unroute(/\/shared$/);
    await failed.getByRole('button', { name: 'Try again' }).click();
    ok('...and trying again shows it', await seen(visitor.getByRole('heading', { name: project.name })));
    await visitor.goto('about:blank'); await visitor.goto(`${url.slice(0, -6)}000000`);
    ok('a dead link is called one', await seen(visitor.getByText('This link does not work')));
    await ctx.close();
  },

  async webhooks() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: `Hooked ${mark}` });
    const list = () => read(token, `/webhooks?projectId=${project.id}`);
    await page.goto(`${BASE}/projects/${project.id}/settings/webhooks`);
    await page.fill('#wh-url', 'https://user:pass@example.com/one'); await page.getByRole('button', { name: 'Create Webhook' }).click();
    ok('a refused address is said at the form, and stays there', await seen(page.locator('form').filter({ has: page.locator('#wh-url') }).getByRole('alert')) && (await page.inputValue('#wh-url')).includes('user:pass'));
    await page.fill('#wh-url', 'https://example.com/one'); await page.selectOption('#wh-event', 'task.created'); await page.fill('#wh-secret', 'first secret');
    await page.getByRole('button', { name: 'Create Webhook' }).click();
    const row = page.getByTestId('webhook-row');
    ok('a project’s webhook has an event and a secret', await seen(row) && /task\.created.*signed/s.test(await page.getByTestId('webhook-event').innerText()) && (await list())[0].hasSecret);
    await row.getByRole('button', { name: 'Edit webhook' }).click();
    const form = page.getByTestId('webhook-edit');
    await form.locator('#wh-edit-event').selectOption('*'); await form.getByRole('button', { name: 'Save' }).click(); await gone(form);
    let [hook] = await list();
    ok('it is changed without losing the secret', hook.event === '*' && hook.hasSecret, JSON.stringify(hook));
    await row.getByRole('button', { name: 'Edit webhook' }).click();
    await form.locator('#wh-edit-url').fill('https://example.com/two');
    const hint = await seen(form.getByTestId('webhook-secret-again')); await form.getByRole('button', { name: 'Save' }).click();
    ok('a new address asks for the secret again', hint && await seen(form.getByRole('alert').getByText('enter the signing secret again')) && (await list())[0].url.endsWith('/one'));
    await form.locator('#wh-edit-secret').fill('second secret'); await form.getByRole('button', { name: 'Save' }).click(); await gone(form);
    [hook] = await list();
    ok('...and is saved with it', hook.url === 'https://example.com/two' && hook.hasSecret, JSON.stringify(hook));
    await row.getByRole('button', { name: 'Edit webhook' }).click();
    await form.getByLabel('Remove the saved secret').check(); await form.getByRole('button', { name: 'Save' }).click(); await gone(form);
    [hook] = await list();
    ok('the secret can be taken away', !hook.hasSecret && !(await page.getByTestId('webhook-event').innerText()).includes('signed'));
    await row.getByRole('button', { name: 'Pause' }).click();
    ok('it is paused', await seen(row.getByText('Switched off')) && (await list())[0].active === false);
    await row.getByRole('button', { name: 'Turn on again' }).click();
    ok('...and turned on again', await seen(row.getByRole('button', { name: 'Pause' })) && (await list())[0].active === true);
    await row.getByRole('button', { name: 'Delete webhook' }).click();
    ok('deleting it names the address', (await decline(page)).includes('https://example.com/two'));
  },

  /** Two webhooks edited one after another, and one that stopped because its maker does not manage the project any more. */
  async webhookForms() {
    const { page, token } = await start(), maker = await account('guest');
    const project = await make(token, '/projects', { name: `Two hooks ${mark}` });
    for (const x of ['a', 'b']) await make(token, '/webhooks', { url: `https://example.com/${x}`, event: 'project.deleted', projectId: project.id });
    await slow(page, /\/webhooks\/\d+$/, 'PUT', 1500);
    await page.goto(`${BASE}/projects/${project.id}/settings/webhooks`);
    const edit = (x) => page.getByRole('button', { name: new RegExp(`Edit webhook .*/${x}$`) }), url = page.locator('#wh-edit-url');
    await edit('a').click(); await url.fill('https://example.com/typed'); await edit('b').click();
    ok('editing another webhook asks before what was typed is thrown away', (await decline(page)).includes('Throw away') && (await url.inputValue()).endsWith('/typed'));
    await page.getByTestId('webhook-edit').getByRole('button', { name: 'Save' }).click();
    ok('no other one is opened while one is being saved', await edit('b').isDisabled());
    await gone(url); await edit('b').click();
    ok('...afterwards it is', (await url.inputValue()).endsWith('/b') && await page.getByTestId('webhook-restarts').count() === 0);

    const me = (await read(token, '/users/me')).id, theirs = await make(maker.token, '/projects', { name: `Given ${mark}` });
    await make(maker.token, `/projects/${theirs.id}/users`, { userId: me, permission: 'admin' });
    await make(token, '/webhooks', { url: 'https://example.com/left', event: 'project.deleted', projectId: theirs.id });
    await make(maker.token, `/projects/${theirs.id}/users/${me}`, undefined, 'DELETE');
    const owner = await start('guest'); await owner.page.goto(`${BASE}/projects/${theirs.id}/settings/webhooks`);
    await owner.page.getByRole('button', { name: 'Edit webhook' }).click();
    ok('the form of a stopped webhook says that saving starts it again', (await owner.page.getByTestId('webhook-restarts').innerText().catch(() => '')).includes('starts it again'));
    await owner.page.getByTestId('webhook-edit').getByRole('button', { name: 'Save' }).click();
    const kept = await until(async () => (await read(maker.token, `/webhooks?projectId=${theirs.id}`))[0], (h) => !h.stopped);
    ok('...and it does, also when nothing was changed', !kept.stopped && kept.url.endsWith('/left') && kept.event === 'project.deleted', JSON.stringify(kept));
  },

  /** A public link not copied yet: Escape again and again, leaving while one is being made, and signing out elsewhere. */
  async shareDialog() {
    const { page, ctx, token } = await start();
    const project = await make(token, '/projects', { name: `Escape ${mark}` });
    const open = async () => { await page.goto(`${BASE}/projects/${project.id}/edit`); await page.getByRole('button', { name: 'Public link' }).click(); };
    const link = page.getByTestId('share-url'), question = page.getByTestId('confirm-accept');
    await open(); await page.getByTestId('share-create').click(); await accept(page); await link.waitFor(); await sleep(500);
    let lost = 0, asked = 0;
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Escape'); await sleep(i < 6 ? 60 : 350); lost += !(await link.isVisible()); asked += await question.count(); }
    ok('Escape pressed again and again never closes it without an answer', !lost && asked > 3, `${lost} lost, ${asked} asked`);
    await sleep(400); if (await question.count()) await decline(page);
    await page.keyboard.press('Escape'); await accept(page); await gone(link);
    await page.getByRole('button', { name: 'Public link' }).click();
    ok('once closed it opens again', await seen(page.getByTestId('share-create')));

    await page.getByTestId('share-create').click(); await accept(page); await link.waitFor();
    const other = await ctx.newPage(); await other.goto(`${BASE}/dashboard`);
    await other.locator('#user-menu-btn').click(); await other.getByRole('menuitem', { name: 'Logout' }).click();
    ok('signing out elsewhere takes this window to the sign-in page, with no question in the way', await page.waitForURL(/user\/login/, { timeout: 8000 }).then(() => true, () => false) && !(await question.count()), page.url());
  },

  /** Leaving while the answer that brings a secret is on its way. */
  async beingMade() {
    const { page } = await start();
    await slow(page, /\/calendar-feeds$/, 'POST', 2500);
    await page.goto(`${BASE}/user/settings/calendar`); await page.fill('#feed-name', `Slow ${mark}`);
    await page.getByRole('button', { name: 'Create', exact: true }).click(); await sleep(300);
    await page.locator('a[href="/dashboard"]').first().click();
    ok('leaving while a calendar link is being made asks', (await decline(page)).includes('being made'));
    ok('...and staying shows it', await seen(page.getByTestId('feed-url')));
  },

  async channel() {
    const { page } = await start();
    let url = null;
    const plugin = () => ({ key: 'chat-webhook', name: 'Chat webhook', description: 'x', isChannel: true, configured: true, enabled: true, types: ['task_assigned'], suspendedAt: null, lastDeliveryAt: null, lastError: null, droppedAt: null, account: null, fields: [{ key: 'url', kind: 'secret', label: 'URL', required: true, value: null, isSet: true, maxLength: 500 }] });
    await page.route(/\/user\/plugins$/, (r) => r.fulfill({ json: [plugin()] }));
    await page.route(/\/user\/plugins\/[^/]+\/test$/, (r) => { url = r.request().url(); return r.fulfill({ json: { ok: true, error: null } }); });
    await page.goto(`${BASE}/user/settings/channels`);
    const field = page.locator('#channel-chat-webhook-url'), test = page.getByRole('button', { name: 'Send a test message' });
    await field.fill('https://new.example/hook');
    ok('with an unsaved address the test waits and says why', await test.isDisabled() && await seen(page.getByText('Save your changes first')) && url === null);
    await field.fill(''); await test.click();
    ok('...without one it is sent', await seen(page.getByText('Test message sent')) && url !== null);
  },

  async versions() {
    const { page, token } = await start();
    const task = await make(token, '/tasks', { title: 'v0' });
    for (let i = 1; i < 75; i++) await make(token, `/tasks/${task.id}`, { title: `v${i}` }, 'PUT');
    const errors = []; page.on('pageerror', (e) => errors.push(e.message.slice(0, 100)));
    await page.goto(`${BASE}/tasks/${task.id}?tab=activity`);
    await slow(page, /before=/, 'GET', 500);
    const more = page.getByRole('button', { name: 'Load more' });
    await more.last().waitFor(); const asked = []; page.on('request', (r) => /node-revisions.*before=/.test(r.url()) && asked.push(r.url()));
    for (const b of await more.all()) await b.evaluate((e) => { e.click(); e.click(); });
    await sleep(2500);
    ok('a double click on "Load more" loads the next versions once', errors.length === 0 && asked.length === 1, `${errors.join()} ${asked.length}`);
  },

  async repeat() {
    const { page, token } = await start();
    const task = await make(token, '/tasks', { title: `Water ${mark}`, dueDate: '2027-02-01' });
    const saved = () => read(token, `/tasks/${task.id}`);
    await page.goto(`${BASE}/tasks/${task.id}`);
    await page.getByRole('button', { name: /repeat/i }).first().click();
    const box = page.locator('fieldset', { has: page.getByRole('combobox', { name: 'Repeat', exact: true }) });
    await box.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('default');
    ok('one day is "Every 1 day"', (await box.getByRole('combobox', { name: 'Repeat', exact: true }).locator('option:checked').innerText()).trim() === 'day');
    await box.getByRole('combobox', { name: 'Ends' }).selectOption('until');
    const save = page.getByRole('button', { name: 'Save', exact: true }).last();
    await save.click();
    ok('repeating until a date needs the date', await seen(page.getByText('Choose the date on which')) && !(await saved()).repeatAfter);
    await box.getByRole('combobox', { name: 'Ends' }).selectOption('never');
    await box.getByRole('spinbutton').fill(''); await save.click();
    ok('an emptied number is asked for, not guessed', await seen(page.getByText('whole number from 1 to')) && !(await saved()).repeatAfter);
    await box.getByRole('spinbutton').fill('2'); await save.click();
    ok('a complete rule is saved', (await until(async () => (await saved()).repeatAfter, (v) => v === 2)) === 2);
  },

  async importing() {
    const { page } = await start();
    await page.goto(`${BASE}/user/settings/import`);
    const pick = (name, text, enc = 'utf8') => page.locator('#import-file').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text, enc) });
    const go = page.locator('form button[type=submit]').last();
    await page.locator('#import-source').selectOption('csv');
    await pick('a.csv', 'title,priority,Cost\nA,Whatever,5\n'); await go.click();
    await page.getByRole('link', { name: /open/i }).first().waitFor();
    ok('the import says what it did not take over', await seen(page.getByText('priorities that were not recognized')) && await seen(page.getByText('columns that were not recognized')));
    ok('after an import no old file is left in the field', (await page.locator('#import-file').evaluate((e) => e.files.length)) === 0);
    await pick('excel.txt', '\ufeffNázev\tPriorita\nPráce\tNaléhavá\n', 'utf16le'); await go.click();
    ok('a text file saved from Excel is imported', await seen(page.getByRole('link', { name: /open/i })) && !(await page.getByText('not a supported export').count()));
  },
};
await run(tests, 'dialogs');
