/**
 * Real-browser smoke test of the production stack (see e2e/README.md).
 * Run it through e2e/run.sh, which starts the stack and sets the variables below.
 */
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'https://localhost:8443';
const MP = process.env.MAILPIT_URL || 'http://127.0.0.1:8126';
// Command prefix that runs a command inside the backend container, e.g. "docker compose ... exec -T backend"
const BACKEND_EXEC = process.env.BACKEND_EXEC;
const ARTIFACTS = process.env.ARTIFACTS_DIR || path.resolve('artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'noagenda-e2e-'));
const run = Math.random().toString(16).slice(2, 8);
const USER = `ui${run}`, EMAIL = `${USER}@example.com`, PW = 'browser test pass 1';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : `  ${extra}`)); };

// The stack's certificate comes from a throwaway CA: ignoreHTTPSErrors covers pages, but Chromium only registers a
// service worker over a certificate it trusts, so certificate errors are ignored for the whole browser too.
const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'Europe/Prague', viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const problems = [];
const watch = (p) => {
  p.on('console', (m) => {
    const t = m.text();
    if (/Content Security Policy|Refused to|violates the following/i.test(t)) problems.push('CSP: ' + t.slice(0, 200));
  });
  p.on('pageerror', (e) => problems.push('pageerror: ' + String(e).slice(0, 200)));
};
watch(page);

// On any failure keep evidence: a screenshot of every open page goes to the artifacts folder.
async function snapshot(tag) {
  let i = 0;
  for (const c of browser.contexts()) {
    for (const p of c.pages()) {
      await p.screenshot({ path: path.join(ARTIFACTS, `${tag}-${i++}.png`), fullPage: true }).catch(() => {});
    }
  }
}
const onFatal = async (err) => {
  console.error('FAIL (unexpected error): ' + (err?.message ?? err));
  await snapshot('error');
  await browser.close().catch(() => {});
  process.exit(1);
};
process.on('unhandledRejection', onFatal);
process.on('uncaughtException', onFatal);
page.setDefaultTimeout(15000);

const mails = async () => (await (await fetch(`${MP}/api/v1/messages?limit=200`)).json()).messages;
async function mailText(to, subject, wait = 10000) {
  const end = Date.now() + wait;
  while (Date.now() < end) {
    const m = (await mails()).find((x) => x.To[0].Address === to && x.Subject.includes(subject));
    if (m) return (await (await fetch(`${MP}/api/v1/message/${m.ID}`)).json()).Text;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}
const visible = async (sel) => page.locator(sel).first().isVisible().catch(() => false);
const text = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ');

// ---------- guard + redirect-back
await page.goto(BASE + '/tasks');
await page.waitForURL(/\/user\/login/);
ok('a protected page redirects to sign-in', page.url().includes('/user/login'));
ok('...and remembers where you were', decodeURIComponent(page.url()).includes('redirect=/tasks'), page.url());

// ---------- legal pages
await page.goto(BASE + '/terms');
let t = await text();
ok('terms page renders with the configured operator', t.includes('Terms of Service') && t.includes('Example Ltd'), t.slice(0, 120));
ok('...and no longer shows the "template" banner', !t.includes('Template, not yet configured'));
await page.goto(BASE + '/privacy');
t = await text();
ok('privacy page renders and mentions deletion + export', t.includes('Privacy Policy') && t.includes('Data export') && t.includes('7-day'), '');

// ---------- register (consent required) + verify email
const cfg = await (await fetch(`${BASE}/api/auth/config`)).json();
ok('the API advertises that registration needs an invite code (without revealing it)', cfg.inviteRequired === true && cfg.registrationEnabled === true && !JSON.stringify(cfg).includes('e2e-invite-code'));
const noCode = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'nc' + run, email: `nc${run}@example.com`, password: PW }) });
ok('registering through the API without the code is refused', noCode.status === 403);
await page.goto(BASE + '/user/register');
await page.waitForSelector('#reg-invite');
ok('the register page asks for the invite code', true);
await page.fill('#reg-username', USER);
await page.fill('#reg-email', EMAIL);
await page.fill('#reg-password', PW);
ok('create-account button is disabled until the terms box is ticked', await page.locator('button[type=submit]').isDisabled());
await page.locator('label[for=reg-terms]').click({ position: { x: 2, y: 2 } }).catch(() => {});
if (await page.locator('button[type=submit]').isDisabled()) await page.check('#reg-terms');
ok('ticking the box enables it', !(await page.locator('button[type=submit]').isDisabled()));
await page.fill('#reg-invite', 'not-the-code');
await page.click('button[type=submit]');
await page.waitForFunction(() => document.body.innerText.includes('valid invite code'));
ok('a wrong invite code is refused with a clear message', true);
await page.fill('#reg-invite', 'e2e-invite-code');
await page.click('button[type=submit]');
await page.waitForFunction(() => document.body.innerText.includes('Check your email'));
ok('registration tells the user to check their email', true);
const verifyMail = await mailText(EMAIL, 'Confirm');
// The public origin, whatever port the stack runs on (HTTPS_PORT).
const escaped = BASE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const link = verifyMail?.match(new RegExp(`${escaped}/user/verify-email\\?token=[0-9a-f]+`))?.[0];
ok('the verification email links to the public site', !!link, String(verifyMail).slice(0, 150));
await page.goto(link);
await page.waitForFunction(() => document.body.innerText.includes('Email confirmed') || document.body.innerText.includes('Link not valid'));
ok('opening the link confirms the address', (await text()).includes('Email confirmed'));

// ---------- sign in, unverified/verified handling and redirect-back
await page.goto(BASE + '/tasks');
await page.waitForURL(/\/user\/login/);

// ---------- language switch (reactive translations, saved per browser)
// (Compares the form's own label, not the whole body: SvelteKit's route announcer differs after a reload.)
const submitLabel = () => page.locator('button[type=submit]').innerText();
const englishLabel = await submitLabel();
await page.click('button[lang="cs"]');
await page.waitForFunction(() => document.documentElement.lang === 'cs');
const czechLabel = await submitLabel();
ok('switching to Czech re-renders the page without a reload', czechLabel !== englishLabel && (await page.getAttribute('button[lang="cs"]', 'aria-pressed')) === 'true', `${englishLabel} -> ${czechLabel}`);
await page.reload();
await page.waitForSelector('button[lang="cs"][aria-pressed="true"]');
ok('the chosen language survives a reload', (await page.evaluate(() => document.documentElement.lang)) === 'cs' && (await submitLabel()) === czechLabel);
await page.click('button[lang="en"]');
await page.waitForFunction(() => document.documentElement.lang === 'en');
ok('switching back to English restores the English texts', (await submitLabel()) === englishLabel, await submitLabel());

await page.fill('#login-username', USER);
await page.fill('#login-password', 'wrong password!!');
await page.click('button[type=submit]');
await page.waitForFunction(() => document.body.innerText.includes('Invalid credentials'));
ok('wrong password shows the generic message', true);
await page.fill('#login-password', PW);
await page.click('button[type=submit]');
await page.waitForURL(/\/tasks(\?|$)/);
ok('after signing in you land on the page you asked for', new URL(page.url()).pathname === '/tasks', page.url());
ok('the app shell is rendered (sidebar + main landmark)', (await visible('nav[aria-label="Main"]')) && (await visible('main#main-content')));

// ---------- project + task + comment + subtask + attachment
await page.goto(BASE + '/projects/new');
await page.fill('#proj-name', 'UI Project');
await page.fill('#proj-desc', 'made in the browser');
await page.click('button[type=submit]');
await page.waitForURL(/\/projects\/\d+$/);
ok('project created from the UI', true);
const projectId = page.url().split('/').pop();

const LONG = 'A long task description. '.repeat(160); // ~4000 chars
await page.goto(BASE + '/tasks/create');
await page.fill('#task-title', 'Browser task');
await page.fill('#task-desc', LONG);
await page.selectOption('#task-project', { label: 'UI Project' });
await page.click('button[type=submit]');
await page.waitForURL(/\/tasks\/\d+$/);
const taskUrl = page.url();
await page.waitForFunction(() => document.body.innerText.includes('A long task description.'));
ok('task with a ~4000 character description saved', (await text()).includes('A long task description.'));

await page.fill('textarea[placeholder="Add a comment…"]', 'first browser comment');
await page.click('button:has-text("Post")');
await page.waitForFunction(() => document.body.innerText.includes('first browser comment'));
ok('comment posted', true);
await page.click('button[role=tab]:has-text("Activity")'); // the log is on the Activity tab
await page.waitForFunction(() => document.body.innerText.includes('commented on'));
ok('the comment shows in the activity log', true);

await page.click('button[role=tab]:has-text("Details")');
await page.fill('input[placeholder="Add subtask…"]', 'My subtask');
await page.click('button:has-text("Add"):near(input[placeholder="Add subtask…"])');
await page.waitForFunction(() => document.body.innerText.includes('My subtask'));
await page.reload();
await page.click('button[role=tab]:has-text("Details")');
await page.waitForFunction(() => document.body.innerText.includes('My subtask'));
ok('a subtask can be added from the UI and stays visible under its task after reload', true);

