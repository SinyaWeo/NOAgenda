#!/usr/bin/env python3
"""
Smoke test of the MCP server (POST /mcp) against a running API and a real database.

Checks who may connect (API tokens only), that a read-only token gets no write tools, that the
tools do what they say, that dates follow the user's time zone, and that one user's agent cannot
reach another user's data.

!! Run ONLY against a disposable database: it registers users and creates data.

Usage:  BASE_URL=http://127.0.0.1:3000 [SQL_CMD=...] python3 scripts/mcp-smoke.py
"""
import json, os, subprocess, sys, urllib.error, urllib.request
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
results = []

def http(method, path, body=None, token=None, headers=None):
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method)
    req.add_header('Content-Type', 'application/json')
    for k, v in (headers or {}).items(): req.add_header(k, v)
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r: status, text = r.status, r.read().decode()
    except urllib.error.HTTPError as e: status, text = e.code, e.read().decode()
    if text.startswith(('event:', 'data:', ':', 'id:')):  # a one-message event stream
        text = [l[5:].strip() for l in text.splitlines() if l.startswith('data:') and l[5:].strip()][-1]
    try: return status, json.loads(text) if text else None
    except ValueError: return status, text

def check(name, got, want):
    ok = got == want
    results.append(ok); print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  (got {got}, want {want})'))

def rpc(token, method, params=None, headers=None):
    return http('POST', '/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}}, token,
                {'Accept': 'application/json, text/event-stream', **(headers or {})})

def tool(token, name, /, **args):
    """(ok, data or error message) of one tool call."""
    s, r = rpc(token, 'tools/call', {'name': name, 'arguments': args})
    if s != 200 or 'result' not in r: return False, r
    text = r['result']['content'][0]['text']
    return (False, text) if r['result'].get('isError') else (True, json.loads(text))

def user(n, **profile):
    s, u = http('POST', '/users', {'username': n, 'email': n + '@example.com', 'password': 'password123', **profile}); assert s == 201, (s, u)
    s, l = http('POST', '/auth/login', {'username': n, 'password': 'password123'}); assert s == 200, (s, l)
    jwt = l['access_token']
    tokens = {}
    for scope in ('read', 'add', 'write', 'delete'):
        s, t = http('POST', '/tokens', {'name': scope, 'scope': scope}, jwt); assert s == 201, (s, t)
        tokens[scope] = t['rawToken']
    return u['id'], jwt, tokens

aid, ajwt, A = user('mcpanna', timezone='Europe/Prague')
bid, bjwt, M = user('mcpbert')
W, R, D = A['write'], A['read'], A['delete']
hello = {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'smoke', 'version': '1'}}

# Who may connect
check('no token is refused', rpc(None, 'initialize', hello)[0], 401)
check('a made-up token is refused', rpc('noa_' + 'x' * 40, 'initialize', hello)[0], 401)
check('a browser session is refused', rpc(ajwt, 'initialize', hello)[0], 403)
check('a page of another site is refused', rpc(W, 'initialize', hello, {'Origin': 'https://evil.example'})[0], 403)
check('GET is not offered', http('GET', '/mcp', token=W, headers={'Accept': 'text/event-stream'})[0], 405)
s, r = rpc(R, 'initialize', hello)
check('a read-only token connects', (s, r['result']['serverInfo']['name']), (200, 'noagenda'))
check('...and is told it is read-only', 'read-only' in r['result']['instructions'], True)

# Tools by scope
names = lambda t: {x['name']: x for x in rpc(t, 'tools/list')[1]['result']['tools']}
rt, wt = names(R), names(W)
check('a read-only token sees only reading tools', all(t['annotations']['readOnlyHint'] for t in rt.values()), True)
check('a read & write token sees more', set(rt) < set(wt) and 'create_task' in wt, True)
at, dt = names(A['add']), names(D)
check('an add token can create but not change', (set(rt) < set(at) < set(wt), 'create_task' in at, 'update_task' in at, 'add_comment' in at), (True, True, False, False))
check('only an archive & delete token can delete', ('delete_task' in wt, set(dt) - set(wt)), (False, {'delete_task'}))
check('a read-only token cannot call a write tool', tool(R, 'create_task', title='no')[0], False)
check('a read-only token still cannot POST elsewhere', http('POST', '/tasks', {'title': 'no'}, R)[0], 403)

