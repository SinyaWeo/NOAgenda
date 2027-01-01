#!/usr/bin/env python3
"""
Documents smoke test: Markdown documents of tasks, projects and ideas. Who may read and change them, two people saving
or reordering at once, versions, the trash, what becomes of them with their item, search, public links, API tokens
(also limited ones), approval and undo.

Registers throwaway users: run ONLY against a disposable database, and mind the registration rate limit (10/hour/IP).

Usage:  BASE_URL=http://127.0.0.1:3000 python3 scripts/documents-smoke.py
"""
import json, os, sys, time, urllib.parse, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
results = []
run = str(int(time.time()))[-6:]

def call(method, path, body=None, token=None):
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method)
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
    u = ok('POST', '/users', {'username': n + run, 'email': f'{n}{run}@example.com', 'password': 'password123'})
    t = ok('POST', '/auth/login', {'username': n + run, 'password': 'password123'})['access_token']
    ok('POST', '/user/step-up', {'password': 'password123'}, t)
    return u['id'], t

aid, A = user('dora'); bid, R = user('rene'); cid, W = user('wanda'); _, X = user('xaver')
status = lambda *a: call(*a)[0]
def at_once(*jobs):
    with ThreadPoolExecutor(len(jobs)) as pool: return list(pool.map(lambda j: call(*j), jobs))

project = ok('POST', '/projects', {'name': 'Garden'}, A)['id']
ok('POST', f'/projects/{project}/users', {'userId': bid, 'permission': 'read'}, A)
ok('POST', f'/projects/{project}/users', {'userId': cid, 'permission': 'write'}, A)
task = ok('POST', '/tasks', {'title': 'Beds', 'projectId': project}, A)['id']
P, T = f'/nodes/{project}/documents', f'/nodes/{task}/documents'
new = lambda base, title, content='', token=A: ok('POST', base, {'title': title, 'content': content}, token)
titles = lambda base, token=A: [d['title'] for d in ok('GET', base, None, token)]

# --- who may what
d = new(T, '  Plan  ', '# Plan\r\nDig.')
check('created, trimmed, with plain line ends', (d['title'], d['content'], d['version'], d['createdBy']['id']), ('Plan', '# Plan\nDig.', 1, aid))
check('a list has no texts', 'content' in ok('GET', T, None, R)[0], False)
check('a reader reads', ok('GET', f"{T}/{d['id']}", None, R)['content'], '# Plan\nDig.')
one = f"{T}/{d['id']}"
seen = lambda token, path=one: (lambda d: (d['canWrite'], d['item']['type'], d['item']['title']))(ok('GET', path, None, token))
check('its page says who may change it, and where it belongs', (seen(A), seen(W), seen(R)), ((True, 'task', 'Beds'), (True, 'task', 'Beds'), (False, 'task', 'Beds')))
check('a reader changes nothing (403)', [status('POST', T, {'title': 'x'}, R), status('PUT', one, {'title': 'x'}, R), status('PATCH', one + '/order', {'afterId': None}, R), status('DELETE', one, None, R), status('GET', T + '/trash', None, R)], [403] * 5)
check('a stranger finds nothing (404)', [status('GET', T, None, X), status('GET', one, None, X), status('PUT', one, {'title': 'x'}, X), status('GET', '/nodes/99999999/documents', None, X)], [404] * 4)
check('someone with write access may write into the project itself', new(P, 'Notes', 'by wanda', W)['createdBy']['id'], cid)
check('a document of another item is not there', status('GET', f"{P}/{d['id']}", None, A), 404)
check('blank titles, long texts and unknown fields are refused', [status('POST', T, b, A) for b in ({'title': ' '}, {'title': 'x', 'content': 'x' * 100001}, {'title': 'x', 'nodeId': 1})], [400] * 3)
check('the longest text fits', len(new(P, 'Long', '語' * 100000)['content']), 100000)
ok('DELETE', f"{P}/{ok('GET', P, None, A)[-1]['id']}", None, A)

