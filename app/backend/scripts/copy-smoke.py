#!/usr/bin/env python3
"""
Smoke test of everything that copies or converts data, against a running API and a real database: imports, templates,
duplicating, undoing an agent's changes, the "open" filter and the switch to single-user mode.

!! Run ONLY against a disposable database: it registers users, and its last part deletes every account but one.

Usage:  SQL_CMD='mariadb -uroot -p... noagenda_ci -N' BASE_URL=http://127.0.0.1:3000 python3 scripts/copy-smoke.py
"""
import json, os, subprocess, sys, time, urllib.error, urllib.request
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000'); SQL = os.environ['SQL_CMD']; run = str(int(time.time()))[-6:]
PW = 'password123'
results = []

def raw(method, path, data=None, token=None, ctype='application/json'):
    req = urllib.request.Request(B + path, data=data, method=method); req.add_header('Content-Type', ctype)
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r: s, t = r.status, r.read().decode()
    except urllib.error.HTTPError as e: s, t = e.code, e.read().decode()
    try: return s, json.loads(t)
    except ValueError: return s, t
def call(m, p, body=None, token=None): return raw(m, p, json.dumps(body).encode() if body is not None else None, token)
def ok(m, p, body=None, token=None):
    s, r = call(m, p, body, token); assert s < 300, (m, p, s, r); return r
def sql(q): return subprocess.run(SQL, shell=True, input=q, capture_output=True, text=True, check=True).stdout.strip()
def check(name, got, want):
    good = got == want; results.append(good); print(('PASS ' if good else 'FAIL ') + name + ('' if good else f'  (got {got}, want {want})'))
def user(n):
    name = f'{n}{run}'; u = ok('POST', '/users', {'username': name, 'email': name + '@example.com', 'password': PW, 'timezone': 'Europe/Prague'})
    return u['id'], ok('POST', '/auth/login', {'username': name, 'password': PW})['access_token']
def imp(source, name, content, tok):
    b = 'XX'; part = f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: text/plain\r\n\r\n'.encode() + (content if isinstance(content, bytes) else content.encode()) + f'\r\n--{b}--\r\n'.encode()
    return raw('POST', f'/import/{source}', part, tok, f'multipart/form-data; boundary={b}')
def tasks(pid, tok): return {t['title']: t for t in ok('GET', f'/tasks?projectId={pid}&limit=200', None, tok)}

aid, A = user('copyann'); bid, Bt = user('copyben'); cid, C = user('copycid')

# --- the open filter
p = ok('POST', '/projects', {'name': 'Filter'}, A)['id']
none = ok('POST', '/tasks', {'title': 'no status', 'projectId': p}, A)['id']; sql(f'UPDATE nodes SET status = NULL WHERE id = {none}')
ok('POST', '/tasks', {'title': 'open', 'projectId': p, 'status': 'open'}, A); ok('POST', '/tasks', {'title': 'done', 'projectId': p, 'status': 'done'}, A)
got = lambda q: sorted(t['title'] for t in ok('GET', f'/tasks?projectId={p}&{q}', None, A))
check('the open filter has the tasks without a status', got('status=open'), ['no status', 'open'])
check('...the others do not', got('status=done'), ['done'])

