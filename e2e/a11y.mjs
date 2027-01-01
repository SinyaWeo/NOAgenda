/**
 * Use without a mouse, with a screen reader, in high contrast needs and on a phone. Run by e2e/run.sh after state.mjs,
 * against the same throwaway stack (`node a11y.mjs <name>...` runs some of the tests). axe-core checks every kind of
 * page in both themes: names, roles, contrast, structure; what it cannot see (where the focus goes, what is announced,
 * what fits a small screen) is tested by hand below.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { BASE, ok, sleep, until, api, browser, account, start, run } from './common.mjs';

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const PHONE = { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true };
const TAG = Math.random().toString(16).slice(2, 7);

const made = {};
/** A project with an overdue, a dependent and a finished task, once per account. */
const data = (name) => (made[name] ??= (async () => {
  const { token } = await account(name);
  const post = async (url, body) => {
    const r = await api('POST', url, body, token);
    if (r.status >= 300) throw new Error(`${url}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const project = (await post('/projects', { name: `Garden ${TAG}` })).id;
  const add = async (title, more) => (await post('/tasks', { title: `${title} ${TAG}`, project: { id: project }, ...more })).id;
  const late = await add('Buy seeds', { status: 'open', priority: 2, startDate: day(-5), dueDate: day(-2) });
  const next = await add('Dig the bed', { status: 'open', priority: 4, startDate: day(1), dueDate: day(3) });
  await add('Read the book', { status: 'done', dueDate: day(0) });
  await add('Water it', { status: 'open', dueDate: day(0), dueHasTime: false, repeatMode: 'default', repeatAfter: 86400 });
  await post(`/tasks/${late}/relations`, { relatedTaskId: next, kind: 'blocks' });
  await post('/projects', { name: `Beds ${TAG}`, parentId: project });
  await post('/ideas', { text: `Try tomatoes ${TAG}`, projectId: project });
  await post('/labels', { title: `Outside ${TAG}`, color: '#22c55e' });
  const content = '# Soil\n\nDig *deep*, see [the guide](https://example.com/guide) and `compost`.\n\n- [x] spade\n- [ ] gloves\n\n1. one\n2. two\n\n> quoted\n\n```\ncode\n```\n\n| Bed | Seeds |\n|:-|-:|\n| A | 12 |\n\n#### Small\n\n<b>html</b>';
  const doc = (await post(`/nodes/${late}/documents`, { title: `Manual ${TAG}`, content })).id;
  await post(`/nodes/${project}/documents`, { title: `Notes ${TAG}`, content: 'x' });
  return { project, late, next, doc };
})());

const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await sleep(250); };
const open = async (page, url) => { await page.goto(BASE + url); await settle(page); };
/** What has the focus: its name, or BODY when it is lost. */
const focused = (page) => page.evaluate(() => {
  const e = document.activeElement;
  return !e || e === document.body ? 'BODY' : (e.getAttribute('aria-label') || e.innerText || e.id || e.tagName).trim().replace(/\s+/g, ' ');
});
const focusedIs = (page, test) => until(() => focused(page), test, 4000);
const widerThanScreen = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

const PAGES = ({ project, late, doc }) => [
  '/dashboard', '/inbox', '/projects', '/projects/new', '/tasks', '/tasks/create', `/tasks/${late}`, `/tasks/${late}?tab=activity`,
  `/tasks/${late}?tab=documents`, `/tasks/${late}/documents/${doc}`, `/tasks/${late}/documents/${doc}?edit=1`,
  ...['list', 'table', 'kanban', 'gantt', 'calendar', 'mindmap', 'documents'].map((v) => `/projects/${project}?view=${v}`),
  `/projects/${project}/edit`, ...['share', 'webhooks', 'activity'].map((s) => `/projects/${project}/settings/${s}`),
  '/ideas', '/upcoming', '/mindmap', '/teams', '/teams/new', '/labels', '/filters', '/activity', '/templates', '/archive', '/trash', '/about', '/user/settings',
  ...['profile', 'security', 'sessions', 'api-tokens', 'calendar', 'channels', 'webhooks', 'share-links', 'import', 'data-export', 'deletion'].map((s) => `/user/settings/${s}`),
];
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
async function violations(page) {
  await page.evaluate(AXE);
  return page.evaluate(async (tags) => {
    const found = [];
    // Both themes: the second one only for what the colors can break.
    for (const only of [{ type: 'tag', values: tags }, { type: 'rule', values: ['color-contrast'] }]) {
      const r = await window.axe.run(document, { runOnly: only, resultTypes: ['violations'] });
      // A mind map is zoomed out to fit: its buttons grow with the map's own zoom.
      const counts = (v, n) => v.id !== 'target-size' || !document.querySelector(n.target[0])?.closest('.svelte-flow');
      found.push(...r.violations.flatMap((v) => v.nodes.filter((n) => counts(v, n)).map((n) => `${v.id}: ${n.html.slice(0, 140)} (${(n.any[0]?.message ?? '').slice(0, 120)})`)));
      document.documentElement.classList.toggle('dark');
      await new Promise((done) => setTimeout(done, 300)); // color transitions
    }
    return found;
  }, RULES);
}
async function scan(page, urls, where) {
  for (const url of urls) {
    await open(page, url);
    const found = await violations(page), over = await widerThanScreen(page);
    ok(`${where}: ${url.replace(/\d+/g, 'N')} has no accessibility error and fits`, !found.length && over <= 0, `${found.length} found, ${over}px too wide: ${found.slice(0, 3).join(' | ')}`);
  }
}
/** Half of the pages in each of two windows of one session. */
async function scanAll(name, options, where) {
  const { ctx, page } = await start(name, { reducedMotion: 'reduce', ...options });
  const urls = PAGES(await data(name)), second = await ctx.newPage();
  await Promise.all([scan(page, urls.filter((_, i) => i % 2 === 0), where), scan(second, urls.filter((_, i) => i % 2 === 1), where)]);
  await ctx.close();
}

const tests = {
  computer: () => scanAll('main', { viewport: { width: 1280, height: 900 } }, 'computer'),

  async phone() {
    const { token } = await account('guest');
    await api('POST', '/user/settings/general', { language: 'cs' }, token);
    await scanAll('guest', PHONE, 'phone in Czech');
  },

  /** What opens only after a click: forms inside a page, and secrets shown once. */
  async openedForms() {
    const { ctx, page, token } = await start('boss', { reducedMotion: 'reduce', ...PHONE });
    const check = async (what) => {
      await sleep(500); // dialogs fade in
      const found = await violations(page), over = await widerThanScreen(page);
      ok(`opened: ${what} has no accessibility error and fits`, !found.length && over <= 0, `${found.length} found, ${over}px too wide: ${found.slice(0, 3).join(' | ')}`);
    };
    const hook = await api('POST', '/webhooks', { url: `https://example.com/${'long'.repeat(20)}`, event: '*', secret: 'x' }, token);
    if (hook.status >= 300) throw new Error(JSON.stringify(hook));
    await open(page, '/user/settings/webhooks');
    await page.getByRole('button', { name: 'Edit webhook' }).first().click(); await check('the form of a webhook');
    await open(page, '/user/settings/calendar');
    await page.fill('#feed-name', 'Phone'); await page.getByRole('button', { name: 'Create', exact: true }).click();
    await page.getByTestId('feed-url').waitFor(); await check('a new calendar address');
    await page.locator('a[href="/user/settings"]').first().click(); await page.getByTestId('confirm-accept').waitFor(); await check('the question before leaving');
    await page.getByTestId('confirm-accept').click(); await page.waitForURL(/\/user\/settings$/);
    const task = await api('POST', '/tasks', { title: `Repeats ${TAG}`, dueDate: '2030-01-01' }, token);
    await open(page, `/tasks/${task.body.id}`);
    await page.getByRole('button', { name: /repeat/i }).first().click();
    await page.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('weekly');
    await page.getByRole('combobox', { name: 'Ends' }).selectOption('until');
    await page.getByRole('button', { name: 'Save', exact: true }).last().click();
    await page.getByText('Choose the date on which').waitFor(); await check('a repeat rule with an error');
    await ctx.close();
  },

  async signedOut() {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', reducedMotion: 'reduce', ...PHONE });
    const page = await ctx.newPage();
    await scan(page, ['/user/login', '/user/register', '/user/get-password-reset', '/user/password-reset?token=x', '/user/verify-email?token=x', '/terms', '/privacy', '/shared#nos_none'], 'signed out');
    await open(page, '/user/login');
    ok('password managers can fill the sign-in form', (await page.getAttribute('#login-username', 'autocomplete')) === 'username' && (await page.getAttribute('#login-password', 'autocomplete')) === 'current-password');
    await ctx.close();
  },

  async byHand() {
    const { ctx, page, token } = await start('main', { viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
    const { project, late } = await data('main');

    // Menus
    await page.focus('#quick-add-btn'); await page.keyboard.press('Enter');
    ok('a menu opens on its first item', (await focusedIs(page, (f) => f === 'New Task')) === 'New Task', await focused(page));
    ok('...and says that it is open', (await page.getAttribute('#quick-add-btn', 'aria-expanded')) === 'true');
    await page.keyboard.press('ArrowDown');
    ok('the arrow keys go through it', (await focused(page)) === 'New Project', await focused(page));
    await page.keyboard.press('Escape');
    ok('Escape closes it and gives the focus back to its button', (await until(() => page.evaluate(() => document.activeElement?.id), (id) => id === 'quick-add-btn', 3000)) === 'quick-add-btn' && (await page.getAttribute('#quick-add-btn', 'aria-expanded')) === 'false');

    // Search
    await page.getByRole('combobox', { name: 'Search tasks, projects and documents' }).fill('zzqqxx nothing');
    ok('a search without a match says so', await page.locator('[role=status]').getByText('Nothing found').waitFor({ timeout: 5000 }).then(() => true, () => false));

    // Titles
    await page.goto(`${BASE}/projects`);
    await page.locator(`a[href="/projects/${project}"]`).first().click();
    ok('the browser tab shows the name of the project', /^Garden .* · /.test(await until(() => page.title(), (t) => t.startsWith('Garden'), 5000)), await page.title());
    ok('...and a screen reader hears it', await page.evaluate((name) => [...document.querySelectorAll('[role=status], #svelte-announcer')].some((e) => e.textContent.includes(name)), `Garden ${TAG}`));
    await open(page, '/dashboard');
    ok('the dashboard has a main heading', (await page.locator('h1').count()) === 1);

    // Editing in place, tabs
    await open(page, `/tasks/${late}`);
    await page.getByRole('button', { name: 'Edit title' }).focus();
    await page.keyboard.press('Enter');
    ok('an editor in place takes the focus', (await focusedIs(page, (f) => f === 'Edit title')) === 'Edit title');
    await page.keyboard.press('Escape'); await sleep(300);
    ok('...and gives it back to the pencil', await page.evaluate(() => document.activeElement?.tagName === 'BUTTON' && document.activeElement.getAttribute('aria-label') === 'Edit title'), await focused(page));
    await page.getByRole('tab', { name: 'Details' }).focus(); await page.keyboard.press('ArrowRight');
    const next = await focusedIs(page, (f) => f.startsWith('Documents')); await page.keyboard.press('ArrowRight');
    ok('the arrow keys switch the tabs', next.startsWith('Documents') && (await focusedIs(page, (f) => f === 'Activity')) === 'Activity' && (await page.getByRole('tabpanel', { name: 'Activity' }).count()) === 1, next);

    // Dialogs
    const doomed = (await api('POST', '/tasks', { title: `Doomed ${TAG}` }, token)).body.id;
    await open(page, `/tasks/${doomed}`);
    const remove = page.getByRole('main').getByRole('button', { name: 'Delete', exact: true });
    await remove.focus(); await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Are you sure?' });
    ok('a dialog has a name', await dialog.waitFor({ timeout: 5000 }).then(() => true, () => false), await page.locator('dialog[open]').getAttribute('aria-label').catch(() => 'none'));
    ok('...starts on the harmless button', (await focusedIs(page, (f) => f === 'Cancel')) === 'Cancel', await focused(page));
    await page.keyboard.press('Escape');
    ok('...and gives the focus back when it closes', (await focusedIs(page, (f) => f === 'Delete')) === 'Delete', `${await focused(page)}, dialogs open: ${await page.locator('dialog[open]').count()}`);

    // The board
    await open(page, `/projects/${project}?view=kanban`);
    const move = page.getByRole('listitem').filter({ hasText: `Dig the bed ${TAG}` }).getByRole('button', { name: 'Move to bucket' });
    await move.focus(); await page.keyboard.press('Enter');
    await page.getByRole('menuitemradio', { name: 'In progress', exact: true }).focus(); await page.keyboard.press('Enter');
    await page.getByRole('group', { name: 'In progress' }).getByRole('link', { name: `Dig the bed ${TAG}` }).waitFor();
    ok('the focus follows a card moved with the keyboard', await until(() => page.evaluate((title) => document.activeElement?.closest('.board-card')?.textContent.includes(title) ?? false, `Dig the bed ${TAG}`), Boolean, 4000), await focused(page));

    // Not by color alone
    await open(page, `/projects/${project}?view=table`);
    ok('a late task is marked in words', (await page.getByRole('row').filter({ hasText: `Buy seeds ${TAG}` }).innerText()).includes('Overdue'));
    ok('the chosen view is marked for screen readers', (await page.getByRole('button', { name: 'Table', exact: true }).getAttribute('aria-pressed')) === 'true');

    // Messages
    await open(page, '/tasks');
    await page.route(/\/tasks\/\d+$/, (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 400, json: { message: 'title must be shorter than or equal to 255 characters' }, headers: { 'access-control-allow-origin': BASE, 'access-control-allow-credentials': 'true' } }) : r.continue()));
    const status = page.getByRole('combobox', { name: 'Change status' }).first();
    await status.selectOption('in_progress');
    const error = page.locator('.toast-stack [role=alert]');
    await error.waitFor(); await status.selectOption('done'); await sleep(4500);
    ok('an error stays until it is closed, and the same one is shown once', (await error.count()) === 1, String(await error.count()));
    await error.getByRole('button').last().click();
    ok('...and can be closed', await error.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false));

    // The theme button when the theme follows a light computer
    await api('POST', '/user/settings/general', { theme: 'system' }, token);
    await open(page, '/dashboard');
    await page.getByRole('button', { name: 'Toggle light/dark theme' }).click();
    ok('one click on the theme button is enough with the "System" theme', await until(() => page.evaluate(() => document.documentElement.classList.contains('dark')), Boolean, 3000));
    await api('POST', '/user/settings/general', { theme: 'light' }, token);
    await ctx.close();
  },

  async phoneMenu() {
    const { ctx, page } = await start('guest', PHONE);
    const { project } = await data('guest');
    const inMenu = () => page.evaluate(() => !!document.activeElement?.closest('#main-nav'));
    let reached = false;
    for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); reached ||= await inMenu(); }
    ok('the closed phone menu cannot be reached with Tab', !reached);
    const burger = page.locator('main [aria-controls="main-nav"]');
    await burger.focus(); await page.keyboard.press('Enter'); await sleep(400);
    ok('the open one takes the focus, to its close button', await page.evaluate(() => document.activeElement?.hasAttribute('data-drawer-close') ?? false));
    let left = false;
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); left ||= await page.evaluate(() => !!document.activeElement?.closest('main')); }
    ok('...and keeps it off the page behind', !left);
    await page.keyboard.press('Escape'); await sleep(400);
    ok('Escape closes it, back to the menu button', (await burger.getAttribute('aria-expanded')) === 'false' && (await page.evaluate(() => document.activeElement?.getAttribute('aria-controls'))) === 'main-nav');

    await open(page, `/projects/${project}?view=calendar`);
    ok('the open view is in sight on a phone', await page.locator('main button[aria-pressed=true]').first().evaluate((e) => { const b = e.getBoundingClientRect(), row = e.parentElement.getBoundingClientRect(); return b.left >= row.left - 1 && b.right <= row.right + 1; }));
    await open(page, `/projects/${project}?view=list`);
    const extras = page.locator('#project-extras'), more = page.locator('[aria-controls="project-extras"]');
    ok('related projects are folded away above the tasks', !(await extras.isVisible()));
    await more.click();
    ok('...and open on demand', (await extras.isVisible()) && (await more.getAttribute('aria-expanded')) === 'true');
    const width = (l) => l.evaluate((e) => e.getBoundingClientRect().width);
    ok('the field for a new task has room', (await width(page.locator('main form input[type=text]').first())) > 250);
    ok('a task in the list shows its title', (await width(page.getByRole('link', { name: `Buy seeds ${TAG}` }).first())) > 80);
    await ctx.close();
  },
};

await run(tests, 'a11y');