const notePath = path.join(tmp, 'note.txt');
fs.writeFileSync(notePath, 'attachment from the browser');
await page.click('button[aria-label$="Edit attachments"]'); // attachments sit in the Details tab's side column
await page.setInputFiles('input[type=file]', notePath);
await page.waitForSelector('a:has-text("note.txt")');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('a:has-text("note.txt")')]);
const dlPath = await dl.path();
ok('attachment uploaded and downloaded with auth (blob download)', fs.readFileSync(dlPath, 'utf8') === 'attachment from the browser' && dl.suggestedFilename() === 'note.txt');
await page.setInputFiles('input[type=file]', { name: 'Příloha č. 1.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
await page.waitForSelector('a:has-text("Příloha č. 1.txt")');
ok('an accented file name is shown as it is', true);
await page.setInputFiles('input[type=file]', { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<p>') });
await page.waitForFunction(() => document.body.innerText.includes('Files of the type “text/html” cannot be uploaded.'));
ok('a refused upload says why', true);

// ---------- profile photo
await page.goto(BASE + '/user/settings/profile');
await page.waitForSelector('text=Click the photo to change it');
ok('without a photo there is nothing to remove', (await page.locator('button:has-text("Remove photo")').count()) === 0);
await page.setInputFiles('input[type=file]', { name: 'me.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 64, height: 64 } }) });
await page.waitForSelector('main img[alt="Avatar"]');
await page.click('button:has-text("Remove photo")');
await page.waitForSelector('text=Photo removed.');
ok('a profile photo can be set and removed', (await page.locator('main img[alt="Avatar"]').count()) === 0);

// ---------- tasks list status change (used a non-existent PATCH route before)
await page.goto(BASE + '/tasks');
await page.waitForSelector('select[aria-label="Change status"]');
const sel = page.locator('select[aria-label="Change status"]').first(); // per-task status select (the page also has a saved-filter select)
const options = await sel.locator('option').evaluateAll((os) => os.map((o) => o.value));
const target = options.includes('done') ? 'done' : options[options.length - 1];
await sel.selectOption(target);
await page.waitForFunction(() => document.body.innerText.includes('Status updated') || document.body.innerText.includes('Failed'));
ok('changing a task status on the tasks list works', (await text()).includes('Status updated'));

// ---------- quick add + Inbox: Enter is a new line, Ctrl+Enter adds one task, "Add as Tasks" one per line, nothing without a project skips the Inbox
await page.goto(BASE + '/dashboard');
const capture = page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
await capture.click();
await page.keyboard.type(`Inbox one ${run}`);
await page.keyboard.press('Enter');
await page.keyboard.type(`Inbox two ${run}`);
ok('Enter in quick add starts a new line instead of submitting', (await capture.inputValue()) === `Inbox one ${run}\nInbox two ${run}`, await capture.inputValue());
ok('several lines offer a single task and one task per line', (await visible('button:has-text("Add as single Task")')) && (await visible('button:has-text("Add as Tasks")')));
await page.click('button:has-text("Add as Tasks")');
await page.waitForFunction(() => document.body.innerText.includes('Added to your Inbox'));
ok('"Add as Tasks" adds one task per line to the Inbox', (await capture.inputValue()) === '');
await capture.fill(`Single ${run}\nits description`);
await page.keyboard.press('Control+Enter');
await page.waitForFunction(() => document.querySelector('textarea[aria-label^="Tasks, ideas, notes"]')?.value === '');
ok('Ctrl+Enter adds the lines as one task', (await capture.inputValue()) === '');
await page.waitForFunction(() => Number(document.querySelector('[data-testid="stat-inbox"]')?.textContent) >= 3);
ok('the Inbox stat on the dashboard counts the new Inbox items', Number(await page.locator('[data-testid="stat-inbox"]').textContent()) >= 3);
await capture.fill(`Idea ${run}\nwith a second line`);
await page.click('button:has-text("Add as Idea")');
await page.waitForFunction((r) => document.body.innerText.includes(`Idea ${r}`), run);
ok('quick add has no project picker, only +Project tokens', (await page.locator('select[aria-label="Project"]').count()) === 0);
await capture.fill(`Token task ${run} +"UI Project"\nPlain task ${run}`);
await page.click('button:has-text("Add as Tasks")');
await page.waitForFunction(() => document.querySelector('textarea[aria-label^="Tasks, ideas, notes"]')?.value === '');
await page.click('nav[aria-label="Main"] a[href="/inbox"]');
await page.waitForURL('**/inbox');
await page.waitForSelector(`a:has-text("Inbox two ${run}")`);
ok('the Inbox page lists the tasks and the idea', (await text()).includes(`Inbox one ${run}`) && (await text()).includes(`Idea ${run}`) && (await text()).includes(`Single ${run}`));
ok('a line without +Project goes to the Inbox, one with it does not', (await text()).includes(`Plain task ${run}`) && !(await text()).includes(`Token task ${run}`));
ok('the second line of a single task is not a task of its own', (await page.locator('a[href^="/tasks/"]', { hasText: 'its description' }).count()) === 0);
// Sorting: every action is in words and says where the item went; Undo puts it back.
const inboxRow = (s) => page.locator('li', { has: page.locator(`a:has-text("${s}")`) });
const keepTask = async (s) => {
  await inboxRow(s).locator('button[aria-label="More actions"]').click();
  await page.locator('button:visible', { hasText: 'Keep as a personal task' }).click();
  await page.waitForSelector(`a:has-text("${s}")`, { state: 'detached' });
};
await keepTask(`Inbox two ${run}`);
ok('"Keep as a personal task" takes a task out of the Inbox', !(await text()).includes(`Inbox two ${run}`));
ok('...and the toast says where it went', (await text()).includes('you will find it under Tasks'));
await page.locator('.toast-stack button:visible', { hasText: 'Undo' }).click();
await page.waitForSelector(`a:has-text("Inbox two ${run}")`);
ok('Undo puts it back in the Inbox', (await text()).includes(`Inbox two ${run}`));
await keepTask(`Inbox two ${run}`);
await inboxRow(`Inbox one ${run}`).locator('button[aria-label="Move to project"]').click();
await page.locator('input[placeholder="Search projects"]:visible').fill('UI Proj');
await page.locator('button:visible', { hasText: 'UI Project' }).first().click();
await page.waitForSelector(`a:has-text("Inbox one ${run}")`, { state: 'detached' });
ok('"Move to project" with a search moves the task into the project', (await text()).includes('Moved to UI Project'));

// ---------- labels: friendly duplicate error
await page.goto(BASE + '/labels');
await page.fill('input[placeholder="New label name"]', 'bug');
await page.click('button:has-text("+ Add Label")');
await page.waitForFunction(() => document.body.innerText.includes('bug'));
await page.fill('input[placeholder="New label name"]', 'bug');
await page.click('button:has-text("+ Add Label")');
await page.waitForFunction(() => /already exists|Failed|error/i.test(document.body.innerText));
ok('a duplicate label gives a readable message (was a 500)', /already exists/i.test(await text()), (await text()).slice(0, 200));

// ---------- core flows: repeating task, Kanban move, subproject, moving a task, sharing, read-only denials
// Same-origin API call with the page's own token (for checks the UI does not show exactly).
const api = (p, apiPath, method = 'GET', body) =>
  p.evaluate(async ([apiPath, method, body]) => {
    const r = await fetch('/api' + apiPath, {
      method,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('access_token') },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const t = await r.text();
    return { status: r.status, body: t ? JSON.parse(t) : null };
  }, [apiPath, method, body]);
// The value button of a row in the task page's side panel ("Status", "Due Date", "Repeats", "Project").
const field = (p, label) => p.locator('dl > div').filter({ has: p.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).getByRole('button').first();
const toast = (p, s) => p.waitForFunction((s) => document.querySelector('.toast-stack')?.textContent.includes(s), s);
const DAY = 86400000;

// Import: what was cut, guessed or left out is listed, and the stray quote does not swallow the next row.
await page.goto(BASE + '/user/settings/import');
await page.selectOption('#import-source', 'csv');
await page.setInputFiles('#import-file', { name: 'List.csv', mimeType: 'text/csv', buffer: Buffer.from(`Title,Status,Due\nBuy 5" pipe,Not done,05/12/2030\nSecond,,\n${'T'.repeat(300)},,\n`) });
await page.click('button[type=submit]');
await page.waitForSelector('text=Left out or changed:');
const report = await text();
ok('an import lists what it shortened and which dates it guessed', report.includes('too long: 1') && report.includes('month first; please check them: 1'), report.slice(0, 600));
const importedId = (await page.locator('a[href^="/projects/"]', { hasText: /open/i }).first().getAttribute('href')).split('/').pop();
const imported = (await api(page, `/tasks?projectId=${importedId}`)).body;
ok('..."Not done" is open and no row is lost', imported.length === 3 && imported.every((x) => x.status === 'open'), JSON.stringify(imported.map((x) => [x.title.slice(0, 20), x.status])));

// A task without a status is an open one, also in the project's own filter.
await api(page, '/tasks', 'POST', { title: 'Nobody set a status', projectId: Number(importedId) });
await page.goto(`${BASE}/projects/${importedId}?view=list`);
await page.waitForSelector('text=Nobody set a status');
await page.locator('select', { has: page.locator('option[value="in_progress"]') }).first().selectOption('open');
await page.waitForTimeout(500);
ok('the "Open" filter keeps a task without a status', (await text()).includes('Nobody set a status'));

// Saved filters name their project, and say so when it is gone.
const gone = (await api(page, '/projects', 'POST', { name: 'Short lived' })).body.id;
for (const [name, id] of [['By project', Number(importedId)], ['By gone project', gone]]) await api(page, '/filters', 'POST', { name, filters: { projectId: id } });
await page.goto(BASE + '/filters');
await page.waitForFunction(() => document.body.innerText.includes('Project: Short lived'));
ok('a saved filter shows the name of its project', !(await text()).includes('Project #'));
await api(page, `/projects/${gone}`, 'DELETE');
await page.reload();
await page.waitForFunction(() => document.body.innerText.includes('no longer available'));
ok('...and says when the project is gone', !(await text()).includes('Project: Short lived'));
for (const f of (await api(page, '/filters')).body.filter((f) => /^By /.test(f.name))) await api(page, `/filters/${f.id}`, 'DELETE');
await api(page, `/projects/${importedId}`, 'DELETE');

// Repeating task: a daily task marked done reopens with the next due date and counts the completed cycle.
await page.goto(BASE + '/tasks/create');
await page.fill('#task-title', 'Daily standup');
await page.selectOption('#task-project', { label: 'UI Project' });
await page.click('button[type=submit]');
await page.waitForURL(/\/tasks\/\d+$/);
const repeatUrl = page.url();
const repeatId = repeatUrl.split('/').pop();
await field(page, 'Due Date').click();
await page.fill('input[aria-label="Due Date"]', '2030-01-07');
await page.waitForFunction(() => [...document.querySelectorAll('dl dt')].some((dt) => dt.textContent.trim() === 'Due Date' && !dt.nextElementSibling.textContent.includes('Not set')));
const due0 = (await api(page, `/tasks/${repeatId}`)).body.dueDate;
await field(page, 'Repeats').click();
const repeatDialog = page.getByRole('dialog');
await repeatDialog.getByRole('combobox', { name: 'Repeat' }).selectOption('default');
await repeatDialog.getByRole('spinbutton', { name: 'Every' }).fill('1');
await repeatDialog.getByRole('button', { name: 'Save' }).click();
await page.waitForFunction(() => [...document.querySelectorAll('dl dt')].some((dt) => dt.textContent.trim() === 'Repeats' && dt.nextElementSibling.textContent.includes('Every day')));
await repeatDialog.waitFor({ state: 'hidden' });
ok('a task can be set to repeat every day', (await api(page, `/tasks/${repeatId}`)).body.repeatAfter === 1);
await field(page, 'Status').click();
await page.selectOption('select[aria-label="Status"]', 'done');
await toast(page, 'This task repeats');
ok('marking a repeating task done says when it is due next', true);
await page.waitForSelector('dl button[data-status="open"]');
const due1 = (await api(page, `/tasks/${repeatId}`)).body.dueDate;
ok('...reopens it with the due date one day later', !!due0 && Date.parse(due1) - Date.parse(due0) === DAY, `${due0} -> ${due1}`);
await page.waitForFunction(() => document.body.innerText.includes('Completed 1 time'));
ok('...and the completed cycle shows in its history', /completed cycles/i.test(await text()));

// Kanban: move a card to another bucket with its menu, then drag it back.
await page.goto(`${BASE}/projects/${projectId}?view=kanban`);
const card = page.getByRole('listitem').filter({ hasText: 'Daily standup' });
await card.getByRole('button', { name: 'Move to bucket' }).click();
await card.getByRole('menuitemradio', { name: 'In progress', exact: true }).click();
const inColumn = (col) => page.getByRole('group', { name: col }).getByRole('link', { name: 'Daily standup' });
await inColumn('In progress').waitFor();
await page.reload();
await inColumn('In progress').waitFor();
ok('a Kanban card moves to another bucket and stays there after reload', (await api(page, `/tasks/${repeatId}`)).body.status === 'in_progress');
await page.getByRole('listitem').filter({ hasText: 'Daily standup' }).dragTo(page.getByRole('group', { name: 'To do' }));
await inColumn('To do').waitFor();
ok('a Kanban card can be dragged back to its first bucket', (await api(page, `/tasks/${repeatId}`)).body.status === 'open');
await page.getByRole('listitem').filter({ hasText: 'Daily standup' }).dragTo(page.getByRole('group', { name: 'No status' }));
await inColumn('No status').waitFor();
ok('dropping a Kanban card on "No status" clears its status', (await api(page, `/tasks/${repeatId}`)).body.status === null);
await page.getByRole('listitem').filter({ hasText: 'Daily standup' }).dragTo(page.getByRole('group', { name: 'To do' }));
await inColumn('To do').waitFor();

// MindMap: double-clicking a task, the project or an idea opens it.
const mapIdea = (await api(page, '/ideas', 'POST', { text: `Map idea ${run}`, projectId: Number(projectId) })).body;
const mapNode = (name) => page.locator('.svelte-flow__node').filter({ hasText: name });
await page.goto(`${BASE}/projects/${projectId}?view=mindmap`);
await mapNode('Daily standup').dblclick();
await page.waitForURL(new RegExp(`/tasks/${repeatId}$`));
ok('double-clicking a task on the MindMap opens it', true);
await page.goto(`${BASE}/projects/${projectId}?view=mindmap`);
await mapNode(`Map idea ${run}`).dblclick();
await page.waitForURL(new RegExp(`/ideas#idea-${mapIdea.id}$`));
await page.locator(`#idea-${mapIdea.id}.ring-2`).waitFor();
ok('double-clicking an idea on the MindMap shows it highlighted on the Ideas page', true);
const looseIdea = (await api(page, '/ideas', 'POST', { text: `Loose idea ${run}` })).body;
await page.goto(`${BASE}/mindmap`);
const ideaCards = page.locator('.svelte-flow__node-idea');
await mapNode(`Loose idea ${run}`).waitFor();
const cardTexts = await ideaCards.allInnerTexts();
const filedAt = cardTexts.findIndex((c) => c.includes(`Map idea ${run}`));
const looseAt = cardTexts.findIndex((c) => c.includes(`Loose idea ${run}`));
ok('the global MindMap shows ideas, a filed one with its project name', filedAt >= 0 && /UI Project/i.test(cardTexts[filedAt]), JSON.stringify(cardTexts));
ok('...ideas without a project come first', looseAt >= 0 && looseAt < filedAt, JSON.stringify(cardTexts));
const mapProject = page.locator('.svelte-flow__node-project').filter({ hasText: 'UI Project' }).first();
const taskNodes = page.locator('.svelte-flow__node-default').filter({ hasText: 'Daily standup' });
ok('the global MindMap starts with projects only', (await taskNodes.count()) === 0);
await mapProject.getByRole('button', { name: 'Show the tasks of UI Project' }).click();
await taskNodes.waitFor();
ok('...the number of tasks on a project shows them', true);
await page.locator('.svelte-flow__controls-fitview').click();
await taskNodes.dblclick();
await page.waitForURL(new RegExp(`/tasks/${repeatId}$`));
await page.goBack();
await taskNodes.waitFor();
ok('...and they are still there on the way back from a task', true);
await mapProject.getByRole('button', { name: 'Hide the tasks of UI Project' }).click();
await taskNodes.waitFor({ state: 'detached' });
ok('...and can be hidden again', true);
await mapProject.dblclick({ position: { x: 20, y: 12 } });
await page.waitForURL(new RegExp(`/projects/${projectId}$`));
ok('double-clicking a project on the global MindMap opens it', true);

// Linking a task: the field searches on the server, by text or number; nothing is loaded before it is used.
const linkId = (await api(page, '/tasks', 'POST', { title: `Linkable ${run}`, projectId: Number(projectId) })).body.id;
const listLoads = [];
const note = (r) => { if (/\/tasks\?(?!parentTaskId=)/.test(r.url())) listLoads.push(r.url()); };
page.on('request', note);
await page.goto(`${BASE}/tasks/${repeatId}`);
const linkField = page.getByRole('combobox', { name: 'Choose a task' });
await linkField.waitFor();
await page.waitForLoadState('networkidle');
ok('opening a task does not load all the others', listLoads.length === 0, listLoads.join(' '));
await linkField.fill(`linkable ${run}`);
await page.getByRole('option', { name: `Linkable ${run}` }).waitFor();
await linkField.press('Enter');
ok('...a match is picked with the keyboard', (await linkField.inputValue()) === `Linkable ${run} (#${linkId})`, await linkField.inputValue());
await linkField.locator('xpath=ancestor::section[1]').getByRole('button', { name: 'Add' }).click();
await page.getByRole('link', { name: `Linkable ${run}` }).waitFor();
ok('...and linked', (await api(page, `/tasks/${repeatId}/relations`)).body.some((r) => r.relatedNode?.id === linkId));
await linkField.fill(`#${linkId}`);
await page.getByText('No matches.').waitFor();
ok('...a task already linked that way is not offered again', true);
page.off('request', note);
await api(page, `/tasks/${linkId}`, 'DELETE');

// A long list is drawn in parts.
const manyTasks = Array.from({ length: 450 }, (_, i) => ({ id: 900000 + i, type: 'task', title: `Many ${i}`, status: 'open', projectId: Number(projectId), parentId: Number(projectId), createdAt: '2026-12-01T00:00:00Z', dueDate: '2026-12-20T12:00:00Z' }));
const manyRoute = (u) => u.pathname.endsWith('/tasks') && u.searchParams.get('projectId') === String(projectId);
await page.route(manyRoute, (r) => r.fulfill({ json: r.request().url().includes('page=2') ? [] : manyTasks, headers: { 'access-control-allow-origin': BASE, 'access-control-allow-credentials': 'true' } }));
for (const [view, first] of [['list', 200], ['table', 200], ['kanban', 100], ['gantt', 200]]) {
  await page.goto(`${BASE}/projects/${projectId}${view === 'list' ? '' : `?view=${view}`}`);
  const drawn = () => page.evaluate(() => new Set([...document.querySelectorAll('a[href^="/tasks/9000"], a[href^="/tasks/9001"], a[href^="/tasks/9002"], a[href^="/tasks/9003"], a[href^="/tasks/9004"]')].map((a) => a.getAttribute('href'))).size);
  await page.getByText(`Showing ${first} of 450`).waitFor();
  const before = await drawn();
  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();
  await page.waitForFunction((n) => !document.body.innerText.includes(`Showing ${n} of 450`), first);
  ok(`a long list is drawn in parts (${view})`, before === first && (await drawn()) === 2 * first, `${before}, ${await drawn()}`);
}
await page.unroute(manyRoute);
await api(page, `/ideas/${mapIdea.id}`, 'DELETE');
await api(page, `/ideas/${looseIdea.id}`, 'DELETE');

// Ideas page: each card has only "Move to project" and "More actions", like an Inbox row.
const cardIdea = (await api(page, '/ideas', 'POST', { text: `Card idea ${run}` })).body;
await page.goto(`${BASE}/ideas`);
const ideaCard = page.locator(`#idea-${cardIdea.id}`);
await ideaCard.waitFor();
const cardButtons = await ideaCard.locator('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') ?? b.innerText.trim()));
ok('an idea card shows only "Move to project" and "More actions" buttons', cardButtons.includes('Move to project') && cardButtons.includes('More actions') && !cardButtons.some((b) => /^(Edit|Share|History|Convert|Delete)$/.test(b)), JSON.stringify(cardButtons));
await ideaCard.locator('button[aria-label="Move to project"]').click();
await page.locator('input[placeholder="Search projects"]:visible').fill('UI Proj');
await page.locator('button:visible', { hasText: 'UI Project' }).first().click();
await ideaCard.locator('a', { hasText: 'UI Project' }).waitFor();
ok('"Move to project" files the idea under the project', (await text()).includes('Idea moved to UI Project'));
await page.locator('.toast-stack button:visible', { hasText: 'Undo' }).click();
await ideaCard.locator('a', { hasText: 'UI Project' }).waitFor({ state: 'detached' });
ok('...and Undo takes it out again', (await api(page, `/ideas?projectId=${projectId}`)).body.every((i) => i.id !== cardIdea.id));
await ideaCard.locator('button[aria-label="More actions"]').click();
await page.locator('button:visible', { hasText: 'Convert to Task' }).click();
await ideaCard.waitFor({ state: 'detached' });
ok('More actions → Convert to Task replaces the idea card', (await text()).includes('Idea converted to a task'));

// Subproject: created from the parent's page, linked both ways.
await page.goto(`${BASE}/projects/${projectId}`);
await page.click('a:has-text("New subproject")');
await page.waitForURL(/\/projects\/new\?parentId=/);
ok('"New subproject" preselects the parent', (await page.inputValue('#proj-parent')) === projectId);
await page.fill('#proj-name', 'UI Subproject');
await page.click('button[type=submit]');
await page.waitForURL(/\/projects\/\d+$/);
const subId = page.url().split('/').pop();
await page.waitForSelector('nav[aria-label="Parent projects"]');
ok('the subproject shows its parent in the breadcrumb', (await page.locator('nav[aria-label="Parent projects"]').innerText()).includes('UI Project'));
await page.goto(`${BASE}/projects/${projectId}`);
await page.waitForSelector(`a[href="/projects/${subId}"]`);
ok('...and the parent links to the subproject', (await page.locator(`a[href="/projects/${subId}"]`).first().innerText()).includes('UI Subproject'));

// Moving a task to another project from the task page.
await page.goto(taskUrl);
await field(page, 'Project').click();
await page.waitForSelector(`select[aria-label="Project"] option[value="${subId}"]`, { state: 'attached' });
await page.selectOption('select[aria-label="Project"]', subId);
await toast(page, 'Task moved');
ok('a task can be moved to another project', String((await api(page, `/tasks/${taskUrl.split('/').pop()}`)).body.parentId) === subId);

// Archive: an archived project and everything in it leave the lists, turn read-only, and come back from the Archive page.
const arch = (await api(page, '/projects', 'POST', { name: `Archive me ${run}` })).body;
const archTask = (await api(page, '/tasks', 'POST', { title: `Archived task ${run}`, projectId: arch.id })).body;
await page.goto(`${BASE}/projects/${arch.id}/settings/archive`);
await page.click('button:has-text("Archive Project")');
await page.waitForFunction(() => document.body.innerText.includes('Project archived.'));
await page.goto(`${BASE}/tasks`);
await page.waitForSelector('select[aria-label="Change status"]');
ok('a task in an archived project leaves the task list', !(await text()).includes(`Archived task ${run}`));
await page.getByLabel('Show archived').check();
await page.waitForFunction((s) => document.body.innerText.includes(s), `Archived task ${run}`);
ok('..."Show archived" brings it back', true);
await page.goto(`${BASE}/projects`);
await page.waitForSelector('a[href="/projects/new"]');
ok('an archived project leaves the project list', !(await text()).includes(`Archive me ${run}`));
await page.getByLabel('Show archived').check();
await page.waitForFunction((s) => document.body.innerText.includes(s), `Archive me ${run}`);
ok('..."Show archived" on the projects page shows it', true);
await page.goto(`${BASE}/projects/${arch.id}`);
await page.waitForSelector('[data-testid=archived-notice]');
ok('the archived project says it is read-only and offers no task entry', !(await visible('input[placeholder^="Add a task"]')) && (await page.locator(`a[href="/tasks/${archTask.id}"]`).count()) > 0);
await page.goto(`${BASE}/tasks/${archTask.id}`);
await page.waitForSelector('[data-testid=archived-notice]');
ok('a task inside it is read-only and points to the archived project',
  (await page.locator('fieldset[data-testid=task-body] textarea[placeholder="Add a comment…"]').isDisabled()) && (await page.locator('[data-testid=archived-notice]').innerText()).includes(`Archive me ${run}`));
ok('...and the backend refuses changes to it', (await api(page, `/tasks/${archTask.id}`, 'PUT', { title: 'changed' })).status === 409);
await page.goto(`${BASE}/archive`);
const archRow = page.locator('li[data-archive-type=project]', { hasText: `Archive me ${run}` });
await archRow.waitFor();
ok('the Archive page lists the archived project', true);
await archRow.getByRole('button', { name: 'Restore' }).click();
await toast(page, 'Restored');
await archRow.waitFor({ state: 'detached' });
await page.goto(`${BASE}/tasks/${archTask.id}`);
await page.waitForSelector('h1');
ok('restored: the task is editable again', !(await visible('[data-testid=archived-notice]')) && !(await page.locator('fieldset[data-testid=task-body] textarea[placeholder="Add a comment…"]').isDisabled()));
await page.getByRole('button', { name: 'Archive', exact: true }).click();
await page.waitForSelector('[data-testid=archived-notice] button:has-text("Restore")');
ok('a task archived on its own page turns read-only', await page.locator('fieldset[data-testid=task-body] textarea[placeholder="Add a comment…"]').isDisabled());
await page.click('[data-testid=archived-notice] button:has-text("Restore")');
await page.waitForSelector('[data-testid=archived-notice]', { state: 'detached' });
ok('...and its Restore button brings it back', true);
// The first task (with note.txt) archived: its files can still be downloaded.
const noteTaskId = taskUrl.split('/').pop();
await api(page, `/nodes/${noteTaskId}/archive`, 'PATCH', {});
await page.goto(taskUrl);
await page.waitForSelector('[data-testid=archived-notice]');
const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('a:has-text("note.txt")')]);
ok('an archived task still lets you download its files', fs.readFileSync(await dl2.path(), 'utf8') === 'attachment from the browser');
await api(page, `/nodes/${noteTaskId}/unarchive`, 'PATCH', {});

// Sharing: a second (verified) user gets read access through the Share page.
const USER2 = `ro${run}`, EMAIL2 = `${USER2}@example.com`;
const reg2 = await fetch(`${BASE}/api/users`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: USER2, email: EMAIL2, password: PW, inviteCode: 'e2e-invite-code', acceptTerms: true }) });
const token2 = (await mailText(EMAIL2, 'Confirm'))?.match(/verify-email\?token=([0-9a-f]+)/)?.[1];
const ver2 = await fetch(`${BASE}/api/auth/email/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: token2 }) });
ok('a second user registers and verifies', reg2.status === 201 && ver2.status === 204, `${reg2.status} ${ver2.status}`);
await page.goto(`${BASE}/projects/${projectId}`);
await page.click(`a[href="/projects/${projectId}/settings/share"]`);
await page.waitForSelector('#project-member-picker');
await page.fill('#project-member-picker', USER2);
await page.locator('li[role=option]', { hasText: USER2 }).click();
await page.selectOption('select[aria-label="Permission"]', 'read');
await Promise.all([
  page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(`/api/projects/${projectId}/users`)),
  page.click('button:has-text("Add User")'),
]);
const members = (await api(page, `/projects/${projectId}/users`)).body;
ok('a project is shared read-only with another user from the Share page', JSON.stringify(members).includes(USER2) && JSON.stringify(members).includes('"read"'), JSON.stringify(members).slice(0, 200));
const priv = (await api(page, '/projects', 'POST', { name: 'UI Private' })).body;

// Read-only denials, seen by the second user in their own browser.
const ctx2 = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'Europe/Prague', viewport: { width: 1280, height: 900 } });
const p2 = await ctx2.newPage(); watch(p2); p2.setDefaultTimeout(15000);
await p2.goto(BASE + '/user/login');
await p2.fill('#login-username', USER2);
await p2.fill('#login-password', PW);
await p2.click('button[type=submit]');
await p2.waitForURL(/\/dashboard/);
await p2.goto(`${BASE}/projects/${projectId}`);
await p2.waitForSelector(`a[href="/projects/${subId}"]`);
ok('read-only: the shared project opens', (await p2.locator('body').innerText()).includes('UI Project'));
ok('read-only: no Share or New subproject buttons', (await p2.locator(`a[href="/projects/${projectId}/settings/share"]`).count()) === 0 && (await p2.locator('a:has-text("New subproject")').count()) === 0);
await p2.goto(`${BASE}/projects/${subId}`);
await p2.waitForSelector('nav[aria-label="Parent projects"]');
ok('read-only: access is inherited by the subproject', (await p2.locator('body').innerText()).includes('UI Subproject'));
await p2.goto(repeatUrl);
await p2.waitForSelector('[data-testid=read-only-notice]');
ok('read-only: the task says so and offers no comment field', (await p2.locator('textarea[placeholder="Add a comment…"]').count()) === 0);
const refused = await api(p2, '/comments', 'POST', { taskId: Number(repeatUrl.split('/').pop()), content: 'read-only comment' });
ok('read-only: commenting is refused', refused.status === 403, String(refused.status));
await p2.goto(`${BASE}/projects/${priv.id}`);
await p2.waitForFunction(() => document.body.innerText.includes('That item could not be found.'));
ok('a project that is not shared looks like a missing one, not its content', !(await p2.locator('body').innerText()).includes('UI Private'));
await ctx2.close();

/** Admin changes, linking a sign-in method and making an API token ask for the password again (step-up) unless it was given recently. */
async function stepUpIfAsked(p) {
  const field = p.locator('#step-up-password');
  if (await field.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) {
    await field.fill(PW);
    await p.click('[data-testid=step-up-confirm]');
    await field.waitFor({ state: 'detached' }); // the page behind takes no typing until the dialog is gone
  }
}

// ---------- sessions, export, deletion
await page.goto(BASE + '/user/settings/sessions');
await page.waitForFunction(() => document.body.innerText.includes('This device'));
ok('sessions page marks the current device', true);

// The MCP server for AI agents: its address is shown, and a token works there through the real proxy.
await page.goto(BASE + '/user/settings/api-tokens');
const mcpUrl = await page.getByLabel('MCP server address').inputValue();
ok('the API token page shows the MCP address', mcpUrl === `${BASE}/api/mcp`, mcpUrl);
await page.getByLabel('Token Name').fill('e2e agent');
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.locator('#step-up-password').waitFor();
ok('making an API token asks for the password again', true);
await stepUpIfAsked(page);
const agentToken = await page.locator('code.token-value').first().innerText();
const mcpRes = await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${agentToken}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }),
});
const mcpText = await mcpRes.text();
ok('an agent lists the projects with that token', mcpRes.status === 200 && mcpText.includes('projects') && !mcpText.includes('isError'), mcpText.slice(0, 200));

// What an agent changes is in the activity log under its token's name.
await page.getByLabel('Token Name').fill('OpenClaw');
const scopeOptions = await page.getByLabel('Access', { exact: true }).locator('option').allInnerTexts();
ok('a token has five permissions to choose from', scopeOptions.map((x) => x.trim()).filter(Boolean).join() === 'Read,Add,Read & Write,Archive,Delete', scopeOptions.join());
await page.getByLabel('Access', { exact: true }).selectOption('add');
ok('...and the chosen one is explained', (await page.getByTestId('token-scope-hint').innerText()).includes('not change or complete anything'));
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.waitForFunction((old) => { const c = document.querySelector('code.token-value'); return c && c.textContent !== old; }, agentToken);
const writeToken = await page.locator('code.token-value').first().innerText();
const scopes = page.getByTestId('token-scope');
await scopes.nth(1).waitFor(); // the list is loaded again only after the new token is shown
ok('the list shows the permission of each token', (await scopes.allInnerTexts()).map((x) => x.trim()).sort().join() === 'Add,Read');
await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${writeToken}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'Made by an agent' } } }),
});
await page.waitForTimeout(1000); // activity is written asynchronously
await page.goto(BASE + '/activity');
const agentLine = page.locator('[data-activity-action="task.created"]', { hasText: 'Made by an agent' });
await agentLine.waitFor();
const agentText = await agentLine.innerText();
ok('the activity log names the agent and its user', /OpenClaw \(API token of \w+\) created task/.test(agentText), agentText);

// Undo what an agent did: from its line in the activity log, previewed in a dialog first.
const agentTaskId = (await api(page, '/tasks?search=Made%20by%20an%20agent')).body.find((x) => x.title === 'Made by an agent')?.id;
await agentLine.getByTestId('activity-undo-token').click();
const undoList = page.getByTestId('undo-list');
await undoList.waitFor();
ok('the undo dialog lists what the agent did', (await undoList.innerText()).includes('Made by an agent'), await undoList.innerText());
await page.getByTestId('undo-run').click();
await page.locator('[data-undo-status="done"]').first().waitFor();
ok("...and undoes it: the agent's task is in the trash", (await api(page, `/tasks/${agentTaskId}`)).status === 404);
await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click(); // the footer button, not the corner ×
await page.getByRole('dialog').waitFor({ state: 'hidden' });

// A limit on changes: the token is paused at it, shown as such, and resumed by its owner.
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('Token Name').fill('careful agent');
await page.getByLabel('Access', { exact: true }).selectOption('write');
await page.getByLabel('Changes per hour').fill('1');
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.waitForFunction((old) => { const c = document.querySelector('code.token-value'); return c && c.textContent !== old; }, writeToken);
const carefulToken = await page.locator('code.token-value').first().innerText();
const tokenPost = (title) =>
  fetch(`${BASE}/api/tasks`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${carefulToken}` }, body: JSON.stringify({ title }) });
