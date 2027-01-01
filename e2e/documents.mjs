/**
 * Markdown documents of tasks, projects and ideas: writing with the toolbar and the preview, order by mouse and by
 * keyboard, a text two people change, leaving with unsaved text, import and download, versions, the trash, search, public
 * links, hostile texts and reading offline. Run by e2e/run.sh after dialogs.mjs, against the same throwaway stack
 * (`node documents.mjs <name>...` runs some).
 */
import fs from 'node:fs';
import { BASE, ok, sleep, until, api, account, browser, start, run } from './common.mjs';

const make = async (token, path, body, method = 'POST') => {
  const res = await api(method, path, body, token);
  if (res.status >= 300) throw new Error(`${method} ${path}: ${JSON.stringify(res)}`);
  return res.body;
};
const read = async (token, path) => (await api('GET', path, undefined, token)).body;
const seen = (locator, timeout = 8000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const gone = (locator) => locator.first().waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false);
const accept = async (page) => { await page.getByTestId('confirm-accept').click(); await gone(page.getByTestId('confirm-accept')); };
const mark = Math.random().toString(16).slice(2, 7);
const newTask = async (token, title) => (await make(token, '/tasks', { title: `${title} ${mark}` })).id;
const write = (token, item, title, content = '') => make(token, `/${item}/documents`, { title, content });
const text = (page) => page.getByLabel('Text (Markdown)');
const save = (page) => page.getByRole('button', { name: 'Save', exact: true });
const names = (page) => page.locator('[data-testid=documents-list] li a').allInnerTexts();
const shown = (page) => page.getByTestId('markdown');
const focused = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);