# --- saving
check('a text needs the version it started from', status('PUT', one, {'content': 'x'}, A), 400)
v2 = ok('PUT', one, {'content': 'Dig deep.', 'versionWas': 1}, W)
check('a new version', (v2['version'], v2['updatedBy']['id']), (2, cid))
s, r = call('PUT', one, {'content': 'Mine', 'versionWas': 1}, A)
check('an older start is a conflict with what is there', (s, r.get('code'), r.get('current'), r.get('version')), (409, 'TEXT_CHANGED', 'Dig deep.', 2))
check('a new title is no conflict', (ok('PUT', one, {'title': 'The plan'}, A)['version'], ok('PUT', one, {'content': 'Dig deeper.', 'versionWas': 2}, W)['version']), (3, 4))
check('saving the same changes nothing', ok('PUT', one, {'content': 'Dig deeper.', 'versionWas': 1}, A)['version'], 4)
both = at_once(*[('PUT', one, {'content': f'Text {i}', 'versionWas': 4}, t) for i, t in enumerate((A, W) * 3)])
check('of six at once one is saved', sorted(s for s, _ in both), [200] + [409] * 5)

# --- versions
h = ok('GET', one + '/history?limit=3', None, R)
check('versions, newest first, by page', ([i['version'] for i in h['items']], h['next'] is not None), ([5, 4, 3], True))
old = ok('GET', f"{one}/history?limit=3&before={h['next']}", None, R)['items'][-1]
check('the first one is kept whole', (old['version'], old['content'], old['actor']['username']), (1, '# Plan\nDig.', 'dora' + run))
check('a reader restores none', status('POST', f"{one}/history/{old['id']}/restore", None, R), 403)
back = ok('POST', f"{one}/history/{old['id']}/restore", None, W)
check('an old one comes back as a new one', (back['title'], back['content'], back['version']), ('Plan', '# Plan\nDig.', 6))
v = back['version']
for i in range(50): v = ok('PUT', one, {'content': f'No. {i}', 'versionWas': v}, A)['version']
def versions():
    out, before = [], ''
    while before is not None:
        h = ok('GET', f'{one}/history?limit=20{before}', None, A); out += h['items']; before = f"&before={h['next']}" if h['next'] else None
    return out
check('fifty are kept', (len(versions()), versions()[0]['version']), (50, v))

# --- order
for t in 'abcd': new(T, t)
ids = {x['title']: x['id'] for x in ok('GET', T, None, A)}
move = lambda t, after, token=A: call('PATCH', f'{T}/{ids[t]}/order', {'afterId': after and ids[after]}, token)
check('new ones go last', titles(T), ['Plan', 'a', 'b', 'c', 'd'])
move('d', None); move('Plan', 'b', W)
check('moved first and in between', titles(T, R), ['d', 'a', 'b', 'Plan', 'c'])
check('after one that is not there', (call('PATCH', f"{T}/{ids['a']}/order", {'afterId': 99999999}, A)[0], call('PATCH', f"{T}/{ids['a']}/order", {}, A)[0], move('a', 'a')[0]), (404, 400, 404))
check('no new version by moving', ok('GET', one, None, A)['version'], v)
for i in range(40): move('abcd'[i % 2], 'd' if i % 2 else None)  # halving the gaps until they are numbered anew
for i in range(60): move('ab'[i % 2], 'd')
check('many moves keep a clear order', titles(T), ['d', 'b', 'a', 'Plan', 'c'])
at_once(*[('PATCH', f'{T}/{ids[t]}/order', {'afterId': ids['Plan']}, u) for t, u in (('a', A), ('b', W), ('c', A), ('d', W))])
places = [x['order'] for x in ok('GET', T, None, A)]
check('moving at once loses nothing and ties nothing', (sorted(titles(T)), titles(T)[0], len(set(places))), (['Plan', 'a', 'b', 'c', 'd'], 'Plan', 5))

# --- trash
ok('DELETE', f"{T}/{ids['b']}", None, W)
check('deleted ones are gone from the list', ('b' in titles(T), status('GET', f"{T}/{ids['b']}", None, A)), (False, 404))
mine = lambda token: [x['title'] for x in ok('GET', '/documents/trash', None, token)]
check('in the trash of whoever deleted or wrote it, and of the item', ('b' in mine(W), 'b' in mine(A), mine(R), titles(T + '/trash', W)), (True, True, [], ['b']))
e = [x for x in ok('GET', '/documents/trash', None, W) if x['title'] == 'b'][0]
check('...saying what it belongs to and who may purge', (e['node'], e['canPurge'], ok('GET', T + '/trash', None, A)[0]['canPurge']), ({'id': task, 'type': 'task', 'title': 'Beds'}, False, True))
check('only the owner purges, and only from the trash', (status('DELETE', f"{T}/{ids['b']}/trash", None, W), status('DELETE', f"{T}/{ids['a']}/trash", None, A)), (403, 404))
ok('POST', f"{T}/{ids['b']}/restore", None, W)
check('restored as the last', titles(T)[-1], 'b')
ok('DELETE', f"{T}/{ids['b']}", None, W); ok('DELETE', f"{T}/{ids['b']}/trash", None, A)
check('purged', (titles(T + '/trash'), status('POST', f"{T}/{ids['b']}/restore", None, A)), ([], 404))