const firstChange = await tokenPost('Within the limit');
await page.waitForTimeout(1000); // the change is counted once it is in the activity log
const overLimit = await tokenPost('Over the limit');
ok('a token stops at its change limit', firstChange.status === 201 && overLimit.status === 403, `${firstChange.status} ${overLimit.status}`);
await page.reload();
const careful = page.locator('div', { has: page.getByRole('button', { name: 'Edit access of careful agent' }) }).last();
await careful.getByTestId('token-paused').waitFor();
ok('...the token list shows it paused, with its limit', (await careful.innerText()).includes('Up to 1 change an hour'), await careful.innerText());
await careful.getByRole('button', { name: 'Resume' }).click();
await careful.getByTestId('token-paused').waitFor({ state: 'detached' });
ok('...and its owner resumes it', (await tokenPost('After resuming')).status === 201);

// Approval of risky actions: a new token asks before deleting; its owner approves one request and rejects another.
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('Token Name').fill('asking agent');
await page.getByLabel('Access', { exact: true }).selectOption('delete');
ok('a new token asks before deleting by default', await page.getByLabel('deleting a task, project or idea').isChecked());
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.waitForFunction((old) => { const c = document.querySelector('code.token-value'); return c && c.textContent !== old; }, carefulToken);
const askingToken = await page.locator('code.token-value').first().innerText();
const asking = page.locator('div', { has: page.getByRole('button', { name: 'Edit access of asking agent' }) }).last();
ok('...and the list says so', (await asking.getByTestId('token-approvals').innerText()).includes('deleting'), await asking.getByTestId('token-approvals').innerText());
const doomed = [];
for (const title of ['Agent may delete', 'Agent must not delete']) doomed.push((await api(page, '/tasks', 'POST', { title })).body.id);
const askDelete = async (id) => {
  const r = await fetch(`${BASE}/api/tasks/${id}`, { method: 'DELETE', headers: { authorization: `Bearer ${askingToken}` } });
  return { status: r.status, body: await r.json() };
};
const asked = [await askDelete(doomed[0]), await askDelete(doomed[1])];
ok('a token that deletes is told to wait for approval', asked.every((a) => a.status === 202 && a.body.approvalRequired), JSON.stringify(asked));
ok('...and nothing is deleted yet', (await api(page, `/tasks/${doomed[0]}`)).status === 200);
await page.goto(BASE + '/dashboard');
const approvalsNav = page.getByRole('link', { name: /Approvals/ });
await approvalsNav.waitFor();
ok('the menu shows how many requests wait', (await approvalsNav.innerText()).includes('2'), await approvalsNav.innerText());
await approvalsNav.click();
const pendingList = page.getByTestId('approvals-pending');
await pendingList.waitFor();
const mayRow = pendingList.getByTestId('proposal').filter({ hasText: 'Agent may delete' });
const mustNotRow = pendingList.getByTestId('proposal').filter({ hasText: 'Agent must not delete' });
ok('the approvals page lists both requests with the token', (await mayRow.innerText()).includes('asking agent') && (await mustNotRow.count()) === 1, await pendingList.innerText());
await mayRow.getByRole('button', { name: 'Approve' }).click();
await toast(page, 'Approved and done');
ok('...approving one carries it out: the task is in the trash', (await api(page, `/tasks/${doomed[0]}`)).status === 404);
await mustNotRow.getByLabel('Reason for rejecting (optional, the agent sees it)').fill('keep it');
await mustNotRow.getByRole('button', { name: 'Reject' }).click();
await toast(page, 'Rejected');
ok('...rejecting the other leaves its task alone', (await api(page, `/tasks/${doomed[1]}`)).status === 200);
const decided = page.getByTestId('approvals-decided');
await decided.locator('[data-proposal-status="rejected"]').waitFor();
ok('...and both are listed as answered', (await decided.locator('[data-proposal-status="done"]').count()) === 1 && (await decided.innerText()).includes('keep it'), await decided.innerText());
const agentView = await (await fetch(`${BASE}/api/approvals/mine/${asked[1].body.proposalId}`, { headers: { authorization: `Bearer ${askingToken}` } })).json();
ok('the agent can read the answer and the reason', agentView.status === 'rejected' && agentView.reason === 'keep it', JSON.stringify(agentView));