# --- imports
s, r = imp('todoist', 't.csv', 'TYPE,CONTENT,PRIORITY,INDENT,DATE,DEADLINE\nmeta,view_style=board,,,,\ntask,Urgent,1,1,,\ntask,Plain,4,1,,2027-03-01\n', A)
t = tasks(r['id'], A)
check('Todoist: p1 is the most urgent, p4 none, a deadline is the due date', (t['Urgent']['priority'], t['Plain']['priority'], t['Plain']['dueDate'][:10], r['skipped']), (4, None, '2027-03-01', {}))
s, r = imp('csv', 'c.csv', 'Title,Column,Labels\nBuy 5" pipe,Done,Garden\nSecond,Doing,garden\nThird,Backlog,GÁRDEN\n', A)
check('a spreadsheet with a stray quote and one label in three spellings', (s, r.get('tasks') if s < 300 else r), (201, 3))
t = tasks(r['id'], A); columns = {b['id']: b['title'] for b in ok('GET', f"/projects/{r['id']}/buckets", None, A)}
check('...the status comes from the column', [(x['status'], columns.get(x['bucketId'])) for x in (t['Buy 5" pipe'], t['Second'], t['Third'])], [('done', 'Done'), ('in_progress', 'Doing'), ('open', 'Backlog')])
check('...one label was made', len([l for l in ok('GET', '/labels', None, A) if l['title'].lower().replace('á', 'a') == 'garden']), 1)
s, r = imp('csv', 'c.csv', 'Title,Labels\nAgain,gARDEN\n', A); check('...and is used again', s, 201)
s, r = imp('csv', 'c.csv', 'Title,Status,Due\nA,Not done,2027-12-05 14:00\nB,,05/12/2027\n' + 'T' * 300 + ',,\n', A)
t = tasks(r['id'], A); check('"Not done" is open; a date with a time', (t['A']['status'], t['A']['dueDate'], t['A']['dueHasTime']), ('open', '2027-12-05T13:00:00.000Z', True))
check('...what was cut or guessed is reported', r['skipped'], {'shortened': 1, 'ambiguousDate': 1})
s, r = imp('csv', 'excel.txt', 'Název\tPriorita\tDokončeno\tPopis\nPráce\tNaléhavá\t2026-01-02\tžluťoučký\nDalší\tVysoká\t\t\n'.encode('utf-16'), A)
t = tasks(r['id'], A) if s == 201 else {}
check('a text file from Excel: UTF-16, tabs, Czech names, "completed" with a date', (s, {k: (x['priority'], x['status'], x['description']) for k, x in t.items()}, r.get('skipped')), (201, {'Práce': (4, 'done', 'žluťoučký'), 'Další': (3, 'open', None)}, {}))
s, r = imp('csv', 'c.csv', 'title,priority,notes,description,due,end,Cost\nA,Whatever,kept,d,2027-01-02,2027-01-03,5\n', A)
check('what a table loses is said: priority, a second due date, an unknown column', (s, r.get('skipped')), (201, {'priority': 1, 'secondColumn': 1, 'unknownColumn': 1}))
check('...notes and description are both kept', tasks(r['id'], A)['A']['description'], 'd\n\nkept')
v = [{'id': 1, 'title': 'Root', 'tasks': [{'id': 1, 'title': 'T', 'description': '<p>Hello <strong>you</strong></p>'}, {'title': 'x1'}, {'title': 'x2'}],
      'views': [{'id': 9, 'view_kind': 'kanban'}], 'buckets': [{'id': 5, 'title': 'Review', 'project_view_id': 9}], 'task_buckets': [{'task_id': 1, 'bucket_id': 5}]}]
v += [{'id': i, 'title': f'Sub {i}', 'parent_project_id': 1, 'tasks': []} for i in (2, 3, 4)]
s, r = imp('vikunja', 'data.json', json.dumps(v), A); t = tasks(r['id'], A)
columns = {b['id']: b['title'] for b in ok('GET', f"/projects/{r['id']}/buckets", None, A)}
check('Vikunja: text, column and tasks without an id', (t['T']['description'], columns.get(t['T']['bucketId']), len(t)), ('Hello you', 'Review', 3))
check('...subprojects keep their order', sql(f"SELECT GROUP_CONCAT(name ORDER BY position, id) FROM nodes WHERE parentId = {r['id']} AND type = 'project'"), 'Sub 2,Sub 3,Sub 4')

# --- duplicating
p = ok('POST', '/projects', {'name': 'Dup'}, A)['id']; ok('POST', f'/projects/{p}/users', {'userId': bid, 'permission': 'write'}, A)
o = ok('POST', '/tasks', {'title': 'X' * 252, 'projectId': p, 'status': 'done', 'percentDone': 70}, A)['id']
l = ok('POST', '/labels', {'title': 'mine'}, A)['id']; ok('POST', f'/tasks/{o}/labels', {'labelId': l}, A)
s, d = call('PUT', f'/tasks/{o}/duplicate', {}, Bt); check('a task with a long title is duplicated', (s, len(d.get('title', '')), d.get('title', '')[-7:]), (200, 255, ' (copy)'))
check('...open, with nothing done', (d['status'], d['percentDone']), ('open', 0))
check('...with its labels', [x['label']['title'] for x in ok('GET', f"/tasks/{d['id']}/labels", None, A)], ['mine'])
check('...assigned to whoever copied it', sql(f"SELECT userId FROM task_assignees WHERE nodeId = {d['id']}"), str(bid))
ar = ok('POST', '/projects', {'name': 'Arch'}, A)['id']; ok('PATCH', f'/projects/{ar}/archive', {}, A)
check('the copy of an archived project is not archived', ok('PUT', f'/projects/{ar}/duplicate', {}, A)['isArchived'], False)

