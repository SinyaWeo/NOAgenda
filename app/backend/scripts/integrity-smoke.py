#!/usr/bin/env python3
"""
Data integrity against a real database: changes made at the same moment (moves, bulk changes, deleting and restoring,
last manager / column / administrator), what goes with a deleted account or project and what does not, the original
text in the history, and lists longer than one page.

!! Run ONLY against a disposable database. SQL_CMD and BASE_URL as in authz-smoke.py; start the API with TRUST_PROXY=1
   (every request comes from another address, so that rate limits stay out of the way) and ACCOUNT_PURGE_INTERVAL_SECONDS=3.
Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD=... python3 scripts/integrity-smoke.py [name of a test ...]
"""
import base64, hashlib, hmac, json, os, random, struct, subprocess, sys, threading, time, traceback, urllib.error, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ['SQL_CMD']
PW = 'password123'
ROUNDS = 15  # tries for each race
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
    print(('PASS ' if got == want else 'FAIL ') + name + ('' if got == want else f'  [got {got!r}, want {want!r}]'), flush=True)

def user(prefix, admin=False):
    n = f'{prefix}{random.randrange(1 << 32):08x}'
    u = ok('POST', '/users', {'username': n, 'email': n + '@example.com', 'password': PW})
    if admin: sql(f"UPDATE users SET role = 'admin' WHERE id = {u['id']}")
    return u['id'], ok('POST', '/auth/login', {'username': n, 'password': PW})['access_token']

def together(*fns):
    gate = threading.Barrier(len(fns))
    def run(f): gate.wait(); return f()
    with ThreadPoolExecutor(len(fns)) as ex: return list(ex.map(run, fns))

def task(token, title, **more): return ok('POST', '/tasks', {'title': title, **more}, token)['id']
def project(token, name): return ok('POST', '/projects', {'name': name}, token)['id']
def status(token, path): return http('GET', path, None, token)[0]
def trash(token): return [x['id'] for x in ok('GET', '/trash', None, token)]
def history(token, node): return ok('GET', f'/node-revisions?nodeId={node}', None, token)['items']
def shared_subproject(A, b, Bt):
    """B's own project with a task in it, moved by B into a project of A."""
    p = project(A, 'Parent'); ok('POST', f'/projects/{p}/users', {'userId': b, 'permission': 'write'}, A)
    s = project(Bt, 'Mine'); t = task(Bt, 'My work', parentId=s); sub = task(Bt, 'Subtask', parentTaskId=t)
    ok('PATCH', f'/nodes/{s}/move', {'parentId': p}, Bt)
    return p, s, t, sub

def account_deletion():
    a, A = user('gone'); b, Bt = user('stays')
    p, s, t, sub = shared_subproject(A, b, Bt); own = task(A, 'goes too', parentId=p); alone = task(A, 'personal')
    sql(f'UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = NOW() - INTERVAL 1 DAY WHERE id = {a}')
    for _ in range(40):
        if sql(f'SELECT COUNT(*) FROM users WHERE id = {a}') == '0': break
        time.sleep(.5)
    check('account deletion: the account is gone', sql(f'SELECT COUNT(*) FROM users WHERE id = {a}'), '0')
    check('account deletion: its project and tasks are gone', sql(f'SELECT COUNT(*) FROM nodes WHERE id IN ({p},{own},{alone})'), '0')
    x = ok('GET', f'/projects/{s}', None, Bt)
    check('account deletion: a project of someone else inside it is at their top level', (x['ownerId'], x['parentId']), (b, None))
    check('account deletion: with everything in it', [status(Bt, f'/tasks/{i}') for i in (t, sub)], [200, 200])