const tests = {
  async writing() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Writes');
    await page.goto(`${BASE}/tasks/${task}`);
    await page.getByRole('tab', { name: 'Documents' }).click();
    ok('a task without documents says so', await seen(page.getByText('No documents yet.')));
    await page.getByLabel('Title of a new document').fill('Plan');
    await page.keyboard.press('Enter');
    await text(page).waitFor();
    ok('a new document opens for writing', /\/documents\/\d+\?edit=1$/.test(page.url()), page.url());
    await text(page).fill('first line');
    await text(page).press('Home');
    await page.getByRole('button', { name: 'Heading' }).click();
    await page.keyboard.press('End'); await page.keyboard.type('\n\nsome ');
    await page.getByRole('button', { name: 'Bold' }).click();
    await page.keyboard.type('strong');
    ok('the toolbar writes Markdown and gives the focus back', (await text(page).inputValue()) === '## first line\n\nsome **strong**', await text(page).inputValue());
    await page.getByRole('button', { name: 'Preview' }).click();
    ok('the preview shows it', (await page.getByTestId('document-preview').locator('h2').innerText()) === 'first line' && (await page.getByTestId('document-preview').locator('strong').innerText()) === 'strong');
    await page.getByRole('button', { name: 'Write', exact: true }).click();
    ok('...and the text is still there', (await text(page).inputValue()).endsWith('**strong**'));
    await text(page).press('Control+Enter');
    ok('it is saved and shown', (await seen(shown(page).locator('strong'))) && (await gone(text(page))));
    await page.waitForURL(/\/documents\/\d+$/); await page.reload();
    ok('...also after a reload, for reading', (await seen(shown(page).locator('h2'))) && (await text(page).count()) === 0);
    const [doc] = await read(token, `/nodes/${task}/documents`);
    ok('the server has it', doc.version === 2 && doc.title === 'Plan');

    // Versions
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByLabel('Title', { exact: true }).fill('Plan B'); await text(page).fill('other text');
    await save(page).click(); await page.getByRole('heading', { name: 'Plan B' }).waitFor();
    await page.getByRole('button', { name: 'Version history' }).click();
    await page.getByRole('button', { name: 'Restore' }).first().click();
    ok('an earlier version comes back', (await seen(shown(page).locator('strong'))) && (await seen(page.getByRole('heading', { name: 'Plan', exact: true }))));
    await page.getByRole('link', { name: /Writes/ }).click();
    ok('the way back is the list, which says how many there are', (await seen(page.getByRole('tab', { name: 'Documents (1)', selected: true }))) && (await until(() => names(page), (n) => n.length === 1)).join() === 'Plan');
    await ctx.close();
  },

  async unsaved() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Leaves'), doc = await write(token, `nodes/${task}`, 'Draft', 'old');
    await page.goto(`${BASE}/tasks/${task}/documents/${doc.id}`);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await text(page).fill('a long thought');
    await page.getByRole('link', { name: /Leaves/ }).click();
    ok('leaving with unsaved text asks', await seen(page.getByText('is not saved yet')));
    await page.getByRole('button', { name: 'Cancel' }).last().click(); await gone(page.getByTestId('confirm-accept'));
    ok('...and staying keeps it', (await text(page).inputValue()) === 'a long thought');
    await text(page).press('Escape');
    ok('Escape asks too', await seen(page.getByText('Throw away what you have written?')));
    await page.keyboard.press('Escape'); await gone(page.getByTestId('confirm-accept'));
    ok('...and Escape again keeps the text', (await text(page).inputValue()) === 'a long thought');

    await ctx.setOffline(true); await save(page).click();
    ok('without a connection nothing is lost', (await seen(page.getByRole('alert').filter({ hasText: /offline|connection/i }))) && (await text(page).inputValue()) === 'a long thought');
    await ctx.setOffline(false); await sleep(500); await save(page).click();
    ok('...and it can be saved later', await seen(shown(page).getByText('a long thought'), 15000));

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await text(page).fill('x'.repeat(100001));
    ok('a text that is too long says so and cannot be saved', (await seen(page.getByText('The text is too long'))) && (await save(page).isDisabled()));
    await text(page).fill('thrown away'); await page.getByRole('link', { name: /Leaves/ }).click(); await accept(page);
    ok('leaving anyway leaves', (await seen(page.getByTestId('documents-list'))) && (await read(token, `/nodes/${task}/documents/${doc.id}`)).content === 'a long thought');
    await ctx.close();
  },

  async order() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Sorts'), item = `nodes/${task}`;
    for (const n of ['One', 'Two', 'Three']) await write(token, item, n);
    await page.goto(`${BASE}/tasks/${task}?tab=documents`);
    const is = async (want) => (await until(() => names(page), (n) => n.join() === want, 6000)).join() === want && (await until(async () => (await read(token, `/${item}/documents`)).map((d) => d.title).join(), (n) => n === want, 6000)) === want;
    await page.getByTestId('documents-list').waitFor();
    const row = (name) => page.locator('[data-testid=documents-list] li', { hasText: name });
    await row('One').dragTo(row('Three'));
    ok('a row dragged down lands below the one it is dropped on', await is('Two,Three,One'), (await names(page)).join());
    await row('One').dragTo(row('Two'));
    ok('...dragged up, above it', await is('One,Two,Three'), (await names(page)).join());
    await page.getByRole('button', { name: 'More actions: Three' }).focus();
    await page.keyboard.press('Enter'); await sleep(150); await page.keyboard.press('Enter');
    ok('the keyboard moves one too', await is('One,Three,Two'), (await names(page)).join());
    ok('...the focus stays with it', (await until(() => focused(page), (f) => f === 'More actions: Three', 4000)) === 'More actions: Three', await focused(page));
    ok('...and it is said where it is', await seen(page.getByText('Three: place 2 of 3')));
    await ctx.close();
  },

  async together() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Shares'), doc = await write(token, `nodes/${task}`, 'Spec', 'start'), one = `/nodes/${task}/documents/${doc.id}`;
    const edit = async (mine, theirs) => {
      await page.goto(`${BASE}/tasks/${task}/documents/${doc.id}`);
      await page.getByRole('button', { name: 'Edit', exact: true }).click(); await text(page).fill(mine);
      await make(token, one, { content: theirs, versionWas: (await read(token, one)).version }, 'PUT');
      await save(page).click();
      await page.getByTestId('text-conflict-theirs').waitFor();
    };
    await edit('mine 1', 'theirs 1');
    ok('a text changed meanwhile is shown', (await page.getByTestId('text-conflict-theirs').innerText()) === 'theirs 1');
    await page.getByRole('button', { name: 'Go on editing' }).click(); await save(page).click();
    ok('go on editing: the next save goes over what was seen', (await seen(shown(page).getByText('mine 1'))) && (await read(token, one)).content === 'mine 1');
    await edit('mine 2', 'theirs 2'); await page.getByRole('button', { name: 'Save mine' }).click();
    ok('save mine', (await seen(shown(page).getByText('mine 2'))) && (await read(token, one)).content === 'mine 2');
    await edit('mine 3', 'theirs 3'); await page.getByRole('button', { name: 'Keep theirs' }).click();
    ok('keep theirs', (await seen(shown(page).getByText('theirs 3'))) && (await read(token, one)).content === 'theirs 3');
    await ctx.close();
  },

  async files() {
    const { ctx, page, token } = await start('main');
    const project = (await make(token, '/projects', { name: `Files ${mark}` })).id;
    await page.goto(`${BASE}/projects/${project}`);
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await page.getByLabel('Import .md files').setInputFiles([
      { name: 'Příručka.md', mimeType: 'text/markdown', buffer: Buffer.from('# Ahoj\n\nžluťoučký') },
      { name: 'picture.md', mimeType: 'text/markdown', buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00]) },
    ]);
    ok('a file becomes a document named after it', (await until(() => names(page), (n) => n.length)).join() === 'Příručka');
    ok('...and one that is no text says so', await seen(page.getByText('picture.md: this is not a text file')));
    await page.getByRole('button', { name: 'More actions: Příručka' }).click();
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Download (.md)' }).click()]);
    ok('it downloads as it came', file.suggestedFilename() === 'Příručka.md' && fs.readFileSync(await file.path(), 'utf8') === '# Ahoj\n\nžluťoučký');

    await page.getByRole('button', { name: 'More actions: Příručka' }).click();
    await page.getByRole('menuitem', { name: 'Move to trash' }).click(); await accept(page);
    await page.getByRole('button', { name: 'Deleted documents' }).click();
    await page.getByTestId('documents-trash').getByRole('button', { name: 'Restore' }).click();
    ok('the panel brings a deleted one back', (await until(() => names(page), (n) => n.length)).join() === 'Příručka');
    const [doc] = await read(token, `/nodes/${project}/documents`);
    await page.goto(`${BASE}/projects/${project}/documents/${doc.id}`);
    await page.getByRole('button', { name: 'Move to trash' }).click(); await accept(page); await page.waitForURL(/view=documents/);
    await page.goto(`${BASE}/trash`);
    const entry = page.locator('li[data-trash-type=document]', { hasText: 'Příručka' });
    ok('the trash says what it belongs to', (await seen(entry)) && (await entry.innerText()).includes(`Files ${mark}`));
    await entry.getByRole('button', { name: 'Restore' }).click(); await gone(entry);
    ok('...and gives it back', (await read(token, `/nodes/${project}/documents`)).length === 1);

    await page.getByRole('combobox', { name: 'Search tasks, projects and documents' }).fill('žluťoučký ahoj');
    await page.getByRole('option', { name: /Příručka/ }).click();
    ok('the search finds its text and opens it', (await seen(shown(page).getByText('žluťoučký'))) && page.url().endsWith(`/projects/${project}/documents/${doc.id}`));
    await ctx.close();
  },

  async ideas() {
    const { ctx, page, token } = await start('main');
    const idea = (await make(token, '/ideas', { text: `Pond ${mark}` })).id;
    await write(token, `ideas/${idea}`, 'Sketch', 'koi');
    await page.goto(`${BASE}/ideas`);
    const card = page.locator(`#idea-${idea}`);
    await card.getByRole('button', { name: 'Documents', exact: true }).click();
    await card.getByRole('link', { name: 'Sketch' }).click();
    ok("an idea's document opens", await seen(shown(page).getByText('koi')));
    await page.getByRole('link', { name: new RegExp(`Pond ${mark}`) }).click();
    ok('...and leads back to the idea, with its documents', await seen(page.locator(`#idea-${idea}`).getByRole('link', { name: 'Sketch' })));

    const guest = await account('guest'), team = (await make(token, '/teams', { name: `Docs ${mark}` })).id;
    const me = await read(guest.token, '/users/me');
    await make(token, '/team-members', { teamId: team, userId: me.id });
    await make(token, `/ideas/${idea}/teams`, { teamIds: [team] }, 'PUT');
    const other = await start('guest');
    const [doc] = await read(guest.token, `/ideas/${idea}/documents`);
    await other.page.goto(`${BASE}/ideas/${idea}/documents/${doc.id}`);
    ok('whoever it is shared with reads it, and is told so', (await seen(shown(other.page))) && (await seen(other.page.getByTestId('read-only-notice'))) && (await other.page.getByRole('button', { name: 'Edit', exact: true }).count()) === 0);
    await other.ctx.close(); await ctx.close();
  },

  async publicLink() {
    const { ctx, page, token } = await start('main');
    const project = (await make(token, '/projects', { name: `Public ${mark}` })).id, task = (await make(token, '/tasks', { title: 'Inside', projectId: project })).id;
    await write(token, `nodes/${task}`, 'Manual', 'read **this**');
    await page.goto(`${BASE}/tasks/${task}`);
    const link = async (documents) => {
      await page.getByTestId('task-public-link').click();
      await page.getByTestId('share-create').waitFor();
      if (documents) await page.getByLabel('Include documents').check();
      await page.getByTestId('share-create').click();
      const said = await page.locator('#confirm-question').innerText();
      await accept(page);
      const url = (await page.getByTestId('share-url').innerText()).trim();
      await page.getByRole('button', { name: 'Close' }).last().click();
      await page.getByTestId('confirm-accept').click().catch(() => {}); // not copied
      await gone(page.getByTestId('share-create'));
      return { said, token: url.split('#')[1] };
    };
    const without = await link(false), withThem = await link(true);
    ok('the question says that the documents become public', /documents will be public/.test(withThem.said) && !/documents will be public/.test(without.said), withThem.said);
    const visitor = await browser.newContext({ ignoreHTTPSErrors: true, locale: 'en-US' }), v = await visitor.newPage();
    await v.goto(`${BASE}/shared#${withThem.token}`);
    await v.getByText('Manual').click();
    ok('a visitor opens a document', await seen(v.getByTestId('markdown').locator('strong')));
    await v.goto('about:blank'); await v.goto(`${BASE}/shared#${without.token}`); await v.getByTestId('shared-root').waitFor();
    ok('...but not through a link without them', (await v.getByText('Manual').count()) === 0);
    await visitor.close(); await ctx.close();
  },

  async hostile() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Hostile');
    const doc = await write(token, `nodes/${task}`, '<b>x</b>', ['<img src=x onerror="window.hit=1">', '<script>window.hit=1</script>', '[click](javascript:window.hit=1) ![pic](https://evil.example/p.png)', '[web](https://ok.example/a)'].join('\n\n'));
    const asked = []; page.on('request', (r) => asked.push(r.url()));
    await page.goto(`${BASE}/tasks/${task}/documents/${doc.id}`); await shown(page).waitFor(); await sleep(500);
    const links = await shown(page).locator('a').evaluateAll((all) => all.map((a) => `${a.getAttribute('href')} ${a.rel}`));
    ok('no script runs and nothing loads from elsewhere', !(await page.evaluate(() => window.hit)) && !asked.some((u) => u.includes('evil.example')) && (await shown(page).locator('img, script').count()) === 0);
    ok('only links to the web are links', links.join() === 'https://evil.example/p.png noopener noreferrer,https://ok.example/a noopener noreferrer', links.join());
    await ctx.close();
  },

  async offline() {
    const { ctx, page, token } = await start('main');
    const task = await newTask(token, 'Offline'), doc = await write(token, `nodes/${task}`, 'Kept', 'readable anywhere');
    await page.goto(`${BASE}/tasks/${task}?tab=documents`); await page.getByTestId('documents-list').waitFor();
    await page.getByRole('link', { name: 'Kept' }).click(); await shown(page).waitFor();
    await page.getByRole('link', { name: /Offline/ }).click(); await page.getByTestId('documents-list').waitFor(); await sleep(500);
    await ctx.setOffline(true);
    await page.getByRole('link', { name: 'Kept' }).click();
    ok('a document opened before can be read offline', await seen(shown(page).getByText('readable anywhere'), 15000));
    await ctx.close();
    void doc;
  },
};

await run(tests, 'documents');