# --- templates
p = ok('POST', '/projects', {'name': 'Src', 'dueDate': '2027-12-31'}, A)['id']; ok('POST', f'/projects/{p}/users', {'userId': bid, 'permission': 'write'}, A)
m = ok('POST', '/tasks', {'title': 'Month end', 'projectId': p, 'dueDate': '2027-01-31', 'repeatMode': 'monthly', 'repeatAfter': 1}, A)['id']
ok('PUT', f'/tasks/{m}', {'status': 'done'}, A)
for tok, days in ((A, 2), (Bt, 1)): ok('POST', f'/tasks/{m}/reminders', {'daysBefore': days, 'atTime': '08:00'}, tok)
b = next(x for x in ok('GET', '/templates', None, A) if 'daily' in str(x.get('key')).lower())
daily = ok('GET', f"/tasks?projectId={ok('POST', f'/templates/builtin/{b["key"]}/use', {'startDate': '2027-06-01'}, A)['id']}", None, A)
timed = sorted(x['dueDate'][11:16] for x in daily if x['dueHasTime'])
check('the daily schedule keeps its times, in the zone of the user', timed[:3], ['05:00', '06:00', '07:00'])
tpl = ok('POST', '/templates', {'nodeId': p, 'name': 'T'}, A)['id']
new = tasks(ok('POST', f'/templates/{tpl}/use', {'startDate': '2028-02-29'}, A)['id'], A)['Month end']
check('a template has only your own reminders', sql(f"SELECT GROUP_CONCAT(daysBefore) FROM task_reminders WHERE nodeId = {new['id']}"), '2')
check('...and a monthly task on the 31st stays on the 31st', (new['dueDate'][:10], ok('PUT', f"/tasks/{new['id']}", {'status': 'done'}, A)['dueDate'][:10]), ('2028-02-29', '2028-03-31'))
par = ok('POST', '/projects', {'name': 'Parent', 'dueDate': '2027-02-01'}, A)['id']
check('a subproject from a template must fit its parent', call('POST', f'/templates/{tpl}/use', {'startDate': '2027-06-01', 'parentId': par}, A)[0], 400)

# --- undoing an agent's changes
ok('POST', '/user/step-up', {'password': PW}, A)
tk = ok('POST', '/tokens', {'name': 'agent', 'scope': 'delete', 'approvalKinds': []}, A); K = tk['rawToken']
def undo():
    time.sleep(0.3); e = ok('GET', f"/tokens/{tk['id']}/undo", None, A)['items'][0]['entry']['id']
    r = ok('POST', f"/tokens/{tk['id']}/undo", {'entryIds': [e]}, A)[0]; time.sleep(0.2); return r['status'], r.get('reason')
def state(i): r = ok('GET', f'/tasks/{i}', None, A); return {k: r.get(k) for k in ('parentId', 'bucketId', 'status', 'isChecklist', 'description')}
p1 = ok('POST', '/projects', {'name': 'P1'}, A)['id']; p2 = ok('POST', '/projects', {'name': 'P2'}, A)['id']
b = ok('POST', f'/projects/{p1}/buckets', {'title': 'Backlog', 'status': 'open'}, A)['id']
c = ok('POST', '/tasks', {'title': 'Card', 'projectId': p1, 'bucketId': b}, A)['id']; before = state(c)
check('(the card is in its column)', before['bucketId'], b)
for name, m, path, body in (('a move', 'PATCH', f'/nodes/{c}/move', {'parentId': p2}), ('a move by editing', 'PUT', f'/tasks/{c}', {'parentId': p2}), ('a completion', 'PUT', f'/tasks/{c}', {'status': 'done'})):
    ok(m, path, body, K); check(f'undoing {name} puts the card back into its column', (undo(), state(c) == before), (('done', None), True))