def purge_scope():
    a, A = user('own'); b, Bt = user('col')
    p, s, t, sub = shared_subproject(A, b, Bt)
    early = task(Bt, 'Started by B', parentId=p); ok('PUT', f'/tasks/{early}', {'description': 'written by the owner'}, A)
    ok('DELETE', f'/tasks/{early}', None, A); ok('DELETE', f'/projects/{p}', None, A)
    # As older versions left it: B's project went to the trash with the one around it.
    sql(f"UPDATE nodes SET parentId = {p} WHERE id = {s}; SELECT deletedAt INTO @at FROM nodes WHERE id = {p}; UPDATE nodes SET deletedAt = @at, deletedBy = {a} WHERE id IN ({s},{t},{sub})")
    ok('DELETE', f'/trash/{p}', None, A)
    check('purge: a task deleted earlier goes with its project', sql(f'SELECT COUNT(*) FROM nodes WHERE id IN ({p},{early})'), '0')
    check('purge: and cannot be restored by who created it', http('POST', f'/trash/{early}/restore', None, Bt)[0], 404)
    check("purge: someone else's project inside is in their trash", s in trash(Bt))
    ok('POST', f'/trash/{s}/restore', None, Bt)
    check('purge: and comes back with everything in it', [status(Bt, f'/{k}') for k in (f'projects/{s}', f'tasks/{t}', f'tasks/{sub}')], [200] * 3)

def trash_scope():
    a, A = user('own'); b, Bt = user('col')
    p, s, t, sub = shared_subproject(A, b, Bt)
    folder = ok('POST', '/projects', {'name': 'Deeper', 'parentId': p}, A)['id']; mine = task(A, 'mine', parentId=folder)
    deep = project(Bt, 'Deep'); dt = task(Bt, 'deep work', parentId=deep); ok('PATCH', f'/nodes/{deep}/move', {'parentId': folder}, Bt)
    old = project(Bt, 'Old'); ot = task(Bt, 'old work', parentId=old); ok('PATCH', f'/nodes/{old}/move', {'parentId': p}, Bt); ok('DELETE', f'/projects/{old}', None, Bt)
    ok('DELETE', f'/projects/{p}', None, A)
    at = lambda i: (lambda x: (x['ownerId'], x['parentId']))(ok('GET', f'/projects/{i}', None, Bt))
    check("trash: other people's projects inside, at any depth, move to their owner's top level", [at(s), at(deep)], [(b, None)] * 2)
    check('trash: with everything in them', [status(Bt, f'/tasks/{i}') for i in (t, sub, dt)], [200] * 3)
    check("trash: the owner's own subprojects and tasks go", [status(A, f'/{k}') for k in (f'projects/{p}', f'projects/{folder}', f'tasks/{mine}')], [404] * 3)
    check('trash: only what went is counted', sql(f"SELECT JSON_VALUE(changes, '$.descendants.from') FROM activities WHERE nodeId = {p} AND action = 'project.deleted'"), '2')
    seen = [e for e in ok('GET', f'/activity?nodeId={s}', None, Bt)['items'] if 'parentId' in (e['changes'] or {}) and e['actor']['id'] == a]
    check('trash: the history of the project that moved says who and what', [e['changes']['parentId'] for e in seen], [{'from': p, 'to': None}])
    check('trash: one deleted earlier can be restored by its owner', (http('POST', f'/trash/{old}/restore', None, Bt)[0] < 300, at(old), status(Bt, f'/tasks/{ot}')), (True, (b, None), 200))
    ok('POST', f'/trash/{p}/restore', None, A)
    check('trash: a restore brings back what went', [status(A, f'/{k}') for k in (f'projects/{p}', f'projects/{folder}', f'tasks/{mine}')], [200] * 3)
    check('trash: and leaves the others where they are', [at(s), at(deep)], [(b, None)] * 2)

