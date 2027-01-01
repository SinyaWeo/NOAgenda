#!/usr/bin/env python3
"""
Upgrading a database that already holds data: the migrations run up to an older point, rows as the version of that time
could leave them are put in, then the rest runs. Covers what an empty database never shows: board columns get the status
their tasks or their name say, notification channels that take everything take the newer kinds too, and nothing keeps a
name that cannot be seen.

!! Needs an EMPTY database of its own and the built app (dist/); no API. DB_* as for the app, SQL_CMD for the same database.
Usage:  DB_DATABASE=noagenda_upgrade ... SQL_CMD="mysql ... noagenda_upgrade -N" python3 scripts/upgrade-smoke.py
"""
import os, pathlib, subprocess, sys

APP = pathlib.Path(__file__).resolve().parent.parent
SQL = os.environ['SQL_CMD']
results = []

def check(name, got, want):
    good = got == want
    results.append(good); print(('PASS ' if good else 'FAIL ') + name + ('' if good else f'  (got {got}, want {want})'), flush=True)

def sql(q):
    r = subprocess.run(SQL, shell=True, input='SET NAMES utf8mb4;\n' + q, text=True, capture_output=True)
    assert r.returncode == 0, (q[:200], r.stderr)
    return r.stdout.rstrip('\n')

def rows(q): return [tuple(line.split('\t')) for line in sql(q).split('\n') if line]

MIGRATE = """
const { DataSource } = require('typeorm');
const { options } = require('./dist/data-source').default;
const files = require('fs').readdirSync('dist/migrations').filter((f) => f.endsWith('.js') && Number(f.split('-')[0]) < Number(process.argv[1]));
const source = new DataSource({ ...options, migrations: files.map((f) => require('path').resolve('dist/migrations', f)) });
source.initialize().then(() => source.runMigrations({ transaction: 'each' })).then((done) => { console.log(done.length); return source.destroy(); })
  .catch((e) => { console.error(e); process.exit(1); });
"""

def migrate(before):
    """Runs the migrations that are older than this number."""
    r = subprocess.run(['node', '-e', MIGRATE, str(before)], cwd=APP, text=True, capture_output=True)
    if r.returncode: sys.exit(f'The migrations before {before} failed:\n{r.stdout}{r.stderr}')
    return int(r.stdout.split()[-1])

if sql('SHOW TABLES'): sys.exit('The database is not empty: give this script one of its own.')

# ------------------------------------------------------------------ boards from before columns had a status
check('the older migrations run', migrate(1796100000000) > 0, True)
sql("""INSERT INTO users (id, username, email, password, language) VALUES
  (1, 'anna', 'anna@example.test', 'x', 'en'), (2, 'bara', 'bara@example.test', 'x', 'cs'), (3, 'cyril', 'cyril@example.test', 'x', 'en'), (4, 'dana', 'dana@example.test', 'x', 'en');
INSERT INTO nodes (id, type, name, ownerId, createdBy) VALUES (10, 'project', 'Usual names', 1, 1), (11, 'project', 'Obvyklé názvy', 2, 2), (12, 'project', 'Own names', 1, 1);
INSERT INTO project_views (id, title, viewType, projectId) VALUES (1, 'Board', 'kanban', 10), (2, 'Board', 'kanban', 11), (3, 'Board', 'kanban', 12);
INSERT INTO kanban_buckets (id, projectId, viewId, title, position) VALUES
  (1, 10, 1, 'To do', 0), (2, 10, 1, 'doing ', 1), (3, 10, 1, 'Done', 2),
  (4, 11, 2, 'K řešení', 0), (5, 11, 2, 'Rozpracováno', 1), (6, 11, 2, 'Hotovo', 2),
  (7, 12, 3, 'Someday', 0), (8, 12, 3, 'Shipped', 1), (9, 12, 3, 'Done', 2);
INSERT INTO nodes (id, type, title, status, parentId, bucketId, createdBy) VALUES
  (20, 'task', 'Sent', 'done', 12, 8, 1), (21, 'task', 'Not really done', 'in_progress', 12, 9, 1);""")

