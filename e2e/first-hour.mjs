/**
 * The first hour with the app: signing up (also with a mistyped address), links from emails, invitations, signing in
 * with an address, the question about the time zone, and what an empty app offers.
 * Run by e2e/run.sh after pages.mjs, against the same throwaway stack (`node first-hour.mjs <name>...` runs some). The
 * invitation needs BACKEND_EXEC (how to run a command in the backend).
 */
import { execSync } from 'node:child_process';
import { BASE, MP, PW, ok, until, api, account, browser, start, run } from './common.mjs';

const seen = (locator) => locator.first().waitFor().then(() => true, () => false);
const gone = (locator) => locator.first().waitFor({ state: 'detached' }).then(() => true, () => false);
const PRAGUE = { ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'Europe/Prague' };
const open = async (path, options = PRAGUE) => {
  const ctx = await browser.newContext(options), page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path);
  return { ctx, page };
};
/** The newest link to a page in the emails to an address, as a path. */
const mailed = (address, to) => until(async () => {
  const { messages } = await (await fetch(`${MP}/api/v1/messages?limit=200`)).json();
  for (const m of messages.filter((x) => x.To[0].Address === address)) {
    const found = (await (await fetch(`${MP}/api/v1/message/${m.ID}`)).json()).Text.match(new RegExp(`${to}\\?\\S+`));
    if (found) return found[0];
  }
}, Boolean);
const name = (prefix) => prefix + Math.random().toString(16).slice(2, 8);
const me = async (username) => {
  const { body } = await api('POST', '/auth/login', { username, password: PW });
  return { token: body.access_token, ...(await api('GET', '/users/me', undefined, body.access_token)).body };
};
const fillSignUp = async (page, username, email) => {
  await page.locator('#reg-username').waitFor();
  await page.waitForLoadState('networkidle');
  if (await page.locator('#reg-invite').count()) await page.fill('#reg-invite', 'e2e-invite-code');
  await page.fill('#reg-username', username);
  await page.fill('#reg-email', email);
  await page.fill('#reg-password', PW);
  await page.check('#reg-terms');
  await page.getByRole('button', { name: 'Create account' }).click();
};
const alone = async (page) => (await page.locator('main').count()) === 1 && (await page.locator('#user-menu-btn').count()) === 0;

