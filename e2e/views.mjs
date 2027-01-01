/**
 * Everyday views: no task missing from a list or board, search, the numbers on the dashboard, column limits, subtasks
 * in a project's chart and calendar, and what somebody who can only read is offered, and a finger on the chart and the mind map. Run by e2e/run.sh after
 * state.mjs, against the same throwaway stack (`node views.mjs <name>...` runs some).
 */
import { BASE, PHONE, TABLET, ok, until, sleep, api, account, start, finger, middle, run } from './common.mjs';

const make = async (token, path, body) => {
  const res = await api('POST', path, body, token);
  if (res.status >= 300) throw new Error(`POST ${path}: ${JSON.stringify(res)}`);
  return res.body;
};
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const cards = (page) => page.locator('.board-card');
const box = (page) => page.getByRole('combobox', { name: 'Search tasks, projects and documents' });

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

  async longWords() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Wide words' });
    const url = `https://example.test/${'path-and-more/'.repeat(8)}page_with_a_name`;
    for (const title of ['W'.repeat(255), url]) await make(token, '/tasks', { title, status: 'open', projectId: project.id });
    const bucket = (await api('GET', `/projects/${project.id}/buckets`, undefined, token)).body.find((b) => b.status === 'open');
    const renamed = await api('PUT', `/projects/${project.id}/buckets/${bucket.id}`, { title: 'M'.repeat(120) }, token);
    if (renamed.status >= 300) throw new Error(`rename: ${JSON.stringify(renamed)}`);
    for (const [name, path] of [['project', `/projects/${project.id}?view=kanban`], ['task', '/tasks?view=kanban']]) {
      await page.goto(`${BASE}${path}`); await cards(page).filter({ hasText: 'WWWW' }).waitFor(); await cards(page).filter({ hasText: 'example.test' }).waitFor();
      const seen = await page.locator('.board-col').evaluateAll((l) => l.map((c) => ({ width: Math.round(c.getBoundingClientRect().width), cut: [c, ...c.querySelectorAll('.board-col-header, .board-col-body, .board-card')].some((e) => e.scrollWidth > e.clientWidth + 1) })));
      ok(`${name} board: long words and addresses are broken, every column stays 280 px wide`, seen.length >= 3 && seen.every((c) => c.width === 280 && !c.cut), JSON.stringify(seen));
    }
    // The Czech buttons are longer: a usual column name is still not broken in the middle.
    const other = (await api('GET', `/projects/${project.id}/buckets`, undefined, token)).body.find((b) => b.status === 'in_progress');
    await api('PUT', `/projects/${project.id}/buckets/${other.id}`, { title: 'Rozpracováno' }, token);
    // Only this window is in Czech: other tests use the same account.
    await page.route('**/users/me', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...(await res.json()), language: 'cs' } }); });
    await page.evaluate(() => localStorage.setItem('lang', 'cs'));
    await page.goto(`${BASE}/projects/${project.id}?view=kanban`);
    const heading = page.getByRole('group', { name: 'Rozpracováno' }).locator('h3');
    await page.getByRole('group', { name: 'Rozpracováno' }).getByRole('button', { name: 'Upravit' }).waitFor();
    const lines = await heading.evaluate((h) => { const r = document.createRange(); r.selectNodeContents([...h.childNodes].find((n) => n.textContent.includes('Rozprac'))); return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size; });
    ok('a usual name of a column stays in one piece next to its Czech buttons', lines === 1, String(lines));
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

  async statusBox() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Daily things' });
    const plants = await make(token, '/tasks', { title: 'Water plants daily', projectId: project.id, dueDate: day(3), status: 'open', repeatMode: 'default', repeatAfter: 1 });
    for (const [where, path] of [['project', `/projects/${project.id}?view=list`], ['task list', `/tasks?search=${encodeURIComponent('Water plants daily')}`]]) {
      await page.goto(BASE + path);
      const box = page.locator('select[aria-label="Change status"]').first();
      const due = (await api('GET', `/tasks/${plants.id}`, undefined, token)).body.dueDate;
      await box.waitFor(); await box.selectOption('done');
      const now = await until(async () => (await api('GET', `/tasks/${plants.id}`, undefined, token)).body, (t) => t.dueDate !== due);
      const shown = await until(() => box.inputValue(), (v) => v === 'open', 5000);
      ok(`a repeating task that starts its next cycle is shown open again (${where})`, now.dueDate !== due && shown === 'open', `${now.dueDate}, shown ${shown}`);
    }
    await make(token, '/tasks', { title: 'Refused change', projectId: project.id, status: 'open' });
    await page.goto(`${BASE}/projects/${project.id}?view=list`); await page.getByText('Refused change').first().waitFor();
    const last = page.locator('select[aria-label="Change status"]').last(); await last.waitFor();
    await page.route('**/tasks/*', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, json: { message: 'x' } }) : r.continue()));
    const answered = page.waitForResponse((r) => r.request().method() === 'PUT');
    await last.selectOption('in_progress'); await answered;
    ok('a status the server refused does not stay on the screen', (await until(() => last.inputValue(), (v) => v === 'open', 5000)) === 'open');
  },

  async pickers() {
    const { page, token } = await start(), guest = await start('guest');
    const shared = await make(token, '/projects', { name: 'Zoo to read' });
    const me = (await api('GET', '/users/me', undefined, guest.token)).body;
    await make(token, `/projects/${shared.id}/users`, { userId: me.id, permission: 'read' });
    await make(guest.token, '/projects', { name: 'Garden of mine' });
    const offered = (p) => until(async () => (await p.locator('select').allInnerTexts()).join('\n'), (s) => /Garden of mine|Yard in use/.test(s));
    await guest.page.goto(`${BASE}/tasks/create`);
    const forTask = await offered(guest.page);
    ok('a new task is offered the projects one may write to, and no others', forTask.includes('Garden of mine') && !forTask.includes('Zoo to read'), forTask);
    await make(token, '/projects', { name: 'Yard in use' });
    const old = await make(token, '/projects', { name: 'Yard archived' });
    await make(token, '/projects', { name: 'Shed inside', parentId: old.id });
    await api('PATCH', `/projects/${old.id}/archive`, {}, token);
    await page.goto(`${BASE}/projects/${shared.id}/edit`);
    const parents = await offered(page);
    ok('neither an archived project nor one inside it is offered as a parent', parents.includes('Yard in use') && !/Yard archived|Shed inside/.test(parents), parents);
  },

  async addedToday() {
    const { page } = await start('guest');
    await page.goto(`${BASE}/dashboard`); await page.waitForLoadState('networkidle');
    const title = `Zebra ${Date.now() % 100000}`; // told apart from an earlier run against the same stack
    const main = page.locator('main'), times = async () => (await main.innerText()).split(title).length - 1;
    const area = page.locator('textarea[aria-label^="Tasks, ideas, notes"]');
    await area.fill(`${title} today`); await area.press('Control+Enter');
    await until(times, (n) => n >= 2, 6000);
    const shown = await times();
    await page.reload(); await page.waitForLoadState('networkidle');
    const after = await until(times, (n) => n >= shown);
    ok('the calendar of the dashboard shows at once what was just added', shown > 0 && shown === after, `${shown}, after a reload ${after}`);
  },

  async columnRefused() {
    const { page, token } = await start();
    const project = await make(token, '/projects', { name: 'Refusing board' });
    await page.goto(`${BASE}/projects/${project.id}?view=kanban`);
    const field = page.locator('form', { has: page.getByRole('button', { name: 'Add bucket' }) }).locator('input').first();
    await field.waitFor();
    await page.route('**/buckets', (r) => (r.request().method() === 'POST' ? r.fulfill({ status: 500, json: { message: 'x' } }) : r.continue()));
    const answered = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/buckets'));
    await field.fill('Waiting for parts'); await field.press('Enter'); await answered;
    ok('the title of a column stays when saving it fails', (await until(() => field.inputValue(), Boolean, 5000)) === 'Waiting for parts');
  },
};

