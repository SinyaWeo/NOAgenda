#!/usr/bin/env python3
"""
What lists show and what they cost, against a real database. A random tree of nested, shared, archived and trashed
projects, tasks and ideas is compared with the access rules worked out here, item by item; then the work the database
does for a request is counted (rows read, queries), so that a list never again reads everybody's nodes.

!! Run ONLY against a disposable database. SQL_CMD and BASE_URL as in authz-smoke.py; start the API with TRUST_PROXY=1
   and ACCOUNT_PURGE_INTERVAL_SECONDS=3.
Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD=... python3 scripts/performance-smoke.py [seed]
"""
import json, os, random, re, subprocess, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ['SQL_CMD']
PW = 'password123'
SEED = int(sys.argv[1]) if len(sys.argv) > 1 else random.randrange(1 << 30)
rnd = random.Random(SEED)
results = []

def http(method, path, body=None, token=None):
    req = urllib.request.Request(B + path, None if body is None else json.dumps(body).encode(), {'Content-Type': 'application/json'}, method=method)
    req.add_header('X-Forwarded-For', '10.%d.%d.%d' % (random.randrange(256), random.randrange(256), random.randrange(1, 255)))
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=60) as r: status, text = r.status, r.read().decode()
    except urllib.error.HTTPError as e: status, text = e.code, e.read().decode()
    try: return status, json.loads(text) if text else None
    except ValueError: return status, text

def ok(method, path, body=None, token=None):
    s, r = http(method, path, body, token); assert s < 300, (method, path, s, r)
    return r

def sql(q): return subprocess.run(SQL, shell=True, input=q, text=True, capture_output=True, check=True).stdout.strip()

def check(name, got, want=True):
    results.append(got == want)
    print(('PASS ' if got == want else 'FAIL ') + name + ('' if got == want else f'  [got {str(got)[:300]}, want {str(want)[:300]}]'), flush=True)

def user(prefix):
    n = f'{prefix}{random.randrange(1 << 32):08x}'
    u = ok('POST', '/users', {'username': n, 'email': n + '@example.com', 'password': PW})
    return u['id'], ok('POST', '/auth/login', {'username': n, 'password': PW})['access_token']

# ---- a random instance, kept here too

print(f'seed {SEED}')
users = [user('perf') for _ in range(6)]
uids = [u for u, _ in users]
base = int(sql('SELECT COALESCE(MAX(id), 0) + 1000 FROM nodes'))
nodes = {}
for i in range(700):
    kind = rnd.choices(['project', 'task', 'idea'], [3, 6, 1])[0]
    above = [n for n in nodes.values() if n['type'] == 'project' or (n['type'] == 'task' and kind == 'task')]
    nodes[base + i] = {
        'id': base + i, 'type': kind, 'parent': rnd.choice(above)['id'] if above and rnd.random() < .75 else None,
        'owner': rnd.choice(uids) if kind == 'project' else None, 'by': rnd.choice(uids),
        'archived': kind != 'idea' and rnd.random() < .06, 'trashed': False,
    }
def below(root):
    out, new = {root}, [root]
    while new: new = [n['id'] for n in nodes.values() if n['parent'] in new]; out |= set(new)
    return out
for root in rnd.sample(sorted(nodes), 25):
    for i in below(root):
        if nodes[i]['type'] != 'idea': nodes[i]['trashed'] = True
