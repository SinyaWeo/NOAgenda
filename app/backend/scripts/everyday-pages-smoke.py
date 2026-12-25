#!/usr/bin/env python3
"""
Everyday pages smoke test: ideas shared with a team their author leaves, one idea converted several times at once, what a
move on the mind map would open or close, who can restore from the archive, what must come back from the trash first,
calendar links of projects that are gone, and who may be given a project.

Registers four throwaway users (olga, bob, rita, ivan): run ONLY against a disposable database, and mind the
registration rate limit (10/hour/IP). The administrator's part needs SQL_CMD (how to run SQL, e.g. "mysql ... -N").

Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD="..." python3 scripts/everyday-pages-smoke.py
"""
import json, os, shlex, subprocess, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ.get('SQL_CMD')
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

def together(*calls):
    with ThreadPoolExecutor(len(calls)) as ex: return [f.result() for f in [ex.submit(call, *c) for c in calls]]

oid, O = user('olga'); bid, Bo = user('bob'); rid, Re = user('rita'); iid, _ = user('ivan')
status = lambda *a: call(*a)[0]
project = lambda t, **k: ok('POST', '/projects', k, t)['id']
task = lambda t, **k: ok('POST', '/tasks', k, t)['id']
idea = lambda t, **k: ok('POST', '/ideas', k, t)['id']

# --- an idea shared with a team its author leaves
team = ok('POST', '/teams', {'name': 'Team'}, O)['id']; other = ok('POST', '/teams', {'name': 'Other'}, O)['id']
join = lambda t=team: ok('POST', '/team-members', {'teamId': t, 'userId': bid}, O)
def leave(t=team):
    mine = [m['id'] for m in ok('GET', f'/team-members?teamId={t}', None, Bo) if m['user']['id'] == bid]
    return ('DELETE', f'/team-members/{mine[0]}', None, Bo)
sees = lambda i, t: i in [x['id'] for x in ok('GET', '/ideas', None, t)]
teams_of = lambda i: next(x['sharedTeamIds'] for x in ok('GET', '/ideas', None, Bo) if x['id'] == i)
join(); join(other)
mine = idea(Bo, text='For the team'); theirs = idea(O, text='Olga shares this')
ok('PUT', f'/ideas/{mine}/teams', {'teamIds': [team, other]}, Bo); ok('PUT', f'/ideas/{theirs}/teams', {'teamIds': [team]}, O)
check('a shared idea is seen by the team', (sees(mine, O), sees(theirs, Bo)), (True, True))
ok(*leave())
check('leaving ends the sharing with that team, not with others', teams_of(mine), [other])
check('...ideas of those who stay remain shared', next(x['sharedTeamIds'] for x in ok('GET', '/ideas', None, O) if x['id'] == theirs), [team])
ok(*leave(other))
check('...and nobody there reads it any more', (sees(mine, O), sees(theirs, Bo)), (False, False))
check('a team one is not in cannot be picked', status('PUT', f'/ideas/{mine}/teams', {'teamIds': [team]}, Bo), 403)
left = []
for _ in range(10):
    join(); together(leave(), ('PUT', f'/ideas/{mine}/teams', {'teamIds': [team]}, Bo)); left += teams_of(mine)
check('sharing at the very moment of leaving leaves nothing behind', left, [])

# --- converting
for to, listing in (('task', '/tasks'), ('project', '/projects')):
    text = f'Convert me {to}'; i = idea(O, text=text)
    codes = sorted(s for s, _ in together(*[('POST', f'/ideas/{i}/convert', {'to': to}, O)] * 4))
    made = [x for x in ok('GET', listing, None, O) if (x.get('name') or x.get('title')) == text]
    check(f'four clicks at once make one {to}', (codes, len(made)), ([201, 404, 404, 404], 1))
    if to == 'task': check('...assigned to its author', [a['user']['id'] for a in ok('GET', f"/tasks/{made[0]['id']}/assignees", None, O)], [oid])
    check('...and the idea is in the trash, from where it comes back', status('POST', f'/ideas/{i}/restore', {}, O), 201)
i = idea(O, text='Keep me')
check('null does not clear a text', [status('PUT', f'/ideas/{i}', {f: None}, O) for f in ('text', 'done', 'inbox', 'projectId')], [400, 400, 400, 200])

# --- what a move would open or close
own = project(O, name='Own'); shared = project(O, name='Shared'); foreign = project(Bo, name='Foreign')
ok('POST', f'/projects/{shared}/users', {'userId': rid, 'permission': 'read'}, O)
t1 = task(O, title='private', projectId=own); t2 = task(O, title='seen', projectId=shared)
move = lambda n, to, t=O: call('GET', f'/nodes/{n}/move-check' + (f'?parentId={to}' if to else ''), None, t)
check('a move into a shared project opens it', move(t1, shared), (200, {'opens': True, 'closes': False}))
check('...out of it closes it', move(t2, own), (200, {'opens': False, 'closes': True}))
check('...within one place changes nothing', move(t2, shared), (200, {'opens': False, 'closes': False}))
check('a project of one\'s own the same way', (move(own, shared)[1], move(own, None)[1]), ({'opens': True, 'closes': False}, {'opens': False, 'closes': False}))
check('it is refused where the move is', [move(t1, foreign)[0], move(t2, None, Re)[0], move(t1, None, Re)[0], move(own, own)[0]], [404, 403, 404, 400])
check('...and it moves nothing', [ok('GET', f'/tasks/{t}', None, O)['parentId'] for t in (t1, t2)], [own, shared])