for (const [device, screen] of Object.entries({ phone: PHONE, tablet: TABLET })) {
  tests[`fingerChart_${device}`] = async () => {
    const { page, token } = await start('main', screen);
    const project = await make(token, '/projects', { name: `Swiped ${device}` });
    const dated = (title, from, to) => make(token, '/tasks', { title, projectId: project.id, startDate: day(from), dueDate: day(to) });
    const ash = await dated('Ash', 0, 4), elm = await dated('Elm', 2, 6);
    for (let i = 0; i < 24; i++) await dated(`Row ${i}`, 3, 6);
    const dates = async () => { const t = (await api('GET', `/tasks/${ash.id}`, undefined, token)).body; return `${t.startDate.slice(0, 10)} ${t.dueDate.slice(0, 10)}`; };
    const bar = (title) => page.locator(`button[data-status][title^="${title} ·"]`);
    const scrolled = () => page.evaluate(() => [...document.querySelectorAll('*')].reduce((n, e) => n + e.scrollTop, 0));
    const touch = await finger(page);
    const saves = []; page.on('request', (r) => r.url().endsWith('/tasks/schedule') && saves.push(r.url()));
    const was = await dates();
    await page.goto(`${BASE}/projects/${project.id}?view=gantt`);
    for (const zoom of ['Week', 'Month', 'Day']) {
      await page.getByRole('button', { name: zoom, exact: true }).click();
      await bar('Ash').evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(500);
      const [x, y] = await middle(bar('Ash')), top = await scrolled();
      await touch.drag([x, y], [x + 12, y - 200]); await sleep(600);
      ok(`${device}: a swipe over a bar scrolls and moves no task (${zoom})`, saves.length === 0 && (await dates()) === was && (await scrolled()) > top, `${was} -> ${await dates()}, scrolled ${top} -> ${await scrolled()}`);
    }
    const inSight = async () => { await bar('Ash').evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(500); return middle(bar('Ash')); };
    const dot = (title) => page.locator(`button[tabindex="-1"][aria-label*="${title}"]`).first();
    const waits = async () => (await api('GET', `/tasks/${ash.id}/relations`, undefined, token)).body;
    await inSight();
    let at = await middle(dot('Ash')), before = await scrolled();
    await touch.drag(at, [at[0], at[1] - 130]); await sleep(800);
    ok(`${device}: a swipe that starts on a dot scrolls and links nothing`, (await waits()).length === 0 && (await scrolled()) > before, `${JSON.stringify(await waits())}, scrolled ${before} -> ${await scrolled()}`);
    await inSight();
    at = await middle(dot('Ash')); before = await scrolled();
    await touch.drag(at, [at[0] + 20, (await middle(bar('Row 1')))[1]], { hold: 600 });
    const linked = await until(waits, (l) => l.length > 0);
    ok(`${device}: a dot held for a moment links, and the page stays`, linked.length === 1 && linked[0].kind === 'blocks' && (await scrolled()) === before, `${JSON.stringify(linked).slice(0, 200)}, scrolled ${before} -> ${await scrolled()}`);
    await api('DELETE', `/tasks/${ash.id}/relations/${linked[0]?.id}`, undefined, token);
    await page.reload(); await bar('Ash').waitFor(); await page.getByRole('button', { name: 'Day', exact: true }).click(); await sleep(500);
    let [x, y] = await inSight(), top = await scrolled();
    await touch.drag([x, y], [x + 64, y + 30], { hold: 600 });
    ok(`${device}: a bar held for a moment moves, and the page stays`, (await until(dates, (d) => d !== was)) === `${day(2)} ${day(6)}` && (await scrolled()) === top, `${await dates()}, scrolled ${top} -> ${await scrolled()}`);
    const toast = page.locator('div', { has: page.getByRole('button', { name: 'Undo' }) }).last();
    await toast.getByRole('button', { name: 'Dismiss' }).click(); await toast.waitFor({ state: 'detached' }); // it may lie over a bar
    [x, y] = await inSight();
    await touch.tap([x, y], 700); await sleep(500);
    ok(`${device}: holding a bar and letting go changes nothing`, saves.length === 1 && page.url().includes('view=gantt'), `${saves.length} saves, ${page.url()}`);
    await inSight(); await touch.tap(await middle(bar('Elm')));
    ok(`${device}: the first tap after that opens the task`, await page.waitForURL(`**/tasks/${elm.id}`, { timeout: 5000 }).then(() => true, () => false), page.url());
  };

  tests[`fingerMap_${device}`] = async () => {
    const { page, token } = await start('main', screen);
    const project = await make(token, '/projects', { name: `Touched ${device}` });
    const tasks = [];
    for (const title of ['Birch', 'Fir', 'Larch', 'Oak', 'Pine', 'Beech', 'Maple', 'Lime']) tasks.push(await make(token, '/tasks', { title, projectId: project.id }));
    const [, fir, larch, oak, pine] = tasks; // away from the edges, where dragging also moves the map
    const node = (task) => page.locator(`.svelte-flow__node[data-id="${task.id}"]`);
    const parent = async (task) => (await api('GET', `/tasks/${task.id}`, undefined, token)).body.parentId;
    const links = async (...of) => JSON.stringify(await Promise.all(of.map(async (task) => (await api('GET', `/tasks/${task.id}/relations`, undefined, token)).body)));
    const none = JSON.stringify([[], []]);
    const touch = await finger(page);
    const open = async (path) => { await page.goto(`${BASE}${path}`); await node(project).waitFor(); await page.locator('.svelte-flow').first().scrollIntoViewIfNeeded(); await sleep(900); };
    await open(`/projects/${project.id}?view=mindmap`);
    const [x, y] = await middle(node(oak));
    await touch.drag([x, y], [x, y + 60]); await sleep(400); // moving it once must not count as choosing it
    await touch.drag(await middle(node(oak)), await middle(node(pine)), { steps: 20 });
    ok(`${device}: a finger moves a task on the mind map`, (await until(() => parent(oak), (p) => p === pine.id)) === pine.id, `parent ${await parent(oak)}, links ${await links(oak, pine)}`);
    ok(`${device}: ...and links nothing`, (await links(oak, pine)) === none, await links(oak, pine));
    await open(`/projects/${project.id}?view=mindmap`);
    await touch.tap(await middle(node(fir)));
    ok(`${device}: a tap chooses a task`, await page.locator(`.svelte-flow__node.selected[data-id="${fir.id}"]`).waitFor({ timeout: 5000 }).then(() => true, () => false));
    await sleep(400); // two quick taps would open it
    await touch.drag(await middle(node(fir).locator('.svelte-flow__handle-bottom')), await middle(node(larch)), { steps: 20 });
    const linked = await until(() => links(fir, larch), (l) => l !== none);
    ok(`${device}: ...and its dot then makes another one wait`, linked !== none && (await parent(fir)) === project.id, linked);
    ok(`${device}: ...in the right direction`, (await api('GET', `/tasks/${fir.id}/relations`, undefined, token)).body[0]?.kind === 'blocks', linked);
  };
}