def moves():
    _, A = user('mov'); both = lost = 0
    for i in range(ROUNDS):
        x, y = task(A, f'x{i}'), task(A, f'y{i}')
        r = together(*[lambda a=a, b=b: http('PATCH', f'/nodes/{a}/move', {'parentId': b}, A)[0] for a, b in ((x, y), (y, x))])
        both += r == [200, 200]; lost += status(A, f'/tasks/{x}') != 200 or status(A, f'/tasks/{y}') != 200
        if max(r) >= 500: lost += 1
    check('two opposite moves at once: one of them is refused, nothing is lost', (both, lost), (0, 0))

def first_edit():
    a, A = user('tpl'); p = project(A, 'Source'); task(A, 'T', description='as it came', parentId=p)
    tpl = ok('POST', '/templates', {'nodeId': p, 'name': 'tpl'}, A)['id']; root = ok('POST', f'/templates/{tpl}/use', {}, A)['id']
    t = ok('GET', f'/tasks?projectId={root}', None, A)[0]['id']
    sql(f"UPDATE nodes SET createdAt = '2025-03-04 05:06:07' WHERE id = {t}")
    ok('PUT', f'/tasks/{t}', {'description': 'changed'}, A); time.sleep(.5)
    h = history(A, t)
    check('first edit of a task from a template: the original text is kept, once', [x['description'] for x in h], ['changed', 'as it came'])
    check('and carries the day the task was made', h[-1]['createdAt'][:10], '2025-03-04')

def edits_at_once():
    _, A = user('his'); lost = bad = 0
    for i in range(ROUNDS):
        t = task(A, 'T')
        r = together(*[lambda k=k: http('PUT', f'/tasks/{t}', {'description': f'text {k}'}, A)[0] for k in range(3)])
        time.sleep(.2); lost += not {f'text {k}' for k in range(3)} <= {x['description'] for x in history(A, t)}; bad += r != [200] * 3
    check('three descriptions saved at once: every one is in the history', (lost, bad), (0, 0))

def busy_changes():
    _, A = user('bulk'); seen = Counter()
    ids = [task(A, f't{i}', **({'dueDate': '2027-01-01', 'repeatAfter': 86400} if i % 2 else {})) for i in range(12)]
    for i in range(ROUNDS):
        days = [{'id': x, 'startDate': None, 'dueDate': f'2027-02-{i + 1:02d}'} for x in ids]
        for s, _r in together(lambda: http('POST', '/tasks/bulk', {'ids': ids, 'data': {'priority': i % 5}}, A),
                              lambda: http('POST', '/tasks/bulk', {'ids': ids[::-1], 'data': {'status': 'done'}}, A),
                              lambda: http('PUT', f'/tasks/{ids[1]}', {'status': 'done'}, A),
                              lambda: http('POST', '/tasks/schedule', {'changes': days}, A)): seen[s] += 1
        http('POST', '/tasks/bulk', {'ids': ids, 'data': {'status': 'open'}}, A)
    check(f'changes to the same tasks at once: no internal error {dict(seen)}', [s for s in seen if s >= 500], [])
    check('and nearly all of them go through', seen[409] <= 3)

def last_column():
    _, A = user('col'); bad = 0
    for _ in range(ROUNDS):
        p = project(A, 'K'); ok('POST', f'/projects/{p}/buckets', {'title': 'second', 'status': 'done'}, A)
        done = lambda: [b['id'] for b in ok('GET', f'/projects/{p}/buckets', None, A) if b['status'] == 'done']
        together(*[lambda b=b: http('DELETE', f'/projects/{p}/buckets/{b}', None, A) for b in done()]); bad += len(done()) != 1
    check('deleting both columns of a status at once leaves one', bad, 0)

