/**
 * The other everyday pages: ideas, mind map, settings, archive, trash, calendar links and the admin pages for people and
 * settings: nothing typed is lost, nothing important happens by one click or key press, and errors are where one looks.
 * Run by e2e/run.sh after collab.mjs, against the same throwaway stack (`node pages.mjs <name>...` runs some). The admin
 * tests need BACKEND_EXEC (how to run a command in the backend).
 */
import { execSync } from 'node:child_process';
import { BASE, PW, ok, until, api, account, start, run } from './common.mjs';

const make = async (token, path, body) => {
  const res = await api('POST', path, body, token);
  if (res.status >= 300) throw new Error(`POST ${path}: ${JSON.stringify(res)}`);
  return res.body;
};
const read = async (token, path) => (await api('GET', path, undefined, token)).body;
const seen = (locator) => locator.first().waitFor().then(() => true, () => false);
const gone = (locator) => locator.first().waitFor({ state: 'detached' }).then(() => true, () => false);
const idOf = async (who) => (await read(who.token, '/users/me')).id;
const dialog = (page) => page.locator('dialog[open]');
const accept = async (page) => { await page.getByTestId('confirm-accept').click(); await gone(page.getByTestId('confirm-accept')); };
/** What the open question says; it is answered with Cancel. */
const decline = async (page) => {
  await dialog(page).first().waitFor();
  const said = await dialog(page).innerText();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await gone(dialog(page));
  return said;
};
const inView = (page, locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
/** Told apart from an earlier run against the same stack. */
const mark = Math.random().toString(16).slice(2, 8);

let admin;
/** An administrator who has just given the password again. */
const boss = () => (admin ??= (async () => {
  const { username } = await account('boss');
  execSync(`${process.env.BACKEND_EXEC} node dist/scripts/promote-admin.js ${username}`, { stdio: 'pipe' });
  const signedIn = await start('boss');
  // The step-up belongs to a session: do it in the browser's own.
  const token = await signedIn.page.evaluate(() => localStorage.getItem('access_token'));
  await make(token, '/user/step-up', { password: PW });
  return { ...signedIn, token };
})());

const tests = {
  async ideas() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: `Ideas home ${mark}` });
    const a = await make(token, '/ideas', { text: `first ${mark}`, projectId: project.id }), b = await make(token, '/ideas', { text: `second ${mark}` });
    await page.goto(`${BASE}/ideas`);
    const card = (idea) => page.locator(`#idea-${idea.id}`);
    await card(a).getByRole('button', { name: a.text }).click();
    await card(a).locator('textarea').fill('a long thought');
    await card(b).getByRole('button', { name: b.text }).click();
    ok('opening another idea asks before a written text is thrown away', (await decline(page)).includes('Throw away'));
    ok('...and it is still there', (await card(a).locator('textarea').inputValue()) === 'a long thought');
    await page.route('**/ideas/*', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, body: '{}' }) : r.continue()));
    await card(a).getByRole('button', { name: 'Save' }).click();
    ok('a failed save is said, and the text stays', await seen(page.getByRole('alert')) && (await card(a).locator('textarea').inputValue()) === 'a long thought');
    await page.unroute('**/ideas/*');
    await card(a).getByRole('button', { name: 'Save' }).click();
    ok('the next one works', await seen(card(a).getByRole('button', { name: 'a long thought' })));
    await card(b).getByRole('button', { name: b.text }).click();
    await card(b).getByRole('button', { name: 'Cancel' }).click();
    ok('nothing written, nothing asked', await seen(card(b).getByRole('button', { name: b.text })) && (await dialog(page).count()) === 0);

    await page.locator(`#idea-more-${a.id}`).click();
    const item = page.getByRole('menuitem', { name: /Convert to Project/ });
    ok('the menu says the new project stands on its own', (await item.innerText()).includes('top-level'));
    await item.click();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    ok('the message opens what the idea became', await page.waitForURL(/\/projects\/\d+/).then(() => true, () => false) && await seen(page.getByRole('heading', { name: 'a long thought' })));
  },

  async ideaForTeams() {
    const { page, token } = await start();
    for (const name of ['Red', 'Blue']) await make(token, '/teams', { name: `${name} ${mark}` });
    const idea = await make(token, '/ideas', { text: `for two teams ${mark}` });
    await page.goto(`${BASE}/ideas`);
    await page.route('**/ideas/*/teams', async (r) => { await new Promise((done) => setTimeout(done, 700)); await r.continue(); });
    await page.locator(`#idea-more-${idea.id}`).click(); await page.getByRole('menuitem', { name: /share/i }).first().click();
    for (const name of ['Red', 'Blue']) await page.getByLabel(`${name} ${mark}`).first().click({ noWaitAfter: true });
    const saved = await until(async () => (await read(token, '/ideas')).find((i) => i.id === idea.id).sharedTeamIds, (l) => l.length === 2);
    ok('two teams ticked one right after the other are both saved', saved.length === 2, JSON.stringify(saved));
  },

  async settingsPages() {
    const { page, token } = await start('main', { viewport: { width: 390, height: 800 } });
    await page.goto(`${BASE}/user/settings/profile`);
    await page.getByRole('button', { name: 'Display name' }).click();
    const name = page.getByRole('textbox', { name: 'Display name' });
    await name.fill('New Name');
    await page.getByText('Member since').click();
    ok('clicking elsewhere keeps the name being typed', (await name.inputValue()) === 'New Name');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    ok('...and Save saves it', await seen(page.getByRole('heading', { name: 'New Name' })) && (await read(token, '/users/me')).name === 'New Name');
    await page.fill('#old-pw', 'wrong password'); await page.fill('#new-pw', 'browser state pass 2'); await page.fill('#confirm-pw', 'browser state pass 2');
    await page.getByRole('button', { name: 'Update Password' }).click();
    const alert = page.locator('form').filter({ has: page.locator('#old-pw') }).getByRole('alert');
    ok('a refused password says so at the form, in sight on a phone', await seen(alert) && await inView(page, alert));

    const days = (await read(token, '/auth/config')).deletionGraceDays;
    await page.goto(`${BASE}/user/settings/deletion`);
    ok('the deletion page says how many days the server really waits', await seen(page.locator('main').getByText(new RegExp(`\\b${days}[ -]day`))));
  },

  /** What cannot be brought back is asked about first. */
  async forGood() {
    const { page, token } = await start();
    const before = await page.evaluate(() => localStorage.getItem('access_token'));
    await make(before, '/user/step-up', { password: PW });
    const agent = `agent ${mark}`, feed = `feed ${mark}`;
    await make(before, '/tokens', { name: agent, scope: 'read' });
    await page.goto(`${BASE}/user/settings/api-tokens`);
    const row = page.locator('div', { has: page.getByRole('button', { name: `Edit access of ${agent}` }) }).last();
    await row.getByRole('button', { name: 'Delete' }).click();
    const has = async () => (await read(token, '/tokens')).some((x) => x.name === agent);
    ok('deleting an API token asks, naming it', (await decline(page)).includes(agent) && await has());
    await row.getByRole('button', { name: 'Delete' }).click(); await accept(page);
    ok('...and then deletes it', !(await until(has, (x) => !x)));

    const project = await make(token, '/projects', { name: `Doomed ${mark}` });
    await make(token, '/calendar-feeds', { name: feed, projectId: project.id });
    await page.goto(`${BASE}/user/settings/calendar`);
    ok('a calendar link names its project', await seen(page.locator('main p', { hasText: feed }).filter({ hasText: project.name })));
    await page.getByRole('button', { name: 'Revoke' }).first().click();
    ok('revoking a calendar link asks', (await decline(page)).includes('Revoke the calendar'));

    await page.goto(`${BASE}/user/settings/sessions`);
    const sessions = (await read(token, '/user/sessions')).length;
    await page.getByRole('button', { name: 'Revoke' }).last().click();
    ok('signing a device out asks', /Sign out (“|this device)/.test(await decline(page)) && (await read(token, '/user/sessions')).length === sessions);

    let sent = 0;
    await page.route('**/webhooks', async (r) => {
      if (r.request().method() !== 'POST') return r.continue();
      sent++;
      await new Promise((done) => setTimeout(done, 700));
      await r.continue();
    });
    await page.goto(`${BASE}/projects/${project.id}/settings/webhooks`);
    await page.locator('input[type=url]').fill('https://example.com/hook');
    await page.getByRole('button', { name: 'Add', exact: true }).dblclick();
    const hook = page.locator('main').getByRole('button', { name: 'Delete' });
    ok('a double click adds one webhook', await seen(hook) && sent === 1 && (await read(token, `/webhooks?projectId=${project.id}`)).length === 1, String(sent));
    await hook.click();
    ok('deleting it asks', (await decline(page)).includes('webhook'));

    await page.goto(`${BASE}/projects/${project.id}/settings/delete`);
    ok('the page for deleting a project names it', await seen(page.locator('main').getByText(project.name)));
    await page.getByRole('button', { name: 'Delete Project' }).click();
    ok('...and so does the question', (await decline(page)).includes(project.name));
    await page.getByRole('button', { name: 'Delete Project' }).click(); await accept(page);
    await page.waitForURL(/\/projects$/);
    await page.goto(`${BASE}/user/settings/calendar`);
    ok('the calendar link then says that the project is gone', await seen(page.getByText('project no longer available')) && (await page.getByText(`#${project.id}`).count()) === 0);
  },

  async mindmap() {
    const { page, token } = await start('guest');
    const reader = await account('main');
    const alpha = await make(token, '/projects', { name: `Alpha ${mark}` }), beta = await make(token, '/projects', { name: `Beta ${mark}` }), open = await make(token, '/projects', { name: `Open ${mark}` });
    await make(token, `/projects/${open.id}/users`, { userId: await idOf(reader), permission: 'read' });
    const parent = async () => (await read(token, `/projects/${alpha.id}`)).parentId;
    const box = (p) => page.locator(`.svelte-flow__node[data-id="${p.id}"]`).boundingBox();
    const dropOn = async (target) => {
      await page.locator(`.svelte-flow__node[data-id="${target.id}"]`).waitFor();
      const from = await box(alpha), to = await box(target);
      await page.mouse.move(from.x + from.width / 2, from.y + 8);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + 10, { steps: 12 });
      await page.mouse.up();
    };
    await page.goto(`${BASE}/mindmap`);
    await dropOn(beta);
    const undo = page.getByRole('button', { name: 'Undo' });
    ok('a drop that nobody else notices moves at once', await seen(undo) && (await parent()) === beta.id && (await dialog(page).count()) === 0);
    await undo.click();
    ok('...and Undo takes it back to the top', (await until(parent, (p) => p === null)) === null);
    await page.reload();
    await dropOn(open);
    const asked = await decline(page);
    ok('a drop that shows it to others asks, naming both', asked.includes(alpha.name) && asked.includes(open.name) && asked.includes('People who cannot see it now'), asked);
    ok('...and Cancel moves nothing', (await parent()) === null);
    await dropOn(open); await accept(page);
    ok('...while Move does', (await until(parent, (p) => p === open.id)) === open.id);

    // The map of one project shares the code.
    const [one, two] = [await make(token, '/tasks', { title: 'one', projectId: beta.id }), await make(token, '/tasks', { title: 'two', projectId: beta.id })];
    await page.goto(`${BASE}/projects/${beta.id}?view=mindmap`);
    await page.locator(`.svelte-flow__node[data-id="${two.id}"]`).waitFor();
    await page.locator('.svelte-flow').scrollIntoViewIfNeeded(); // the mouse reaches only what is in sight
    const a = await box(one), b = await box(two);
    // By its left part: the middle of a task's edges holds the dots for drawing arrows.
    await page.mouse.move(a.x + 20, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(b.x + 20, b.y + b.height / 2, { steps: 12 }); await page.mouse.up();
    const under = async () => (await read(token, `/tasks/${one.id}`)).parentId;
    ok("the project's own map moves with Undo too", await seen(undo) && (await under()) === two.id);
    await undo.click();
    ok('...back into the project', (await until(under, (p) => p === beta.id)) === beta.id);
  },

  async archiveAndTrash() {
    const owner = await account('main'), { page, token } = await start('guest');
    const project = await make(owner.token, '/projects', { name: `Read only ${mark}` });
    await make(owner.token, `/projects/${project.id}/users`, { userId: await idOf({ token }), permission: 'read' });
    const own = await make(token, '/projects', { name: `My own ${mark}` });
    await page.goto(`${BASE}/user/settings/import`);
    await page.locator('#import-parent option', { hasText: own.name }).waitFor({ state: 'attached' });
    ok('an import is offered only projects one may add to', (await page.locator('#import-parent option', { hasText: project.name }).count()) === 0);

    const task = await make(owner.token, '/tasks', { title: `Shared task ${mark}`, projectId: project.id });
    await api('PATCH', `/nodes/${task.id}/archive`, {}, owner.token);
    await api('PATCH', `/projects/${project.id}/archive`, {}, owner.token);
    await api('PATCH', `/projects/${own.id}/archive`, {}, token);
    await page.goto(`${BASE}/archive`);
    const row = (text) => page.getByRole('listitem').filter({ hasText: text });
    const restores = async (text) => (await seen(row(text))) && (await row(text).getByRole('button', { name: 'Restore' }).count());
    ok('the archive offers Restore only to who may', (await restores(own.name)) === 1 && (await restores(project.name)) === 0);

    const box = await make(token, '/projects', { name: `Box ${mark}` }), inner = await make(token, '/tasks', { title: `Inner ${mark}`, projectId: box.id });
    await api('DELETE', `/tasks/${inner.id}`, undefined, token);
    await new Promise((done) => setTimeout(done, 1100)); // deleted at another second than its project
    await api('DELETE', `/projects/${box.id}`, undefined, token);
    await page.goto(`${BASE}/trash`);
    ok('the trash says what has to come back first', await seen(row(inner.title).getByText(`It belongs to “${box.name}”`)) && (await row(inner.title).getByRole('button', { name: 'Restore' }).count()) === 0);
    await page.locator('li[data-trash-type=project]', { hasText: box.name }).getByRole('button', { name: 'Restore' }).click();
    ok('...and offers the rest once it is back', await seen(row(inner.title).getByRole('button', { name: 'Restore' })));
  },

  async adminPeople() {
    const { page, token } = await boss();
    const guest = await account('guest'), id = await idOf(guest);
    const role = async () => (await read(guest.token, '/users/me')).role;
    await page.goto(`${BASE}/admin/users`);
    await page.getByRole('searchbox', { name: 'Search by name or email' }).fill(guest.username.toUpperCase());
    const rows = page.locator('tbody tr');
    ok('people are found by typing', (await until(() => rows.count(), (n) => n === 1)) === 1 && (await rows.innerText()).includes(guest.username));
    const select = rows.locator('select');
    await select.selectOption('admin');
    const asked = await decline(page);
    ok('making somebody an administrator asks, naming them', asked.includes(guest.username) && asked.includes('administrator'), asked);
    ok('...and Cancel changes nothing', (await select.inputValue()) === 'user' && (await role()) === 'user');
    await rows.getByRole('button', { name: 'Lock user (blocks sign-in)' }).click();
    ok('locking asks too', (await decline(page)).includes(`Lock ${guest.username}`) && (await role()) === 'user');

    const team = await make(token, '/teams', { name: `Crew ${mark}` });
    await make(token, '/team-members', { teamId: team.id, userId: id });
    await page.goto(`${BASE}/admin/teams`);
    const pick = page.getByRole('combobox', { name: new RegExp(guest.username) }).last();
    await pick.selectOption('manager');
    ok('so does making a team manager', (await decline(page)).includes(guest.username) && (await pick.inputValue()) === 'member');
  },

  async adminSettings() {
    const { ctx } = await boss();
    const page = await ctx.newPage(); page.setDefaultTimeout(15000);
    const sent = [];
    page.on('request', (r) => r.method() === 'PATCH' && sent.push(JSON.parse(r.postData())));
    const broken = (r) => (r.request().resourceType() === 'document' ? r.continue() : r.fulfill({ status: 500, body: '{}' }));
    await page.route('**/admin/settings', broken);
    await page.goto(`${BASE}/admin/settings`);
    ok('settings that could not be read cannot be saved over', await seen(page.getByText('Failed to load settings.')) && (await page.getByRole('button', { name: 'Save settings' }).count()) === 0);
    await page.unroute('**/admin/settings', broken);
    await page.reload();
    const name = page.locator('#app-name');
    const before = await name.inputValue();
    await page.getByRole('button', { name: 'Save settings' }).click();
    ok('saving without a change sends nothing', await seen(page.getByText('Settings saved')) && sent.length === 0);
    await name.fill(`Board ${mark}`);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await until(async () => sent.length, (n) => n === 1);
    ok('only what was changed is sent', JSON.stringify(sent) === JSON.stringify([{ appName: `Board ${mark}` }]), JSON.stringify(sent));
    await page.waitForLoadState('networkidle');
    await name.fill(before);
    await page.getByRole('button', { name: 'Save settings' }).click();
    await until(async () => sent.length, (n) => n === 2);
    await page.waitForLoadState('networkidle');
  },
};

await run(tests, 'pages');