# ------------------------------------------------------------------ names nobody can see, in use and in the trash
sql("""INSERT INTO nodes (id, type, title, status, createdBy, updatedAt, deletedAt) VALUES
  (30, 'task', '   ', 'open', 1, '2026-11-20 08:00:00', NULL), (31, 'task', CONVERT(X'E2808BC2A0E280AE' USING utf8mb4), 'open', 2, '2026-11-20 08:00:00', NULL),
  (32, 'task', '', 'open', 1, '2026-11-20 08:00:00', NOW()), (33, 'task', ' . ', 'open', 1, '2026-11-20 08:00:00', NULL),
  (34, 'task', '🙂', 'open', 1, '2026-11-20 08:00:00', NULL), (35, 'task', 'ž', 'open', 1, '2026-11-20 08:00:00', NULL),
  (36, 'task', 's p d', 'open', 1, '2026-11-20 08:00:00', NULL);
INSERT INTO nodes (id, type, name, ownerId, createdBy, updatedAt) VALUES (37, 'project', ' ', 2, 1, '2026-11-20 08:00:00');""")

# ------------------------------------------------------------------ channels from when there were six kinds of notification
migrate(1798600000000)
FIRST = 'task_assigned,task_comment,task_reminder,project_added,project_transferred,project_transferred_away'
LATER = 'token_paused,approval_requested,webhook_disabled,team_added,deletion_stopped'
sql(f"""INSERT INTO user_plugin_settings (userId, pluginKey, types) VALUES
  (1, 'telegram', '{FIRST}'), (2, 'telegram', 'task_assigned,project_added,project_transferred_away'),
  (3, 'telegram', '{FIRST},token_paused'), (4, 'telegram', '{FIRST},token_paused,approval_requested'), (4, 'webhook', '');""")

# ------------------------------------------------------------------ a public link from before there were documents
migrate(1800400000000)
sql("INSERT INTO share_links (nodeId, createdBy, tokenHash, tokenPrefix) VALUES (10, 1, REPEAT('a', 64), 'nos_aaaa')")

r = subprocess.run(['npx', 'typeorm', 'migration:run', '-d', 'dist/data-source.js'], cwd=APP, text=True, capture_output=True)
check('all the others run on that data', r.returncode, 0)
if r.returncode: sys.exit(r.stdout[-3000:] + r.stderr[-3000:])

def columns(project): return rows(f'SELECT TRIM(title), status FROM kanban_buckets WHERE projectId = {project} ORDER BY position')
check('empty columns get the status their name stands for', columns(10), [('To do', 'open'), ('doing', 'in_progress'), ('Done', 'done')])
check('... in Czech too', columns(11), [('K řešení', 'open'), ('Rozpracováno', 'in_progress'), ('Hotovo', 'done')])
check('the tasks in a column count more than its name', columns(12), [('Someday', 'open'), ('Shipped', 'done'), ('Done', 'in_progress')])
check('... and stay in it', rows('SELECT id, bucketId FROM nodes WHERE id IN (20, 21) ORDER BY id'), [('20', '8'), ('21', '9')])

check('tasks nobody can see get a name in the language of their owner, in the trash too',
      rows('SELECT id, title FROM nodes WHERE id BETWEEN 30 AND 32 ORDER BY id'), [('30', 'Untitled'), ('31', 'Bez názvu'), ('32', 'Untitled')])
check('... projects as well', sql('SELECT name FROM nodes WHERE id = 37'), 'Bez názvu')
check('... every other name stays', rows('SELECT id, title FROM nodes WHERE id BETWEEN 33 AND 36 ORDER BY id'), [('33', ' . '), ('34', '🙂'), ('35', 'ž'), ('36', 's p d')])
check('... and nothing looks changed today', sql("SELECT COUNT(*) FROM nodes WHERE id BETWEEN 30 AND 37 AND updatedAt = '2026-11-20 08:00:00'"), '8')

check('an older public link does not show documents', sql('SELECT includesDocuments FROM share_links'), '0')

def kinds(user, plugin='telegram'): return sorted(filter(None, sql(f"SELECT types FROM user_plugin_settings WHERE userId = {user} AND pluginKey = '{plugin}'").split(',')))
check('a channel with all the kinds of its time takes the newer ones', kinds(1), sorted(f'{FIRST},{LATER}'.split(',')))
check('... one with some of them keeps the choice', kinds(2), ['project_added', 'project_transferred_away', 'task_assigned'])
check('... also one where a newer kind was left out', kinds(3), sorted(f'{FIRST},token_paused'.split(',')))
check('... and one that had the newest gets each kind once', kinds(4), sorted(f'{FIRST},{LATER}'.split(',')))
check('... an empty one stays empty', kinds(4, 'webhook'), [])

print(f'{sum(results)}/{len(results)} passed')
sys.exit(0 if all(results) else 1)