def last_manager():
    _, A = user('adm', True); b, Bt = user('man'); ok('POST', '/user/step-up', {'password': PW}, A); bad = Counter()
    managers = lambda t: sql(f"SELECT COUNT(*) FROM team_members WHERE teamId = {t} AND role = 'manager'")
    for i in range(ROUNDS):
        for way in ('demote', 'leave'):
            t = ok('POST', '/teams', {'name': f'T{random.random()}'}, A)['id']; m = ok('POST', '/team-members', {'userId': b, 'teamId': t}, A)['id']
            ok('PATCH', f'/admin/teams/{t}/members/{m}/role', {'role': 'manager'}, A)
            mem = [x['id'] for x in ok('GET', f'/team-members?teamId={t}', None, A)]
            if way == 'demote': r = together(*[lambda x=x: http('PATCH', f'/admin/teams/{t}/members/{x}/role', {'role': 'member'}, A)[0] for x in mem])
            else: r = together(*[lambda x=x: http('DELETE', f'/team-members/{x}', None, A)[0] for x in mem])
            bad[way] += managers(t) != '1' or max(r) >= 500
    check('both managers demoted at once: one stays', bad['demote'], 0)
    check('both managers removed at once: one stays', bad['leave'], 0)

def last_admin():
    """Alone: for a moment these two are the only administrators."""
    a, A = user('ada', True); b, Bt = user('adb', True)
    others = sql(f"SELECT id FROM users WHERE role = 'admin' AND id NOT IN ({a},{b})").split()
    if others: sql(f"UPDATE users SET role = 'user' WHERE id IN ({','.join(others)})")
    bad = 0
    try:
        for i in range(8):
            for tok in (A, Bt): ok('POST', '/user/step-up', {'password': PW}, tok)
            path, body = ('role', {'role': 'user'}) if i % 2 else ('lock', {'locked': True})
            r = together(lambda: http('PATCH', f'/admin/users/{b}/{path}', body, A)[0], lambda: http('PATCH', f'/admin/users/{a}/{path}', body, Bt)[0])
            left = sql(f"SELECT COUNT(*) FROM users WHERE role = 'admin' AND isLocked = 0"); bad += left != '1' or sorted(r)[0] != 200
            sql(f"UPDATE users SET role = 'admin', isLocked = 0 WHERE id IN ({a},{b})")
            A, Bt = (ok('POST', '/auth/login', {'username': sql(f'SELECT username FROM users WHERE id = {x}'), 'password': PW})['access_token'] for x in (a, b))
    finally:
        if others: sql(f"UPDATE users SET role = 'admin' WHERE id IN ({','.join(others)})")
    check('two administrators demoting or locking each other: one stays', bad, 0)

def restore_or_purge():
    _, A = user('pur'); seen = Counter()
    for _ in range(ROUNDS):
        p = task(A, 'keep'); [task(A, 'c', parentTaskId=p) for _ in range(3)]; ok('DELETE', f'/tasks/{p}', None, A)
        r = together(lambda: http('POST', f'/trash/{p}/restore', None, A)[0], lambda: http('DELETE', f'/trash/{p}', None, A)[0])
        live, rows = sql(f'SELECT COALESCE(SUM(deletedAt IS NULL), 0), COUNT(*) FROM nodes WHERE id = {p} OR parentId = {p}').split()
        seen['restored' if (r[0] < 300, live, rows) == (True, '4', '4') else 'purged' if (r[0], live, rows) == (404, '0', '0') else str((r, live, rows))] += 1
    check('restoring and purging at once: all of it is back or all of it is gone', set(seen) <= {'restored', 'purged'} or dict(seen))

def create_in_deleted():
    a, A = user('orp'); bad = []
    for _ in range(ROUNDS):
        p = project(A, 'P')
        sql(f"INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', 'x', 'open', {p}, {a} FROM seq_1_to_1500")
        def late(k): time.sleep(k * .008); return http('POST', '/tasks', {'title': 'new', 'parentId': p}, A)
        r = together(*[lambda k=k: late(k) for k in range(6)], lambda: http('DELETE', f'/projects/{p}', None, A))
        live = sql(f'SELECT COUNT(*) FROM nodes WHERE parentId = {p} AND deletedAt IS NULL')
        if live != '0' or r[6][0] != 200 or not {x[0] for x in r[:6]} <= {201, 404, 409}: bad.append((live, [x[0] for x in r]))
    check('tasks created while their project is deleted go to the trash with it or are refused', bad, [])