ok('PUT', f'/tasks/{c}', {'status': 'done'}, K); ok('DELETE', f'/projects/{p1}/buckets/{b}', None, A)
check('...a column that is gone does not stop the rest', (undo(), state(c)['status']), (('done', None), 'open'))
cl = ok('POST', '/tasks', {'title': 'List', 'projectId': p1, 'isChecklist': True}, A)['id']
ids = [ok('POST', f'/tasks/{cl}/checklist', {'title': i}, A)['item']['id'] for i in ('one', 'two')]; ok('PATCH', f'/tasks/{cl}/checklist/{ids[1]}', {'done': True}, A)
items = lambda: [(x['id'], x['title'], bool(x['done'])) for x in ok('GET', f'/tasks/{cl}/checklist', None, A)]
was = (items(), state(cl)); ok('PUT', f'/tasks/{cl}', {'isChecklist': False}, K)
check('undoing checklist to text brings the items back with their ticks', (undo(), (items(), state(cl)) == was), (('done', None), True))
e = sql(f'SELECT id FROM activities WHERE nodeId = {cl} AND apiTokenId IS NOT NULL ORDER BY id LIMIT 1')
check('...only the token\'s owner can restore them', [call('POST', f'/tasks/{cl}/checklist/restore', {'entryId': int(e)}, x)[0] for x in (Bt, K)], [404, 403])
check('...and only from a fitting entry', call('POST', f'/tasks/{c}/checklist/restore', {'entryId': int(e)}, A)[0], 400)
x = ok('POST', '/tasks', {'title': 'Lines', 'projectId': p1, 'description': '# Title\n\n- [x] a\n- b'}, A)['id']; before = state(x)
ok('PUT', f'/tasks/{x}', {'isChecklist': True}, K); check('undoing text to checklist gives the very text back', (undo(), state(x) == before), (('done', None), True))
ok('PUT', f'/tasks/{x}', {'isChecklist': True}, K); time.sleep(0.2); ok('POST', f'/tasks/{x}/checklist', {'title': 'mine'}, A)
check('...but not over somebody\'s work on the items', undo(), ('skip', 'changed_since'))
x = ok('POST', '/tasks', {'title': 'Long', 'projectId': p1, 'isChecklist': True}, A)['id']
for i in range(50): ok('POST', f'/tasks/{x}/checklist', {'title': f'{i} ' + 'x' * 450}, A)
ok('PUT', f'/tasks/{x}', {'isChecklist': False}, A); before = state(x); ok('PUT', f'/tasks/{x}', {'description': 'short'}, K)
check('a text longer than a request may write comes back whole', (len(before['description']) > 20000, undo(), state(x) == before), (True, ('done', None), True))
e = sql(f'SELECT id FROM activities WHERE nodeId = {x} AND apiTokenId IS NOT NULL ORDER BY id LIMIT 1')
check('...for the token\'s owner only', [call('POST', '/node-revisions/undo-text', {'entryId': int(e)}, z)[0] for z in (Bt, K)], [404, 403])

# --- what an import leaves out is said
s, r = imp('csv', 'done.csv', 'Task,Name,Completed\nBuy milk,Bob,0/5\n,Alice,yes\nLater,,2131-01-01\nReally,,2026-01-02,and more\n', A)
check('a "completed" column finishes only what is done, and names come from one column', (s, {k: x['status'] for k, x in tasks(r['id'], A).items()}, r['skipped']), (201, {'Buy milk': 'open', 'Later': 'open', 'Really': 'done'}, {'secondColumn': 1, 'untitled': 1, 'done': 1, 'doneLater': 1, 'extraCells': 1}))
s, r = imp('csv', 'many.csv', 'Title,Labels\n' + '\n'.join(f'task {i},tag{run}x{i}' for i in range(103)), A); check('labels over the limit are counted', (s, r['skipped']), (201, {'newLabels': 3}))
v = [{'id': 1, 'title': 'V', 'tasks': [{'id': 1, 'title': 'pills', 'due_date': '2027-01-01T10:00:00Z', 'end_date': '2027-01-05T10:00:00Z', 'repeat_after': 43200}, {'id': 2, 'title': 'daily', 'due_date': '2027-01-01T10:00:00Z', 'end_date': '2027-01-01T10:00:00Z', 'repeat_after': 86400}]}]
s, r = imp('vikunja', 'data.json', json.dumps(v), A); check('Vikunja: a repeat by hours and a second date too', (s, r['skipped']), (201, {'endDate': 1, 'repeat': 1}))

