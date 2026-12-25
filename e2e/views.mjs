/**
 * Everyday views: no task missing from a list or board, search, the numbers on the dashboard, column limits, subtasks
 * in a project's chart and calendar, and what somebody who can only read is offered. Run by e2e/run.sh after
 * state.mjs, against the same throwaway stack (`node views.mjs <name>...` runs some).
 */
import { BASE, ok, until, api, account, start, run } from './common.mjs';

const make = async (token, path, body) => {
  const res = await api('POST', path, body, token);
  if (res.status >= 300) throw new Error(`POST ${path}: ${JSON.stringify(res)}`);
  return res.body;
};
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const cards = (page) => page.locator('.board-card');
const box = (page) => page.getByRole('combobox', { name: 'Search tasks and projects' });

const tests = {
  async paging() {
    const { page, token } = await start();
    const ids = [];
    for (let i = 0; i < 45; i++) ids.push((await make(token, '/tasks', { title: `Sheet ${i}`, ...(i < 30 ? { dueDate: day(i % 9) } : {}) })).id);
    const links = () => page.locator('main a[href^="/tasks/"]').evaluateAll((l) => l.map((a) => Number(a.getAttribute('href').split('/').pop())).filter(Boolean));
    for (const view of ['list', 'table']) {
      await page.goto(`${BASE}/tasks?view=${view}&search=sheet`);
      const seen = [];
      for (let i = 1; i <= 3; i++) {
        await page.getByText(`Page ${i} of 3`, { exact: true }).waitFor();
        seen.push(...(await links()));
        if (i < 3) await page.getByRole('button', { name: 'Next', exact: true }).click();
      }
      ok(`${view}: the pages hold every task once`, seen.length === 45 && new Set(seen).size === 45, `${seen.length}, ${new Set(seen).size} different`);
    }
    await page.goto(`${BASE}/tasks?view=kanban&search=sheet`); await cards(page).first().waitFor();
    ok('the board shows all of them', (await cards(page).count()) === 45, String(await cards(page).count()));
    await page.getByRole('button', { name: 'Gantt', exact: true }).click();
    const bars = page.locator('[aria-label^="Sheet "]');
    await bars.first().waitFor();
    ok('the timeline shows all with a date', (await until(() => bars.count(), (n) => n === 30)) === 30, String(await bars.count()));

    // The last page loses all its tasks: the page before it is shown, not an empty one.
    await page.goto(`${BASE}/tasks?search=sheet`);
    for (const i of [2, 3]) { await page.getByRole('button', { name: 'Next', exact: true }).click(); await page.getByText(`Page ${i} of 3`).waitFor(); }
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    for (const id of (await links())) await api('DELETE', `/tasks/${id}`, undefined, token);
    await page.getByRole('button', { name: 'Title', exact: true }).click(); await page.getByText('Page 1 of 2').waitFor();
    await page.getByRole('button', { name: 'Edit filters' }).click(); await page.getByLabel('Hide done').check();
    await page.getByRole('button', { name: 'Apply filters' }).click(); await page.getByText('Page 1 of 2').waitFor();
    await page.getByRole('button', { name: 'Next', exact: true }).click(); await page.getByText('Page 2 of 2').waitFor();
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    await page.getByLabel('Set status…').selectOption('done');
    ok('emptying the last page shows the one before it', await page.getByText('Page 1 of 1').waitFor().then(() => true, () => false) && (await links()).length === 20);
  },

  async search() {
    const { page, token } = await start();
    const first = await make(token, '/tasks', { title: 'Receipt' });
    for (let i = 0; i < 12; i++) await make(token, '/tasks', { title: `Paper ${i}`, description: 'with the receipt' });
    await make(token, '/tasks', { title: 'Water the tall hedge' });
    await box(page).fill('receipt'); await page.locator('[role=option]').first().waitFor();
    ok('the task with that very title comes first', (await page.locator('[role=option]').first().getAttribute('href')) === `/tasks/${first.id}`);
    await box(page).fill('hedge water');
    ok('words are found in any order', !!(await until(() => page.locator('[role=option]').allInnerTexts(), (l) => l.length === 1 && l[0].includes('Water the tall hedge'))).length);
    await box(page).fill('h');
    ok('one letter asks for more', await page.getByText('Type at least 2 characters').waitFor().then(() => true, () => false));
    await box(page).fill('receipt'); await page.getByRole('option', { name: 'Show all tasks found' }).waitFor();
    await box(page).press('ArrowUp'); await box(page).press('Enter');
    await page.getByText('Search: receipt').waitFor(); await page.getByText('Page 1 of 1').waitFor();
    ok('"show all" lists every result, the closest first', (await page.locator('main a[href^="/tasks/"]').evaluateAll((l) => l.filter((a) => /\d$/.test(a.getAttribute('href'))).length)) === 13
      && (await page.getByRole('button', { name: 'Relevance' }).getAttribute('aria-pressed')) === 'true');
    await page.getByRole('button', { name: 'Clear', exact: true }).click(); await page.waitForURL((u) => !u.search.includes('search'));
    ok('...and can be cleared', await page.getByText('Search: receipt').waitFor({ state: 'detached' }).then(() => true, () => false));
  },

  async dashboard() {
    const { page, token } = await start('guest');
    for (let i = 0; i < 9; i++) await make(token, '/tasks', { title: `Late ${i}`, dueDate: day(-3 - i) });
    for (const n of [1, 3, 20]) await make(token, '/tasks', { title: `In ${n} days`, dueDate: day(n) });
    await page.goto(`${BASE}/dashboard`); await page.getByTestId('stat-overdue').waitFor();
    ok('the dashboard counts all overdue tasks and those of the next 7 days', (await page.getByTestId('stat-overdue').innerText()) === '9' && (await page.getByTestId('stat-upcoming').innerText()) === '2',
      `${await page.getByTestId('stat-overdue').innerText()} / ${await page.getByTestId('stat-upcoming').innerText()}`);
    await page.locator('a[href="/tasks?due=overdue"]').click(); await page.getByText('Due: overdue').waitFor();
    ok('...and leads to all the overdue ones', (await until(() => page.locator('main a', { hasText: /^Late \d$/ }).count(), (n) => n === 9)) === 9);
    await page.getByRole('button', { name: 'Calendar', exact: true }).click(); await page.locator('.calendar-day').first().waitFor();
    await page.locator('.calendar-task-chip', { hasText: 'Late' }).first().waitFor({ timeout: 4000 }).catch(() => {});
    ok('the calendar keeps to the due filter shown above it', (await page.locator('.calendar-task-chip', { hasText: /In \d+ days/ }).count()) === 0);
  },

  async columnLimit() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Limits' });
    for (const priority of [1, 1, 5]) await make(token, '/tasks', { title: `Job ${priority}`, status: 'open', priority, projectId: project.id });
    await page.goto(`${BASE}/projects/${project.id}?view=kanban`);
    let column = page.locator('.board-col').nth(2); // ideas, no status, then the first bucket
    await column.getByRole('button', { name: 'Edit' }).click();
    await column.getByLabel('Bucket name').fill('Next up'); await column.getByLabel('Task limit').fill('2');
    await column.getByRole('button', { name: 'Save' }).click();
    ok('a column keeps its new name and limit', await column.getByText('(3 / 2)').waitFor().then(() => true, () => false) && (await column.innerText()).includes('Next up'));
    column = page.getByRole('group', { name: 'Next up' }); // a filter hides the ideas
    await page.getByLabel('Priority', { exact: true }).selectOption('5');
    ok('a filter does not change what counts against it', await column.getByText('1 matches the filter').waitFor().then(() => true, () => false) && (await column.innerText()).includes('(3 / 2)'));
    await column.getByRole('button', { name: 'Edit' }).click(); await column.getByLabel('Task limit').fill('');
    await column.getByRole('button', { name: 'Save' }).click();
    ok('...and it can be taken away', await column.getByText('(3)', { exact: true }).waitFor().then(() => true, () => false));
  },

  async subtasksAndFarDates() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Orchard' });
    const top = await make(token, '/tasks', { title: 'Trees', projectId: project.id });
    await make(token, '/tasks', { title: 'Prune', parentTaskId: top.id, dueDate: day(0) });
    await make(token, '/tasks', { title: 'Typo', projectId: project.id, dueDate: '2199-01-01' });
    await make(token, '/tasks', { title: 'Mulch', projectId: project.id, dueDate: day(1) });
    await page.goto(`${BASE}/projects/${project.id}?view=calendar`);
    const chip = page.locator('.calendar-task-chip', { hasText: 'Prune' });
    ok('a project’s calendar shows a subtask and names its task', await chip.waitFor().then(() => true, () => false) && (await page.locator('.calendar-task-parent').first().innerText()).includes('Trees'));
    await page.getByRole('button', { name: 'Gantt', exact: true }).click();
    await page.locator('[aria-label^="Prune, "]').first().waitFor();
    ok('so does its timeline', await page.locator('[aria-label^="Prune, "]').first().isVisible());
    const outside = page.getByTestId('gantt-outside');
    ok('a date far away is named below the timeline, which stays usable', (await outside.innerText()).includes('Typo') && (await page.locator('main *').count()) < 1500, String(await page.locator('main *').count()));
    await page.goto(`${BASE}/tasks?view=table&search=prune`); await page.locator('tbody tr').first().waitFor();
    ok('the table names the project of a subtask', await page.locator('tbody tr', { hasText: 'Orchard' }).first().waitFor().then(() => true, () => false));
  },

  async readOnly() {
    const owner = await account('main');
    const guest = await start('guest');
    const { page } = guest;
    const project = await make(owner.token, '/projects', { name: 'Lookonly' });
    await make(owner.token, '/tasks', { title: 'Not yours', status: 'open', projectId: project.id });
    const me = (await api('GET', '/users/me', undefined, guest.token)).body;
    await make(owner.token, `/projects/${project.id}/users`, { userId: me.id, permission: 'read' });
    await page.goto(`${BASE}/projects/${project.id}`); await page.getByRole('link', { name: 'Not yours' }).waitFor();
    ok('a reader is not offered what would only fail', (await page.getByRole('button', { name: 'Add Task' }).count()) === 0
      && (await page.getByRole('link', { name: 'Settings', exact: true }).and(page.locator(`[href="/projects/${project.id}/edit"]`)).count()) === 0
      && (await page.getByLabel('Change status').first().isDisabled()));
    await page.getByRole('button', { name: 'Kanban', exact: true }).click(); await cards(page).first().waitFor();
    ok('...nor cards to drag', (await cards(page).first().getAttribute('draggable')) === 'false');
    await page.goto(`${BASE}/dashboard`);
    const area = page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
    await area.fill('Buy rope tomorrow +Lookonly');
    const preview = page.locator('li', { hasText: 'Buy rope' });
    ok('...nor that project for a quick task', await preview.waitFor().then(() => true, () => false) && (await preview.innerText()).includes('+Lookonly'));
    await area.fill('A thought +Lookonly'); await page.keyboard.press('Escape'); await page.getByRole('button', { name: 'Add as Idea' }).click();
    const ideas = await until(async () => (await api('GET', `/ideas?projectId=${project.id}`, undefined, guest.token)).body, (l) => l.length === 1);
    ok('an idea may still be filed there', ideas.length === 1);
  },
};

await run(tests, 'views');