# Tasks
ok, me = tool(R, 'get_current_user'); check('the user and zone are reported', (me['username'], me['timeZone']), ('mcpanna', 'Europe/Prague'))
ok, p = tool(W, 'create_project', name='Launch', dueDate='2030-12-31'); check('create a project', (ok, p.get('dueDate')), (True, '2030-12-31'))
ok, t = tool(W, 'create_task', title='Write plan', projectId=p['id'], dueDate='2030-07-01', priority=3)
check('create a task with a whole-day date', (ok, t['dueDate'], t['projectId'], t['parentTaskId']), (True, '2030-07-01', p['id'], None))
s, raw = http('GET', f"/tasks/{t['id']}", None, ajwt); check('...stored as noon in Prague', (raw['dueDate'], raw['dueHasTime']), ('2030-07-01T10:00:00.000Z', False))
ok, sub = tool(W, 'create_task', title='Outline', parentTaskId=t['id'], dueDate='2030-07-01T09:30')
check('create a subtask with a time', (ok, sub['dueDate'], sub['parentTaskId'], sub['projectId']), (True, '2030-07-01T09:30', t['id'], p['id']))
ok, l = tool(R, 'list_tasks', dueAfter='2030-07-01', dueBefore='2030-07-01'); check('a day as a range finds both', sorted(x['id'] for x in l['tasks']), sorted([t['id'], sub['id']]))
ok, l = tool(R, 'list_tasks', search='outl'); check('search', [x['id'] for x in l['tasks']], [sub['id']])
ok, l = tool(R, 'list_tasks', projectId=p['id'], limit=1); check('paging', (len(l['tasks']), l['mayHaveMore']), (1, True))
ok, r = tool(W, 'update_task', taskId=t['id'], dueDate=None, title='Write the plan'); check('rename and clear the date', (ok, r['title'], r['dueDate'], r['priority']), (True, 'Write the plan', None, 3))
ok, r = tool(W, 'update_task', taskId=t['id'], status='done'); check('complete', (ok, r['status']), (True, 'done'))
check('an empty update is explained', tool(W, 'update_task', taskId=t['id']), (False, 'Nothing to change'))
check('30 February is explained', tool(W, 'create_task', title='x', dueDate='2030-02-30'), (False, '"2030-02-30" is not a valid date'))
check('an unknown field is refused', tool(W, 'create_task', title='x', ownerId=bid)[0], False)
ok, rep = tool(W, 'create_task', title='Water plants', dueDate='2030-07-01', repeat={'mode': 'weekly', 'every': 1, 'weekdays': [4, 1]})
ok, r = tool(R, 'get_task', taskId=rep['id']); check('a repeat rule', (ok, r['repeat']['mode'], r['repeat']['weekdays']), (True, 'weekly', '1,4'))
ok, r = tool(W, 'update_task', taskId=rep['id'], status='done'); check('completing it starts the next cycle', (r['status'], r['dueDate']), ('open', '2030-07-04'))
ok, r = tool(W, 'update_task', taskId=rep['id'], repeat=None); check('repeating is switched off', (ok, 'repeats' in r), (True, False))
ok, r = tool(W, 'update_task', taskId=rep['id'], projectId=p['id']); check('move into a project', (ok, r['projectId']), (True, p['id']))
ok, r = tool(W, 'update_task', taskId=rep['id'], toPersonal=True); check('...and out again', (ok, r['projectId']), (True, None))

# Around a task
tool(W, 'add_comment', taskId=t['id'], content='Done on time')
ok, lab = tool(W, 'create_label', title='agent', color='#112233')
ok, r = tool(W, 'change_task_labels', taskId=t['id'], add=[lab['id']]); check('add a label', [x['title'] for x in r['labels']], ['agent'])
ok, c = tool(W, 'create_task', title='Packing', isChecklist=True)
ok, r = tool(W, 'add_checklist_items', taskId=c['id'], items=['Socks', 'Passport']); check('checklist items', (ok, [i['title'] for i in r['items']]), (True, ['Socks', 'Passport']))
ok, r = tool(W, 'update_checklist_item', taskId=c['id'], itemId=r['items'][0]['id'], done=True); check('tick one', (ok, r['done'], r['total']), (True, 1, 2))
ok, r = tool(R, 'get_task', taskId=c['id']); check('get_task shows the items', [i['done'] for i in r['checklistItems']], [True, False])
ok, r = tool(R, 'get_task', taskId=t['id'])
check('get_task shows everything around it', (r['comments'][0]['content'], r['labels'][0]['title'], r['assignee']['username'], r['subtasks'][0]['title'], r['projectDueDate']), ('Done on time', 'agent', 'mcpanna', 'Outline', '2030-12-31'))
ok, r = tool(W, 'change_task_labels', taskId=t['id'], remove=[lab['id']]); check('remove the label', r['labels'], [])
ok, r = tool(W, 'assign_task', taskId=t['id'], userId=None); check('remove the assignee', (ok, tool(R, 'get_task', taskId=t['id'])[1]['assignee']), (True, None))
check('people to assign', tool(R, 'list_assignable_users', taskOrProjectId=p['id'])[0], True)
check('a project id is no task', tool(R, 'get_task', taskId=p['id'])[0], False)
ok, l = tool(R, 'list_projects', search='laun'); check('projects with counts', (l['projects'][0]['name'], l['projects'][0]['tasks']['total'] >= 1), ('Launch', True))
ok, r = tool(W, 'update_project', projectId=p['id'], description='Big one'); check('update a project', (ok, tool(R, 'get_project', projectId=p['id'])[1]['description']), (True, 'Big one'))
check('labels include the built-in ones', len(tool(R, 'list_labels')[1]['labels']) > 1, True)