# --- archive and trash
a = task(O, title='archived', projectId=shared); ok('PATCH', f'/nodes/{a}/archive', {}, O)
access = lambda t: [x.get('access') for x in ok('GET', '/tasks?archived=only', None, t) if x['id'] == a]
check('the archive says who may restore a task', (access(O), access(Re)), (['admin'], ['read']))
box = project(O, name='Box'); inner = task(O, title='inner', projectId=box)
ok('DELETE', f'/tasks/{inner}', None, O); time.sleep(1.1)
entry = lambda: next(e for e in ok('GET', '/trash', None, O) if e['id'] == inner)
check('its project is live', entry()['trashedParent'], None)
ok('DELETE', f'/projects/{box}', None, O)
check('the trash names what must come back first', entry()['trashedParent'], {'id': box, 'title': 'Box'})
check('...it does', status('POST', f'/trash/{inner}/restore', {}, O), 409)
ok('POST', f'/trash/{box}/restore', {}, O)
check('...and then the rest', (entry()['trashedParent'], status('POST', f'/trash/{inner}/restore', {}, O)), (None, 201))

# --- calendar links
feeds = lambda t: {f['name']: f['project'] for f in ok('GET', '/calendar-feeds', None, t)}
for n, p in (('all', None), ('shared', shared), ('box', box)):
    ok('POST', '/calendar-feeds', {'name': n, **({'projectId': p} if p else {})}, O)
ok('POST', '/calendar-feeds', {'name': 'rita', 'projectId': shared}, Re)
ok('PATCH', f'/projects/{shared}/archive', {}, O); ok('DELETE', f'/projects/{box}', None, O)
check('a calendar link names its project, archived too, but not a deleted one', feeds(O), {'all': None, 'shared': {'id': shared, 'name': 'Shared', 'archived': True}, 'box': None})
ok('PATCH', f'/projects/{shared}/unarchive', {}, O); ok('DELETE', f'/projects/{shared}/users/{rid}', None, O)
check('...nor one the user cannot open any more', feeds(Re), {'rita': None})

# --- days before an account is deleted
check('the page can say how long a deletion waits', ok('GET', '/auth/config')['deletionGraceDays'], int(os.environ.get('ACCOUNT_DELETION_GRACE_DAYS') or 7))

# --- who may be given a project (administrator)
# --- the archive: public links of what was in the trash; the deadline of a project
yard = project(O, name='Yard'); t = task(O, title='linked', projectId=yard)
raw = ok('POST', '/share-links', {'nodeId': t, 'acknowledged': True}, O)['rawToken']; shown = lambda: status('POST', '/shared', {'token': raw})
first = shown(); ok('DELETE', f'/tasks/{t}', None, O); [ok('PATCH', f'/projects/{yard}/{v}', {}, O) for v in ('archive', 'unarchive')]; ok('POST', f'/trash/{t}/restore', {}, O)
check('archiving a project ends the public links of its deleted tasks too', (first < 300, shown()), (True, 404))
late = task(O, title='late', projectId=yard, dueDate='2027-06-30'); sub = project(O, name='Shed', parentId=yard); task(O, title='late too', projectId=sub, dueDate='2027-06-30')
early = lambda: status('PUT', f'/projects/{yard}', {'dueDate': '2027-06-01'}, O)
check('a deadline before an open task is refused', early(), 400)
ok('PATCH', f'/nodes/{late}/archive', {}, O); ok('PATCH', f'/projects/{sub}/archive', {}, O); check('...archived ones do not count', early(), 200)

if SQL:
    sql = lambda q: subprocess.run(shlex.split(SQL), input=q, text=True, check=True, capture_output=True)
    sql(f"UPDATE users SET role = 'admin' WHERE id = {oid}; UPDATE users SET invitedAt = NOW(), isEmailConfirmed = 0 WHERE id = {iid};")
    A = ok('POST', '/auth/login', {'username': 'olga' + run, 'password': 'password123'})['access_token']
    ok('POST', '/user/step-up', {'password': 'password123'}, A)
    give = lambda to: status('POST', f'/admin/projects/{foreign}/transfer', {'toUserId': to, 'reason': 'smoke test'}, A)
    check('an invitation nobody accepted is given no project', (give(iid), status('DELETE', f'/admin/users/{bid}?transferProjectsTo={iid}', None, A)), (400, 400))
    check('...and nothing is deleted', status('GET', f'/projects/{foreign}', None, Bo), 200)
    sql(f'UPDATE users SET isEmailConfirmed = 1 WHERE id = {iid};')
    check('once activated it is', give(iid), 200)
else: print('SKIP the administrator part (no SQL_CMD)')

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