def long_lists():
    a, A = user('big'); p = project(A, 'Big')
    sql(f"INSERT INTO nodes (type, title, status, parentId, createdBy, createdAt) SELECT 'task', CONCAT('t', seq), 'open', {p}, {a}, '2026-01-01' FROM seq_1_to_1500")
    pages = [ok('GET', f'/tasks?projectId={p}&limit=500&page={n}', None, A) for n in (1, 2, 3, 4)]
    check('a list of 1500 tasks made at the same moment comes whole in pages', (len({x['id'] for pg in pages for x in pg}), [len(pg) for pg in pages]), (1500, [500, 500, 500, 0]))
    sql(f"INSERT INTO nodes (type, name, ownerId, createdBy) SELECT 'project', CONCAT('p', seq), {a}, {a} FROM seq_1_to_1200")
    check('and more than a thousand projects', len(ok('GET', '/projects', None, A)), 1201)

def long_trash():
    a, A = user('tra'); first = task(A, 'deleted first'); ok('DELETE', f'/tasks/{first}', None, A)
    # Seven at a time have the same moment, so a page can end among them.
    sql(f"INSERT INTO nodes (type, title, status, createdBy, deletedBy, deletedAt) SELECT 'task', 'x', 'open', {a}, {a}, NOW(3) + INTERVAL seq DIV 7 SECOND FROM seq_1_to_450")
    seen, sizes, q = [], [], ''
    while len(sizes) < 9:
        page = ok('GET', '/trash' + q, None, A); sizes.append(len(page)); seen += [x['id'] for x in page]
        if len(page) < 200: break
        q = f"?before={quote(page[-1]['deletedAt'])}&beforeId={page[-1]['id']}"
    check('a trash of 451 entries comes whole, page by page', (sizes, len(set(seen)), first in seen), ([200, 200, 51], 451, True))
    check('half a cursor is refused', http('GET', '/trash?beforeId=5', None, A)[0], 400)

def dependency_loop():
    u, A = user('loop'); p = project(A, 'P'); two = four = 0
    link = lambda x, y: http('POST', f'/tasks/{x}/relations', {'kind': 'blocks', 'relatedTaskId': y}, A)[0]
    for i in range(ROUNDS):
        a, b = task(A, 'a', projectId=p), task(A, 'b', projectId=p)
        two += sorted(together(lambda: link(a, b), lambda: link(b, a))) != [201, 400]
        # Two new ones with no end in common, which close a loop only with those there already.
        a, b, c, d = [task(A, n, projectId=p) for n in 'abcd']; assert (link(b, c), link(d, a)) == (201, 201)
        four += sorted(together(lambda: link(a, b), lambda: link(c, d))) != [201, 400]
    check('dependencies at once: one of two that make a loop is refused', two, 0)
    check('...also when they close it only together', four, 0)

    a, b, c = [task(A, n, projectId=p) for n in 'abc']; assert (link(a, b), link(b, c)) == (201, 201)
    ok('DELETE', f'/tasks/{b}', None, A); check('...and through a task in the trash', link(c, a), 400)

