#!/usr/bin/env python3
"""
Collaboration smoke test: several people on one task. What a reader is offered, assigning (who is offered, two at
once, someone who lost access), comments (who hears of them, editing, removing somebody else's), the same text edited
by two, whose reminder it is, relations told from both ends, versions of a checklist, leaving a team or a project, and
what the history names.

Registers four throwaway users (olga, bob, rita, mia): run ONLY against a disposable database, and mind the
registration rate limit (10/hour/IP).

Usage:  BASE_URL=http://127.0.0.1:3000 python3 scripts/collaboration-smoke.py
"""
import json, os, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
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

def note(token):
    time.sleep(.6)  # notifications and history are written after the answer
    return [x['type'] for x in ok('GET', '/notifications', None, token)]

def history(node, token, part=''):
    time.sleep(.6)
    return [a for a in ok('GET', f'/activity?nodeId={node}&limit=50', None, token)['items'] if part in a['action']]

def user(n):
    u = ok('POST', '/users', {'username': n + run, 'email': f'{n}{run}@example.com', 'password': 'password123', 'timezone': 'Europe/Prague'})
    return u['id'], ok('POST', '/auth/login', {'username': n + run, 'password': 'password123'})['access_token']

oid, O = user('olga'); bid, Bo = user('bob'); rid, Re = user('rita'); mid, M = user('mia')
project = lambda t, **k: ok('POST', '/projects', k, t)['id']
task = lambda t, **k: ok('POST', '/tasks', k, t)['id']
status = lambda *a: call(*a)[0]
P = project(O, name='Shared')
for u, p in ((bid, 'write'), (rid, 'read')): ok('POST', f'/projects/{P}/users', {'userId': u, 'permission': p}, O)
T = task(O, title='Task', description='v1', projectId=P)

# --- labels
secret = ok('POST', '/labels', {'title': 'Private matter'}, Bo)['id']; own = task(O, title='Own')
check('taking off a label that is not there says nothing', status('DELETE', f'/tasks/{own}/labels/{secret}', None, O), 200)
check('...and does not name it in the history', [a['changes'] for a in history(own, O, 'label')], [])

# --- what the task page offers
check('each sees what they may do', [ok('GET', f'/tasks/{T}', None, t)['access'] for t in (O, Bo, Re)], ['admin', 'write', 'read'])

# --- assigning
offered = lambda node, t: sorted(u['username'][:-6] for u in ok('GET', f'/teams/assignable-users?nodeId={node}', None, t))
check('whoever may write is offered everybody with access', (offered(T, O), offered(P, Bo)), (['bob', 'rita'], ['olga', 'rita']))
check('a reader is told nothing, a stranger 404', (offered(T, Re), status('GET', f'/teams/assignable-users?nodeId={T}', None, M)), ([], 404))
assign = lambda who, t=O: status('POST', f'/tasks/{T}/assignees', {'userId': who}, t)
on = lambda: [(a['user']['username'][:-6], a['canOpen']) for a in ok('GET', f'/tasks/{T}/assignees', None, O)]
bad = 0
for _ in range(10):
    with ThreadPoolExecutor(2) as ex: list(ex.map(assign, (bid, rid)))
    bad += len(on()) != 1
check('two people assigning at once leave one assignee', bad, 0)
assign(rid); before = note(Re).count('task_assigned'); assign(rid)
check('assigning the same person again tells them nothing', note(Re).count('task_assigned'), before)
assign(bid); ok('DELETE', f'/projects/{P}/users/{bid}', None, O)
check('someone who lost access is marked', on(), [('bob', False)])
ok('POST', f'/projects/{P}/users', {'userId': bid, 'permission': 'write'}, O); check('...until they have it again', on(), [('bob', True)])
ok('DELETE', f'/tasks/{T}/assignees/{bid}', None, O); ok('DELETE', f'/tasks/{T}/assignees/{oid}', None, O)

# --- comments
say = lambda t, text: ok('POST', '/comments', {'taskId': T, 'content': text}, t)['id']
c1 = say(Bo, 'question'); had = note(Bo).count('task_comment'); c2 = say(O, 'answer')
check('whoever joined the discussion hears the answer', note(Bo).count('task_comment'), had + 1)
check('...the author of it does not', note(O).count('task_comment'), 1)
ok('PUT', f'/comments/{c1}', {'content': 'question\nin two lines'}, Bo)
listed = ok('GET', f'/comments?taskId={T}', None, Re)
check('in order, and an edit is marked', [(c['content'], c['editedAt'] is not None) for c in listed], [('question\nin two lines', True), ('answer', False)])
check('nobody edits another one\'s', [status('PUT', f'/comments/{c1}', {'content': 'x'}, t) for t in (O, Re, M)], [403, 403, 404])
check('only whoever manages the task removes another one\'s', [status('DELETE', f'/comments/{i}', None, t) for i, t in ((c2, Bo), (c1, Re), (c1, M), (c1, O))], [403, 403, 404, 200])
check('...which the history says', [a['changes'] for a in history(T, O, 'comment.deleted')], [{'author': {'from': 'bob' + run, 'to': None}}])