// Assigning a personal task to someone who cannot see it waits too, and the owner is told who that is.
const user2Id = (await reg2.json()).id;
const askTeam = (await api(page, '/teams', 'POST', { name: 'Approval team' })).body;
await api(page, '/team-members', 'POST', { teamId: askTeam.id, userId: user2Id });
const opened = (await api(page, '/tasks', 'POST', { title: 'Agent wants to show this' })).body.id;
const askShare = await fetch(`${BASE}/api/tasks/${opened}/assignees`, { method: 'POST', headers: { authorization: `Bearer ${askingToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ userId: user2Id }) });
await page.goto(BASE + '/approvals');
const shareRow = page.getByTestId('approvals-pending').getByTestId('proposal').filter({ hasText: 'Agent wants to show this' });
await shareRow.waitFor();
ok('assigning a personal task to someone new waits, naming them', askShare.status === 202 && (await shareRow.getByTestId('proposal-person').innerText()).includes(USER2), await shareRow.innerText());
// Something put below it after asking would be shown to them too: it can no longer be approved.
await api(page, '/tasks', 'POST', { title: 'Added after asking', parentId: opened });
await page.reload();
await shareRow.getByTestId('proposal-changed').waitFor();
ok('...and cannot be approved once something was added below it', await shareRow.getByRole('button', { name: 'Approve' }).isDisabled());
await shareRow.getByRole('button', { name: 'Reject' }).click();
await toast(page, 'Rejected');
await api(page, `/teams/${askTeam.id}`, 'DELETE');

// A token limited to chosen projects: made, used and changed in the settings page.
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('Token Name').fill('limited agent');
await page.getByLabel('Only chosen projects').check();
const createToken = page.getByRole('button', { name: 'Create', exact: true });
ok('a token limited to nothing cannot be made', await createToken.isDisabled());
await page.getByLabel('Add a project').selectOption({ label: 'UI Project (shared)' });
await page.getByLabel('Access to UI Project').selectOption('write');
await createToken.click();
const limitedToken = await page.locator('code.token-value').first().innerText();
const limitedGet = async (path) => {
  const res = await fetch(`${BASE}/api${path}`, { headers: { authorization: `Bearer ${limitedToken}` } });
  return { status: res.status, body: await res.json() };
};
const grants = page.getByTestId('token-grants');
ok('the list shows what the limited token may do', (await grants.innerText()).trim() === 'UI Project: Read & Write', await grants.innerText());
const reach = await limitedGet('/projects');
ok('it sees the chosen project and its subproject only', reach.status === 200 && reach.body.map((x) => x.name ?? x.title).sort().join() === 'UI Project,UI Subproject', JSON.stringify(reach.body).slice(0, 300));
ok('...and not the ideas', (await limitedGet('/ideas')).status === 403);
await page.getByRole('button', { name: 'Edit access of limited agent' }).click();
const editForm = page.getByTestId('token-edit');
const leak = editForm.getByTestId('token-leak-warning');
const warnedBefore = await leak.count();
await editForm.getByLabel('Access to Ideas').selectOption('read');
await leak.waitFor();
ok('reading private ideas and writing to a shared project gives a warning', warnedBefore === 0);
await editForm.getByLabel('May comment in UI Project').check();
await page.screenshot({ path: new URL('./artifacts/token-access.png', import.meta.url).pathname, fullPage: true }).catch(() => {});
await editForm.getByRole('button', { name: 'Save' }).click();
await editForm.waitFor({ state: 'detached' });
await page.waitForFunction(() => document.querySelector('[data-testid=token-grants]')?.textContent.includes('Ideas: Read'));
ok('its access is changed without a new token', (await grants.innerText()).includes('UI Project: Read & Write, comments') && (await limitedGet('/ideas')).status === 200, await grants.innerText());

// The picker itself: subprojects, shared marks, the leak warning coming and going, an empty choice, a project gone.
const privateName = `Private ${run}`;
const privateProject = (await api(page, '/projects', 'POST', { name: privateName })).body;
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('Token Name').fill('picker agent');
await page.getByLabel('Only chosen projects').check();
const picker = page.getByLabel('Add a project');
const pickable = await picker.locator('option').evaluateAll((options) => options.map((o) => o.textContent.replace(/\u00a0/g, ' ')));
ok('the picker marks shared projects and lists subprojects below their parent', pickable.includes('UI Project (shared)') && pickable.includes(privateName) && pickable.some((x) => /^\s+UI Subproject/.test(x)) && pickable.indexOf('UI Project (shared)') < pickable.findIndex((x) => /UI Subproject/.test(x)), JSON.stringify(pickable));
ok('personal tasks: no comment tick before a permission', await page.getByLabel('May comment in Personal tasks and Inbox').isDisabled());
const ideaChoices = (await page.getByLabel('Access to Ideas').locator('option').allInnerTexts()).map((x) => x.trim());
ok('ideas: no Archive permission to choose', !ideaChoices.includes('Archive') && ideaChoices.includes('Delete'), ideaChoices.join());
await picker.selectOption({ label: 'UI Project (shared)' });
await picker.selectOption({ label: privateName });
await page.getByLabel('Access to UI Project').selectOption('write');
const newLeak = page.getByTestId('token-leak-warning');
await newLeak.waitFor();
ok('reading a private project and writing a shared one is warned about', await newLeak.isVisible());
ok('...and the chosen shared project carries the mark', (await page.getByTestId('token-projects').locator('li').first().innerText()).includes('shared'));
await page.getByLabel('Access to UI Project').selectOption('read');
await newLeak.waitFor({ state: 'detached' });
ok('...the warning goes once the shared project is read only', (await newLeak.count()) === 0);
await page.getByLabel('May comment in UI Project').check();
await newLeak.waitFor();
ok('...and comes back with a comment tick there', await newLeak.isVisible());
await page.getByRole('button', { name: 'Remove UI Project' }).click();
await page.getByRole('button', { name: `Remove ${privateName}` }).click();
ok('with nothing chosen it cannot be made', await createToken.isDisabled());
await picker.selectOption({ label: privateName });
await createToken.click();
const pickerToken = await page.locator('code.token-value').first().innerText();
await api(page, `/projects/${privateProject.id}`, 'DELETE');
await page.reload();
const pickerGrants = page.locator('p', { hasText: 'picker agent' }).locator('xpath=following-sibling::ul[@data-testid="token-grants"]');
ok('a project in the trash shows as gone in the token list', (await pickerGrants.innerText()).includes('Project no longer available'), await pickerGrants.innerText());
const goneReach = await fetch(`${BASE}/api/tasks`, { headers: { authorization: `Bearer ${pickerToken}` } });
const goneBody = goneReach.status === 200 ? await goneReach.json() : [];
ok('...and the token reaches nothing, not everything', [200, 403].includes(goneReach.status) && goneBody.length === 0, `${goneReach.status} ${JSON.stringify(goneBody).slice(0, 200)}`);
// The same form in Czech, for a look at the longer labels.
await api(page, '/user/settings/general', 'POST', { language: 'cs' });
await page.reload();
await page.waitForFunction(() => document.documentElement.lang === 'cs');
await page.locator('input[type=radio][value="true"]').first().check();
await page.screenshot({ path: path.join(ARTIFACTS, 'token-access-cs.png'), fullPage: true }).catch(() => {});
ok('the token form renders in Czech', (await page.getByTestId('token-projects').count()) === 1 && !(await page.locator('body').innerText()).includes('settings.tokens.'));
await api(page, '/user/settings/general', 'POST', { language: 'en' });
await page.reload();
await page.waitForFunction(() => document.documentElement.lang === 'en');

await page.goto(BASE + '/user/settings/data-export');
const [exp] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download my data")')]);
const expJson = JSON.parse(fs.readFileSync(await exp.path(), 'utf8'));
ok('data export downloads real JSON about me', expJson.profile?.username === USER && expJson.ownedProjectsAndTasks?.some((n) => n.title === 'Browser task'));
ok('...without password hashes', !JSON.stringify(expJson).includes('$2'));

await page.goto(BASE + '/user/settings/deletion');
await page.click('button:has-text("Request Account Deletion")');
await page.waitForFunction(() => document.body.innerText.includes('Enter your password'));
ok('deletion needs the password', true);
await page.fill('#del-password', 'wrong password!!');
await page.click('button:has-text("Request Account Deletion")');
await page.click('[data-testid="confirm-accept"]');
await page.waitForFunction(() => document.body.innerText.includes('Incorrect password'));
ok('a wrong password is refused', true);
await page.fill('#del-password', PW);
await page.click('button:has-text("Request Account Deletion")');
await page.click('[data-testid="confirm-accept"]');
await page.waitForFunction(() => document.body.innerText.includes('Deletion scheduled'));
ok('deletion is scheduled with the real date', true);
await page.click('button:has-text("Cancel Deletion Request")');
await page.waitForFunction(() => document.body.innerText.includes('cancelled'));
ok('deletion can be cancelled', true);

// ---------- silent refresh in a real browser (Secure + SameSite=Strict + path-scoped cookie)
await page.goto(BASE + '/dashboard');
await page.evaluate(() => localStorage.setItem('access_token', 'expired.or.garbage'));
await page.reload();
await page.waitForSelector('nav[aria-label="Main"]');
const tokenNow = await page.evaluate(() => localStorage.getItem('access_token'));
ok('an expired access token is refreshed silently from the cookie', page.url().endsWith('/dashboard') && tokenNow !== 'expired.or.garbage');
await page.evaluate(() => localStorage.removeItem('access_token'));
await page.goto(BASE + '/projects');
await page.waitForSelector('nav[aria-label="Main"]');
ok('with no access token at all the cookie restores the session', new URL(page.url()).pathname === '/projects');
const cookies = await ctx.cookies();
const rt = cookies.find((c) => c.name === 'noa_rt');
ok('the refresh cookie is HttpOnly, Secure, SameSite=Strict and scoped to /api/auth', !!rt && rt.httpOnly && rt.secure && rt.sameSite === 'Strict' && rt.path === '/api/auth', JSON.stringify(rt));
ok('page scripts cannot read the refresh cookie', !(await page.evaluate(() => document.cookie.includes('noa_rt'))));

// ---------- accessibility basics
await page.goto(BASE + '/dashboard');
await page.waitForSelector('nav[aria-label="Main"]');
await page.keyboard.press('Tab');
const first = await page.evaluate(() => document.activeElement?.textContent?.trim());
ok('first Tab stop is the "Skip to content" link', first === 'Skip to content', first);
ok('icon buttons have accessible names', (await page.locator('button[aria-label^="Account menu"]').count()) === 1 && (await page.locator('button[aria-label="Toggle light/dark theme"]').count()) === 1 && (await page.locator('input[aria-label="Search tasks, projects and documents"]').count()) === 1);
ok('browser tab title is page-specific', (await page.title()) === 'Dashboard · NOAgenda', await page.title());

// ---------- 404 for a signed-in user
await page.goto(BASE + '/definitely-not-here');
await page.waitForFunction(() => document.body.innerText.includes('Page not found'));
ok('a signed-in user sees a proper 404 with a way back', (await text()).includes('Back to Dashboard') && (await page.title()).startsWith('Page not found'));

// ---------- admin guard
await page.goto(BASE + '/admin/users');
await page.waitForURL(/\/dashboard/);
ok('a non-admin never sees the admin area (redirected)', true);
execSync(`${BACKEND_EXEC} node dist/scripts/promote-admin.js ${USER}`, { stdio: 'pipe' });
await page.evaluate(() => localStorage.removeItem('access_token'));
await ctx.clearCookies();
await page.goto(BASE + '/user/login');
await page.fill('#login-username', USER);
await page.fill('#login-password', PW);
await page.click('button[type=submit]');
await page.waitForURL(/\/dashboard/);
await page.goto(BASE + '/admin/users');
await page.waitForFunction(() => document.body.innerText.toLowerCase().includes('users') && !document.body.innerText.includes('Checking permissions'));
ok('an admin can open the admin area', new URL(page.url()).pathname === '/admin/users');

// ---------- single sign-on (OpenID Connect) against the mock IdP (mock-idp/server.mjs)
const ISSUER = process.env.MOCK_IDP_ISSUER || 'https://mock-idp:9443';
const IDP_NAME = `Mock IdP ${run}`;
/** At the mock IdP's form: who signs in there (or cancel). */
async function atIdp(p, { sub, email = '', verified = true, cancel = false }) {
  await p.waitForURL(/:\d+\/authorize\?/);
  if (cancel) return p.click('button[value=cancel]');
  await p.fill('#sub', sub);
  await p.fill('#email', email);
  if (!verified) await p.uncheck('#email_verified');
  await p.click('button[value=login]');
}
/** A fresh browser signs in with the provider; ends on the dashboard or on the callback page's error. */
async function ssoSignIn(identity) {
  const c = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'Europe/Prague' });
  const p = await c.newPage(); watch(p); p.setDefaultTimeout(15000);
  await p.goto(BASE + '/user/login');
  await p.click(`button:has-text("Sign in with ${IDP_NAME}")`);
  await atIdp(p, identity);
  await p.waitForFunction(() => location.pathname === '/dashboard' || !!document.querySelector('[data-testid=sso-callback] [role=alert]'));
  // From the page itself: Playwright's p.url() can lag behind a client-side navigation.
  const path = await p.evaluate(() => location.pathname);
  // On an error the one-time code must leave the address bar too (it never stays in the history).
  const codeGone = await p.waitForFunction(() => !location.search.includes('code='), null, { timeout: 5000 }).then(() => true, () => false);
  const who = path === '/dashboard' ? (await api(p, '/users/me')).body.username : null;
  const said = (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  await c.close();
  return { path, who, said, codeGone };
}

await page.goto(BASE + '/admin/sso');
await page.waitForSelector('[data-testid=sso-redirect-uri]');
ok('SSO admin: warns while single sign-on is switched off', await visible('[data-testid=sso-plugin-off]'));
const shownRedirect = (await page.locator('[data-testid=sso-redirect-uri]').innerText()).trim();
ok('SSO admin: shows the redirect URI to register at the provider', shownRedirect === BASE + '/user/login/sso', shownRedirect);
await page.click('[data-testid=sso-add]');
const presets = page.locator('[data-testid=sso-presets]');
await presets.getByRole('button', { name: 'Google', exact: true }).click();
ok('SSO admin: the Google preset fills in the issuer and explains where to get a client', (await page.inputValue('#sso-issuer')) === 'https://accounts.google.com' && (await page.locator('[data-testid=sso-preset-help]').innerText()).includes('Google Cloud Console'));
await presets.getByRole('button', { name: 'Keycloak', exact: true }).click();
await page.fill('#sso-client-id', 'noagenda-e2e'); // required, so the browser would stop the save there first
await page.click('[data-testid=sso-provider-form] button[type=submit]');
await page.waitForFunction(() => document.querySelector('[data-testid=sso-provider-form] [role=alert]')?.textContent.includes('Replace <host>'));
ok('SSO admin: a preset placeholder left in the issuer is caught before saving', (await page.inputValue('#sso-issuer')).includes('<realm>'));
await page.fill('#sso-name', IDP_NAME);
await page.fill('#sso-slug', `mock-${run}`);
await page.fill('#sso-issuer', ISSUER);
await page.fill('#sso-client-id', 'noagenda-e2e');
await page.fill('#sso-client-secret', 'e2e-client-secret');
await page.getByLabel('Link a first sign-in to the account with the same verified email').check({ force: true });
await page.click('[data-testid=sso-provider-form] button[type=submit]');
await stepUpIfAsked(page);
await page.waitForFunction((n) => document.body.innerText.includes(`${n} saved`) || !!document.querySelector('[data-testid=sso-provider-form] [role=alert]'), IDP_NAME);
ok('SSO admin: a provider is saved after its discovery document is checked', (await text()).includes(`${IDP_NAME} saved`), (await text()).slice(0, 300));
ok('SSO admin: the client secret is never sent back', !JSON.stringify((await api(page, '/admin/sso/providers')).body).includes('e2e-client-secret'));

// The admin switch for AI agents: off refuses them at once and hides the address, on brings both back.
const agentStatus = async () => (await fetch(mcpUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${writeToken}` },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
})).status;
const setMcp = async (on) => {
  await page.goto(BASE + '/admin/settings');
  await page.waitForFunction(() => document.querySelector('#app-name')?.value);
  await page.locator('label', { has: page.getByTestId('mcp-enabled') }).or(page.getByTestId('mcp-enabled')).first().setChecked(on, { force: true });
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Settings saved'));
};
await setMcp(false);
const offStatus = await agentStatus();
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('Token Name').waitFor();
ok('the admin turns AI agents off', offStatus === 403 && (await page.getByLabel('MCP server address').count()) === 0, String(offStatus));
await setMcp(true);
await page.goto(BASE + '/user/settings/api-tokens');
await page.getByLabel('MCP server address').waitFor();
ok('...and on again', (await agentStatus()) === 200);