projects = [n for n in nodes if nodes[n]['type'] == 'project']; tasks = [n for n in nodes if nodes[n]['type'] == 'task']
grants = {(p, rnd.choice(uids)) for p in rnd.sample(projects, 40)}
teams = [ok('POST', '/teams', {'name': f'perf {SEED} {k}'}, users[k][1])['id'] for k in (0, 1)]
members = {(teams[0], uids[0]), (teams[1], uids[1]), (teams[0], uids[3]), (teams[1], uids[4])}
team_grants = {(p, rnd.choice(teams)) for p in rnd.sample(projects, 15)}
assigned = {(t, rnd.choice(uids)) for t in rnd.sample(tasks, 90)}
q = lambda v: 'NULL' if v is None else str(v)
sql('SET foreign_key_checks = 0; INSERT INTO nodes (id, type, title, name, status, parentId, ownerId, createdBy, isArchived, deletedAt, position) VALUES '
    + ','.join(f"({n['id']}, '{n['type']}', 'n{n['id']}', 'n{n['id']}', 'open', {q(n['parent'])}, {q(n['owner'])}, {n['by']}, {int(n['archived'])}, {'NOW()' if n['trashed'] else 'NULL'}, 0)" for n in nodes.values()) + ';'
    + "INSERT INTO project_users (projectId, userId, permission) VALUES " + ','.join(f"({p}, {u}, 'read')" for p, u in grants) + ';'
    + "INSERT INTO project_teams (projectId, teamId, permission) VALUES " + ','.join(f"({p}, {t}, 'write')" for p, t in team_grants) + ';'
    + "INSERT INTO team_members (teamId, userId, role) VALUES " + ','.join(f"({t}, {u}, 'member')" for t, u in members if u in (uids[3], uids[4])) + ';'
    + 'INSERT INTO task_assignees (nodeId, userId) VALUES ' + ','.join(f'({t}, {u})' for t, u in assigned))

# ---- the rules, worked out node by node from the bottom up

def chain(i):
    while i is not None: yield nodes[i]; i = nodes[i]['parent']
def live(i): return not any(n['trashed'] for n in chain(i))
def visible(i, u):
    if nodes[i]['type'] == 'idea' or not live(i): return False
    for n in chain(i):
        if n['type'] == 'project' and (n['owner'] == u or (n['id'], u) in grants or any((n['id'], t) in team_grants for t, m in members if m == u)): return True
    top = list(chain(i))[-1]
    return top['type'] == 'task' and (top['by'] == u or (top['id'], u) in assigned)
def archived(i): return any(n['archived'] for n in chain(i))
def ids(path, token): return sorted(n['id'] for n in ok('GET', path, None, token) if n['id'] in nodes)

shown = set()
def lists():
    for k, (u, T) in enumerate(users):
        seen = {i for i in nodes if visible(i, u)}; shown.update(seen)
        for kind, path in (('task', '/tasks?sort=title'), ('project', '/nodes?type=project')):
            mine = [i for i in sorted(seen) if nodes[i]['type'] == kind]
            check(f'user {k}: the {kind} list shows what is visible and not archived', ids(path, T), [i for i in mine if not archived(i)])
            check(f'user {k}: with the archived ones', ids(path + '&includeArchived=true', T), mine)
            check(f'user {k}: only those archived themselves', ids(path + '&archived=only', T), [i for i in mine if nodes[i]['archived']])
        check(f'user {k}: the project list and its counts agree', sorted(int(i) for i in ok('GET', '/projects/stats', None, T) if int(i) in nodes),
              sorted({nodes[i]['parent'] for i in tasks if live(i) and not nodes[i]['archived'] and nodes[i]['parent'] in seen and nodes[nodes[i]['parent']]['type'] == 'project' and not archived(nodes[i]['parent'])}))
        check(f'user {k}: projects to choose for a token', sorted(p['id'] for p in ok('GET', '/tokens/projects', None, T) if p['id'] in nodes), [i for i in projects if i in seen])
        parent = rnd.choice([i for i in seen if nodes[i]['type'] == 'project'])
        check(f'user {k}: tasks of one project', ids(f'/tasks?projectId={parent}', T), [i for i in tasks if i in seen and nodes[i]['parent'] == parent and not nodes[i]['archived']])
        # Its tasks and their subtasks: up from each task to the first project, with nothing archived on the way.
        def inside(i):
            for n in chain(i):
                if n['type'] == 'project': return n['id'] == parent
                if n['archived']: return False
            return False
        check(f'user {k}: ...with their subtasks', ids(f'/tasks?projectId={parent}&includeSubtasks=true&sort=title', T), [i for i in tasks if i in seen and inside(i)])
        check(f'user {k}: the count agrees with the list', [ok('GET', f'/tasks/count{q}', None, T)['total'] == len(ok('GET', f'/tasks{q}', None, T)) for q in ('', '?includeArchived=true', f'?projectId={parent}&includeSubtasks=true')], [True] * 3)
        sample = rnd.sample(sorted(nodes), 60)
        with ThreadPoolExecutor(8) as ex: got = list(ex.map(lambda i: http('GET', f'/nodes/{i}', None, T)[0] == 200, sample))
        check(f'user {k}: opening one item agrees with the lists', [i for i, g in zip(sample, got) if g], [i for i in sample if i in seen])
    check('every kind of case was there', (any(archived(i) and not nodes[i]['archived'] for i in shown), any(nodes[i]['trashed'] for i in nodes)), (True, True))