# Ideas
ok, i = tool(W, 'create_idea', text='Try paragliding\nsomewhere warm', inbox=True); check('an idea in the Inbox', (ok, i['inbox']), (True, True))
ok, r = tool(W, 'update_idea', ideaId=i['id'], projectId=p['id']); check('attach it to a project', (ok, r['project']['id']), (True, p['id']))
check('list ideas', [x['id'] for x in tool(R, 'list_ideas')[1]['ideas']], [i['id']])
ok, r = tool(W, 'convert_idea', ideaId=i['id'], to='task'); check('turn it into a task', (ok, tool(R, 'get_task', taskId=r['id'])[1]['title']), (True, 'Try paragliding'))

# Another user's agent: everything is as if it did not exist
missing = (False, 'Not found (it does not exist, or you have no access to it)')
check('bert cannot read the task', tool(M['write'], 'get_task', taskId=t['id']), missing)
check('...change it', tool(M['write'], 'update_task', taskId=t['id'], title='mine'), missing)
check('...delete it', tool(M['delete'], 'delete_task', taskId=t['id']), missing)
check('...comment on it', tool(M['write'], 'add_comment', taskId=t['id'], content='hi'), missing)
check('...read the project', tool(M['write'], 'get_project', projectId=p['id']), missing)
check('...or add to it', tool(M['write'], 'create_task', title='x', projectId=p['id'])[0], False)
check('...or see it in lists', (tool(M['read'], 'list_tasks')[1]['tasks'], tool(M['read'], 'list_projects')[1]['projects']), ([], []))

# The activity log names the agent by its token
import time; time.sleep(1)  # activity is written asynchronously
http('PUT', f"/tasks/{t['id']}", {'title': 'By hand'}, ajwt); time.sleep(1)
s, log = http('GET', f"/activity?nodeId={t['id']}", None, ajwt)
check('a change made in the app carries no token', log['items'][0]['actor'], {'id': aid, 'username': 'mcpanna', 'apiToken': None})
check("everything the agent did carries its token's name", ({e['actor']['apiToken'] for e in log['items'][1:]}, {'task.created', 'task.updated', 'comment.created', 'task.label_changed', 'task.assignee_changed'} <= {e['action'] for e in log['items'][1:]}), ({'write'}, True))

# Delete and audit
check('a read & write token cannot delete', (tool(W, 'delete_task', taskId=t['id'])[0], http('DELETE', f"/tasks/{t['id']}", None, W)[0]), (False, 403))
ok, r = tool(D, 'delete_task', taskId=t['id']); check('delete', (ok, tool(R, 'get_task', taskId=t['id'])), (True, missing))
s, trash = http('GET', '/trash', None, ajwt); check('...goes to the trash', t['id'] in [e.get('id') for e in trash], True)
s, toks = http('GET', '/tokens', None, ajwt)
for k in toks: http('DELETE', f"/tokens/{k['id']}", None, ajwt)
check('a deleted token stops working', rpc(W, 'initialize', hello)[0], 401)