def totp(secret):
    h = hmac.new(base64.b32decode(secret), struct.pack('>Q', int(time.time()) // 30), hashlib.sha1).digest(); o = h[19] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 10**6)

def sign_in_and_2fa():
    """Sign-ins running while 2FA is switched on: none may keep a session that never gave a code."""
    kept = opened = 0
    for i in range(5):
        u, T = user('mfa'); name = ok('GET', '/users/me', None, T)['username']; secret = ok('POST', '/user/mfa/setup', {'password': PW}, T)['secret']
        def sign_in(k): time.sleep(k * .025); return http('POST', '/auth/login', {'username': name, 'password': PW})[1]
        rs = together(*[lambda k=k: sign_in(k) for k in range(10)], lambda: time.sleep(.15) or ok('POST', '/user/mfa/enable', {'code': totp(secret)}, T))[:-1]
        tokens = [r['access_token'] for r in rs if 'access_token' in r]; opened += len(tokens)
        kept += sum(status(t, '/projects') == 200 for t in tokens)
    check('a sign-in that ran while 2FA was switched on is not signed in without a code', kept, 0)

def item_renamed_twice():
    u, A = user('ren'); ok('POST', '/user/step-up', {'password': PW}, A); lost = 0
    tk = ok('POST', '/tokens', {'name': 'agent', 'scope': 'delete', 'approvalKinds': []}, A)
    for i in range(ROUNDS):
        t = task(A, 'l', isChecklist=True); it = ok('POST', f'/tasks/{t}/checklist', {'title': 'first'}, A)['item']['id']
        rename = lambda title, who: http('PATCH', f'/tasks/{t}/checklist/{it}', {'title': title}, who)
        together(lambda: rename('mine', A), lambda: rename('agents', tk['rawToken'])); time.sleep(.1)
        e = [x['entry']['id'] for x in ok('GET', f"/tokens/{tk['id']}/undo", None, A)['items'][:1]]
        ok('POST', f"/tokens/{tk['id']}/undo", {'entryIds': e}, A); lost += ok('GET', f'/tasks/{t}/checklist', None, A)[0]['title'] == 'first'
    check("undoing a token's rename keeps the owner's own of the same moment", lost, 0)

def checklist_to_text():
    u, A = user('list'); lost = 0
    for i in range(ROUNDS):
        t = task(A, f'list {i}', isChecklist=True); ok('POST', f'/tasks/{t}/checklist', {'title': 'first'}, A)
        put, add = together(lambda: http('PUT', f'/tasks/{t}', {'isChecklist': False}, A), lambda: http('POST', f'/tasks/{t}/checklist', {'title': 'late'}, A))
        text = ok('GET', f'/tasks/{t}', None, A)['description']
        lost += put[0] != 200 or (add[0] < 300) != ('late' in text)
        lost += int(sql(f'SELECT COUNT(*) FROM checklist_items WHERE nodeId = {t}'))
    check('an item added while the list becomes text is in it, or refused', lost, 0)

def bulk_done():
    u, A = user('bulk'); due = '2027-01-10T12:00:00.000Z'
    t, plain = task(A, 'daily', dueDate='2027-01-10', repeatMode='default', repeatAfter=1), task(A, 'once')
    body = {'ids': [t, plain], 'data': {'status': 'done'}, 'cycles': [{'id': t, 'cycleDue': due}]}
    [ok('POST', '/tasks/bulk', body, A) for _ in '12']; together(*[lambda: http('POST', '/tasks/bulk', body, A)] * 3)
    check('bulk "done" sent again completes one cycle', (ok('GET', f'/tasks/{t}', None, A)['dueDate'][:10], ok('GET', f'/tasks/{plain}', None, A)['status']), ('2027-01-11', 'done'))

ALONE = [last_admin]
TESTS = [account_deletion, purge_scope, trash_scope, moves, first_edit, edits_at_once, busy_changes, last_column, last_manager, restore_or_purge, create_in_deleted, long_lists, long_trash, dependency_loop, sign_in_and_2fa, item_renamed_twice, checklist_to_text, bulk_done]

def run(f):
    if sys.argv[1:] and f.__name__ not in sys.argv[1:]: return
    try: f()
    except Exception: check(f'{f.__name__} ran to its end\n{traceback.format_exc()}', False)

with ThreadPoolExecutor(3) as ex: list(ex.map(run, TESTS))
for f in ALONE: run(f)
failed = results.count(False)
print(f'\n{len(results) - failed}/{len(results)} checks passed')
sys.exit(1 if failed or not results else 0)
