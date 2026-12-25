/**
 * Working together: comments, two people writing one description, whose reminder it is, assigning, relations from both
 * ends, what a reader is offered, leaving a team or project, the history in words, and the admin pages for the audit log
 * and quotes. Run by e2e/run.sh after views.mjs, against the same throwaway stack (`node collab.mjs <name>...` runs some).
 * The admin test needs BACKEND_EXEC (how to run a command in the backend).
 */
import { execSync } from 'node:child_process';
import { BASE, ok, until, api, account, start, run } from './common.mjs';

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
const accept = (page) => page.getByTestId('confirm-accept').click();

/** A project of the owner's with a task in it, shared with `guest` by name. */
async function shared(permission, name) {
  const owner = await account('main'), guest = await account('guest');
  const project = await make(owner.token, '/projects', { name });
  if (permission) await make(owner.token, `/projects/${project.id}/users`, { userId: await idOf(guest), permission });
  const task = await make(owner.token, '/tasks', { title: `${name} task`, projectId: project.id });
  return { owner, guest, project, task };
}

/** Told apart from an earlier run against the same stack. */
const mark = Math.random().toString(16).slice(2, 8);

const tests = {
  async comments() {
    const { owner, guest, task } = await shared('write', 'Talk');
    const { page } = await start('guest');
    await page.goto(`${BASE}/tasks/${task.id}`);
    const field = page.getByPlaceholder('Add a comment…');
    await field.fill('one\ntwo\nthree'); await field.press('Control+Enter');
    const mine = page.getByTestId('comment').first();
    await mine.waitFor();
    ok('a comment keeps its lines, and the keyboard posts it', (await read(owner.token, `/comments?taskId=${task.id}`))[0]?.content === 'one\ntwo\nthree');
    await mine.getByRole('button', { name: 'Edit comment' }).click();
    await mine.getByRole('textbox').fill('corrected'); await mine.getByRole('button', { name: 'Save', exact: true }).click();
    ok('its author corrects it, and it says so', (await seen(mine.getByText('corrected', { exact: true }))) && (await seen(mine.getByText('edited'))));
    await make(owner.token, '/comments', { taskId: task.id, content: 'from the owner' });
    await page.reload();
    const theirs = page.getByTestId('comment').filter({ hasText: 'from the owner' });
    await theirs.waitFor();
    ok('somebody else’s is only read', (await theirs.getByRole('button').count()) === 0);
    await mine.getByRole('button', { name: 'Delete' }).click();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    ok('deleting asks first', (await read(owner.token, `/comments?taskId=${task.id}`)).length === 2);

    const boss = await start('main');
    await boss.page.goto(`${BASE}/tasks/${task.id}`);
    const rude = boss.page.getByTestId('comment').filter({ hasText: 'corrected' });
    await rude.getByRole('button', { name: 'Delete' }).click(); await accept(boss.page);
    ok('the owner of the project removes anybody’s', await gone(rude));
    await boss.page.getByRole('tab', { name: 'Activity' }).click();
    ok('...and the history says whose it was', await seen(boss.page.getByText(`deleted a comment by ${guest.username}`)));
  },

  async sameText() {
    const { owner, project, task } = await shared('write', 'Draft');
    await api('PUT', `/tasks/${task.id}`, { description: 'first' }, owner.token);
    const { page } = await start('guest');
    await page.goto(`${BASE}/tasks/${task.id}`);
    const pencil = page.getByRole('button', { name: 'Edit description' });
    const area = page.getByRole('textbox', { name: 'Edit description' });
    const saved = async () => (await read(owner.token, `/tasks/${task.id}`)).description;
    const save = () => page.getByRole('button', { name: 'Save', exact: true }).click();

    await pencil.click(); await area.fill('a long thought'); await area.press('Escape');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await dialog(page).waitFor({ state: 'detached' });
    ok('Escape asks before throwing a text away', (await area.inputValue()) === 'a long thought');
    await area.press('Escape'); await accept(page); await pencil.waitFor();
    await pencil.click(); await area.press('Escape');
    ok('...but not when nothing was written', await seen(pencil));

    await pencil.click(); await area.fill('from the guest');
    await api('PUT', `/tasks/${task.id}`, { description: 'from the owner' }, owner.token);
    await save();
    await page.getByTestId('text-conflict-theirs').waitFor();
    ok('a text changed meanwhile is not replaced: both are shown', (await saved()) === 'from the owner'
      && (await page.getByTestId('text-conflict-mine').innerText()).includes('from the guest') && (await page.getByTestId('text-conflict-theirs').innerText()).includes('from the owner'));
    await page.getByRole('button', { name: 'Go on editing' }).click(); await dialog(page).waitFor({ state: 'detached' });
    ok('...one can go on writing', (await area.inputValue()) === 'from the guest');
    await area.fill('both together'); await save(); await pencil.waitFor();
    ok('...and then save what takes both in', (await saved()) === 'both together', await saved());

    await pencil.click(); await area.fill('mine again');
    await api('PUT', `/tasks/${task.id}`, { description: 'theirs again' }, owner.token);
    await save(); await page.getByRole('button', { name: 'Keep theirs' }).click(); await pencil.waitFor();
    ok('keeping theirs shows it', (await saved()) === 'theirs again' && (await seen(page.getByText('theirs again'))));

    await page.goto(`${BASE}/projects/${project.id}/edit`);
    ok('the form of a project is offered to its managers only', (await seen(page.getByText('Only its managers can change'))) && (await page.locator('#proj-name').count()) === 0);
    const userId = await idOf(await account('guest'));
    await api('DELETE', `/projects/${project.id}/users/${userId}`, undefined, owner.token);
    await make(owner.token, `/projects/${project.id}/users`, { userId, permission: 'admin' });
    await api('PUT', `/projects/${project.id}`, { description: 'old' }, owner.token);
    await page.goto(`${BASE}/projects/${project.id}/edit`);
    await page.locator('#proj-desc').fill('guest’s'); await page.locator('#proj-name').fill('Draft two');
    await api('PUT', `/projects/${project.id}`, { description: 'owner’s' }, owner.token);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await page.getByRole('button', { name: 'Keep theirs' }).click(); await page.waitForURL(/\/projects\/\d+$/);
    const now = await read(owner.token, `/projects/${project.id}`);
    ok('a project’s form asks too, and saves the rest of it', now.description === 'owner’s' && now.name === 'Draft two', JSON.stringify([now.name, now.description]));
  },

  async people() {
    const { owner, guest, project, task } = await shared('write', 'Crew');
    const guestId = await idOf(guest);
    await make(owner.token, `/tasks/${task.id}/reminders`, { reminderDate: '2031-01-01T09:00:00.000Z' });
    const { page } = await start('guest');
    await page.goto(`${BASE}/tasks/${task.id}`);
    const field = (label) => page.locator('dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');
    ok('another one’s reminder names them', await seen(field('Reminders').getByText(`for ${owner.username}`)));
    await field('Reminders').getByRole('button').first().click();
    ok('...and cannot be removed', (await seen(page.getByText('A reminder goes only to the person who set it.'))) && (await page.getByRole('button', { name: 'Remove reminder' }).count()) === 0);

    const boss = await start('main');
    await boss.page.goto(`${BASE}/tasks/${task.id}`);
    const assignee = boss.page.locator('dt', { hasText: 'Assignee' }).locator('xpath=following-sibling::dd[1]');
    await assignee.getByRole('button').click();
    await assignee.getByRole('combobox').selectOption(String(guestId));
    ok('the owner assigns to somebody the project is shared with', (await until(() => read(owner.token, `/tasks/${task.id}/assignees`), (l) => l[0]?.user?.id === guestId))[0]?.user?.id === guestId);
    await api('DELETE', `/projects/${project.id}/users/${guestId}`, undefined, owner.token);
    await boss.page.reload();
    ok('someone who lost access is marked', await seen(assignee.getByText('can no longer open this task')));
    await assignee.getByRole('button').click();
    await assignee.getByRole('combobox').selectOption({ label: owner.username });
    ok('...and the task can be taken over', (await until(() => read(owner.token, `/tasks/${task.id}/assignees`), (l) => l[0]?.user?.id !== guestId))[0]?.user?.username === owner.username);
  },

  async relationsAndHistory() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Shelf' });
    const one = await make(token, '/tasks', { title: 'First job', projectId: project.id }), two = await make(token, '/tasks', { title: 'Second job' });
    for (let i = 0; i < 32; i++) await make(token, '/tasks', { title: `Annual plan ${i}` });
    await make(token, '/tasks', { title: 'plan' });
    await make(token, `/tasks/${one.id}/relations`, { relatedTaskId: two.id, kind: 'blocks' });
    await page.goto(`${BASE}/tasks/${two.id}`);
    ok('a relation shows from the other end', await seen(page.getByText('blocked by', { exact: true })));
    ok('"subtask" is no longer a kind to choose', !(await page.getByLabel('Kind of relation').innerText()).includes('subtask'));
    await page.getByRole('combobox', { name: 'Choose a task' }).fill('plan');
    ok('the search offers the very title', await seen(page.getByRole('option', { name: /^plan \(#\d+\)$/ })));
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Remove relation: First job' }).click();
    ok('...and is removed there too', (await until(() => read(token, `/tasks/${one.id}/relations`), (l) => l.length === 0)).length === 0);

    await api('PUT', `/tasks/${two.id}`, { description: 'milk\neggs' }, token);
    await api('PUT', `/tasks/${two.id}`, { isChecklist: true }, token);
    await api('PUT', `/tasks/${two.id}`, { parentId: project.id }, token);
    await api('PUT', `/tasks/${two.id}`, { dueDate: '2031-01-01T09:00:00.000Z', dueHasTime: true }, token);
    await page.goto(`${BASE}/tasks/${two.id}?tab=activity`);
    const log = page.locator('[data-activity-action="task.updated"]');
    await log.first().waitFor();
    const words = (await log.allInnerTexts()).join('\n');
    ok('the history speaks in words', words.includes('Parent: — → Shelf') && words.includes('Checklist: no → yes') && !/HasTime|isChecklist|#\d/.test(words), words);
    await page.getByRole('listitem').filter({ hasText: 'milk' }).getByRole('button', { name: 'Restore', exact: true }).first().click();
    await page.getByText('The checklist is text again').waitFor();
    ok('restoring a version of a checklist gives a text', !(await read(token, `/tasks/${two.id}`)).isChecklist);
    await page.getByRole('tab', { name: 'Details' }).click();
    ok('...which the page shows', (await page.getByRole('button', { name: 'Text', exact: true }).getAttribute('aria-pressed')) === 'true');
    await page.getByRole('button', { name: 'Edit title' }).click();
    await page.getByRole('textbox', { name: 'Edit title' }).fill('Second job, renamed'); await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Second job, renamed' }).waitFor();
    ok('saving one field loses no rights', await seen(page.getByRole('button', { name: 'Duplicate' })) && (await page.getByTestId('task-body').isEnabled()));
  },

  async reader() {
    const { owner, project, task } = await shared('read', 'Glass');
    await make(owner.token, '/comments', { taskId: task.id, content: 'for all to read' });
    const { page, token } = await start('guest');
    await page.goto(`${BASE}/tasks/${task.id}`);
    await page.getByTestId('read-only-notice').waitFor();
    const enabled = await page.getByTestId('task-body').locator('button:enabled, input:enabled, select:enabled, textarea:enabled').count();
    const offered = (await page.locator('button:visible').allInnerTexts()).filter((s) => /Duplicate|Archive|Delete|template|Post/.test(s));
    ok('a reader is told so and offered nothing that would fail', (await seen(page.getByText('for all to read'))) && enabled === 0 && !offered.length, `${enabled} ${offered}`);
    await page.goto(`${BASE}/projects/${project.id}`);
    await page.getByRole('button', { name: 'Leave project' }).click(); await accept(page); await page.waitForURL(/\/projects$/);
    ok('they leave a project by themselves', (await api('GET', `/projects/${project.id}`, undefined, token)).status === 404);
  },

  async teams() {
    const owner = await account('main'), guest = await account('guest');
    const guestId = await idOf(guest);
    const boss = await start('main'), member = await start('guest');
    const team = await make(owner.token, '/teams', { name: `Rowers ${mark}` });
    const join = () => make(owner.token, '/team-members', { teamId: team.id, userId: guestId });
    await join();
    await member.page.goto(`${BASE}/dashboard`);
    await member.page.getByRole('button', { name: /^Notifications/ }).click();
    await member.page.getByText(`added you to the team "Rowers ${mark}"`).click();
    await member.page.waitForURL(new RegExp(`/teams/${team.id}$`));
    ok('being added to a team is announced, with a link to it', true);
    await member.page.getByRole('button', { name: 'Leave team' }).click(); await accept(member.page); await member.page.waitForURL(/\/teams$/);
    ok('a member leaves by themselves', (await read(owner.token, `/team-members?teamId=${team.id}`)).length === 1);

    await join();
    const { page } = boss;
    await page.goto(`${BASE}/teams/${team.id}`); await page.getByRole('heading', { name: `Rowers ${mark}` }).waitFor();
    ok('the last manager is told why they cannot', (await seen(page.getByText('You are its last manager'))) && (await page.getByRole('button', { name: 'Leave team' }).count()) === 0);
    await page.goto(`${BASE}/teams/${team.id}/edit`);
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    ok('removing a member asks, by name', (await dialog(page).innerText()).includes(guest.username));
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    ok('...and Cancel keeps them', (await read(owner.token, `/team-members?teamId=${team.id}`)).length === 2);
    const project = await make(owner.token, '/projects', { name: 'Boat' });
    await make(owner.token, `/projects/${project.id}/users`, { userId: guestId, permission: 'read' });
    await page.goto(`${BASE}/projects/${project.id}/settings/share`);
    await page.getByRole('button', { name: 'Remove', exact: true }).click(); await accept(page);
    ok('so does taking a project away', (await until(() => read(owner.token, `/projects/${project.id}/users`), (l) => l.length === 0)).length === 0);
  },

  async admin() {
    const exec = process.env.BACKEND_EXEC;
    if (!exec) return console.log('SKIP admin pages: BACKEND_EXEC is not set');
    const boss = await account('boss'), guest = await account('guest');
    execSync(`${exec} node dist/scripts/promote-admin.js ${boss.username}`, { stdio: 'pipe' });
    await make(guest.token, '/tasks', { title: 'Guest work' }); await make(boss.token, '/tasks', { title: 'Boss work' });
    const { page } = await start('boss');
    const log = page.locator('[data-activity-action]');
    await page.goto(`${BASE}/admin/activity`); await log.first().waitFor();
    await page.getByLabel('Username or user ID').fill(guest.username);
    await page.getByLabel('Action', { exact: true }).selectOption({ label: 'Task created' });
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    const rows = await until(() => log.allInnerTexts(), (l) => l.length > 0 && l.every((s) => s.includes(guest.username)));
    ok('the audit log is filtered by a name', rows.length > 0 && rows.every((s) => s.startsWith(`${guest.username} created task`)), rows.slice(0, 3).join(' | '));
    ok('actions are named in words', !/[a-z]+\.[a-z_]+/.test(await page.getByLabel('Action', { exact: true }).innerText()));
    await page.getByLabel('Project ID').fill('Boat');
    ok('a project that is not a number is refused, not ignored', await seen(page.getByText('The project ID must be a number.')));

    const owner = await account('main');
    const team = await make(owner.token, '/teams', { name: `Judges ${mark}` });
    await make(owner.token, '/team-members', { teamId: team.id, userId: await idOf(guest) });
    await page.goto(`${BASE}/teams/${team.id}/edit`);
    const role = page.locator('li, div').filter({ hasText: guest.username }).locator('select').last();
    await role.selectOption('manager');
    const asked = await dialog(page).innerText();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    ok('making somebody a manager asks, by name, and Cancel puts the role back', asked.includes(guest.username) && (await role.inputValue()) === 'member'
      && (await read(owner.token, `/team-members?teamId=${team.id}`)).find((m) => m.user.username === guest.username).role === 'member', asked);

    await page.goto(`${BASE}/admin/quotes`);
    const quote = `Row on ${mark}`;
    await page.getByRole('button', { name: 'New Quote' }).click();
    await page.locator('#q-text').fill(quote); await page.locator('#q-author').fill('Somebody');
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
    if (await page.locator('#step-up-password').waitFor({ timeout: 4000 }).then(() => true, () => false)) {
      await page.fill('#step-up-password', process.env.E2E_PASSWORD || 'browser state pass 1'); await page.getByTestId('step-up-confirm').click();
    }
    const edit = page.getByRole('button', { name: `Edit quote: ${quote}` });
    await edit.click(); await page.locator('#q-author').fill('');
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click(); await dialog(page).waitFor({ state: 'detached' });
    ok('an author can be cleared', (await read(boss.token, '/quotes')).find((q) => q.text === quote)?.author == null);
    await page.route(/\/quotes\/\d+$/, (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, body: '{}' }) : r.continue()));
    await edit.click(); await page.locator('#q-text').fill('refused');
    await dialog(page).getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('alert').first().waitFor();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    ok('a refused save keeps the list', await seen(edit));
  },
};

await run(tests, 'collab');