await page.goto(BASE + '/admin/plugins');
const ssoCard = page.locator('[data-testid=plugin-sso]');
await ssoCard.waitFor();
if (!(await ssoCard.innerText()).includes('Switch off')) {
  await ssoCard.locator('button:has-text("Switch on")').click();
  await stepUpIfAsked(page);
}
await ssoCard.locator('button:has-text("Switch off")').waitFor();
const ssoCfg = await (await fetch(`${BASE}/api/auth/config`)).json();
ok('SSO: the sign-in buttons are public once the plugin is on', ssoCfg.ssoProviders?.some((x) => x.slug === `mock-${run}` && x.name === IDP_NAME), JSON.stringify(ssoCfg.ssoProviders));

const u2Sub = `u2-${run}`;
const firstSso = await ssoSignIn({ sub: u2Sub, email: EMAIL2 });
ok('SSO: a first sign-in with a verified email reaches that account', firstSso.path === '/dashboard' && firstSso.who === USER2, JSON.stringify(firstSso).slice(0, 300));
ok('SSO: the user is told by email that a sign-in method was added', !!(await mailText(EMAIL2, 'sign-in method')));
const again = await ssoSignIn({ sub: u2Sub, email: `changed-${run}@elsewhere.test`, verified: false });
ok('SSO: later sign-ins match the provider account, not the email', again.who === USER2, JSON.stringify(again).slice(0, 300));
const stranger = await ssoSignIn({ sub: `stranger-${run}`, email: `nobody-${run}@example.test` });
ok('SSO: a provider account linked to nobody gets an explanation, no session', stranger.path === '/user/login/sso' && stranger.said.includes('No account here is linked') && stranger.said.includes('link this account'), stranger.said.slice(0, 300));
ok('SSO: the one-time code does not stay in the address bar', firstSso.codeGone && stranger.codeGone);
const unverified = await ssoSignIn({ sub: `unverified-${run}`, email: EMAIL, verified: false });
ok('SSO: an unverified email never links an account', unverified.path === '/user/login/sso', unverified.said.slice(0, 200));
const cancelled = await ssoSignIn({ cancel: true });
ok('SSO: cancelling at the provider is explained', cancelled.said.includes('The sign-in was cancelled'), cancelled.said.slice(0, 200));
{
  const c = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' });
  const p = await c.newPage(); watch(p);
  await p.goto(BASE + '/user/login/sso?code=forged&state=forged');
  await p.waitForSelector('[data-testid=sso-callback] [role=alert]');
  ok('SSO: an answer this tab did not ask for is refused', (await p.locator('body').innerText()).includes('started in another tab or has expired'));
  await c.close();
}