tests.mapOfEverythingByTouch = async () => {
  const { page, token } = await start('guest', TABLET);
  const project = await make(token, '/projects', { name: `Hedge ${Date.now()}` });
  const [yew, box, holly] = [await make(token, '/tasks', { title: 'Yew', projectId: project.id }), await make(token, '/tasks', { title: 'Box', projectId: project.id }), await make(token, '/tasks', { title: 'Holly', projectId: project.id })];
  const node = (task) => page.locator(`.svelte-flow__node[data-id="${task.id}"]`);
  const read = async (path) => (await api('GET', path, undefined, token)).body;
  await page.goto(`${BASE}/mindmap`);
  await page.getByRole('button', { name: `Show the tasks of ${project.name}` }).click();
  await node(yew).waitFor(); await sleep(900);
  await (await finger(page)).drag(await middle(node(yew)), await middle(node(box)), { steps: 20 });
  ok('on the map of everything a finger moves a task too', (await until(async () => (await read(`/tasks/${yew.id}`)).parentId, (p) => p === box.id)) === box.id && (await read(`/tasks/${yew.id}/relations`)).length === 0);
  // A mouse on the same tablet needs no click first.
  await page.getByRole('button', { name: 'Undo' }).waitFor(); await sleep(900); // drawn anew
  const [x, y] = await middle(node(holly).locator('.svelte-flow__handle-bottom')), [toX, toY] = await middle(node(box));
  await page.mouse.move(x, y - 12); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(toX, toY, { steps: 12 }); await page.mouse.up();
  const links = await until(() => read(`/tasks/${holly.id}/relations`), (l) => l.length > 0);
  ok('...and a mouse links from the dot at once', links.length === 1 && links[0].kind === 'blocks', JSON.stringify(links));
};