def limited_token():
    for k, (u, T) in enumerate(users[:3]):
        ok('POST', '/user/step-up', {'password': PW}, T)
        own = [i for i in projects if visible(i, u) and not archived(i)]
        some = rnd.sample(own, min(2, len(own)))
        for personal in (False, True):
            tok = ok('POST', '/tokens', {'name': 'limited', 'limited': True, 'projects': [{'projectId': p, 'scope': 'read'} for p in some], **({'personal': {'scope': 'read'}} if personal else {})}, T)['rawToken']
            reach = lambda i: any(n['id'] in some for n in chain(i)) or (personal and all(n['type'] == 'task' for n in chain(i)))
            check(f"user {k}: a limited token lists its projects{' and personal tasks' if personal else ''} only", ids('/tasks?sort=title', tok), [i for i in tasks if visible(i, u) and not archived(i) and reach(i)])

def bulk_rights():
    """A bulk change is refused for the first task that a change of it alone would be refused for."""
    u, T = users[0]
    for _ in range(12):
        some = rnd.sample(tasks, 1) + rnd.sample([i for i in tasks if visible(i, u)], 3)
        alone = next((s for s in (http('PUT', f'/tasks/{i}', {'priority': 2}, T)[0] for i in some) if s >= 300), 201)
        check(f'bulk change of {some}', http('POST', '/tasks/bulk', {'ids': some, 'data': {'priority': 3}}, T)[0], alone)

# ---- the work behind a request

def counters():
    rows = dict(l.split('\t') for l in sql("SHOW GLOBAL STATUS WHERE Variable_name LIKE 'Handler_read%' OR Variable_name = 'Questions'").splitlines())
    return int(rows['Questions']), sum(int(v) for k, v in rows.items() if k.startswith('Handler_read'))
def cost(f):
    """(queries, rows read) of a request; the least of three, because jobs run in the background too."""
    out = []
    for _ in range(3):
        a = counters(); f(); time.sleep(.3); b = counters(); out.append((b[0] - a[0], b[1] - a[1]))
    return min(q for q, _ in out), min(r for _, r in out)
def least(name, got, most): check(f'{name} (at most {most})', 'ok' if got <= most else got, 'ok')