// Linking from settings: the provider account's email does not have to match the user's.
const adminSub = `admin-${run}`, otherMail = `elsewhere-${run}@gmail.test`;
await page.goto(BASE + '/user/settings/security');
const linked = page.locator('[data-testid=linked-accounts]');
await linked.locator(`button:has-text("Link ${IDP_NAME}")`).click();
await stepUpIfAsked(page); // a linked sign-in outlives a password change, so linking needs the password again
await atIdp(page, { sub: adminSub, email: otherMail, verified: false });
await page.waitForURL(/\/user\/settings\/security/);
await linked.waitFor();
await page.waitForFunction((m) => document.querySelector('[data-testid=linked-accounts]')?.textContent.includes(m), otherMail);
ok('SSO: a signed-in user links a provider account with a different email', (await linked.innerText()).includes(IDP_NAME));
const viaLink = await ssoSignIn({ sub: adminSub, email: otherMail, verified: false });
ok('SSO: the linked provider account signs in to that user', viaLink.who === USER, JSON.stringify(viaLink).slice(0, 300));
await linked.locator('button:has-text("Unlink")').click();
await page.click('[data-testid=confirm-accept]');
await page.waitForFunction(() => document.querySelector('[data-testid=linked-accounts]')?.textContent.includes('No account is linked yet'));
const afterUnlink = await ssoSignIn({ sub: adminSub, email: otherMail, verified: false });
ok('SSO: after unlinking, that provider account no longer signs in', afterUnlink.path === '/user/login/sso', afterUnlink.said.slice(0, 200));
// A link that fails is explained on the same page, also to somebody who is signed in, and leads back to the settings.
for (const [what, answer, says] of [
  ['of an account somebody else has linked', { sub: u2Sub, email: EMAIL2 }, 'already linked to another user'],
  ['that was cancelled at the provider', { cancel: true }, 'The account was not linked'],
]) {
  await page.goto(BASE + '/user/settings/security');
  await linked.locator(`button:has-text("Link ${IDP_NAME}")`).click();
  await stepUpIfAsked(page);
  await atIdp(page, answer);
  const alert = page.locator('[data-testid=sso-callback] [role=alert]');
  const said = await alert.waitFor().then(() => alert.innerText(), () => 'nothing');
  ok(`SSO: a link ${what} says so`, said.includes(says), said);
}