const tests = {
  async signUp() {
    const username = name('nina'), typo = `${username}@exmaple.com`, right = `${username}@example.com`;
    const { ctx, page } = await open('/tasks/create');
    await page.waitForURL(/user\/login/);
    await page.getByRole('link', { name: 'Register' }).click();
    await page.waitForURL(/register/);
    ok('the page somebody was going to is kept when they need an account', page.url().includes('redirect='), page.url());
    ok('signing up stands alone, without the menus of the app', await alone(page));
    await fillSignUp(page, username, typo);
    const form = page.getByTestId('confirm-link'), field = page.locator('#resend-email');
    ok('after signing up one sees which address got the link', await seen(page.getByText(`link to ${typo}`)) && (await field.inputValue()) === typo);
    ok('...and that an account nobody confirms is deleted', await seen(page.getByText('within 7 days')));

    await ctx.setOffline(true);
    await form.getByRole('button', { name: 'Send' }).click();
    ok('sending the link without a connection says that it failed', await seen(form.getByRole('alert')));
    await ctx.setOffline(false);
    await field.fill(right);
    await form.getByRole('button', { name: 'Send' }).click();
    ok('a mistyped address can be corrected', await seen(form.getByText(`We sent a link to ${right}`)) && (await form.getByRole('alert').count()) === 0);
    const link = await mailed(right, '/user/verify-email');
    ok('...and the link arrives there', Boolean(link));

    const mail = await ctx.newPage(); mail.setDefaultTimeout(15000);
    await mail.goto(BASE + link);
    ok('the link confirms the address', await seen(mail.getByText('Email confirmed')));
    await mail.goto('about:blank'); await mail.goto(BASE + link);
    ok('opened again it says that the address is probably confirmed', await seen(mail.getByText('probably confirmed')));
    ok('...and offers a new link', await seen(mail.getByTestId('confirm-link')));
    const colors = await mail.locator('#resend-email').evaluate((el) => [getComputedStyle(el, '::placeholder').color, getComputedStyle(el).color]);
    ok('example text in a field does not look typed', colors[0] !== colors[1], colors.join(' / '));
    await mail.close();

    await page.getByRole('link', { name: 'Go to Sign in' }).click();
    await page.getByLabel('Username or email').fill(right);
    await page.fill('#login-password', PW);
    await page.click('button[type=submit]');
    ok('one signs in with the address and lands where one was going', await page.waitForURL(/\/tasks\/create/).then(() => true, () => false), page.url());
    ok('the time zone came from the browser, so nothing is asked', (await me(username)).timezone === 'Europe/Prague' && (await page.getByTestId('zone-question').count()) === 0);
    await page.goto(`${BASE}/user/register`);
    ok('who has an account is not offered another', await page.waitForURL(/dashboard/).then(() => true, () => false), page.url());

    ok('an empty app says where to start', await seen(page.getByTestId('first-steps')));
    await api('POST', '/tasks', { title: 'My first task' }, (await me(username)).token);
    await page.reload();
    await page.waitForLoadState('networkidle');
    ok('...until there is something in it', await gone(page.getByTestId('first-steps')));
    await ctx.close();
  },

  async unconfirmed() {
    const username = name('una'), email = `${username}@example.com`;
    await api('POST', '/users', { username, email, password: PW, acceptTerms: true, inviteCode: 'e2e-invite-code', language: 'en', timezone: 'UTC' });
    const { ctx, page } = await open('/user/login');
    await page.fill('#login-username', username);
    await page.fill('#login-password', PW);
    await page.click('button[type=submit]');
    ok('who has not confirmed sees the address at sign-in and can correct it', await seen(page.getByTestId('confirm-link')) && (await page.locator('#resend-email').inputValue()) === email);
    await ctx.close();
  },

  async usedAccount() {
    const { ctx, page } = await open('/user/login');
    // What the server says about an account that was in use before its address had to be confirmed (first-hour-smoke.py).
    await page.route('**/auth/login', (r) => r.fulfill({ status: 403, json: { statusCode: 403, code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified', email: 'used@example.com', correctable: false } }));
    await page.fill('#login-username', 'used'); await page.fill('#login-password', PW); await page.click('button[type=submit]');
    const address = page.locator('#resend-email');
    ok('an account already in use gets its link only at the address it has', await seen(address) && (await address.inputValue()) === 'used@example.com' && !(await address.isEditable()));
    await ctx.close();
  },

  async invitation() {
    const boss = await account('boss');
    execSync(`${process.env.BACKEND_EXEC} node dist/scripts/promote-admin.js ${boss.username}`, { stdio: 'pipe' });
    const { token } = await me(boss.username);
    await api('POST', '/user/step-up', { password: PW }, token);
    const username = name('ivy'), email = `${username}@example.com`;
    const made = await api('POST', '/admin/users', { username, email, language: 'en' }, token);
    ok('an administrator invites somebody', made.status === 201, JSON.stringify(made));
    const link = await mailed(email, '/user/password-reset');

    const { ctx, page, username: other } = await start('main', { timezoneId: 'Europe/Prague' });
    await page.goto(BASE + link);
    const warning = page.getByTestId('other-account');
    ok('a link for somebody else than who is signed in says so', await seen(warning) && (await warning.innerText()).includes(other) && (await warning.innerText()).includes(username));
    ok('...before anything is typed, and without the menus of the app', (await page.locator('#new-password').count()) === 0 && await alone(page));
    await page.getByRole('button', { name: 'Sign out and continue' }).click();
    ok('after signing out it goes on, with the name of the account', await seen(page.locator('#new-password')) && (await page.getByTestId('link-account').innerText()).includes(username));
    const activate = page.getByRole('button', { name: 'Activate account' });
    await page.fill('#new-password', PW);
    await page.fill('#confirm-password', PW);
    ok('the terms have to be accepted', await activate.isDisabled());
    await page.check('#activate-terms');
    await activate.click();
    ok('the sign-in page says that the account is ready', await seen(page.getByTestId('account-ready')));
    ok('...and knows the name', (await page.locator('#login-username').inputValue()) === username);
    await page.fill('#login-password', PW);
    await page.click('button[type=submit]');
    await page.waitForURL(/dashboard/);
    ok('the account has the time zone of the browser', (await me(username)).timezone === 'Europe/Prague');
    await ctx.close();

    const again = await open(link);
    ok('a used link says so at once and offers a new one', await seen(again.page.getByRole('link', { name: 'Request a new link' })) && (await again.page.locator('#new-password').count()) === 0);
    await again.ctx.close();
  },

  async zone() {
    const { ctx, page, username } = await start('zoe', { timezoneId: 'Europe/Prague' });
    const question = page.getByTestId('zone-question');
    ok('an account in UTC on a device elsewhere is asked about it', await seen(question.getByText('Europe/Prague')));
    await question.getByRole('button', { name: 'Keep UTC' }).click();
    await gone(question);
    await page.reload();
    await page.waitForLoadState('networkidle');
    ok('who keeps UTC is not asked again', (await question.count()) === 0 && (await me(username)).timezone === 'UTC');
    await ctx.close();

    const second = await start('zoe', { timezoneId: 'Europe/Prague' });
    await second.page.getByRole('button', { name: 'Use Europe/Prague' }).click();
    ok('one click takes the zone of the device', await seen(second.page.getByText('Your time zone is now Europe/Prague')) && (await me(username)).timezone === 'Europe/Prague');
    ok('...and the question is gone', await gone(second.page.getByTestId('zone-question')));
    await second.ctx.close();
  },

  async withoutMail() {
    const { ctx, page } = await open('/terms');
    await page.route('**/auth/config', async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, json: { ...(await res.json()), mailEnabled: false, emailVerificationRequired: false } });
    });
    await page.goto(`${BASE}/user/get-password-reset`);
    ok('a server without mail does not promise a reset link', await seen(page.getByTestId('no-mail')) && (await page.locator('#reset-email').count()) === 0);
    await page.route('**/users', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 201, json: {} }) : route.continue()));
    await page.goto(`${BASE}/user/register`);
    await fillSignUp(page, 'nomail', 'nomail@example.com');
    ok('signing up without mail ends with "your account is ready"', await seen(page.getByTestId('account-ready')) && (await page.locator('#login-username').inputValue()) === 'nomail');
    await page.unrouteAll({ behavior: 'ignoreErrors' }); // the sign-in page may still be asking for the config
    await ctx.close();
  },
};

await run(tests, 'first-hour');