# --- with its item
ok('PATCH', f'/projects/{project}/archive', {}, A)
check('archived: its page says it cannot be changed', seen(A)[0], False)
check('archived: readable, not changeable, not found', (titles(T, R), status('PUT', one, {'title': 'x'}, A), status('DELETE', one, None, W), ok('GET', '/search?q=No.%2049', None, A)['documents']), (titles(T, A), 409, 409, []))
ok('PATCH', f'/projects/{project}/unarchive', {}, A)
ok('DELETE', f"{T}/{ids['a']}", None, A); ok('DELETE', f'/tasks/{task}', None, A)
check('trashed with the task', (status('GET', T, None, A), 'a' in mine(A)), (404, False))
ok('POST', f'/trash/{task}/restore', None, A)
check('...and back with it', (len(titles(T)), 'a' in mine(A)), (3, True))

# --- ideas
team = ok('POST', '/teams', {'name': 'Docs ' + run}, A)['id']
ok('POST', '/team-members', {'teamId': team, 'userId': bid}, A)
idea = ok('POST', '/ideas', {'text': 'Pond\nwith fish', 'projectId': project}, A)['id']
I = f'/ideas/{idea}/documents'
sketch = new(I, 'Sketch', 'koi carp'); new(I, 'Second', 'more')
check('an idea is no node, also for its creator', status('GET', f'/nodes/{idea}/documents', None, A), 404)
check('the project gives nobody its documents', (status('GET', I, None, R), ok('GET', '/search?q=koi', None, R)['documents']), (404, []))
ok('PUT', f'/ideas/{idea}/teams', {'teamIds': [team]}, A)
check('shared: the team reads and finds, no more', (titles(I, R), len(ok('GET', '/search?q=koi', None, R)['documents']), status('PUT', f"{I}/{sketch['id']}", {'title': 'x'}, R), status('GET', I, None, W)), (['Sketch', 'Second'], 1, 403, 404))
member = [m for m in ok('GET', f'/team-members?teamId={team}', None, A) if m['user']['id'] == bid][0]['id']
ok('DELETE', f'/team-members/{member}', None, R)
check('...until they leave', status('GET', I, None, R), 404)
made_task = ok('POST', f'/ideas/{idea}/convert', {'to': 'task'}, A)['id']
check('converted: copied with the order, readable in the project', (titles(f'/nodes/{made_task}/documents', R), status('GET', I, None, A)), (['Sketch', 'Second'], 404))
ok('POST', f'/ideas/{idea}/restore', None, A)
check('the idea brought back has its own', titles(I), ['Sketch', 'Second'])

# --- search
new(T, 'Compost', 'Turn it in spring'); new(P, 'Calendar', 'In spring: 100% compost, see ' + 'x ' * 200)
find = lambda q, token=A: [(x['title'], x['node']['id']) for x in ok('GET', '/search?q=' + urllib.parse.quote(q), None, token)['documents']]
check('titles first, every word counts', (find('compost'), find('spring turn'), find('compost', X)), ([('Compost', task), ('Calendar', project)], [('Compost', task)], []))
check('signs of the database are plain text', find('100% com'), [('Calendar', project)])
check('a short piece of the text', len(ok('GET', '/search?q=calendar', None, A)['documents'][0]['excerpt']) <= 160, True)