# --- single-user mode (deletes the other accounts)
sql(f"UPDATE users SET role = 'admin' WHERE id = {aid}"); A = ok('POST', '/auth/login', {'username': f'copyann{run}', 'password': PW})['access_token']; ok('POST', '/user/step-up', {'password': PW}, A)
q = ok('POST', '/projects', {'name': 'Bens'}, Bt)['id']; ok('POST', f'/projects/{q}/users', {'userId': aid, 'permission': 'admin'}, Bt); ok('POST', f'/projects/{q}/users', {'userId': cid, 'permission': 'write'}, Bt)
t = ok('POST', '/tasks', {'title': 'Bens task', 'projectId': q, 'dueDate': '2027-05-05'}, Bt)['id']; ok('PUT', f'/tasks/{t}', {'description': 'changed'}, Bt)
ok('POST', f'/tasks/{t}/assignees', {'userId': cid}, Bt); ok('POST', f'/tasks/{t}/assignees', {'userId': aid}, Bt)
ok('POST', f'/tasks/{t}/reminders', {'daysBefore': 1, 'atTime': '08:00'}, Bt); ok('POST', '/templates', {'nodeId': q, 'name': 'Bens'}, Bt); ok('POST', '/filters', {'name': 'bens', 'filters': {'hideDone': True}}, Bt)
for tok, n in ((A, 'Café'), (Bt, 'Cafe'), (C, 'cafe'), (C, 'Only cids')): ok('POST', '/labels', {'title': n}, tok)
w = [ok('POST', '/webhooks', {'url': f'https://example.com/{i}', 'event': 'task.created', **over}, tok)['id'] for i, (tok, over) in enumerate(((A, {'projectId': p1}), (A, {}), (Bt, {})))]
doc = ok('POST', f'/nodes/{q}/documents', {'title': 'Spec', 'content': 'one'}, Bt)['id']; ok('PUT', f'/nodes/{q}/documents/{doc}', {'content': 'two', 'versionWas': 1}, Bt)
mine = f'SELECT COUNT(*) FROM {{}} WHERE {{}} <> {aid}'; num = lambda table, col, extra='': int(sql(mine.format(table, col) + extra)); time.sleep(0.5)
pv = ok('GET', f'/admin/single-user/preview?userId={aid}', None, A)
check('the preview counts what goes with the accounts', pv['personal'], {'reminders': num('task_reminders', 'createdBy', ' AND sentAt IS NULL'), 'templates': num('templates', 'userId'), 'filters': num('saved_filters', 'userId')})
check('...of which there is something', min(pv['personal'].values()) > 0, True)
listed = [x['id'] for x in pv['webhooks']]; check('...and lists the webhooks of the others only', [i in listed for i in w], [False, False, True])
others = int(sql(f'SELECT COUNT(*) FROM labels WHERE builtinKey IS NULL AND createdBy <> {aid}')); total = int(sql('SELECT COUNT(*) FROM labels WHERE builtinKey IS NULL'))
sql(f'UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = NOW() + INTERVAL 5 DAY WHERE id = {aid}')
ok('POST', '/admin/single-user/enable', {'userId': aid, 'confirmUsername': f'copyann{run}', 'backupConfirmed': True, 'privateDataConfirmed': True}, A)
check('a scheduled deletion of the one who stays is cancelled', sql(f'SELECT isDeletionRequested, deletionScheduledAt IS NULL FROM users WHERE id = {aid}'), '0\t1')
left = int(sql('SELECT COUNT(*) FROM labels WHERE builtinKey IS NULL'))
check('the label preview was right', (pv['labels']['merged'], pv['labels']['moved']), (total - left, others - (total - left)))
check('your own webhooks stay', [sql(f'SELECT COUNT(*) FROM webhook WHERE id = {i}') for i in w], ['1', '1', '0'])
cols = [c.split('\t') for c in sql("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND data_type IN ('varchar','text','longtext','json','mediumtext')").split('\n')]
def named(name): return [f'{t}.{c}' for t, c in cols if sql(f"SELECT COUNT(*) FROM `{t}` WHERE `{c}` LIKE '%{name}%'") != '0']
check('the names of the others are nowhere', named(f'copyben{run}') + named(f'copycid{run}'), [])
check('...the history itself stays', int(sql(f'SELECT COUNT(*) FROM activities WHERE nodeId = {t}')) > 2, True)
check('...documents stay and can be read', ok('GET', f'/nodes/{q}/documents/{doc}', None, A)['content'], 'two')
check('...and can be read', call('GET', f'/activity?projectId={q}', None, A)[0], 200)
s, r = call('POST', '/admin/single-user/disable', {}, A); check('switched back', s in (200, 201), True)

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
