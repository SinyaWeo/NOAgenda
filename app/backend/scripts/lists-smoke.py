#!/usr/bin/env python3
"""
Lists smoke test: what the everyday views ask the API for. Paging without gaps, the count next to a list, search
(every word, closest titles first), a project with the subtasks of its tasks, sorting by priority, the numbers on
a project card, and names that cannot be blank.

Registers two throwaway users (lena, ralf): run ONLY against a disposable database, and mind the registration
rate limit (10/hour/IP).

Usage:  BASE_URL=http://127.0.0.1:3000 python3 scripts/lists-smoke.py
"""
import json, os, sys, time, urllib.parse, urllib.request, urllib.error
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
results = []
run = str(int(time.time()))[-6:]

def call(method, path, body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(B + path, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except ValueError: return e.code, t

def ok(*args):
    s, r = call(*args)
    assert s < 300, (args[:3], s, r)
    return r

def check(name, got, want):
    results.append(got == want); print(('PASS ' if got == want else 'FAIL ') + name + ('' if got == want else f'  (got {got}, want {want})'))

def user(n):
    u = ok('POST', '/users', {'username': n + run, 'email': f'{n}{run}@example.com', 'password': 'password123', 'timezone': 'Europe/Prague'})
    return u['id'], ok('POST', '/auth/login', {'username': n + run, 'password': 'password123'})['access_token']

_, A = user('lena'); rid, R = user('ralf')
task = lambda **k: ok('POST', '/tasks', k, A)
tasks = lambda q='', token=A: ok('GET', f'/tasks?{q}', None, token)
titles = lambda q='', token=A: [t['title'] for t in tasks(q, token)]
count = lambda q='', token=A: ok('GET', f'/tasks/count?{q}', None, token)['total']
search = lambda text, token=A: ok('GET', '/search?q=' + urllib.parse.quote(text), None, token)

# --- paging: every task on exactly one page, and the count says how many there are
many = [task(title=f'Page {i}')['id'] for i in range(45)]
q = 'search=Page&sort=createdAt&order=DESC'
paged = [t['id'] for p in (1, 2, 3) for t in tasks(f'{q}&limit=20&page={p}')]
check('three pages of 20 hold every task once', (len(paged), sorted(paged)), (45, sorted(many)))
check('the count is that of the whole list, not of a page', (count(q), count(q + '&limit=20&page=3')), (45, 45))
check('nobody else counts them', (count(q, R), count('', R)), (0, 0))

# --- search
task(title='Invoice')
for i in range(12): task(title=f'Memo {i}', description='see the invoice')
task(title='Send the invoice'); task(title='Reinvoicednote'); task(title='Invoice March'); done = task(title='Invoice', status='done')['id']
r = search('invoice')
check('the closest titles come first, done ones after the others',
      [t['title'] for t in r['tasks'][:5]], ['Invoice', 'Invoice', 'Invoice March', 'Send the invoice', 'Reinvoicednote'])
check('...', r['tasks'][1]['id'], done)
check('ten are given, and that there are more', (len(r['tasks']), r['moreTasks'], r['moreProjects']), (10, True, False))
check('the whole list comes in the same order', titles('search=invoice&sort=relevance&limit=10'), [t['title'] for t in r['tasks']])
task(title='Dig the flower bed'); task(title='Bed', description='dig it'); task(title='Dig')
check('every word counts, wherever it is', titles('search=dig%20bed&sort=relevance'), ['Dig the flower bed', 'Bed'])
task(title='100% wool'); task(title='100 socks')
check('signs of the database are plain text', titles('search=100%25'), ['100% wool'])
check('...also alone and with a quote', (titles('search=%25%20_'), titles("search=%27%20%22")), ([], []))
check('a long search is cut, not refused', call('GET', '/search?q=' + 'ab%20' * 60, None, A)[0], 200)

# --- a project with the subtasks of its tasks
pid = ok('POST', '/projects', {'name': 'Garden'}, A)['id']
top = task(title='Beds', projectId=pid)['id']; sub = task(title='Weeds', parentTaskId=top, dueDate='2031-03-05')['id']
task(title='Roots', parentTaskId=sub, dueDate='2031-03-01', repeatMode='default', repeatAfter=1)
under = ok('POST', '/projects', {'name': 'Shed', 'parentId': pid}, A)['id']; task(title='Paint', projectId=under)
gone = task(title='Old', projectId=pid)['id']; task(title='Below old', parentTaskId=gone)
inside = f'projectId={pid}&includeSubtasks=true&sort=title'
ok('PATCH', f'/nodes/{gone}/archive', {}, A)
check('without asking: only what is directly in it', titles(f'projectId={pid}'), ['Beds'])
check('with its subtasks: at any depth, no subproject, nothing archived', titles(inside), ['Beds', 'Roots', 'Weeds'])
check('...counted the same', count(inside), 3)
check('...archived ones when asked for', titles(inside + '&includeArchived=true'), ['Beds', 'Below old', 'Old', 'Roots', 'Weeds'])
check('...filtered like any list', titles(inside + '&dueAfter=2031-03-03T00:00:00Z'), ['Weeds'])
check('a subtask names the task it is in', {t['title']: t['parentTitle'] for t in tasks(inside)}, {'Beds': None, 'Roots': 'Weeds', 'Weeds': 'Beds'})
span = f'from=2031-03-02T00:00:00Z&to=2031-03-08T00:00:00Z&projectId={pid}'
check('future cycles of a subtask', [len(ok('GET', f'/tasks/occurrences?{span}{more}', None, A)) for more in ('', '&includeSubtasks=true')], [0, 6])
check('a stranger sees nothing of it', (titles(inside, R), count(inside, R)), ([], 0))
ok('POST', f'/projects/{pid}/users', {'userId': rid, 'permission': 'read'}, A)
check('a reader sees the same', titles(inside, R), ['Beds', 'Roots', 'Weeds'])
check('the card counts what the project lists', ok('GET', '/projects/stats', None, A)[str(pid)], {'total': 1, 'done': 0})
ok('PATCH', f'/nodes/{pid}/archive', {}, A)
check('an archived project still shows its tasks when opened', titles(inside), ['Beds', 'Roots', 'Weeds'])

# --- priority: none comes last both ways
for p in (None, 0, 5, 1): task(title=f'Prio {p}', **({} if p is None else {'priority': p}))
check('most urgent first', titles('search=Prio&sort=priority&order=DESC')[:2], ['Prio 5', 'Prio 1'])
check('least urgent first', titles('search=Prio&sort=priority&order=ASC')[:2], ['Prio 1', 'Prio 5'])

# --- names that cannot be seen
label = ok('POST', '/labels', {'title': '  Shade '}, A); check('spaces around a name are dropped', label['title'], 'Shade')
free = ok('POST', '/projects', {'name': 'Free'}, A)['id']; bucket = ok('GET', f'/projects/{free}/buckets', None, A)[0]['id']
blank = [('POST', '/tasks', {'title': '  '}), ('PUT', f'/tasks/{many[0]}', {'title': '\u200b'}), ('POST', '/projects', {'name': '\u00a0'}),
         ('PUT', f'/projects/{free}', {'name': ' '}), ('POST', '/nodes', {'type': 'task', 'title': ' '}), ('PUT', f'/nodes/{many[0]}', {'title': ''}),
         ('POST', '/labels', {'title': ' '}), ('PUT', f"/labels/{label['id']}", {'title': ' '}), ('POST', '/filters', {'name': ' '}),
         ('POST', f'/projects/{free}/buckets', {'title': ' ', 'status': 'open'}), ('PUT', f'/projects/{free}/buckets/{bucket}', {'title': ' '}),
         ('POST', '/teams', {'name': ' '}), ('POST', '/ideas', {'text': ' \n '}), ('POST', '/tasks/bulk', {'ids': [many[0]], 'data': {'title': ' '}})]
check('blank names are refused everywhere', [(m, p) for m, p, b in blank if call(m, p, b, A)[0] != 400], [])

nulls = [('PUT', f'/tasks/{many[0]}', {'title': None}), ('PUT', f'/tasks/{many[0]}', {'isChecklist': None}), ('PUT', f'/projects/{free}', {'name': None}), ('PUT', f'/nodes/{many[0]}', {'title': None}),
         ('PUT', f"/labels/{label['id']}", {'title': None}), ('PUT', f'/projects/{free}/buckets/{bucket}', {'title': None}), ('POST', '/tasks/bulk', {'ids': [many[0]], 'data': {'title': None}})]
check('nor can a name be taken away', [(m, p) for m, p, b in nulls if call(m, p, b, A)[0] != 400], [])

# --- without a priority; a bulk move to where the task is
none, zero = task(title='no priority', projectId=free)['id'], task(title='priority 0', projectId=free, priority=0)['id']
check('priority 0 finds the tasks without one too', sorted(titles(f'projectId={free}&priority=0')), ['no priority', 'priority 0'])
own = ok('POST', f'/projects/{free}/buckets', {'title': 'Mine', 'status': 'open'}, A)['id']; ok('PUT', f'/tasks/{none}', {'bucketId': own}, A)
column = lambda: ok('GET', f'/tasks/{none}', None, A)['bucketId']
ok('POST', '/tasks/bulk', {'ids': [none, zero], 'data': {'projectId': free}}, A); check('a card stays in its column when moved to the project it is in', column(), own)
other = ok('POST', '/projects', {'name': 'Elsewhere'}, A)['id']; ok('POST', '/tasks/bulk', {'ids': [none], 'data': {'projectId': other}}, A); check('...and leaves it with the project', column(), None)

# --- the text of a long checklist
long = task(title='long', isChecklist=True)['id']; [ok('POST', f'/tasks/{long}/checklist', {'title': f'{i} ' + 'x' * 450}, A) for i in range(60)]
text = ok('PUT', f'/tasks/{long}', {'isChecklist': False}, A)['description']; check('a long checklist becomes text', len(text) > 20000, True)
check('...which can be shortened', call('PUT', f'/tasks/{long}', {'description': 'short', 'descriptionWas': text}, A)[0], 200)

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