// The admin sees and removes another user's linked account.
await page.goto(BASE + '/admin/users');
await page.getByRole('row').filter({ hasText: USER2 }).getByRole('button', { name: 'Linked sign-in accounts' }).click();
const idDialog = page.getByRole('dialog');
await idDialog.getByText(IDP_NAME).waitFor();
await idDialog.locator('button:has-text("Unlink")').click();
await page.click('[data-testid=confirm-accept]');
await stepUpIfAsked(page);
await idDialog.getByText('No linked accounts.').waitFor();
ok('SSO admin: an admin unlinks another user’s provider account', true);
await page.keyboard.press('Escape');

// ---------- installable app, offline reads and changes queued offline
const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
ok('PWA: the manifest names the instance and can be installed',
  !!manifest.name && manifest.display === 'standalone' && manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'),
  JSON.stringify(manifest).slice(0, 200));
// Home-screen icons are read from the page as sent, before any script runs (Firefox for Android): not from <svelte:head>.
const rawHtml = await page.evaluate(async () => (await fetch('/dashboard')).text());
ok('PWA: the page as sent links the manifest and a large icon',
  /<link rel="manifest" href="\/manifest\.webmanifest"/.test(rawHtml) && /<link rel="icon"[^>]*sizes="512x512"/.test(rawHtml));
const offTitle = `Offline tick ${run}`;
const offCreated = await api(page, '/tasks', 'POST', { title: offTitle, projectId: Number(projectId), status: 'open' });
ok('offline test task created', offCreated.status === 201, JSON.stringify(offCreated).slice(0, 200));
const offTask = offCreated.body;
await page.goto(BASE + '/tasks');
await page.waitForSelector(`a:has-text("${offTitle}")`);
const swReady = await page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))]));
ok('PWA: the service worker installs', swReady);
await page.reload(); // the first load installs the worker; from now on it controls the page
await page.waitForSelector(`a:has-text("${offTitle}")`);
ok('PWA: the service worker controls the app', await page.evaluate(() => !!navigator.serviceWorker.controller));
// A second window of the app (an installed app next to a browser tab): it shares the queue and must not send it again.
const page2 = await ctx.newPage(); watch(page2); page2.setDefaultTimeout(15000);
await page2.goto(BASE + '/tasks');
await page2.waitForSelector(`a:has-text("${offTitle}")`);
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector('[data-testid="offline-banner"]');
ok('offline: the app starts without a connection and says so', true);
ok('offline: the tasks seen before are shown from this device', await page.locator(`a:has-text("${offTitle}")`).isVisible());
const offRow = page.locator(`a:has-text("${offTitle}")`).locator('xpath=ancestor::*[.//select[@aria-label="Change status"]][1]');
await offRow.locator('select[aria-label="Change status"]').selectOption('done');
await page.waitForFunction(() => document.body.innerText.includes('It will be sent when you are back online'));
ok('offline: ticking a task done is kept on this device', /1 change is waiting to be sent/.test(await text()), (await text()).slice(0, 300));
const offNew = `Offline new ${run}`;
await page.goto(BASE + '/dashboard');
const offCapture = page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
await offCapture.fill(offNew);
await page.keyboard.press('Control+Enter');
await page.waitForFunction(() => /2 changes are waiting to be sent/.test(document.body.innerText));
ok('offline: a quick-added task waits on this device', true);
await ctx.setOffline(false);
const inboxCopies = async () => (await api(page, '/tasks?inbox=true')).body.filter((x) => x.title === offNew).length;
const syncEnd = Date.now() + 45000;
while (Date.now() < syncEnd && ((await api(page, `/tasks/${offTask.id}`)).body.status !== 'done' || (await inboxCopies()) === 0)) await page.waitForTimeout(500);
await page.waitForTimeout(3000); // let both windows finish whatever they send
ok('back online: the change made offline is saved', (await api(page, `/tasks/${offTask.id}`)).body.status === 'done');
ok('back online: a task created offline is saved once, with two windows open', (await inboxCopies()) === 1, `${await inboxCopies()} copies`);
await page2.close();
// The same creation sent three times with one key (two at the same moment) is saved once.
const idemIds = await page.evaluate(async (title) => {
  const key = crypto.randomUUID();
  const send = async () => (await (await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('access_token'), 'idempotency-key': key },
    body: JSON.stringify({ title, inbox: true }),
  })).json()).id;
  const [a, b] = await Promise.all([send(), send()]);
  return [a, b, await send()];
}, `Idempotent ${run}`);
ok('a creation sent again with the same key is saved once', !!idemIds[0] && idemIds.every((x) => x === idemIds[0]), JSON.stringify(idemIds));
ok('back online: the offline notice is gone', !(await page.locator('[data-testid="offline-banner"]').isVisible()));