# --- one text, two people
edit = lambda t, text, was: call('PUT', f'/tasks/{T}', {'description': text, 'descriptionWas': was}, t)
check('the first save goes through', edit(Bo, 'by bob', 'v1')[0], 200)
s, r = edit(O, 'by olga', 'v1')
check('the second is refused, with the text it has now', (s, r.get('code'), r.get('current')), (409, 'TEXT_CHANGED', 'by bob'))
check('...and goes through once she has seen it', edit(O, 'by olga', 'by bob')[0], 200)
wins = []
for i in range(8):
    was = ok('GET', f'/tasks/{T}', None, O)['description']
    with ThreadPoolExecutor(2) as ex: wins.append(sorted(ex.map(lambda p: edit(p[0], p[1] + str(i), was)[0], ((O, 'a'), (Bo, 'b')))))
check('at the same moment exactly one of them', wins, [[200, 409]] * 8)
check('a project the same way', [call('PUT', f'/projects/{P}', {'description': d, 'descriptionWas': w}, O)[0] for d, w in (('one', ''), ('two', ''), ('two', 'one'))], [200, 409, 200])

# --- reminders
rem = {t: ok('POST', f'/tasks/{T}/reminders', {'reminderDate': '2031-03-01T08:00:00Z'}, t)['id'] for t in (O, Bo)}
check('each reminder says whose it is', sorted(x['owner']['username'][:-6] for x in ok('GET', f'/tasks/{T}/reminders', None, Re)), ['bob', 'olga'])
check('only that person removes it', [status('DELETE', f'/tasks/{T}/reminders/{rem[O]}', None, t) for t in (Bo, O)], [403, 200])

# --- relations
a, b = task(O, title='A'), task(O, title='B'); sub = task(O, title='Sub', parentTaskId=a)
rel = lambda x, y, kind: status('POST', f'/tasks/{x}/relations', {'relatedTaskId': y, 'kind': kind}, O)
check('a relation is stored once, whichever end it is told from', [rel(a, b, 'blocks'), rel(b, a, 'blocked_by'), rel(a, b, 'related'), rel(b, a, 'related')], [201, 409, 201, 409])
race = [task(O, title=f'R{i}') for i in range(2)]
with ThreadPoolExecutor(2) as ex: got = sorted(ex.map(lambda p: rel(*p), ((race[0], race[1], 'related'), (race[1], race[0], 'related'))))
check('...also at the same moment', got, [201, 409])
check('a task cannot block its own subtask, the subtask may hold it up', (rel(a, sub, 'blocks'), rel(sub, a, 'blocks')), (400, 201))
ok('DELETE', f'/tasks/{b}/relations/blocked_by/{a}', None, O)
check('it can be removed from the other end', [r['kind'] for r in ok('GET', f'/tasks/{b}/relations', None, O)], ['related'])

# --- versions of a task that became a checklist
v = task(O, title='List', description='the text'); time.sleep(.6)
ok('PUT', f'/tasks/{v}', {'isChecklist': True}, O); ok('POST', f'/tasks/{v}/checklist', {'title': 'extra'}, O); time.sleep(.6)
revs = lambda: ok('GET', f'/node-revisions?nodeId={v}', None, O)['items']
ok('POST', f"/node-revisions/{revs()[-1]['id']}/restore", {}, O); now = ok('GET', f'/tasks/{v}', None, O); time.sleep(.6)
check('restoring a text turns the checklist back into it', (now['isChecklist'], now['description']), (False, 'the text'))
check('...and the items are a version of their own', any('extra' in (r['description'] or '') for r in revs()), True)

# --- what the history names
hidden = project(O, name='Hidden'); ok('PUT', f'/tasks/{T}', {'priority': 0}, O)
ok('PATCH', f'/nodes/{T}/move', {'parentId': hidden}, O); ok('PATCH', f'/nodes/{T}/move', {'parentId': P}, O)
moves = lambda t: [e.get('parents') for e in history(T, t, 'updated') if 'parentId' in (e['changes'] or {})]
check('a move names its places', moves(O), [{str(P): 'Shared', str(hidden): 'Hidden'}] * 2)
check('...only those the reader can open', moves(Re), [{str(P): 'Shared'}] * 2)
check('no priority set to none is no change', [e for e in history(T, O, 'updated') if 'priority' in (e['changes'] or {})], [])
check('null takes a task out of its project', (ok('PUT', f'/tasks/{T}', {'projectId': None}, O)['parentId'], ok('PUT', f'/tasks/{T}', {'projectId': P}, O)['parentId']), (None, P))

# --- teams and leaving
team = ok('POST', '/teams', {'name': 'Team'}, O)['id']; ok('POST', '/team-members', {'teamId': team, 'userId': mid}, O)
check('being added to a team is announced', note(M), ['team_added'])
members = {m['user']['id']: m['id'] for m in ok('GET', f'/team-members?teamId={team}', None, M)}
check('a member removes nobody but themselves', [status('DELETE', f'/team-members/{members[u]}', None, M) for u in (oid, mid)], [403, 200])
check('the last manager stays', status('DELETE', f'/team-members/{members[oid]}', None, O), 400)
check('whether there is a share to give up', [ok('GET', f'/projects/{P}', None, t).get('canLeave') for t in (O, Re)], [None, True])
check('anybody leaves a project, nobody takes others along', [status('DELETE', f'/projects/{P}/users/{u}', None, Re) for u in (bid, rid)], [403, 200])
check('...and is out', status('GET', f'/projects/{P}', None, Re), 404)

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