def work():
    u, T = user('small'); o, _ = user('crowd')
    p = ok('POST', '/projects', {'name': 'Mine'}, T)['id']
    # 60,000 nodes of somebody else, a sixth of them in archived projects; 300 of my own, three levels deep.
    sql(f"""SET foreign_key_checks = 0;
      INSERT INTO nodes (type, name, status, ownerId, createdBy, isArchived) SELECT 'project', CONCAT('crowd', seq), 'open', {o}, {o}, seq % 6 = 0 FROM seq_1_to_600;
      SET @p = (SELECT MIN(id) FROM nodes WHERE name = 'crowd1' AND ownerId = {o});
      INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', 'crowd', 'open', @p + seq % 600, {o} FROM seq_1_to_60000;
      INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', CONCAT('mine', seq), 'open', {p}, {u} FROM seq_1_to_100;
      INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', 'sub', 'open', id, {u} FROM nodes WHERE parentId = {p};
      INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', 'subsub', 'open', id, {u} FROM nodes WHERE title = 'sub' AND createdBy = {u};
      INSERT INTO activities (nodeId, projectId, actorId, ownerId, nodeType, action) SELECT id, parentId, {o}, {o}, 'task', 'task.created' FROM nodes WHERE title = 'crowd' AND createdBy = {o};
      INSERT INTO node_revisions (nodeId, actorId, title) SELECT id, {o}, title FROM nodes WHERE title = 'crowd' AND createdBy = {o};
      INSERT INTO documents (nodeId, title, content, `order`, createdBy, updatedBy) SELECT id, 'crowd mine', 'mine', 1, {o}, {o} FROM nodes WHERE title = 'crowd' AND createdBy = {o};
      INSERT INTO documents (nodeId, title, content, `order`, createdBy, updatedBy) SELECT {p}, 'mine', 'mine', seq, {u}, {u} FROM seq_1_to_50;
      ANALYZE TABLE documents, nodes, activities, node_revisions""")
    get = lambda path: (lambda: ok('GET', path, None, T))
    for path in ('/projects', '/projects/stats', '/tasks?limit=50', '/tasks?search=mine&limit=50', '/search?q=mine', f'/nodes/{p}/documents', '/documents/trash', '/tasks/count', f'/tasks?projectId={p}', f'/tasks?projectId={p}&includeSubtasks=true&limit=50', '/tokens/projects', '/nodes?type=project', '/ideas'):
        # A search is three lists (tasks, projects, documents), each walking over what the user can see.
        least(f'rows read for {path}', cost(get(path))[1], 25_000 if path.startswith('/search') else 15_000)
    feed = ok('POST', '/calendar-feeds', {'name': 'f'}, T)
    least('rows read for a calendar feed', cost(lambda: http('GET', f"/calendar/{feed['rawToken']}.ics"))[1], 15_000)
    least('queries for a tree of 300', cost(get(f'/nodes/{p}/tree'))[0], 25)
    check('the tree has all of them', len(re.findall('"title":', json.dumps(ok('GET', f'/nodes/{p}/tree', None, T)))), 300 + 1)
    check('a project comes without its tasks', 'children' in ok('GET', f'/projects/{p}', None, T), False)
    mine = [t['id'] for t in ok('GET', f'/tasks?projectId={p}', None, T)]
    turn = iter(range(1, 9))
    def bulk():
        ok('POST', '/tasks/bulk', {'ids': mine, 'data': {'priority': next(turn) % 5}}, T)
        time.sleep(1)  # the activity log is written after the answer
    least('queries for a bulk change of 100 tasks', cost(bulk)[0], 100 * 12 + 60)  # a few of them only when somebody has webhooks for everything

    # Webhooks of people who cannot see the task cost nothing, however many there are.
    new = lambda: (ok('POST', '/tasks', {'title': 'new', 'projectId': p}, T), time.sleep(.7))
    without = cost(new)
    sql(f"""INSERT INTO users (username, email, password) SELECT CONCAT('hooked{o}_', seq), CONCAT('hooked{o}_', seq, '@example.com'), 'x' FROM seq_1_to_1000;
      INSERT INTO webhook (url, event, active, userId) SELECT 'https://hooks.example.com/x', '*', 1, id FROM users WHERE username LIKE 'hooked{o}\\_%'""")
    many = cost(new)
    least('more queries for a new task because of 1,000 webhooks of strangers', many[0] - without[0], 12)
    least('more rows read for it', many[1] - without[1], 300)
    sql(f"DELETE FROM users WHERE username LIKE 'hooked{o}\\_%'")

    gone, G = user('gone'); gp = ok('POST', '/projects', {'name': 'Goes'}, G)['id']
    sql(f"INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', 'goes', 'open', {gp}, {gone} FROM seq_1_to_600; UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = NOW() - INTERVAL 1 DAY WHERE id = {gone}")
    a = counters()
    for _ in range(60):
        if sql(f'SELECT COUNT(*) FROM users WHERE id = {gone}') == '0': break
        time.sleep(.5)
    check('the account is gone with its tasks', sql(f'SELECT COUNT(*) FROM users WHERE id = {gone}; SELECT COUNT(*) FROM nodes WHERE parentId = {gp}').split(), ['0', '0'])
    # Reading the log or the history of others once would be 60,000 rows.
    least('rows read to delete an account with 600 tasks', counters()[1] - a[1], 50_000)

for test in (lists, limited_token, bulk_rights, work): test()
print(f'{sum(results)} passed, {results.count(False)} failed')
sys.exit(0 if all(results) else 1)