// ---------- mobile layout
const mobile = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 375, height: 812 }, storageState: await ctx.storageState() });
const m = await mobile.newPage(); watch(m); m.setDefaultTimeout(15000);
await m.goto(BASE + '/dashboard');
await m.waitForSelector('button[aria-label="Open menu"]');
ok('mobile: a menu button is shown', await m.locator('button[aria-label="Open menu"]').isVisible());
const box0 = await m.locator('nav#main-nav').boundingBox();
ok('mobile: the sidebar is off-screen until opened', box0 && box0.x + box0.width <= 1, JSON.stringify(box0));
await m.click('button[aria-label="Open menu"]');
await m.waitForTimeout(400);
const box1 = await m.locator('nav#main-nav').boundingBox();
ok('mobile: the drawer slides in', box1 && box1.x >= -1 && box1.width > 200, JSON.stringify(box1));
await m.click('nav#main-nav >> text=Projects');
await m.waitForURL(/\/projects$/);
await m.waitForTimeout(400);
const box2 = await m.locator('nav#main-nav').boundingBox();
ok('mobile: navigating closes the drawer', box2 && box2.x + box2.width <= 1, JSON.stringify(box2));
// The dashboard stat cards stay on one line on a small phone, all four (with an overdue task) and in both
// languages (Czech labels are longer). The account's saved language decides, so it is set through the API.
await api(m, '/tasks', 'POST', { title: `Overdue ${run}`, dueDate: new Date(Date.now() - 3 * 86400000).toISOString() });
await m.setViewportSize({ width: 360, height: 740 });
for (const lang of ['cs', 'en']) {
  await api(m, '/user/settings/general', 'POST', { language: lang });
  await m.goto(BASE + '/dashboard');
  await m.waitForSelector('[data-testid="stat-inbox"]');
  const stats = await m.evaluate(() => {
    const row = document.querySelector('[data-testid="stats"]');
    return [...row.children].map((c) => {
      const r = c.getBoundingClientRect();
      const label = c.querySelector('p');
      return { top: Math.round(r.top), right: Math.round(r.right), cut: label.scrollWidth > label.clientWidth };
    });
  });
  const oneLine = stats.length === 4 && stats.every((c) => c.top === stats[0].top && c.right <= 360 && !c.cut);
  await m.screenshot({ path: path.join(ARTIFACTS, `mobile-stats-${lang}.png`) });
  ok(`mobile: the dashboard stats fit on one line, labels not cut (${lang})`, oneLine, JSON.stringify(stats));
}
await m.setViewportSize({ width: 375, height: 812 });
for (const path of ['/dashboard', '/tasks', '/projects', `/projects/${projectId}`, '/user/settings']) {
  await m.goto(BASE + path); await m.waitForSelector('main#main-content');
  const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(`mobile: no horizontal page scroll on ${path}`, over <= 1, `overflow ${over}px`);
}

// Touch phone: cards change status from their menu (no dragging), the calendar lists days, nothing scrolls sideways.
const touch = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
const tp = await touch.newPage(); watch(tp); tp.setDefaultTimeout(15000);
const touchTask = (await api(page, '/tasks', 'POST', { title: `Touch card ${run}`, projectId: Number(projectId), status: 'open' })).body;
await tp.goto(BASE + '/tasks?view=kanban');
const touchCard = tp.getByRole('listitem').filter({ hasText: `Touch card ${run}` });
await touchCard.getByRole('button', { name: 'Change status' }).tap();
await touchCard.getByRole('menuitemradio', { name: 'In progress', exact: true }).tap();
await tp.getByRole('group', { name: 'In progress' }).getByRole('link', { name: `Touch card ${run}` }).waitFor();
ok('touch: a status board card moves with its menu', (await api(tp, `/tasks/${touchTask.id}`)).body.status === 'in_progress');
await tp.goto(`${BASE}/projects/${projectId}?view=calendar`);
await tp.waitForSelector('[data-testid="calendar-agenda"]');
ok('touch: the calendar lists days instead of a 7-column grid', !(await tp.locator('.calendar-grid').count()));
for (const p of [`/tasks/${touchTask.id}`, `/projects/${projectId}?view=calendar`, `/projects/${projectId}?view=gantt`, `/projects/${projectId}?view=kanban`]) {
  await tp.goto(BASE + p); await tp.waitForSelector('main#main-content'); await tp.waitForTimeout(300);
  const over = await tp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(`touch: no horizontal page scroll on ${p}`, over <= 1, `overflow ${over}px`);
}
await touch.close();

// ---------- a password reset stops what works without signing in, until its owner switches it on again
const PW3 = 'browser test pass 3';
await api(page, '/user/step-up', 'POST', { password: PW });
const chatOn = await api(page, '/admin/plugins/chat-webhook', 'PATCH', { enabled: true });
const resetCtx = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US', timezoneId: 'Europe/Prague', viewport: { width: 1280, height: 900 } });
const rp = await resetCtx.newPage(); watch(rp); rp.setDefaultTimeout(15000);
const signIn = async (password) => {
  await rp.goto(BASE + '/user/login');
  await rp.fill('#login-username', USER2);
  await rp.fill('#login-password', password);
  await rp.click('button[type=submit]');
  await rp.waitForURL(/\/dashboard/);
};
await signIn(PW);
const made = [
  await api(rp, '/calendar-feeds', 'POST', { name: 'Phone calendar' }),
  await api(rp, '/webhooks', 'POST', { url: 'https://8.8.8.8/hook', event: 'none' }),
  await api(rp, '/user/plugins/chat-webhook', 'PUT', { settings: { url: 'https://8.8.8.8/chat' } }),
];
ok('a user sets up a calendar link, a webhook and a chat channel', chatOn.status === 200 && made.every((r) => r.status < 300), JSON.stringify([chatOn.status, ...made.map((r) => r.status)]));
await fetch(`${BASE}/api/auth/password/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL2 }) });
const resetLink = (await mailText(EMAIL2, 'Reset'))?.match(new RegExp(`${escaped}/user/password-reset\\?token=[0-9a-f]+`))?.[0];
await rp.goto(resetLink);
await rp.fill('#new-password', PW3);
await rp.fill('#confirm-password', PW3);
await rp.click('button[type=submit]:has-text("Set"), form button[type=submit]');
const stoppedMail = await mailText(EMAIL2, 'were stopped');
ok('one email lists what the reset stopped', ['/user/settings/calendar', '/user/settings/webhooks', '/user/settings/channels'].every((x) => stoppedMail?.includes(BASE + x)), String(stoppedMail).slice(0, 300));
await resetCtx.clearCookies();
await rp.evaluate(() => localStorage.clear());
await signIn(PW3);
await rp.goto(BASE + '/user/settings/calendar');
await rp.getByTestId('feed-suspended').waitFor();
await rp.screenshot({ path: path.join(ARTIFACTS, 'stopped-calendar.png') });
await rp.getByRole('button', { name: 'Resume', exact: true }).click();
await rp.getByTestId('feed-suspended').waitFor({ state: 'detached' });
ok('a stopped calendar link says so and is resumed', (await fetch(`${BASE}/api/calendar/${made[0].body.rawToken}.ics`)).status === 200);
await rp.goto(BASE + '/user/settings/webhooks');
await rp.getByTestId('webhook-suspended').waitFor();
await rp.screenshot({ path: path.join(ARTIFACTS, 'stopped-webhooks.png') });
await rp.getByRole('button', { name: 'Turn on again' }).click();
await rp.getByTestId('webhook-suspended').waitFor({ state: 'detached' });
ok('a stopped webhook says so and is turned on again', (await api(rp, '/webhooks')).body[0].active === true);
await rp.goto(BASE + '/user/settings/channels');
await rp.getByTestId('channel-chat-webhook-suspended').waitFor();
await rp.screenshot({ path: path.join(ARTIFACTS, 'stopped-channels.png') });
await rp.getByLabel('Send my notifications here').check();
await rp.getByRole('button', { name: 'Save', exact: true }).click();
await rp.getByTestId('channel-chat-webhook-suspended').waitFor({ state: 'detached' });
ok('a stopped channel says so and is switched on again', (await api(rp, '/user/plugins')).body.find((x) => x.key === 'chat-webhook').enabled === true);
// Signing out without a connection counts: opening the app online again does not bring the session back.
await rp.goto(BASE + '/dashboard');
await rp.waitForSelector('button[aria-label^="Account menu"]');
await resetCtx.setOffline(true);
await rp.click('button[aria-label^="Account menu"]');
await rp.click('text=Logout');
await rp.waitForURL(/\/user\/login/);
await rp.close();
const cookieLeft = (await resetCtx.cookies()).some((c) => c.name === 'noa_rt');
await resetCtx.setOffline(false);
const rp2 = await resetCtx.newPage(); watch(rp2); rp2.setDefaultTimeout(15000);
await rp2.goto(BASE + '/dashboard');
await rp2.waitForURL(/\/user\/login/);
await rp2.waitForFunction(() => localStorage.getItem('noa.signOutPending') === null);
ok('signing out offline is finished when the app opens online', cookieLeft && !(await resetCtx.cookies()).some((c) => c.name === 'noa_rt'));
await resetCtx.close();

// ---------- logout
await page.goto(BASE + '/dashboard');
await page.waitForSelector('button[aria-label^="Account menu"]');
await page.click('button[aria-label^="Account menu"]');
await page.click('text=Logout');
await page.waitForURL(/\/user\/login/);
ok('logout lands on a clean sign-in page (no redirect memory)', !page.url().includes('redirect='), page.url());
await page.goto(BASE + '/dashboard');
await page.waitForURL(/\/user\/login/);
ok('after logout protected pages need a new sign-in', true);
const stillRt = (await ctx.cookies()).find((c) => c.name === 'noa_rt');
ok('logout removed the refresh cookie', !stillRt);
ok('logout deleted the data kept for offline use', await page.evaluate(async () =>
  (await caches.keys()).every((k) => !k.startsWith('noa-data-')) && !Object.keys(localStorage).some((k) => k.startsWith('noa.outbox.'))));

// ---------- no CSP violations or script errors anywhere
ok('no Content-Security-Policy violations or uncaught errors in any page', problems.length === 0, problems.slice(0, 5).join(' | '));
if (fail) await snapshot('assertion-failed');
await browser.close();
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