# --- public links
link = lambda **k: ok('POST', '/share-links', {'nodeId': project, 'acknowledged': True, **k}, A)['rawToken']
plain, full = link(), link(includesDocuments=True)
check('a link shows none unless it says so', (ok('POST', '/shared', {'token': plain})['documents'], status('POST', '/shared/document', {'token': plain, 'documentId': ids['Plan']})), ([], 404))
shown = ok('POST', '/shared', {'token': full})['documents']
check('with them: titles, without texts or people', (sorted(shown[0]), {'Plan', 'Notes', 'Calendar'} <= {x['title'] for x in shown}), (['id', 'nodeId', 'title'], True))
text = ok('POST', '/shared/document', {'token': full, 'documentId': ids['Plan']})
check('the text of one', (sorted(text), text['content']), (['content', 'id', 'title'], 'No. 49'))
outside = new(f"/nodes/{ok('POST', '/tasks', {'title': 'Mine'}, A)['id']}/documents", 'Private', 'x')['id']
check('not of an idea, of something else, nor deleted', [status('POST', '/shared/document', {'token': full, 'documentId': i}) for i in (sketch['id'], outside, ids['a'])], [404] * 3)

# --- API tokens
token = lambda scope, **k: ok('POST', '/tokens', {'name': scope, 'scope': scope, **k}, A)
add, free = token('add')['rawToken'], token('delete', approvalKinds=[])
F = free['rawToken']
mid = new(T, 'By an agent', 'one', add)['id']
check('an add token adds and changes nothing', (status('PUT', f'{T}/{mid}', {'title': 'x'}, add), status('DELETE', f'{T}/{mid}', None, add)), (403, 403))
strict = token('delete')['rawToken']
s, r = call('DELETE', f'{T}/{mid}', None, strict)
check('deleting waits for approval', (s, r.get('approvalRequired'), 'By an agent' in titles(T)), (202, True, True))
p = [x for x in ok('GET', '/approvals', None, A) if x['id'] == r['proposalId']][0]
check('...saying which document of what', (p['summary']['document'], p['summary']['item']['title']), ('By an agent', 'Beds'))
ok('PUT', f'{T}/{mid}', {'content': 'two', 'versionWas': 1}, A)
s, r = call('POST', f"/approvals/{p['id']}/approve", None, A)
check('...and is refused once it was changed', (s, 'By an agent' in titles(T)), (409, True))
s, r = call('DELETE', f'{T}/{mid}', None, strict); ok('POST', f"/approvals/{r['proposalId']}/approve", None, A)
check('approved', 'By an agent' in titles(T), False)
check('never for good', status('DELETE', f'{T}/{mid}/trash', None, F), 403)

before = (titles(T), ok('GET', f"{T}/{ids['Plan']}", None, A)['content'], titles(I))
made = new(T, 'Agent', 'x', F)['id']
now = ok('GET', f"{T}/{ids['Plan']}", None, A)['version']
ok('PUT', f"{T}/{ids['Plan']}", {'content': 'overwritten', 'title': 'Other', 'versionWas': now}, F)
ok('PATCH', f"{T}/{ids['Plan']}/order", {'afterId': made}, F)
second = [x['id'] for x in ok('GET', I, None, A) if x['title'] == 'Second'][0]
ok('DELETE', f'{I}/{second}', None, F)
time.sleep(.5)
items = ok('GET', f"/tokens/{free['id']}/undo", None, A)['items']
done = ok('POST', f"/tokens/{free['id']}/undo", {'entryIds': [i['entry']['id'] for i in items]}, A)
check('everything a token did is undone', ([i['status'] for i in (done if isinstance(done, list) else done['items'])], (titles(T), ok('GET', f"{T}/{ids['Plan']}", None, A)['content'], titles(I))), (['done'] * 4, before))

limited = ok('POST', '/tokens', {'name': 'limited', 'scope': 'write', 'limited': True, 'projects': [{'projectId': project, 'scope': 'write', 'comment': False}]}, A)['rawToken']
check('a limited token: its project only, no ideas', (titles(T, limited) == titles(T), status('GET', f'/nodes/{outside}/documents', None, limited), status('GET', I, None, limited), [i for _, i in find('koi', limited)] == [made_task], status('GET', '/documents/trash', None, limited)), (True, 404, 403, True, 403))

log = ok('GET', f'/activity?nodeId={task}', None, R)['items']
check('the history names documents, never their text', (any(x['action'] == 'task.document_changed' for x in log), 'overwritten' in json.dumps(log)), (True, False))
check('nor those of an idea in its project', 'idea.document_changed' in json.dumps(ok('GET', f'/activity?projectId={project}', None, A)), False)

print(f'{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