# Limits: one call per request, no streams left open, tidy token names, short lists
call = {'jsonrpc': '2.0', 'id': 1, 'method': 'tools/call', 'params': {'name': 'create_label', 'arguments': {'title': 'batched'}}}
H = {'Accept': 'application/json, text/event-stream'}
check('a batch is refused', http('POST', '/mcp', [call, {**call, 'id': 2}], M['write'], H)[0], 400)
check('...and nothing in it ran', 'batched' in [x['title'] for x in tool(M['read'], 'list_labels')[1]['labels']], False)
meta = {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': {'name': 'smoke', 'version': '1'}, 'io.modelcontextprotocol/clientCapabilities': {}}
s, r = http('POST', '/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'subscriptions/listen', 'params': {'_meta': meta, 'notifications': {'toolsListChanged': True}}},
            M['read'], {**H, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'subscriptions/listen'})
check('a notification stream is refused', 'limit reached' in json.dumps(r), True)
for bad in ('two\nlines', 'turned\u202Earound', 'x' * 61): check('a token name is refused: ' + ascii(bad)[:20], http('POST', '/tokens', {'name': bad}, bjwt)[0], 400)
for _ in range(3): tool(M['write'], 'create_idea', text='y' * 19000)
ok, l = tool(M['read'], 'list_ideas', limit=2); check('long ideas are shortened and paged', (len(l['ideas']), l['total'], len(l['ideas'][0]['text'])), (2, 3, 501))
check('get_idea gives the whole text', len(tool(M['read'], 'get_idea', ideaId=l['ideas'][0]['id'])[1]['text']), 19000)
check("another user's idea stays hidden", tool(M['read'], 'get_idea', ideaId=i['id']), missing)
tool(M['write'], 'create_task', title='Talk'); talk = tool(M['read'], 'list_tasks')[1]['tasks'][0]['id']
for n in range(12): tool(M['write'], 'add_comment', taskId=talk, content=f'{n} ' + 'z' * 3000)
ok, r = tool(M['read'], 'get_task', taskId=talk); check('long comments are shortened with the task', (r['commentCount'], r['comments'][-1].get('shortened')), (12, True))
ok, r = tool(M['read'], 'list_comments', taskId=talk, page=2); check('list_comments gives them whole', (r['total'], [c['content'][:2] for c in r['comments']], len(r['comments'][0]['content'])), (12, ['1 ', '0 '], 3002))

# A token limited to chosen projects
s, mine = http('POST', '/projects', {'name': 'Chosen'}, bjwt); s, other = http('POST', '/projects', {'name': 'Hidden'}, bjwt); s, ro = http('POST', '/projects', {'name': 'Look only', 'parentId': mine['id']}, bjwt)
s, ht = http('POST', '/tasks', {'title': 'hidden task', 'projectId': other['id']}, bjwt); s, rt_ = http('POST', '/tasks', {'title': 'look', 'projectId': ro['id']}, bjwt)
s, lim = http('POST', '/tokens', {'name': 'limited', 'limited': True, 'projects': [{'projectId': mine['id'], 'scope': 'write', 'comment': True}, {'projectId': ro['id'], 'scope': 'read'}]}, bjwt); L = lim['rawToken']
s, r = rpc(L, 'initialize', hello); check('a limited token connects and is told so', (s, f"project {mine['id']}: write + comment" in r['result']['instructions']), (200, True))
lt = names(L); check('it gets only the tools it can use', ('update_task' in lt, 'add_comment' in lt, 'delete_task' in lt, 'list_ideas' in lt, 'create_label' in lt), (True, True, False, False, False))
ok, r = tool(L, 'list_projects'); check('its projects, with what it may do there', sorted((x['name'], x.get('connectionMay')) for x in r['projects']), [('Chosen', 'write'), ('Look only', 'read')])
check('a project outside is not found', tool(L, 'get_project', projectId=other['id']), missing)
check('...nor its task', tool(L, 'get_task', taskId=ht['id']), missing)
ok, n = tool(L, 'create_task', title='in', projectId=mine['id']); check('it adds to a chosen project', ok, True)
check('...comments there', tool(L, 'add_comment', taskId=n['id'], content='hi')[0], True)
check('...but makes no personal task', tool(L, 'create_task', title='x')[0], False)
check('...changes nothing in the read-only one', tool(L, 'update_task', taskId=rt_['id'], title='x')[0], False)
check('...and moves nothing out', (tool(L, 'update_task', taskId=n['id'], projectId=other['id'])[0], tool(L, 'update_task', taskId=n['id'], toPersonal=True)[0]), (False, False))
ok, r = tool(L, 'list_tasks'); check('its task list', sorted(x['id'] for x in r['tasks']), sorted([n['id'], rt_['id']]))

# The administrator's switch (needs the database: SQL_CMD, as in authz-smoke.py)
SQL = os.environ.get('SQL_CMD')
if SQL:
    def setting(v): subprocess.run(SQL, shell=True, input=f"INSERT INTO app_settings (`key`, value) VALUES ('mcpEnabled', '{v}') ON DUPLICATE KEY UPDATE value = '{v}';", text=True, check=True, capture_output=True)
    setting('false')
    check('the admin switch turns it off', rpc(M['read'], 'initialize', hello)[0], 403)
    check('...the UI is told', http('GET', '/auth/config')[1]['mcpEnabled'], False)
    check('...and REST still takes the token', http('GET', '/tasks', None, M['read'])[0], 200)
    setting('true')
    check('back on, it works again', rpc(M['read'], 'initialize', hello)[0], 200)
else:
    print('SKIP the admin switch (set SQL_CMD to run it)')

# Per-token limit (120 a minute)
codes = {rpc(M['read'], 'ping')[0] for _ in range(130)}
check('a busy token is slowed down', codes, {200, 429})

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