tests.mapClick = async () => {
  const { page, token } = await start();
  const project = await make(token, '/projects', { name: `Overlap ${Date.now()}` });
  const tall = await make(token, '/tasks', { title: 'A very long title that needs several lines on the map because it goes on and on and on, and then goes on some more until it is really tall', projectId: project.id });
  const short = await make(token, '/tasks', { title: 'Short', projectId: project.id });
  const node = (task) => page.locator(`.svelte-flow__node[data-id="${task.id}"]`);
  const parent = async (task) => (await api('GET', `/tasks/${task.id}`, undefined, token)).body.parentId;
  await page.goto(`${BASE}/projects/${project.id}?view=mindmap`); await node(short).waitFor(); await sleep(1200);
  await page.locator('.svelte-flow').first().scrollIntoViewIfNeeded(); await node(short).scrollIntoViewIfNeeded(); await sleep(500);
  const T = await node(tall).boundingBox(), H = await node(short).boundingBox(), [x, y] = await middle(node(tall));
  // The lower edge of the tall one over the middle of the short one, its own middle above it: only put there, not dropped on it.
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + H.x + 24 - T.x, y + H.y + H.height / 2 + 4 - (T.y + T.height), { steps: 15 }); await page.mouse.up(); await sleep(1000);
  const now = await node(tall).boundingBox(), low = await node(short).boundingBox();
  ok('a task put partly over another one lies there', now.y + now.height > low.y + low.height / 2 && (await parent(tall)) === project.id, JSON.stringify([now, low]));
  await page.mouse.click(low.x + 8, low.y + low.height - 8); await sleep(1500);
  ok('...and a click on the one below moves nothing', (await parent(short)) === project.id && (await parent(tall)) === project.id);
};

await run(tests, 'views');
