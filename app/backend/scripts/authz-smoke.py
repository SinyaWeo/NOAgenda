#!/usr/bin/env python3
"""
Authorization smoke test for the NOAgenda API (2FA included; see the summary line for the count).

Registers throwaway users (alice, bob, carol, ...) and verifies that one user
cannot read or change another user's projects/tasks/comments/attachments/
webhooks/etc., that mass-assignment and id-takeover attempts fail, that the
role-escalation payload is rejected, that read/write sharing behaves, and that
team roles hold: a manager runs only their own team, members and outsiders
cannot, only the app admin appoints managers, and a team always keeps a manager.
Single sign-on: the public OIDC routes refuse forged input, linked identities are
reachable only by their owner (and the app admin); no identity provider is needed.

The app-admin part needs an admin. With SQL_CMD set (a command that reads SQL from
stdin, e.g. SQL_CMD='mysql -h127.0.0.1 -uroot -pSECRET noagenda_ci -N') a fourth user
is promoted through the database; without it those checks are skipped.

!! Run ONLY against a disposable database. It creates users and data, and its last
   part switches to single-user mode (deleting every other account) and back.
   Start the API with REGISTRATION_RATE_LIMIT=100: the default (10/hour/IP) is shared
   with the scripts that run after it.

Usage:  BASE_URL=http://127.0.0.1:3000 [SQL_CMD=...] python3 scripts/authz-smoke.py
        (self-signed HTTPS, e.g. a local Caddy: add AUTHZ_INSECURE=1)
"""
import json, sys, urllib.parse, urllib.request, urllib.error
import os, ssl, subprocess, time, hmac, hashlib, base64, struct
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
CTX = ssl._create_unverified_context() if os.environ.get('AUTHZ_INSECURE') == '1' else None
results = []
SQL = os.environ.get('SQL_CMD')

def call(method, path, body=None, token=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(B + path, data=data, method=method)
    req.add_header('Content-Type', 'application/json')
    for k, v in (headers or {}).items(): req.add_header(k, v)
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, context=CTX) as r:
            t = r.read().decode(); return r.status, (json.loads(t) if t else None)
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t

def check(name, got, expect):
    exact = isinstance(got, (list, tuple))  # compare lists/tuples whole; a scalar may match any of several answers
    ok = got in expect if isinstance(expect, (list, tuple, set)) and not exact else got == expect
    results.append(ok); print(('PASS ' if ok else 'FAIL ') + name + f'  (got {got}, want {expect})')

def totp(secret, ahead=0):
    """The authenticator-app code for now (+`ahead` 30-second steps), RFC 6238 with SHA-1."""
    key = base64.b32decode(secret + '=' * (-len(secret) % 8))
    mac = hmac.new(key, struct.pack('>Q', int(time.time()) // 30 + ahead), hashlib.sha1).digest()
    o = mac[-1] & 15
    return str((struct.unpack('>I', mac[o:o + 4])[0] & 0x7fffffff) % 1000000).zfill(6)

def enroll(tok, password='password123'):
    """Switch 2FA on for the token's account; returns (secret, recovery codes, the code used)."""
    s, st = call('POST', '/user/mfa/setup', {'password': password}, tok); assert s == 200, (s, st)
    code = totp(st['secret'])
    s, en = call('POST', '/user/mfa/enable', {'code': code}, tok); assert s == 200, (s, en)
    return st['secret'], en['recoveryCodes'], code

def user(n):
    s, u = call('POST', '/users', {'username': n, 'email': n + '@example.com', 'password': 'password123'})
    assert s == 201, (s, u)
    s, l = call('POST', '/auth/login', {'username': n, 'password': 'password123'})
    assert s == 200, (s, l)
    return u['id'], l['access_token']

def step_up(token):  # the password again: needed to make an API token
    s, r = call('POST', '/user/step-up', {'password': 'password123'}, token); assert s == 200, (s, r)

aid, A = user('alice'); bid, Bt = user('bob'); cid, C = user('carol')

# --- 1. role escalation
s, _ = call('POST', '/user/settings/general', {'role': 'admin'}, Bt); check('role escalation rejected', s, 400)
s, me = call('GET', '/users/me', None, Bt); check('bob is still a normal user', me['role'], 'user')
s, _ = call('GET', '/admin/users', None, Bt); check('bob cannot use admin API', s, 403)
s, _ = call('GET', '/admin/plugins', None, Bt); check('bob cannot see the plugin admin', s, 403)
s, _ = call('PATCH', '/admin/plugins/chat-webhook', {'enabled': True}, Bt); check('bob cannot switch plugins on', s, 403)
s, _ = call('PUT', '/user/plugins/chat-webhook', {'settings': {'url': 'https://8.8.8.8/hook'}}, Bt); check('a plugin that is off cannot be set up', s, 404)
s, _ = call('POST', '/user/plugins/telegram/link', {}, Bt); check('no Telegram connect link while the plugin is off', s, 404)
s, _ = call('PUT', '/user/plugins/telegram', {'enabled': True}, Bt); check('Telegram cannot be set up while the plugin is off', s, 404)
s, _ = call('POST', '/admin/users', {'username': 'mallory', 'email': 'mallory@example.com'}, Bt); check('bob cannot add users', s, 403)
s, g = call('POST', '/user/settings/general', {'theme': 'dark'}, Bt); check('valid settings accepted', s, [200, 201])

# --- 2. alice's data
s, proj = call('POST', '/projects', {'name': 'Alice secret'}, A); check('alice creates project', s, 201)
pid = proj['id']
s, t1 = call('POST', '/tasks', {'title': 'secret task', 'projectId': pid, 'description': 'top secret'}, A); check('alice creates task', s, 201)
tid = t1['id']

for name, m, path, body in [
    ('bob GET /nodes/:project', 'GET', f'/nodes/{pid}', None),
    ('bob GET /nodes/:project/tree', 'GET', f'/nodes/{pid}/tree', None),
    ('bob GET /nodes/:project/children', 'GET', f'/nodes/{pid}/children', None),
    ('bob GET /nodes/:task', 'GET', f'/nodes/{tid}', None),
    ('bob GET /tasks/:id', 'GET', f'/tasks/{tid}', None),
    ('bob GET /projects/:id', 'GET', f'/projects/{pid}', None),
    ('bob duplicate node', 'PUT', f'/nodes/{tid}/duplicate', None),
    ('bob duplicate task', 'PUT', f'/tasks/{tid}/duplicate', None),
    ('bob duplicate project', 'PUT', f'/projects/{pid}/duplicate', None),
    ('bob PUT task', 'PUT', f'/tasks/{tid}', {'title': 'pwned'}),
    ('bob DELETE task', 'DELETE', f'/tasks/{tid}', None),
    ('bob bulk update', 'POST', '/tasks/bulk', {'ids': [tid], 'data': {'status': 'done'}}),
    ('bob create task in alice project', 'POST', '/tasks', {'title': 'x', 'projectId': pid}),
    ('bob create node in alice project', 'POST', '/nodes', {'type': 'task', 'title': 'x', 'parentId': pid}),
    ('bob comments list', 'GET', f'/comments?taskId={tid}', None),
    ('bob comment create', 'POST', '/comments', {'content': 'hi', 'taskId': tid}),
    ('bob attachments list', 'GET', f'/attachments?taskId={tid}', None),
    ('bob webhooks list (project)', 'GET', f'/webhooks?projectId={pid}', None),
    ('bob webhook create (project)', 'POST', '/webhooks', {'url': 'https://x.example', 'event': 'e', 'projectId': pid}),
    ('bob assignees', 'GET', f'/tasks/{tid}/assignees', None),
    ('bob reminders', 'GET', f'/tasks/{tid}/reminders', None),
    ('bob project users add self', 'POST', f'/projects/{pid}/users', {'userId': bid, 'permission': 'admin'}),
    ('bob react', 'POST', '/reactions', {'entityType': 'task', 'entityId': tid, 'reaction': '+1'}),
    ('bob list reactions', 'GET', f'/reactions?entityType=task&entityId={tid}', None),
]:
    s, _ = call(m, path, body, Bt); check(name + ' denied', s, 404)

s, found = call('GET', '/search?q=secret', None, Bt)
check('search does not leak to bob', len(found['tasks']) + len(found['projects']), 0)
s, found = call('GET', '/search?q=secret', None, A)
check('search still works for alice', len(found['tasks']) + len(found['projects']) >= 2, True)

# --- 3. mass-assignment / id takeover
s, p2 = call('POST', '/projects', {'name': 'bob proj', 'id': pid}, Bt)
s2, still = call('GET', f'/projects/{pid}', None, A)
check('POST /projects with foreign id does not overwrite', still['name'], 'Alice secret')
s, _ = call('POST', '/nodes', {'type': 'project', 'name': 'x', 'id': tid}, Bt)
s, tcheck = call('GET', f'/tasks/{tid}', None, A); check('POST /nodes with foreign id does not overwrite', tcheck['title'], 'secret task')
s, _ = call('POST', '/tasks', {'title': 'bob task', 'createdBy': aid, 'ownerId': aid}, Bt); check('createdBy/ownerId spoof rejected', s, 400)
s, bt = call('POST', '/tasks', {'title': 'bob task'}, Bt)
s, got = call('GET', f'/tasks/{bt["id"]}', None, Bt); check('creator is always the caller', got['createdBy'], bid)
s, ft = call('POST', '/filters', {'name': 'bob filter'}, Bt); fid = ft['id']
s, af = call('POST', '/filters', {'name': 'alice filter'}, A)
s, _ = call('POST', '/filters', {'name': 'overwrite', 'id': af['id']}, Bt)
s, chk = call('GET', f'/filters/{af["id"]}', None, A); check('filter id takeover blocked', chk['name'], 'alice filter')
s, _ = call('PUT', f'/filters/{fid}', {'userId': aid, 'name': 'moved'}, Bt)
s, chk = call('GET', f'/filters/{fid}', None, Bt); check('filter userId reassignment blocked', s, 200)

# --- 3b. future cycles of repeating tasks (calendar) follow the same visibility
s, rt = call('POST', '/tasks', {'title': 'weekly secret', 'projectId': pid, 'dueDate': '2035-01-01T09:00:00.000Z', 'repeatAfter': 7}, A); check('alice creates repeating task', s, 201)
OCC = '/tasks/occurrences?from=2035-01-01T00:00:00.000Z&to=2035-01-25T00:00:00.000Z'
s, mine = call('GET', OCC, None, A); check('alice sees future cycles', (s, len([o for o in mine if o['taskId'] == rt['id']])), (200, 3))
s, theirs = call('GET', OCC, None, Bt); check('bob sees no cycles of alice\'s project', (s, [o for o in theirs if o['taskId'] == rt['id']]), (200, []))
s, _ = call('GET', '/tasks/occurrences?from=2026-01-01T00:00:00.000Z&to=2027-01-01T00:00:00.000Z', None, A); check('occurrence range is capped', s, 400)
COMP = f'/tasks/{rt["id"]}/completions'
s, _ = call('GET', COMP, None, A); check('alice reads completion history', s, 200)
s, _ = call('GET', COMP, None, Bt); check('bob cannot read completion history of alice\'s task', s, 404)
s, _ = call('GET', '/tasks/abc/completions', None, A); check('completion history id is validated', s, 400)

# --- 3b'. checklist items follow the task's access (404 without it)
s, ck = call('POST', '/tasks', {'title': 'secret checklist', 'projectId': pid, 'isChecklist': True}, A); check('alice creates a checklist task', s, 201)
CK = f'/tasks/{ck["id"]}/checklist'
s, ci = call('POST', CK, {'title': 'secret item'}, A); check('alice adds a checklist item', (s, ci['total']), (201, 1))
CKI = f'{CK}/{ci["item"]["id"]}'
for name, m, path, body in [
    ('bob lists checklist', 'GET', CK, None),
    ('bob adds checklist item', 'POST', CK, {'title': 'x'}),
    ('bob ticks checklist item', 'PATCH', CKI, {'done': True}),
    ('bob deletes checklist item', 'DELETE', CKI, None),
    ('bob reorders checklist', 'PUT', f'{CK}/order', {'ids': [ci['item']['id']]}),
]:
    s, _ = call(m, path, body, Bt); check(name + ' denied', s, 404)
s, ok = call('POST', '/tasks', {'title': 'other checklist', 'isChecklist': True}, A)
s, _ = call('PATCH', f'/tasks/{ok["id"]}/checklist/{ci["item"]["id"]}', {'done': True}, A); check('an item of another task is 404', s, 404)
s, _ = call('POST', '/projects', {'name': 'no checklist', 'isChecklist': True}, A); check('a project cannot be a checklist', s, 400)

# --- 3c. Dependencies (Gantt, mind map) and rescheduling follow the same rules
s, g2 = call('POST', '/tasks', {'title': 'after secret', 'projectId': pid, 'startDate': '2026-03-02T11:00:00.000Z', 'dueDate': '2026-03-04T11:00:00.000Z'}, A)
gid = g2['id']
s, _ = call('POST', f'/tasks/{tid}/relations', {'relatedTaskId': gid, 'kind': 'blocks'}, A); check('alice adds a dependency', s, 201)
s, _ = call('POST', f'/tasks/{gid}/relations', {'relatedTaskId': tid, 'kind': 'blocks'}, A); check('a dependency loop is refused', s, 400)
s, _ = call('POST', f'/tasks/{tid}/relations', {'relatedTaskId': gid, 'kind': 'blocked_by'}, A); check('the loop is refused in the other spelling too', s, 400)
DEPS = f'/dependencies?taskIds={tid},{gid}'
s, gd = call('GET', DEPS, None, A)
check('alice sees the arrow and may edit both', (s, [(d['fromId'], d['toId']) for d in gd['dependencies']], sorted(gd['editable'])), (200, [(tid, gid)], sorted([tid, gid])))
s, gd = call('GET', DEPS, None, Bt); check('bob sees no arrows and edits nothing in alice\'s project', (s, gd['dependencies'], gd['editable']), (200, [], []))
s, _ = call('GET', '/dependencies?taskIds=abc', None, A); check('dependency ids are validated', s, 400)
SCHED = {'changes': [{'id': gid, 'startDate': '2026-03-05T11:00:00.000Z', 'dueDate': '2026-03-07T11:00:00.000Z'}]}
s, _ = call('POST', '/tasks/schedule', SCHED, Bt); check('bob cannot reschedule alice\'s task', s, 404)
s, _ = call('POST', '/tasks/schedule', {'changes': [{'id': gid, 'startDate': '2026-03-09T11:00:00.000Z', 'dueDate': '2026-03-07T11:00:00.000Z'}]}, A); check('a start after the due date is refused', s, 400)
s, r = call('POST', '/tasks/schedule', SCHED, A); check('alice reschedules', (s, r[0]['dueDate'][:10], r[0].get('projectId')), (200, '2026-03-07', pid))

# --- 3c2. project relations: project <-> project only; changing them needs the right to edit the project (Manager/owner)
s, ap2 = call('POST', '/projects', {'name': 'Alice second'}, A); ap2id = ap2['id']
s, bp = call('POST', '/projects', {'name': 'Bob own'}, Bt); bpid = bp['id']
PREL = f'/projects/{pid}/relations'
s, _ = call('POST', PREL, {'relatedProjectId': ap2id, 'kind': 'blocks'}, A); check('alice links her projects', s, 201)
s, _ = call('POST', f'/projects/{ap2id}/relations', {'relatedProjectId': pid, 'kind': 'blocks'}, A); check('a project dependency loop is refused', s, 400)
s, _ = call('POST', PREL, {'relatedProjectId': ap2id, 'kind': 'subtask'}, A); check('projects have no subtask relation', s, 400)
s, _ = call('POST', PREL, {'relatedProjectId': tid, 'kind': 'related'}, A); check('a project cannot be related to a task', s, 400)
s, _ = call('POST', f'/tasks/{tid}/relations', {'relatedTaskId': ap2id, 'kind': 'related'}, A); check('a task cannot be related to a project', s, 400)
s, _ = call('GET', f'/tasks/{pid}/relations', None, A); check('a project is not a task for task relations', s, 404)
s, rels = call('GET', f'/projects/{ap2id}/relations', None, A); check('the relation shows on the other project', (s, len(rels)), (200, 1))
s, _ = call('GET', PREL, None, Bt); check('bob cannot list alice project relations', s, 404)
s, _ = call('POST', PREL, {'relatedProjectId': bpid, 'kind': 'related'}, Bt); check('bob cannot link alice project', s, 404)
s, _ = call('POST', f'/projects/{bpid}/relations', {'relatedProjectId': pid, 'kind': 'related'}, Bt); check('bob cannot link to a project he cannot read', s, 404)
s, _ = call('DELETE', f'{PREL}/blocks/{ap2id}', None, Bt); check('bob cannot remove alice project relation', s, 404)
s, cp = call('POST', '/projects', {'name': 'Alice shares write'}, A); cpid = cp['id']
s, _ = call('POST', f'/projects/{cpid}/users', {'userId': cid, 'permission': 'write'}, A); check('alice gives carol write', s, [200, 201])
s, carolp = call('POST', '/projects', {'name': 'Carol own'}, C)
s, _ = call('POST', f'/projects/{cpid}/relations', {'relatedProjectId': carolp['id'], 'kind': 'related'}, C); check('a write grant cannot change project relations', s, 403)
s, _ = call('DELETE', f'{PREL}/blocks/{ap2id}', None, A); check('alice removes the relation', s, 200)
# A relation delete never reveals the other end: no title of a task the caller cannot see, nothing logged for nothing.
s, ctk = call('POST', '/tasks', {'title': 'carol relation probe'}, C)
s, _ = call('DELETE', f"/tasks/{ctk['id']}/relations/related/{tid}", None, C); check('deleting a relation that does not exist answers like any other', s, 200)
s, _ = call('DELETE', f'/projects/{carolp["id"]}/relations/related/{pid}', None, C); check('...also for projects', s, 200)
time.sleep(1)
s, r = call('GET', f"/activity?nodeId={ctk['id']}", None, C)
check("...and logs nothing, so no hidden task's title reaches the log", (s, [e for e in r.get('items', []) if e['action'] == 'task.relation_changed'], 'secret task' in json.dumps(r)), (200, [], False))
s, r = call('GET', f"/activity?nodeId={carolp['id']}", None, C)
check("...nor a hidden project's name", (s, [e for e in r.get('items', []) if e['action'] == 'project.relation_changed']), (200, []))

# --- 3c3. project deadline: a task after it is saved (warned), a project deadline before its contents is refused
s, dp = call('POST', '/projects', {'name': 'Deadline', 'dueDate': '2027-03-10T12:00:00Z'}, A); dpid = dp['id']
s, late = call('POST', '/tasks', {'title': 'late', 'projectId': dpid, 'dueDate': '2027-03-15T12:00:00Z'}, A); check('a task after the project deadline is saved', s, 201)
s, got = call('GET', f'/tasks/{late["id"]}', None, A)
check('the task carries its project deadline', (got.get('projectDeadline') or {}).get('projectId'), dpid)
s, _ = call('PUT', f'/projects/{dpid}', {'dueDate': '2027-03-01T12:00:00Z'}, A); check('a deadline before an open task is refused', s, 400)
s, _ = call('POST', '/projects', {'name': 'Sub', 'parentId': dpid, 'dueDate': '2027-04-01T12:00:00Z'}, A); check('a subproject cannot be due after its parent', s, 400)
call('DELETE', f'/projects/{dpid}', None, A)

# --- 3d. templates are personal; saving needs read access, using one needs write access at the target
s, _ = call('POST', '/templates', {'nodeId': pid, 'name': 'stolen'}, Bt); check('bob cannot save alice project as template', s, 404)
s, _ = call('POST', '/templates', {'nodeId': tid, 'name': 'stolen'}, Bt); check('bob cannot save alice task as template', s, 404)
s, _ = call('POST', '/templates', {'nodeId': pid, 'name': 'x', 'data': {'kind': 'project'}}, A); check('a client-made template tree is rejected', s, 400)
s, atpl = call('POST', '/templates', {'nodeId': pid, 'name': 'Alice template'}, A); check('alice saves her project as template', s, 201)
for name, m, path, body in [
    ('bob GET alice template', 'GET', f'/templates/{atpl["id"]}', None),
    ('bob rename alice template', 'PATCH', f'/templates/{atpl["id"]}', {'name': 'pwned'}),
    ('bob use alice template', 'POST', f'/templates/{atpl["id"]}/use', {}),
    ('bob delete alice template', 'DELETE', f'/templates/{atpl["id"]}', None),
    ('bob use a starter in alice project', 'POST', '/templates/builtin/simple-project/use', {'parentId': pid}),
]:
    s, _ = call(m, path, body, Bt); check(name + ' denied', s, 404)
s, lst = call('GET', '/templates', None, Bt); check('alice template not listed for bob', any(x['id'] == atpl['id'] for x in lst), False)
s, btpl = call('POST', '/templates', {'nodeId': bt['id'], 'name': 'Bob task template'}, Bt); check('bob saves his task as template', s, 201)
s, _ = call('POST', f'/templates/{btpl["id"]}/use', {'parentId': tid}, Bt); check('bob cannot use his template inside alice task', s, 404)
s, made = call('POST', f'/templates/{atpl["id"]}/use', {'name': 'From template', 'startDate': '2027-01-04'}, A); check('alice uses her template', s, 201)
s, _ = call('GET', f'/projects/{made["id"]}', None, Bt); check('bob cannot read the project made from it', s, 404)
s, got = call('GET', f'/projects/{made["id"]}', None, A); check('the new project is alice own', got['ownerId'], aid)
s, _ = call('DELETE', f'/templates/{btpl["id"]}', None, Bt); check('bob deletes his template', s, 200)

# --- 3e. time of day: only writers set it, and "overdue" follows the day rule for whole-day tasks
s, _ = call('PUT', f'/tasks/{tid}', {'dueDate': '2027-06-01T07:30:00Z', 'dueHasTime': True}, Bt); check('bob cannot set a time on alice task', s, 404)
s, got = call('PUT', f'/tasks/{tid}', {'dueDate': '2027-06-01T07:30:00Z', 'dueHasTime': True}, A); check('alice gives her task a time', (s, got.get('dueHasTime')), (200, True))
s, got = call('PUT', f'/tasks/{tid}', {'dueDate': '2027-06-02T07:30:00Z'}, A); check('moving the date keeps the time', got.get('dueHasTime'), True)
s, got = call('PUT', f'/tasks/{tid}', {'dueDate': None}, A); check('clearing the date drops the time', (s, got.get('dueHasTime')), (200, False))
s, _ = call('PUT', f'/tasks/{tid}', {'dueHasTime': 'yes'}, A); check('the flag must be a boolean', s, 400)
noon_today = time.strftime('%Y-%m-%dT12:00:00Z', time.gmtime())
past_hour = time.strftime('%Y-%m-%dT%H:%M:00Z', time.gmtime(time.time() - 3600))
s, wd = call('POST', '/tasks', {'title': 'whole day today', 'dueDate': noon_today}, A)
s, tm = call('POST', '/tasks', {'title': 'timed an hour ago', 'dueDate': past_hour, 'dueHasTime': True}, A)
s, od = call('GET', '/tasks?overdue=true&excludeDone=true', None, A)
ids = [x['id'] for x in od]
check('a whole-day task due today is not overdue yet', wd['id'] in ids, False)
check('a timed task an hour ago is overdue', tm['id'] in ids, True)
for x in (wd, tm): call('DELETE', f'/tasks/{x["id"]}', None, A)

# --- 3f. calendar feeds: the secret URL shows only what its owner can see, and dies when revoked or trashed
def ics(raw):
    try:
        with urllib.request.urlopen(urllib.request.Request(f'{B}/calendar/{raw}.ics'), context=CTX) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, ''
soon = time.strftime('%Y-%m-%dT12:00:00Z', time.gmtime(time.time() + 3 * 86400))
s, _ = call('PUT', f'/tasks/{tid}', {'dueDate': soon, 'status': 'open'}, A); check('alice dates her task', s, 200)
s, tf = call('POST', '/tasks', {'title': 'feed trash probe', 'dueDate': soon}, A); check('alice creates a dated personal task', s, 201)
s, _ = call('POST', '/calendar-feeds', {'name': 'stolen', 'projectId': pid}, Bt); check('bob cannot make a feed of alice project', s, 404)
s, af = call('POST', '/calendar-feeds', {'name': 'Alice work', 'projectId': pid}, A); check('alice makes a project feed', s, 201)
s, bf = call('POST', '/calendar-feeds', {'name': 'Bob all'}, Bt); check('bob makes a personal feed', s, 201)
s, body = ics(af['rawToken']); check('alice feed answers', s, 200)
check('alice feed lists her task', 'secret task' in body, True)
s, body = ics(bf['rawToken']); check('bob feed does not leak alice task', 'secret task' in body, False)
s, lst = call('GET', '/calendar-feeds', None, Bt); check('alice feed not listed for bob', any(x['id'] == af['id'] for x in lst), False)
check('feed list never returns the hash', any('tokenHash' in x for x in lst), False)
s, _ = call('DELETE', f'/calendar-feeds/{af["id"]}', None, Bt); check('bob cannot revoke alice feed', s, 404)
check('unknown feed token', ics('noc_' + '0' * 48)[0], 404)
check('malformed feed token', ics('../../health')[0], 404)
s, apf = call('POST', '/calendar-feeds', {'name': 'Alice all'}, A); check('alice makes a personal feed', s, 201)
check('her personal feed lists the personal task', 'feed trash probe' in ics(apf['rawToken'])[1], True)
check('a project feed leaves out tasks outside the project', 'feed trash probe' in ics(af['rawToken'])[1], False)
s, _ = call('DELETE', f'/tasks/{tf["id"]}', None, A); check('alice trashes the probe task', s, [200, 204])
check('trashed task leaves the feed', 'feed trash probe' in ics(apf['rawToken'])[1], False)
s, _ = call('DELETE', f'/calendar-feeds/{af["id"]}', None, A); check('alice revokes her feed', s, 204)
check('revoked feed is gone', ics(af['rawToken'])[0], 404)

# --- 3g. imports create a new project owned by the importer, only where they may create one
def upload(path, filename, content, token, fields=None):
    boundary = 'smoke' + str(time.time_ns())
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in (fields or {}).items()]
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
                 f'Content-Type: text/csv\r\n\r\n{content}\r\n--{boundary}--\r\n')
    req = urllib.request.Request(B + path, data=''.join(parts).encode(), method='POST')
    req.add_header('Content-Type', f'multipart/form-data; boundary={boundary}')
    req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, context=CTX) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        try: return e.code, json.loads(t)
        except Exception: return e.code, t
CSV_IMPORT = 'title,due,status\nImported one,2027-01-04,done\nImported two,,\n'
s, _ = upload('/import/csv', 'x.csv', CSV_IMPORT, Bt, {'parentId': pid}); check('bob cannot import into alice project', s, 404)
s, _ = upload('/import/csv', 'x.csv', CSV_IMPORT, Bt, {'parentId': tid}); check('an import does not go under a task', s, [400, 403, 404])
s, _ = upload('/import/nope', 'x.csv', CSV_IMPORT, A); check('an unknown import source is refused', s, 400)
s, _ = upload('/import/trello', 'x.json', 'not json', A); check('a broken export is refused', s, 400)
s, imp = upload('/import/csv', 'Groceries.csv', CSV_IMPORT, A); check('alice imports a CSV', (s, imp.get('tasks') if isinstance(imp, dict) else None), (201, 2))
s, got = call('GET', f'/projects/{imp["id"]}', None, A); check('the imported project is alice own', (s, got.get('ownerId'), got.get('name')), (200, aid, 'Groceries'))
s, _ = call('GET', f'/projects/{imp["id"]}', None, Bt); check('bob cannot read the imported project', s, 404)
s, sub = upload('/import/csv', 'Sub.csv', CSV_IMPORT, A, {'parentId': pid, 'name': 'Below'}); check('alice imports under her project', s, 201)
s, got = call('GET', f'/projects/{sub["id"]}', None, A); check('the import sits under the chosen project', got.get('parentId'), pid)
# A file cannot fill someone's label list: a capped number of labels per task and of new labels per import.
CAP_CSV = 'title,labels\nMany labels,"' + ';'.join(f'cap-{i}' for i in range(3000)) + '"\n' + ''.join(
    f'Row {n},"' + ';'.join(f'cap-{n}-{i}' for i in range(30)) + '"\n' for n in range(10))
s, capimp = upload('/import/csv', 'Labels.csv', CAP_CSV, A); check('alice imports a file with thousands of labels', s, 201)
s, labels = call('GET', '/labels', None, A)
check('...which creates at most 100 new labels', (s, 0 < len([l for l in labels if l['title'].startswith('cap-')]) <= 100), (200, True))
s, tasks = call('GET', f'/tasks?projectId={capimp["id"]}', None, A)
check('...and at most 20 on a task', (s, max(len(t.get('labels') or []) for t in tasks) <= 20), (200, True))

# --- 3h. an API token never deletes for good: the trash only with a session; comments and attachments have no trash
s, r = call('POST', '/tokens', {'name': 'alice script'}, A); check('making an API token needs a recent step-up', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
step_up(A); step_up(Bt)
s, wt = call('POST', '/tokens', {'name': 'alice script', 'scope': 'delete', 'approvalKinds': []}, A); check('alice makes a delete token', s, 201)
W = wt['rawToken']
s, pt = call('POST', '/tasks', {'title': 'purge probe'}, W); check('the token creates a task', s, 201)
s, pi = call('POST', '/ideas', {'text': 'purge probe idea'}, W); check('the token creates an idea', s, 201)
s, pc = call('POST', '/comments', {'content': 'purge probe', 'taskId': pt['id']}, W); check('the token comments', s, 201)
s, pa = upload(f'/attachments/upload?taskId={pt["id"]}', 'probe.csv', 'a,b', W); check('the token attaches a file', s, 201)
s, _ = call('PUT', f'/comments/{pc["id"]}', {'content': 'overwritten'}, W); check('the token cannot edit its owner\'s comment', s, 403)
s, cl = call('GET', f'/comments?taskId={pt["id"]}', None, A); check('the comment text is unchanged', ('purge probe' in json.dumps(cl), 'overwritten' in json.dumps(cl)), (True, False))
s, _ = call('PUT', f'/comments/{pc["id"]}', {'content': 'edited'}, A); check('with a session alice edits it', s, 200)
for what, path in (('a comment', f'/comments/{pc["id"]}'), ('an attachment', f'/attachments/{pa["id"]}')):
    s, _ = call('DELETE', path, None, W); check(f'the token cannot delete {what}', s, 403)
    s, _ = call('DELETE', path, None, A); check(f'with a session alice deletes {what}', s, [200, 204])
for what, path, restore, purge in (
    ('a task', f'/tasks/{pt["id"]}', f'/trash/{pt["id"]}/restore', f'/trash/{pt["id"]}'),
    ('an idea', f'/ideas/{pi["id"]}', f'/ideas/{pi["id"]}/restore', f'/ideas/{pi["id"]}/trash'),
):
    s, _ = call('DELETE', path, None, W); check(f'the token moves {what} to the trash', s, [200, 204])
    s, _ = call('DELETE', purge, None, W); check(f'the token cannot delete {what} from the trash for good', s, 403)
    s, _ = call('POST', restore, None, W); check(f'the token restores {what}: it was still there', s, [200, 201, 204])
    s, _ = call('DELETE', path, None, W); check(f'the token trashes {what} again', s, [200, 204])
    s, _ = call('DELETE', purge, None, A); check(f'with a session alice deletes {what} for good', s, [200, 204])
s, _ = call('DELETE', f'/tokens/{wt["id"]}', None, A); check('alice deletes the token', s, [200, 204])

# --- 3i. API token permissions, each including the ones before it: read, add, write, archive, delete
TK = {}
for sc in ('read', 'add', 'write', 'archive', 'delete'):
    s, r = call('POST', '/tokens', {'name': 'scope ' + sc, 'scope': sc, 'approvalKinds': []}, A); check(f'alice makes a token: {sc}', (s, r.get('scope')), (201, sc)); TK[sc] = r
s, sp = call('POST', '/projects', {'name': 'scope probe'}, A); s, st = call('POST', '/tasks', {'title': 'scope probe', 'parentId': sp['id']}, A)
# Channels that would outlive the token are for a person to open, whatever the scope.
WT = TK['write']['rawToken']
for what, m, path, body in [
    ('a webhook', 'POST', '/webhooks', {'url': 'https://8.8.8.8/hook', 'event': '*'}),
    ('a project share with a person', 'POST', f"/projects/{sp['id']}/users", {'userId': bid, 'permission': 'admin'}),
    ('a project share with a team', 'POST', f"/projects/{sp['id']}/teams", {'teamId': 1, 'permission': 'admin'}),
    ('a notification channel', 'PUT', '/user/plugins/chat-webhook', {'settings': {'url': 'https://8.8.8.8/hook'}}),
    ('a Telegram link', 'POST', '/user/plugins/telegram/link', {}),
]:
    s, _ = call(m, path, body, WT); check(f'a write token cannot open {what}', s, 403)
s, si = call('POST', '/ideas', {'text': 'scope probe'}, A); s, sl = call('POST', '/labels', {'title': 'scope probe'}, A)
# Nor may a token delete what has no trash.
DT = TK['delete']['rawToken']
s, sf = call('POST', '/filters', {'name': 'scope probe', 'filters': {}}, A); s, stp = call('POST', '/templates', {'nodeId': st['id'], 'name': 'scope probe'}, A)
for what, path in (('label', f'/labels/{sl["id"]}'), ('filter', f'/filters/{sf["id"]}'), ('template', f'/templates/{stp["id"]}')):
    s, _ = call('DELETE', path, None, DT); check(f'a delete token cannot delete a {what} for good', s, 403)
for what, path in (('webhook', '/webhooks/1'), ('notification', '/notifications/1'), ('notification channel', '/user/plugins/chat-webhook')):
    s, _ = call('DELETE', path, None, DT); check(f'...nor a {what}', s, 403)
for path in (f'/filters/{sf["id"]}', f'/templates/{stp["id"]}'): s, _ = call('DELETE', path, None, A); check('with a session alice does', s, 200)
PT, PP, PI = f'/tasks/{st["id"]}', f'/projects/{sp["id"]}', f'/ideas/{si["id"]}'
call('POST', PT + '/labels', {'labelId': sl['id']}, A)
probes = [  # least permission, method, path, body; the order matters: each undoes or builds on the one before
    ('read', 'GET', PT, None), ('add', 'POST', '/tasks', {'title': 'added', 'parentId': sp['id']}), ('add', 'POST', '/projects', {'name': 'added', 'parentId': sp['id']}),
    ('add', 'POST', '/ideas', {'text': 'added'}), ('add', 'PUT', PT + '/duplicate', None),
    ('write', 'PUT', PT, {'title': 'changed'}), ('write', 'PUT', PT, {'status': 'done'}), ('write', 'PUT', PP, {'name': 'changed'}), ('write', 'POST', '/tasks/bulk', {'ids': [st['id']], 'data': {'priority': 3}}),
    ('write', 'PATCH', f'/nodes/{st["id"]}/move', {'parentId': sp['id']}), ('write', 'POST', '/comments', {'content': 'hi', 'taskId': st['id']}), ('write', 'DELETE', PT + f'/labels/{sl["id"]}', None),
    ('archive', 'PATCH', PP + '/archive', None), ('archive', 'PATCH', PP + '/unarchive', None), ('archive', 'PATCH', f'/nodes/{st["id"]}/archive', None), ('archive', 'PATCH', f'/nodes/{st["id"]}/unarchive', None),
    ('delete', 'DELETE', PT, None), ('delete', 'POST', f'/trash/{st["id"]}/restore', None), ('delete', 'DELETE', f'/nodes/{st["id"]}', None),
    ('delete', 'DELETE', PI, None), ('delete', 'POST', PI + '/restore', None), ('delete', 'DELETE', PP, None),
]
ORDER = ['read', 'add', 'write', 'archive', 'delete']
for least, m, path, body in probes:
    k = ORDER.index(least)
    for sc in ORDER[:k]:
        s, _ = call(m, path, body, TK[sc]['rawToken']); check(f'{sc} token refused: {m} {path}', s, 403)
    s, _ = call(m, path, body, TK[least]['rawToken']); check(f'{least} token may: {m} {path}', s, [200, 201, 204])
s, _ = call('PUT', f'/tasks/{tid}', {'isArchived': True, 'deletedAt': '2030-01-01T00:00:00Z'}, TK['write']['rawToken'])
s, r = call('GET', f'/tasks/{tid}', None, A); check('a write token cannot archive or delete through an update', (s, r.get('isArchived')), (200, False))
for r in TK.values(): call('DELETE', f'/tokens/{r["id"]}', None, A)

# --- 3j. a token limited to chosen projects: what is not listed does not exist for it, over every kind of route
def mk(path, body): s, r = call('POST', path, body, A); assert s == 201, (path, s, r); return r['id']
def limited(name, **access):
    s, r = call('POST', '/tokens', {'name': name, 'limited': True, 'approvalKinds': [], **access}, A); assert s == 201, (name, s, r); return r
lw, lx, ld = (mk('/projects', {'name': 'lim ' + n}) for n in ('write', 'outside', 'delete'))
lr, ln = mk('/projects', {'name': 'lim readsub', 'parentId': lw}), mk('/projects', {'name': 'lim plainsub', 'parentId': lw})
tw, tx, td, tr, tn = (mk('/tasks', {'title': 'limtask', 'parentId': p}) for p in (lw, lx, ld, lr, ln))
for t in (tw, tr): call('PUT', f'/tasks/{t}', {'isChecklist': True}, A)
tp, ti = mk('/tasks', {'title': 'limtask'}), mk('/tasks', {'title': 'limtask', 'inbox': True}); li = mk('/ideas', {'text': 'limidea'})
ll = mk('/labels', {'title': 'limlabel'})
s, lc = call('POST', '/comments', {'content': 'outside', 'taskId': tx}, A)
s, la = upload(f'/attachments/upload?taskId={tx}', 'out.csv', 'a,b', A)
check('alice attaches a file outside', s, 201)
call('POST', f'/tasks/{tw}/relations', {'relatedTaskId': tx, 'kind': 'related'}, A)
LT = limited('limited', projects=[{'projectId': lw, 'scope': 'write'}, {'projectId': lr, 'scope': 'read', 'comment': True}, {'projectId': ld, 'scope': 'delete'}]); L = LT['rawToken']
check('the token says what it may do', (LT['limited'], LT['scope'], LT['personal'], LT['ideas'], sorted((p['projectId'], p['name'], p['scope'], p['comment']) for p in LT['projects'])),
      (True, None, None, None, sorted([(lw, 'lim write', 'write', False), (lr, 'lim readsub', 'read', True), (ld, 'lim delete', 'delete', False)])))
for name, body in {'a list without "limited"': {'projects': [{'projectId': lw, 'scope': 'read'}]}, 'nothing chosen': {'limited': True}, 'an unknown scope': {'limited': True, 'projects': [{'projectId': lw, 'scope': 'admin'}]},
                   'the same project twice': {'limited': True, 'projects': [{'projectId': lw, 'scope': 'read'}, {'projectId': lw, 'scope': 'write'}]}}.items():
    s, _ = call('POST', '/tokens', {'name': 'bad', **body}, A); check('refused: ' + name, s, 400)
s, _ = call('POST', '/tokens', {'name': 'bad', 'limited': True, 'projects': [{'projectId': tw, 'scope': 'read'}]}, A); check('a task is not a project to choose', s, [400, 404])
s, _ = call('POST', '/tokens', {'name': 'bad', 'limited': True, 'projects': [{'projectId': lw, 'scope': 'read'}]}, Bt); check('bob cannot choose alice\'s project', s, [400, 404])
s, _ = call('GET', '/tokens/projects', None, L); check('a token cannot list what could be chosen', s, 403)
s, _ = call('PUT', f'/tokens/{LT["id"]}/access', {'limited': False, 'scope': 'delete'}, L); check('a token cannot widen itself', s, 403)
s, _ = call('PUT', f'/tokens/{LT["id"]}/access', {'limited': False, 'scope': 'delete'}, Bt); check('nor can bob', s, 404)

# lists and everything else that returns many things
items = lambda r: r if isinstance(r, list) else r.get('items', r.get('data', r))
s, r = call('GET', '/tasks', None, L); check('its task list', (s, sorted(x['id'] for x in items(r))), (200, sorted([tw, td, tr, tn])))
s, r = call('GET', '/projects', None, L); check('its project list, with its permissions', (s, sorted((x['id'], x.get('tokenScope')) for x in items(r))), (200, sorted([(lw, 'write'), (lr, 'read'), (ln, 'write'), (ld, 'delete')])))
s, r = call('GET', '/search?q=limtask', None, L); check('search', (s, sorted(x['id'] for x in r['tasks'])), (200, sorted([tw, td, tr, tn])))
s, r = call('GET', '/search?q=outside', None, L); check('search by name of a project outside', (s, r['projects']), (200, []))
s, r = call('GET', f'/tasks/{tw}/relations', None, L); check('a relation to a task outside is not shown', (s, f'"id": {tx}' in json.dumps(r)), (200, False))
s, _ = call('GET', '/activity?scope=mine', None, L); check('the activity of everything is closed to it', s, 403)
s, _ = call('GET', f'/activity?projectId={lx}', None, L); check('activity of a project outside', s, 404)
time.sleep(1)
s, r = call('GET', f'/activity?projectId={lw}', None, L); check('activity of its project does not name a linked task outside', (s, [e['changes'] for e in r['items'] if e['action'].endswith('relation_changed')]), (200, [None]))
s, r = call('GET', '/projects/stats', None, L); check('project statistics', (s, str(lx) in json.dumps(r)), (200, False))

# one by one: outside is 404, too low is 403
for what, path in {'task': f'/tasks/{tx}', 'project': f'/projects/{lx}', 'node': f'/nodes/{tx}', 'children': f'/nodes/{lx}/children', 'tree': f'/nodes/{lx}/tree', 'personal task': f'/tasks/{tp}', 'Inbox task': f'/tasks/{ti}',
                   'comments': f'/comments?taskId={tx}', 'attachments': f'/attachments?taskId={tx}', 'file': f'/attachments/{la["id"]}/download', 'activity': f'/activity?nodeId={tx}', 'labels': f'/tasks/{tx}/labels',
                   'checklist': f'/tasks/{tx}/checklist', 'assignees': f'/tasks/{tx}/assignees', 'reminders': f'/tasks/{tx}/reminders', 'relations': f'/tasks/{tx}/relations', 'buckets': f'/projects/{lx}/buckets'}.items():
    s, _ = call('GET', path, None, L); check(f'outside does not exist: {what}', s, 404)
for m, path, body, want in [
    ('PUT', f'/tasks/{tw}', {'title': 'changed'}, 200), ('PUT', f'/tasks/{tn}', {'title': 'changed'}, 200), ('PUT', f'/tasks/{tr}', {'title': 'x'}, 403), ('PUT', f'/tasks/{tx}', {'title': 'x'}, 404), ('PUT', f'/tasks/{tp}', {'title': 'x'}, 404),
    ('POST', '/tasks', {'title': 'limnew', 'parentId': lw}, 201), ('POST', '/tasks', {'title': 'x', 'parentId': lr}, 403), ('POST', '/tasks', {'title': 'x', 'parentId': lx}, [403, 404]), ('POST', '/tasks', {'title': 'x'}, 403), ('POST', '/tasks', {'title': 'x', 'inbox': True}, 403),
    ('POST', '/projects', {'name': 'limnewsub', 'parentId': lw}, 201), ('POST', '/projects', {'name': 'x'}, 403), ('POST', '/projects', {'name': 'x', 'parentId': lx}, [403, 404]),
    ('DELETE', f'/tasks/{tw}', None, 403), ('DELETE', f'/projects/{lw}', None, 403), ('PATCH', f'/projects/{lw}/archive', None, 403), ('DELETE', f'/tasks/{tx}', None, 404),
    ('POST', '/comments', {'content': 'x', 'taskId': tw}, 403), ('POST', '/comments', {'content': 'ok', 'taskId': tr}, 201), ('POST', '/comments', {'content': 'x', 'taskId': tx}, 404), ('POST', '/comments', {'content': 'x', 'taskId': td}, 403),
    ('POST', f'/tasks/{tw}/relations', {'relatedTaskId': tx, 'kind': 'related'}, 404), ('POST', f'/tasks/{tw}/checklist', {'title': 'x'}, 201), ('POST', f'/tasks/{tr}/checklist', {'title': 'x'}, 403),
    ('PATCH', f'/nodes/{tw}/move', {'parentId': lr}, 403), ('PATCH', f'/nodes/{tw}/move', {'parentId': lx}, [403, 404]), ('PATCH', f'/nodes/{tr}/move', {'parentId': lw}, 403), ('PATCH', f'/nodes/{tw}/move', {'parentId': None}, 403), ('PATCH', f'/nodes/{tx}/move', {'parentId': lw}, 404),
    ('PUT', f'/tasks/{tw}', {'parentId': lx}, [403, 404]), ('PUT', f'/tasks/{tw}', {'parentId': None}, 403), ('PATCH', f'/nodes/{tw}/move', {'parentId': ln}, 200), ('PATCH', f'/nodes/{tw}/move', {'parentId': lw}, 200),
]:
    s, _ = call(m, path, body, L); check(f'limited: {m} {path} {json.dumps(body) if body else ""}', s, want)
s, _ = upload(f'/attachments/upload?taskId={tw}', 'in.csv', 'a,b', L); check('it uploads where it may write', s, 201)
s, _ = upload(f'/attachments/upload?taskId={tr}', 'in.csv', 'a,b', L); check('...not where it only reads', s, 403)
s, _ = upload(f'/attachments/upload?taskId={tx}', 'in.csv', 'a,b', L); check('...nor outside', s, 404)
call('POST', '/tasks/bulk', {'ids': [tw, tr, tx, tp], 'data': {'priority': 4}}, L)
check('a bulk change reaches only what it may write', [call('GET', f'/tasks/{i}', None, A)[1]['priority'] == 4 for i in (tr, tx, tp)], [False] * 3)

# archive in one project does not reach deleting, nor the other projects
AR = limited('archiver', projects=[{'projectId': ld, 'scope': 'archive'}, {'projectId': lw, 'scope': 'write'}], ideas='delete')
for m, path, want in [('PATCH', f'/nodes/{td}/archive', 200), ('PATCH', f'/nodes/{td}/unarchive', 200), ('PATCH', f'/projects/{ld}/archive', 200), ('PATCH', f'/projects/{ld}/unarchive', 200),
                      ('DELETE', f'/tasks/{td}', 403), ('DELETE', f'/projects/{ld}', 403), ('PATCH', f'/nodes/{tw}/archive', 403), ('PATCH', f'/projects/{lw}/archive', 403), ('PATCH', f'/nodes/{tx}/archive', 404)]:
    s, _ = call(m, path, None, AR['rawToken']); check(f'archive in one project: {m} {path}', s, want)
s, _ = call('POST', '/tokens', {'name': 'bad', 'limited': True, 'ideas': 'archive'}, A); check('ideas cannot be archived, so no such permission', s, 400)
call('DELETE', f'/tokens/{AR["id"]}', None, A)

# delete in one project; the trash shows only what it can reach
call('DELETE', f'/tasks/{tx}', None, A)
s, _ = call('DELETE', f'/tasks/{td}', None, L); check('it deletes where it may', s, [200, 204])
s, r = call('GET', '/trash', None, L); check('the trash of its projects only', (s, [e['id'] for e in items(r)]), (200, [td]))
s, _ = call('POST', f'/trash/{tx}/restore', None, L); check('it cannot restore what is outside', s, 404)
s, _ = call('POST', f'/trash/{td}/restore', None, L); check('it restores its own', s, [200, 201, 204])
s, _ = call('DELETE', f'/trash/{td}', None, L); check('and still never deletes for good', s, 403)
call('POST', f'/trash/{tx}/restore', None, A)
s, _ = call('PUT', f'/tokens/{LT["id"]}/access', {'limited': True, 'projects': [{'projectId': lw, 'scope': 'delete'}, {'projectId': lr, 'scope': 'read'}]}, A); check('alice changes the access', s, 200)
s, _ = call('GET', f'/projects/{ld}', None, L); check('...which holds at once: a project taken away is gone', s, 404)
s, _ = call('DELETE', f'/projects/{lw}', None, L); check('a project with a read-only subproject is not deleted through its parent', s, 403)
s, _ = call('PATCH', f'/projects/{lw}/archive', None, L); check('...nor archived', s, 403)

# routes of no project are closed
for m, path, body in [('GET', '/ideas', None), ('GET', f'/ideas/{li}/history', None), ('POST', '/ideas', {'text': 'x'}), ('GET', '/notifications', None), ('GET', '/webhooks', None), ('POST', '/webhooks', {'url': 'https://example.com/x', 'events': ['task.created']}),
                      ('GET', '/teams', None), ('GET', '/templates', None), ('POST', '/labels', {'title': 'x'}), ('GET', '/saved-filters', None), ('GET', '/calendar-feeds', None), ('GET', f'/projects/{lw}/users', None), ('POST', f'/projects/{lw}/users', {'userId': bid, 'permission': 'write'}),
                      ('GET', f'/share-links/node/{lw}', None), ('POST', f'/share-links/node/{lw}', {'acknowledged': True}), ('GET', '/users/search?q=bo', None), ('GET', '/user/settings/general', None), ('GET', '/user/export', None), ('GET', '/tokens', None)]:
    s, _ = call(m, path, body, L); check(f'closed for a limited token: {m} {path}', s, [403, 404])
s, r = call('GET', '/users/me', None, L); check('it may ask who it is', s, 200)
s, r = call('GET', '/labels', None, L); check('and read the label names', s, 200)

# personal tasks and ideas are lines of their own
P = limited('personal', personal={'scope': 'write'}, ideas='add'); Pt = P['rawToken']
s, r = call('GET', '/tasks', None, Pt); check('personal: no task of any project', (s, {tp, ti} <= {x['id'] for x in items(r)}, {tw, tx, td, tr, tid} & {x['id'] for x in items(r)}), (200, True, set()))
for m, path, body, want in [('GET', f'/tasks/{tw}', None, 404), ('GET', '/projects', None, 200), ('POST', '/tasks', {'title': 'limp'}, 201), ('PUT', f'/tasks/{tp}', {'title': 'limtask2'}, 200), ('DELETE', f'/tasks/{tp}', None, 403), ('POST', '/comments', {'content': 'x', 'taskId': tp}, 403),
                            ('PATCH', f'/nodes/{tp}/move', {'parentId': lw}, [403, 404]), ('POST', f'/tasks/{tp}/assignees', {'userId': bid}, [400, 403]), ('POST', '/projects', {'name': 'x'}, 403),
                            ('GET', f'/ideas/{li}/history', None, 200), ('POST', '/ideas', {'text': 'x'}, 201), ('PUT', f'/ideas/{li}', {'text': 'x'}, 403), ('DELETE', f'/ideas/{li}', None, 403), ('PUT', f'/ideas/{li}/teams', {'teamIds': []}, 403)]:
    s, _ = call(m, path, body, Pt); check(f'personal & ideas: {m} {path} {json.dumps(body) if body else ""}', s, want)

# never more than the owner has; a deleted project leaves nothing, not everything
s, _ = call('POST', f'/projects/{lx}/users', {'userId': bid, 'permission': 'read'}, A); check('alice shares a project with bob, reading only', s, 201)
s, bt = call('POST', '/tokens', {'name': 'bobs', 'limited': True, 'approvalKinds': [], 'projects': [{'projectId': lx, 'scope': 'delete', 'comment': True}]}, Bt); check('bob makes a token for it', s, 201)
s, _ = call('PUT', f'/tasks/{tx}', {'title': 'x'}, bt['rawToken']); check('...which gets no more than bob has', s, 403)
call('DELETE', f'/projects/{lx}/users/{bid}', None, A)
s, _ = call('GET', f'/tasks/{tx}', None, bt['rawToken']); check('...and nothing once bob loses access', s, 404)
s, r = call('GET', '/tokens', None, Bt); check('bob no longer sees its name on the token', [p['name'] for t in r if t['id'] == bt['id'] for p in t['projects']], [None])
O = limited('one', projects=[{'projectId': ld, 'scope': 'read'}])
call('DELETE', f'/projects/{ld}', None, A); call('DELETE', f'/trash/{ld}', None, A)
s, r = call('GET', '/tasks', None, O['rawToken']); check('its only project is gone: it reaches nothing', (s, r if s == 403 else items(r)) in [(200, []), (403, r)], True)
s, _ = call('GET', f'/tasks/{tw}', None, O['rawToken']); check('...no other task', s, [403, 404])
s, r = call('GET', '/tokens', None, A); check('...and is still limited', [(t['limited'], t['scope'], t['projects']) for t in r if t['id'] == O['id']], [(True, None, [])])
for k in (LT, P, O): call('DELETE', f'/tokens/{k["id"]}', None, A)
call('DELETE', f'/tokens/{bt["id"]}', None, Bt)
for pid_ in (lw, lx): call('DELETE', f'/projects/{pid_}', None, A)
for t in (tp, ti): call('DELETE', f'/tasks/{t}', None, A)
call('DELETE', f'/ideas/{li}', None, A)

# --- 3k. limited tokens, the less common paths: an add-only grant, a subproject above its parent's grant, only a
# subproject chosen, what leaks out sideways (relations, dependencies, revisions, reactions, activity, copies, replays)
kp, kx = mk('/projects', {'name': 'k parent'}), mk('/projects', {'name': 'k outside secret'})
kc, ka = mk('/projects', {'name': 'k child', 'parentId': kp}), mk('/projects', {'name': 'k addonly'})
kpt, kct, kat, kxt = (mk('/tasks', {'title': 'ktask', 'parentId': p}) for p in (kp, kc, ka, kx))
call('PUT', f'/tasks/{kat}', {'isChecklist': True}, A); s, kitem = call('POST', f'/tasks/{kat}/checklist', {'title': 'tick me'}, A); assert s == 201, (s, kitem)
s, kcom = call('POST', '/comments', {'content': 'outside comment', 'taskId': kxt}, A)
KA = limited('k add', projects=[{'projectId': ka, 'scope': 'add'}]); Ka = KA['rawToken']
for m, path, body, want in [
    ('POST', '/tasks', {'title': 'k added', 'parentId': ka}, 201), ('POST', '/tasks', {'title': 'k sub', 'parentId': kat}, 201), ('POST', '/projects', {'name': 'k addsub', 'parentId': ka}, 201),
    ('PUT', f'/tasks/{kat}', {'title': 'x'}, 403), ('PUT', f'/tasks/{kat}', {'status': 'done'}, 403), ('PUT', f'/projects/{ka}', {'name': 'x'}, 403),
    ('PATCH', f'/nodes/{kat}/move', {'parentId': ka}, 403), ('PATCH', f'/tasks/{kat}/checklist/{kitem["item"]["id"]}', {'done': True}, 403),
    ('POST', '/reactions', {'entityType': 'task', 'entityId': kat, 'reaction': '👍'}, 403), ('POST', '/tasks/schedule', {'changes': [{'id': kat, 'dueDate': '2030-01-01T12:00:00Z'}]}, 403),
    ('POST', '/comments', {'content': 'x', 'taskId': kat}, 403), ('PATCH', f'/nodes/{kat}/archive', None, 403), ('DELETE', f'/tasks/{kat}', None, 403),
    ('GET', f'/tasks/{kat}/completions', None, 200), ('GET', f'/reactions?entityType=task&entityId={kat}', None, 200),
]:
    s, _ = call(m, path, body, Ka); check(f'add only: {m} {path} {json.dumps(body, ensure_ascii=False) if body else ""}', s, want)
s, r = call('GET', f'/tasks/{kat}', None, A); check('...and the task is as it was', (r['title'], r['status'] in (None, 'todo')), ('ktask', True))

# a subproject may have more than its parent; deleting the parent still needs it all
KH = limited('k higher', projects=[{'projectId': kp, 'scope': 'read'}, {'projectId': kc, 'scope': 'delete'}]); Kh = KH['rawToken']
for m, path, want in [('PATCH', f'/nodes/{kct}/archive', 200), ('PATCH', f'/nodes/{kct}/unarchive', 200), ('PUT', f'/tasks/{kct}', 200), ('PUT', f'/tasks/{kpt}', 403),
                      ('DELETE', f'/tasks/{kpt}', 403), ('DELETE', f'/projects/{kp}', 403), ('PATCH', f'/projects/{kp}/archive', 403), ('DELETE', f'/tasks/{kct}', [200, 204])]:
    s, _ = call(m, path, {'title': 'k changed'} if m == 'PUT' else None, Kh); check(f'child above its parent: {m} {path}', s, want)
s, _ = call('POST', f'/trash/{kct}/restore', None, Kh); check('...and restores in the child', s, [200, 201, 204])

# only the subproject chosen: the parent above it stays unknown
KS = limited('k sub only', projects=[{'projectId': kc, 'scope': 'write'}]); Ks = KS['rawToken']
s, _ = call('GET', f'/projects/{kp}', None, Ks); check('sub only: the parent does not exist', s, 404)
s, r = call('GET', f'/projects/{kc}', None, Ks); check('sub only: the subproject does not name its parent', (s, 'k parent' in json.dumps(r)), (200, False))
s, r = call('GET', f'/tasks/{kct}', None, Ks); check('sub only: nor does its task', (s, 'k parent' in json.dumps(r)), (200, False))
s, r = call('GET', '/projects', None, Ks); check('sub only: the project list', (s, sorted(x['id'] for x in items(r))), (200, [kc]))
s, r = call('GET', '/search?q=k%20parent', None, Ks); check('sub only: search for the parent', (s, r['projects'], r['tasks']), (200, [], []))
call('PATCH', f'/projects/{kp}/archive', None, A)
s, r = call('GET', f'/projects/{kc}', None, Ks); check('sub only: archived from above, read-only notice without the name', (s, 'k parent' in json.dumps(r), r.get('archivedRoot') is not None), (200, False, True))
s, _ = call('PUT', f'/tasks/{kct}', {'title': 'x'}, Ks); check('...and read-only for it too', s, 409)
call('PATCH', f'/projects/{kp}/unarchive', None, A)

# sideways: relations, dependencies, revisions, reactions, people, activity, copies
call('POST', f'/projects/{kc}/relations', {'relatedProjectId': kx, 'kind': 'related'}, A)
call('POST', f'/tasks/{kct}/relations', {'relatedTaskId': kxt, 'kind': 'blocks'}, A)
call('PUT', f'/tasks/{kxt}', {'title': 'ktask', 'description': 'outside secret text'}, A)
for what, (s, r), leak in [
    ('project relations', call('GET', f'/projects/{kc}/relations', None, Ks), [kx]),
    ('dependencies', call('GET', f'/dependencies?taskIds={kct}', None, Ks), [kxt]),
    ('dependencies asked for an outside task', call('GET', f'/dependencies?taskIds={kct},{kxt}', None, Ks), [kxt]),
]:
    check(f'sideways, {what}: nothing outside', (s, any(f'"id": {i}' in json.dumps(r) or f'Id": {i}' in json.dumps(r) for i in leak)), (200, False))
s, r = call('GET', f'/dependencies?taskIds={kct},{kxt}', None, Ks); check('...nor is it editable', kxt in r.get('editable', []), False)
for m, path, body, want in [
    ('POST', f'/projects/{kc}/relations', {'relatedProjectId': kx, 'kind': 'blocks'}, 404), ('GET', f'/projects/{kx}/relations', None, 404),
    ('GET', f'/node-revisions?nodeId={kxt}', None, 404), ('GET', f'/tasks/{kxt}/completions', None, 404),
    ('GET', f'/reactions?entityType=task&entityId={kxt}', None, 404), ('POST', '/reactions', {'entityType': 'task', 'entityId': kxt, 'reaction': '👍'}, 404),
    ('GET', f'/teams/assignable-users?nodeId={kxt}', None, 404), ('GET', '/teams/assignable-users', None, 403),
    ('GET', f'/tasks/occurrences?from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z&projectId={kx}', None, [200, 404]),
]:
    s, r = call(m, path, body, Ks); check(f'sideways: {m} {path}', s, want)
    if s == 200: check('...and it is empty', r, [])
s, r = call('GET', '/node-revisions?nodeId=' + str(kct), None, Ks); check('sub only: revisions of its own task', s, 200)
s, r = call('GET', '/tasks?overdue=true', None, Ks); check('the overdue list stays in reach', (s, {x['id'] for x in items(r)} - {kct}), (200, set()))
s, r = call('GET', '/tasks/occurrences?from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z', None, Ks); check('the calendar cycles stay in reach', (s, {o['taskId'] for o in r} - {kct}), (200, set()))
s, dup = call('PUT', f'/tasks/{kct}/duplicate', None, Ks); check('it copies its own task', s, [200, 201])
s, r = call('GET', f'/tasks/{dup["id"]}/relations', None, A); check('...without a link to the task outside', (s, f'"id": {kxt}' in json.dumps(r)), (200, False))
# a task brought in from outside: its history must not tell the token where it came from
kmv = mk('/tasks', {'title': 'k moved in', 'parentId': kx})
call('PUT', f'/tasks/{kmv}', {'description': 'written while outside'}, A)
call('PATCH', f'/nodes/{kmv}/move', {'parentId': kc}, A)
time.sleep(1)
s, r = call('GET', f'/activity?nodeId={kmv}', None, Ks); check('moved in: its activity does not name the project outside', (s, 'k outside secret' in json.dumps(r, ensure_ascii=False)), (200, False))
s, r = call('GET', f'/activity?projectId={kc}', None, Ks); check('moved in: nor does its project\'s activity', (s, 'k outside secret' in json.dumps(r, ensure_ascii=False)), (200, False))

# routes of no project that the earlier list did not try
for m, path, body in [('POST', '/templates', {'nodeId': kc, 'name': 'x'}), ('GET', '/templates/builtin/simple-project', None), ('POST', '/filters', {'name': 'x', 'filters': {}}), ('GET', '/filters', None),
                      ('POST', '/calendar-feeds', {'name': 'x'}), ('POST', '/notifications/read/all', None), ('POST', '/notifications', {'title': 'x'})]:
    s, _ = call(m, path, body, Ks); check(f'closed for a limited token: {m} {path}', s, [403, 404])
s, _ = upload('/import/csv', 'k.csv', CSV_IMPORT, Ks, {'parentId': kc}); check('closed for a limited token: an import, even into its project', s, 403)

# replaying a creation: a key the owner used for a task outside gives the token nothing
s, own = call('POST', '/tasks', {'title': 'k keyed', 'parentId': kx}, A, {'Idempotency-Key': 'k-replay-0001'}); check('alice creates with a key', s, 201)
s, r = call('POST', '/tasks', {'title': 'k keyed', 'parentId': kc}, Ks, {'Idempotency-Key': 'k-replay-0001'}); check('the token repeats the key: not the task outside', (s, isinstance(r, dict) and r.get('id') == own['id']), (404, False))
s, own = call('POST', '/ideas', {'text': 'k keyed idea'}, A, {'Idempotency-Key': 'k-replay-0002'})
s, r = call('POST', '/ideas', {'text': 'x'}, Ks, {'Idempotency-Key': 'k-replay-0002'}); check('...nor an idea, without the ideas line', s, 403)

# the known limit, pinned: write in one project + delete in another moves and deletes; it stays in the trash
KM = limited('k mover', projects=[{'projectId': kc, 'scope': 'write'}, {'projectId': ka, 'scope': 'delete'}]); Km = KM['rawToken']
s, _ = call('PATCH', f'/nodes/{kct}/move', {'parentId': ka}, Km); check('known limit: moved into the delete project', s, 200)
s, _ = call('DELETE', f'/tasks/{kct}', None, Km); check('known limit: ...and deleted there', s, [200, 204])
s, r = call('GET', '/trash', None, A); check('known limit: ...and alice finds it in the trash', kct in [e['id'] for e in items(r)], True)
s, _ = call('POST', f'/trash/{kct}/restore', None, A); check('...and restores it', s, [200, 201, 204])

# taking a line away holds at once
KP = limited('k lines', personal={'scope': 'write'}, ideas='read'); Kp = KP['rawToken']
check('lines: personal tasks and ideas before', (call('GET', '/tasks', None, Kp)[0], call('GET', '/ideas', None, Kp)[0]), (200, 200))
s, _ = call('PUT', f'/tokens/{KP["id"]}/access', {'limited': True, 'projects': [{'projectId': ka, 'scope': 'read'}]}, A); check('alice takes the lines away', s, 200)
s, r = call('GET', '/tasks', None, Kp); check('lines: no personal task any more', (s, [x['id'] for x in items(r) if x.get('parentId') is None]), (200, []))
check('lines: no ideas any more', call('GET', '/ideas', None, Kp)[0], 403)
check('lines: and no personal task to make', call('POST', '/tasks', {'title': 'x'}, Kp)[0], 403)
for k in (KA, KH, KS, KM, KP): call('DELETE', f'/tokens/{k["id"]}', None, A)
for p in (kp, kx, ka): call('DELETE', f'/projects/{p}', None, A)

# --- 3l. approvals: a token's risky change waits as a proposal until its owner approves it in the app (never the token)
s, ap = call('POST', '/projects', {'name': 'approve private'}, A); apr = ap['id']
s, ash = call('POST', '/projects', {'name': 'approve shared'}, A); ash = ash['id']
call('POST', f'/projects/{ash}/users', {'userId': bid, 'permission': 'read'}, A)
tp = [call('POST', '/tasks', {'title': f'ap {i}', 'projectId': apr}, A)[1]['id'] for i in range(12)]
s, ts = call('POST', '/tasks', {'title': 'ap shared', 'projectId': ash}, A); ts = ts['id']
s, ct = call('POST', '/tokens', {'name': 'careful agent', 'scope': 'delete'}, A); CT = ct['rawToken']
check('a new token asks before all kinds', (s, ct.get('approvalKinds')), (201, ['delete', 'move', 'comment', 'bulk', 'share']))
s, r = call('DELETE', f'/tasks/{tp[0]}', None, CT)
check('a token deleting a task gets 202 and a proposal', (s, r.get('approvalRequired'), isinstance(r.get('proposalId'), int)), (202, True, True))
p1 = r['proposalId']
check('...nothing is deleted yet', call('GET', f'/tasks/{tp[0]}', None, A)[0], 200)
s, r = call('GET', f'/approvals/mine/{p1}', None, CT); check('the token sees its proposal waiting, without the summary', (s, r.get('status'), 'summary' in r), (200, 'pending', False))
check('the token cannot list the owner\'s approvals', call('GET', '/approvals', None, CT)[0], 403)
check('the token cannot approve itself', call('POST', f'/approvals/{p1}/approve', {}, CT)[0], 403)
check('a session has no /approvals/mine', call('GET', '/approvals/mine', None, A)[0], 403)
check('bob cannot approve alice\'s proposal', call('POST', f'/approvals/{p1}/approve', {}, Bt)[0], 404)
check('...nor see it', p1 in [x['id'] for x in call('GET', '/approvals', None, Bt)[1]], False)
s, r = call('GET', '/approvals', None, A)
mine = next((x for x in r if x['id'] == p1), {})
check('alice sees what it would delete', (s, mine.get('kind'), mine.get('summary', {}).get('item', {}).get('title'), mine.get('changedSince')), (200, 'delete', 'ap 0', False))
check('the count for the menu', call('GET', '/approvals/count', None, A)[1].get('pending', 0) >= 1, True)
s, r = call('POST', f'/approvals/{p1}/approve', {}, A); check('alice approves: it is done', (s, r.get('status'), (r.get('result') or {}).get('status') in (200, 204)), (200, 'done', True))
check('...the task is in the trash', call('GET', f'/tasks/{tp[0]}', None, A)[0], 404)
s, r = call('GET', f'/activity?projectId={apr}', None, A)
check('...and the log names the token, not alice alone', any(e['action'] == 'task.deleted' and e['nodeId'] == tp[0] and e['actor'].get('apiToken') == 'careful agent' for e in r['items']), True)
check('an approval is answered once', call('POST', f'/approvals/{p1}/approve', {}, A)[0], 409)
check('the ticket header is no credential by itself', call('DELETE', f'/tasks/{tp[1]}', None, None, {'X-Agent-Approval': 'enc:v1:x:y:z'})[0], 401)
check('...nor together with a token', call('DELETE', f'/tasks/{tp[1]}', None, CT, {'X-Agent-Approval': 'enc:v1:x:y:z'})[0], 401)
check('...and the task is still there', call('GET', f'/tasks/{tp[1]}', None, A)[0], 200)

# Comments: only where someone else reads them. Moves: only into or out of a project tree.
check('a comment nobody else reads is not asked about', call('POST', '/comments', {'content': 'note', 'taskId': tp[1]}, CT)[0], 201)
s, r = call('POST', '/comments', {'content': 'bob reads this', 'taskId': ts}, CT); check('a comment bob can read waits', s, 202)
s, r = call('GET', '/approvals', None, A); pc = next(x for x in r if x['id'] == call('GET', '/approvals/mine?status=pending', None, CT)[1][0]['proposalId'])
check('...alice sees its text and that one other person reads there', (pc['summary'].get('text'), pc['summary'].get('audience')), ('bob reads this', 1))
s, r = call('POST', f'/approvals/{pc["id"]}/reject', {'reason': 'not in that project'}, A); check('alice rejects it with a reason', (s, r.get('status')), (200, 'rejected'))
s, r = call('GET', f'/approvals/mine/{pc["id"]}', None, CT); check('the token sees the reason', (r.get('status'), r.get('reason')), ('rejected', 'not in that project'))
check('...and no comment was written', 'bob reads this' in json.dumps(call('GET', f'/comments?taskId={ts}', None, A)[1]), False)
s, sub = call('POST', '/projects', {'name': 'approve sub', 'parentId': apr}, A)
check('a move within the project tree is not asked about', call('PATCH', f'/nodes/{tp[1]}/move', {'parentId': sub['id']}, CT)[0], 200)
s, r = call('PUT', f'/tasks/{tp[1]}', {'parentId': ash}, CT); check('a move into another project waits', s, 202)
pm = r['proposalId']
s, r = call('GET', '/approvals', None, A); m = next(x for x in r if x['id'] == pm)['summary']
check('...showing from where to where and who reads there', (m['from']['name'], m['to']['name'], m['audience']), ('approve private', 'approve shared', 1))
call('PUT', f'/tasks/{tp[1]}', {'title': 'ap 1 renamed'}, A)
s, r = call('GET', '/approvals', None, A); check('something changed since: shown', next(x for x in r if x['id'] == pm).get('changedSince'), True)
check('...and it can no longer be approved', call('POST', f'/approvals/{pm}/approve', {}, A)[0], 409)
check('...the task stayed', call('GET', f'/tasks/{tp[1]}', None, A)[1].get('parentId'), sub['id'])

# Many changes at once; what a token may not do is refused at once, never proposed.
check('a bulk change of ten tasks is not asked about', call('POST', '/tasks/bulk', {'ids': tp[2:12], 'data': {'priority': 2}}, CT)[0], [200, 201])
s, r = call('POST', '/tasks/bulk', {'ids': tp[1:12], 'data': {'priority': 3}}, CT); check('of eleven it waits', (s, r.get('proposalId') is not None), (202, True))
pb = r['proposalId']
s, ro = call('POST', '/tokens', {'name': 'reader', 'scope': 'read'}, A); RO = ro['rawToken']
check('a read token deleting is refused, not proposed', call('DELETE', f'/tasks/{tp[2]}', None, RO)[0], 403)
check('a token of bob\'s cannot propose about alice\'s task', call('DELETE', f'/tasks/{tp[2]}', None, call('POST', '/tokens', {'name': 'bobs agent', 'scope': 'delete'}, Bt)[1]['rawToken'])[0], 404)
s, _ = call('PUT', f'/tokens/{ct["id"]}/access', {'scope': 'write'}, A); check('alice lowers the token to write', s, 200)
s, r = call('DELETE', f'/tasks/{tp[3]}', None, CT); check('...it cannot even ask to delete now', s, 403)
s, r = call('POST', f'/approvals/{pb}/approve', {}, A); check('its earlier bulk change still runs, as the token', (s, r.get('status')), (200, 'done'))
check('...all eleven changed', [call('GET', f'/tasks/{i}', None, A)[1].get('priority') for i in tp[1:12]], [3] * 11)

# The owner chooses what to be asked about; a deleted token's proposals are rejected.
s, r = call('PUT', f'/tokens/{ct["id"]}/access', {'scope': 'delete', 'approvalKinds': ['comment']}, A); check('alice asks only about comments now', (s, r.get('approvalKinds')), (200, ['comment']))
check('...so it deletes at once', call('DELETE', f'/tasks/{tp[4]}', None, CT)[0], [200, 204])
s, r = call('POST', '/comments', {'content': 'again', 'taskId': ts}, CT); check('...but a comment bob reads still waits', s, 202)
pr = r['proposalId']
call('DELETE', f'/tokens/{ct["id"]}', None, A)
s, r = call('GET', '/approvals?show=decided', None, A); check('deleting the token rejects what it asked', next(x['status'] for x in r if x['id'] == pr), 'rejected')
call('DELETE', f'/tokens/{ro["id"]}', None, A)
for p in (apr, ash): call('DELETE', f'/projects/{p}', None, A)

# What the owner is shown must be all that happens: nothing opened to others unasked, nothing added after asking.
s, atm = call('POST', '/teams', {'name': 'Approval team'}, A); atm = atm['id']
call('POST', '/team-members', {'teamId': atm, 'userId': bid}, A)
s, ct = call('POST', '/tokens', {'name': 'opening agent', 'scope': 'delete'}, A); CT = ct['rawToken']
def atask(title, **more): return call('POST', '/tasks', {'title': title, **more}, A)[1]['id']
def proposal(pid): return next((x for x in call('GET', '/approvals', None, A)[1] if x['id'] == pid), {})
def bob_sees(t): return call('GET', f'/tasks/{t}', None, Bt)[0]
with_bob = atask('ap with bob', assigneeId=bid); secret = atask('ap secret'); plain = atask('ap plain')
check('a move between personal tasks nobody else sees is not asked about', call('PATCH', f'/nodes/{atask("ap child")}/move', {'parentId': plain}, CT)[0], 200)
for how, m, path, body in [
    ('move', 'PATCH', f'/nodes/{secret}/move', {'parentId': with_bob}),
    ('update', 'PUT', f'/tasks/{secret}', {'parentId': with_bob}),
    ('bulk change', 'POST', '/tasks/bulk', {'ids': [secret], 'data': {'parentId': with_bob}}),
]:
    s, r = call(m, path, body, CT); check(f'under a personal task bob is assigned to: a {how} waits', s, 202)
sm = proposal(r['proposalId'])['summary']; check('...naming where it goes and that one other person reads it', (sm['to']['name'], sm['audience']), ('ap with bob', 1))
check('...and bob cannot see it', bob_sees(secret), 404)
s, r = call('POST', f'/tasks/{secret}/assignees', {'userId': bid}, CT); check('assigning a personal task to someone who cannot see it waits', (s, r.get('kind')), (202, 'share'))
sm = proposal(r['proposalId'])['summary']; check('...naming the person', sm['person']['id'], bid)
check('...and bob still cannot see it', bob_sees(secret), 404)
s, r = call('POST', f'/approvals/{r["proposalId"]}/approve', {}, A); check('approved, it is assigned', (s, r.get('status'), bob_sees(secret)), (200, 'done', 200))
check('assigning someone who can see it is not asked about', call('POST', f'/tasks/{with_bob}/assignees', {'userId': bid}, CT)[0], 201)
check('someone the user may not assign is refused, not proposed', call('POST', f'/tasks/{plain}/assignees', {'userId': cid}, CT)[0], 400)
s, idea = call('POST', '/ideas', {'text': 'ap idea'}, A)
check('a token cannot share an idea with a team', call('PUT', f'/ideas/{idea["id"]}/teams', {'teamIds': [atm]}, CT)[0], 403)
check('...the user can', call('PUT', f'/ideas/{idea["id"]}/teams', {'teamIds': [atm]}, A)[0], 200)

junk = atask('ap junk'); wanted = atask('ap wanted')
s, r = call('DELETE', f'/tasks/{junk}', None, CT); pj = r['proposalId']
check('something moved below what waits to be deleted', call('PATCH', f'/nodes/{wanted}/move', {'parentId': junk}, CT)[0], 200)
check('...shows as changed', proposal(pj).get('changedSince'), True)
check('...and the deletion can no longer be approved', call('POST', f'/approvals/{pj}/approve', {}, A)[0], 409)
check('...so it is still there', call('GET', f'/tasks/{wanted}', None, A)[0], 200)
s, quiet = call('POST', '/projects', {'name': 'approve quiet'}, A); quiet = quiet['id']
s, r = call('PATCH', f'/nodes/{plain}/move', {'parentId': quiet}, CT); pq = r['proposalId']
check('a move to where nobody else reads', (s, proposal(pq)['summary']['audience'], proposal(pq)['changedSince']), (202, 0, False))
call('POST', f'/projects/{quiet}/users', {'userId': bid, 'permission': 'read'}, A)
check('...cannot be approved once the project was shared', (proposal(pq).get('changedSince'), call('POST', f'/approvals/{pq}/approve', {}, A)[0]), (True, 409))
check('...what it was worked out from is not returned', 'versions' in proposal(pq), False)
call('DELETE', f'/tokens/{ct["id"]}', None, A)

# The change limit counts every change: requests sent at once, and everything an import creates.
import concurrent.futures
s, lt = call('POST', '/tokens', {'name': 'racing agent', 'scope': 'write', 'changeLimit': 5}, A); LT = lt['rawToken']
with concurrent.futures.ThreadPoolExecutor(20) as pool:
    raced = list(pool.map(lambda i: call('POST', '/tasks', {'title': f'race {i}', 'projectId': quiet}, LT)[0], range(20)))
check('twenty creates sent at once with a limit of five: five get through', (raced.count(201), raced.count(403)), (5, 15))
s, lt2 = call('POST', '/tokens', {'name': 'importing agent', 'scope': 'write', 'changeLimit': 5}, A); LT2 = lt2['rawToken']
def rows(n): return 'title\n' + '\n'.join(f'row {i}' for i in range(n))
s, r = upload('/import/csv', 'Big.csv', rows(20), LT2); check('an import larger than what is left is refused whole', (s, 'more changes' in str(r)), (403, True))
s, r = upload('/import/csv', 'Small.csv', rows(3), LT2); check('a smaller one passes', s, 201)
s, r = upload('/import/csv', 'Small.csv', rows(3), LT2); check('...and counts as all it created', s, 403)
for t in (lt, lt2): call('DELETE', f'/tokens/{t["id"]}', None, A)

# Undo never takes along what is not the token's.
def undo_items(tid): return call('GET', f'/tokens/{tid}/undo', None, A)[1]['items']
s, ut = call('POST', '/tokens', {'name': 'undone agent', 'scope': 'delete', 'approvalKinds': []}, A); UT = ut['rawToken']
s, garden = call('POST', '/projects', {'name': 'approve garden'}, A); garden = garden['id']
call('POST', f'/projects/{garden}/users', {'userId': bid, 'permission': 'write'}, A)
call('DELETE', f'/projects/{garden}', None, A)
check('the token restores a project', call('POST', f'/trash/{garden}/restore', {}, UT)[0], [200, 201])
s, bt = call('POST', '/tasks', {'title': 'work of bob', 'projectId': garden}, Bt); time.sleep(0.5)
it = undo_items(ut['id']); check('undoing the restore is refused after bob worked there', [(i['status'], i.get('reason')) for i in it if i['entry']['action'] == 'project.restored'], [('skip', 'changed_since')])
call('POST', f'/tokens/{ut["id"]}/undo', {'entryIds': [i['entry']['id'] for i in it]}, A)
check('...and his task stays', call('GET', f'/tasks/{bt["id"]}', None, Bt)[0], 200)
old = atask('ap older'); s, box = call('POST', '/tasks', {'title': 'box of the agent'}, UT); box = box['id']
check('the token moves an older task into its own', call('PATCH', f'/nodes/{old}/move', {'parentId': box}, UT)[0], 200); time.sleep(0.5)
it = undo_items(ut['id']); made = [i['entry']['id'] for i in it if i['entry']['action'] == 'task.created' and i['entry']['nodeId'] == box]
s, r = call('POST', f'/tokens/{ut["id"]}/undo', {'entryIds': made}, A); check('undoing only the creation is refused', [(x['status'], x.get('reason')) for x in r], [('skip', 'holds_moved')])
check('...the older task stays', call('GET', f'/tasks/{old}', None, A)[0], 200)
moved = [i['entry']['id'] for i in it if i['entry']['nodeId'] == old]
s, r = call('POST', f'/tokens/{ut["id"]}/undo', {'entryIds': made + moved}, A); check('undoing both works', [x['status'] for x in r], ['done', 'done'])
check('...it is back where it was, and the agent\'s task is gone', (call('GET', f'/tasks/{old}', None, A)[1].get('parentId'), call('GET', f'/tasks/{box}', None, A)[0]), (None, 404))
call('DELETE', f'/tokens/{ut["id"]}', None, A)
for p in (quiet, garden): call('DELETE', f'/projects/{p}', None, A)
call('DELETE', f'/teams/{atm}', None, A)

# --- 4. sharing works & respects permission levels
s, _ = call('POST', f'/projects/{pid}/users', {'userId': bid, 'permission': 'read'}, A); check('alice shares read with bob', s, [200, 201])
s, _ = call('GET', f'/tasks/{tid}', None, Bt); check('bob(read) can read task', s, 200)
s, _ = call('GET', f'/nodes/{pid}/tree', None, Bt); check('bob(read) can read tree', s, 200)
s, shared = call('GET', OCC, None, Bt); check('bob(read) sees the shared cycles', (s, len([o for o in shared if o['taskId'] == rt['id']])), (200, 3))
s, _ = call('GET', COMP, None, Bt); check('bob(read) reads completion history', s, 200)
s, _ = call('PUT', f'/tasks/{tid}', {'title': 'x'}, Bt); check('bob(read) cannot edit', s, 403)
s, _ = call('GET', CK, None, Bt); check('bob(read) reads the checklist', s, 200)
for name, m, path, body in [
    ('add', 'POST', CK, {'title': 'x'}),
    ('tick', 'PATCH', CKI, {'done': True}),
    ('delete', 'DELETE', CKI, None),
    ('reorder', 'PUT', f'{CK}/order', {'ids': [ci['item']['id']]}),
]:
    s, _ = call(m, path, body, Bt); check(f'bob(read) cannot {name} checklist items', s, 403)
s, gd = call('GET', DEPS, None, Bt); check('bob(read) sees the arrow but may not edit', (s, len(gd['dependencies']), gd['editable']), (200, 1, []))
s, _ = call('POST', '/tasks/schedule', SCHED, Bt); check('bob(read) cannot reschedule', s, 403)
s, _ = call('POST', '/comments', {'content': 'hi', 'taskId': tid}, Bt); check('bob(read) cannot comment', s, 403)
s, _ = call('GET', f'/webhooks?projectId={pid}', None, Bt); check('bob(read) cannot list webhooks', s, 403)
s, _ = call('POST', f'/projects/{pid}/users', {'userId': cid, 'permission': 'read'}, Bt); check('bob(read) cannot add members', s, 403)
s, bks = call('GET', f'/projects/{pid}/buckets', None, Bt); check('bob(read) can read buckets', s, 200)
s, _ = call('POST', f'/projects/{pid}/buckets', {'title': 'x', 'status': 'open'}, Bt); check('bob(read) cannot add buckets', s, 403)
s, _ = call('PUT', f'/projects/{pid}/buckets/{bks[0]["id"]}', {'title': 'x'}, Bt); check('bob(read) cannot rename buckets', s, 403)
s, _ = call('GET', f'/projects/{pid}/buckets', None, C); check('carol cannot read buckets', s, 404)
s, _ = call('PUT', f'/projects/{pid}/users/{bid}', {'permission': 'write'}, A); check('alice upgrades bob to write', s, [200, 204])
s, r = call('PUT', f'/tasks/{tid}', {'title': 'edited by bob'}, Bt); check('bob(write) can edit', s, 200)
s, r = call('PATCH', CKI, {'done': True}, Bt); check('bob(write) ticks a checklist item', (s, r['allDone']), (200, True))
s, gd = call('GET', DEPS, None, Bt); check('bob(write) may edit both bars', (s, sorted(gd['editable'])), (200, sorted([tid, gid])))
s, _ = call('POST', '/tasks/schedule', SCHED, Bt); check('bob(write) can reschedule', s, 200)
s, _ = call('POST', f'/projects/{pid}/buckets', {'title': 'x', 'status': 'open'}, Bt); check('bob(write) cannot add buckets', s, 403)
s, r = call('PUT', f'/tasks/{tid}', {'bucketId': bks[0]['id']}, Bt); check('bob(write) can move a task between buckets', s, 200)
s, _ = call('POST', '/comments', {'content': 'hi', 'taskId': tid}, Bt); check('bob(write) can comment', s, 201)
s, cl = call('GET', f'/comments?taskId={tid}', None, Bt)
authors = [c['author'] for c in cl if c.get('author')] if s == 200 else []
check("a collaborator gets only the public fields of comment authors (no email, role or lock state)", (s, bool(authors), all(set(a) <= {'id', 'username', 'name', 'avatarUrl'} for a in authors)), (200, True, True))
s, ps = call('GET', f'/projects/{pid}/users', None, A)
check("the share list names people by their public fields only", (s, all(set(e['user']) <= {'id', 'username', 'name', 'avatarUrl'} for e in ps if e.get('user'))), (200, True))
s, me = call('GET', '/users/me', None, Bt); check('a user still gets their own whole row', (s, me.get('email'), me.get('role')), (200, 'bob@example.com', 'user'))
# A repeated Idempotency-Key does not outlive the access it was sent with.
s, ip = call('POST', '/projects', {'name': 'Replay probe'}, A)
s, _ = call('POST', f"/projects/{ip['id']}/users", {'userId': bid, 'permission': 'write'}, A)
s, rt1 = call('POST', '/tasks', {'title': 'bob keyed', 'parentId': ip['id']}, Bt, {'Idempotency-Key': 'replay-after-revoke-1'}); check('bob creates a task with a key', s, 201)
s, _ = call('DELETE', f"/projects/{ip['id']}/users/{bid}", None, A)
s, _ = call('PUT', f"/tasks/{rt1['id']}", {'description': 'private notes of alice'}, A)
s, r = call('POST', '/tasks', {'title': 'bob keyed', 'parentId': ip['id']}, Bt, {'Idempotency-Key': 'replay-after-revoke-1'})
check('after losing access, repeating the key gets 404, not the current task', (s, 'private notes' in json.dumps(r)), (404, False))
if SQL:  # A request cut off after reserving its key (the server stopped) must not block that key for good.
    def cut_off(key, minutes): subprocess.run(SQL, shell=True, input=f"INSERT INTO idempotency_keys (userId, scope, `key`, createdAt) VALUES ({bid}, 'task', '{key}', NOW(6) - INTERVAL {minutes} MINUTE)", text=True, capture_output=True, check=True)
    cut_off('cut-off-long-ago', 3); cut_off('cut-off-just-now', 1)
    s, c1 = call('POST', '/tasks', {'title': 'bob again'}, Bt, {'Idempotency-Key': 'cut-off-long-ago'}); check('a creation cut off by a restart is made by the next repeat', s, 201)
    s, c2 = call('POST', '/tasks', {'title': 'bob again'}, Bt, {'Idempotency-Key': 'cut-off-long-ago'}); check('...once', (s, c2.get('id')), (201, c1.get('id')))
    s, _ = call('POST', '/tasks', {'title': 'bob again'}, Bt, {'Idempotency-Key': 'cut-off-just-now'}); check('...but not while the first request may still be running', s, 503)
s, bl = call('POST', '/labels', {'title': 'bob label on create', 'color': '#112233'}, Bt); s, al = call('POST', '/labels', {'title': 'alice label on create', 'color': '#112233'}, A)
s, lt = call('POST', '/tasks', {'title': 'bob labelled', 'labelIds': [bl['id']]}, Bt); s2, ls = call('GET', f"/tasks/{lt['id']}/labels", None, Bt)
check('a task is created with its labels', (s, [x['label']['id'] for x in ls]), (201, [bl['id']]))
s, _ = call('POST', '/tasks', {'title': 'bob probing', 'labelIds': [al['id']]}, Bt); s2, mine = call('GET', '/tasks?search=bob%20probing', None, Bt)
check("...but not with another user's label, and then nothing is created", (s, mine), (404, []))
# A grant on a subproject does not show the project above it.
s, pp = call('POST', '/projects', {'name': 'Parent secret', 'description': 'parent notes'}, A)
s, ps2 = call('POST', '/projects', {'name': 'Shared sub', 'parentId': pp['id']}, A)
s, _ = call('POST', f"/projects/{ps2['id']}/users", {'userId': cid, 'permission': 'read'}, A)
s, _ = call('GET', f"/projects/{pp['id']}", None, C); check('a subproject grantee cannot open the parent', s, 404)
s, got = call('GET', f"/projects/{ps2['id']}", None, C)
check('...and the subproject does not carry its row', (s, 'parent' in got, 'Parent secret' in json.dumps(got), got.get('parentId')), (200, False, False, pp['id']))
s, _ = call('PATCH', f"/projects/{pp['id']}/archive", None, A)
s, got = call('GET', f"/projects/{ps2['id']}", None, C)
check("...nor its name once it is archived", (s, (got.get('archivedRoot') or {}).get('id'), (got.get('archivedRoot') or {}).get('title')), (200, pp['id'], None))
s, got = call('GET', f"/projects/{ps2['id']}", None, A); check('the owner still sees which project it is', (got.get('archivedRoot') or {}).get('title'), 'Parent secret')
s, _ = call('PATCH', f"/projects/{pp['id']}/unarchive", None, A)
s, _ = call('PUT', f'/projects/{pid}', {'name': 'hijack'}, Bt); check('bob(write) cannot edit project', s, 403)
s, _ = call('DELETE', f'/projects/{pid}', None, Bt); check('bob(write) cannot delete project', s, 403)
s, _ = call('PUT', f'/tasks/{tid}', {'projectId': 999999}, Bt); check('cannot move task to missing project', s, 404)
s, _ = call('GET', f'/tasks/{tid}', None, C); check('carol still locked out', s, 404)
s, _ = call('GET', COMP, None, C); check('carol cannot read completion history', s, 404)
s, _ = call('POST', '/reactions', {'entityType': 'weird', 'entityId': tid, 'reaction': 'x'}, A); check('reaction bad entityType rejected', s, 400)

# --- 4b. a project Manager (admin grant) edits, archives and shares, but cannot delete, purge or move the
#         project (or a subproject) on any path; a reader does not see who else has access
s, mp = call('POST', '/projects', {'name': 'Managed'}, A); mpid = mp['id']
s, ms = call('POST', '/projects', {'name': 'Managed sub', 'parentId': mpid}, A); msid = ms['id']
s, bq = call('POST', '/projects', {'name': 'Bob own'}, Bt); bqid = bq['id']
s, _ = call('POST', f'/projects/{mpid}/users', {'userId': bid, 'permission': 'admin'}, A); check('alice makes bob manager of a project', s, [200, 201])
s, _ = call('POST', f'/projects/{mpid}/users', {'userId': cid, 'permission': 'read'}, A); check('alice shares it read with carol', s, [200, 201])
s, _ = call('GET', f'/projects/{mpid}/users', None, C); check('a reader cannot list who else has access', s, 403)
s, _ = call('GET', f'/projects/{mpid}/teams', None, C); check('a reader cannot list the teams it is shared with', s, 403)
s, _ = call('GET', f'/projects/{mpid}/users', None, Bt); check('the manager lists the members', s, 200)
s, p = call('GET', f'/projects/{mpid}', None, Bt); check('the manager is told they cannot delete or move it', (s, p.get('canRemove')), (200, False))
s, p = call('GET', f'/projects/{mpid}', None, A); check('the owner is told they can', (s, p.get('canRemove')), (200, True))
s, _ = call('PUT', f'/projects/{mpid}', {'name': 'Managed (renamed)'}, Bt); check('the manager renames it (/projects)', s, 200)
s, _ = call('PUT', f'/nodes/{mpid}', {'description': 'edited'}, Bt); check('the manager edits it (/nodes)', s, 200)
s, _ = call('PATCH', f'/projects/{mpid}/archive', None, Bt); check('the manager archives it (/projects)', s, 200)
s, _ = call('PATCH', f'/nodes/{mpid}/unarchive', None, Bt); check('the manager unarchives it (/nodes)', s, 200)

# --- 4b'. an archived project and everything inside it are hidden from lists and read-only until restored
s, at = call('POST', '/tasks', {'title': 'In the archive', 'projectId': mpid}, A); atid = at['id']
s, _ = call('PATCH', f'/projects/{mpid}/archive', None, Bt); check('the manager archives it again', s, 200)
s, r = call('GET', f'/tasks/{atid}', None, A); check('a task in an archived project can still be read', (s, (r.get('archivedRoot') or {}).get('id')), (200, mpid))
s, _ = call('PUT', f'/tasks/{atid}', {'title': 'changed'}, A); check('a task in an archived project cannot be edited', s, 409)
s, _ = call('POST', '/tasks', {'title': 'new', 'projectId': mpid}, A); check('no new task in an archived project', s, 409)
s, _ = call('POST', '/comments', {'content': 'hi', 'taskId': atid}, A); check('no comment on a task in an archived project', s, 409)
s, _ = call('DELETE', f'/nodes/{atid}', None, A); check('a task in an archived project cannot be deleted', s, 409)
s, _ = call('PUT', f'/projects/{msid}', {'name': 'changed'}, A); check('a subproject of an archived project cannot be edited', s, 409)
s, _ = call('PATCH', f'/nodes/{msid}/unarchive', None, A); check('a subproject cannot be unarchived on its own', s, 409)
s, _ = call('PATCH', f'/nodes/{atid}/move', {'parentId': bqid}, Bt); check('nothing can be moved out of an archived project', s, 409)
s, _ = call('PUT', f'/projects/{mpid}/users/{cid}', {'permission': 'write'}, A); check('sharing of an archived project cannot change', s, 409)
s, lst = call('GET', '/projects', None, A); check('an archived project and its subprojects are left out of lists', len({mpid, msid} & {p['id'] for p in lst}), 0)
s, lst = call('GET', '/projects?archived=only', None, A); check('the archive lists the archived project itself', ({p['id'] for p in lst} >= {mpid}, msid in {p['id'] for p in lst}), (True, False))
s, lst = call('GET', '/tasks', None, A); check('tasks inside an archived project are left out of task lists', atid in {t['id'] for t in lst}, False)
s, lst = call('GET', f'/tasks?projectId={mpid}', None, A); check('the archived project still shows its own tasks', atid in {t['id'] for t in lst}, True)
s, lst = call('GET', '/tasks?includeArchived=true', None, A); check('"show archived" brings them back', atid in {t['id'] for t in lst}, True)
s, _ = call('POST', '/reactions', {'entityType': 'task', 'entityId': atid, 'reaction': 'x'}, A); check('no reaction inside an archived project', s, 409)
s, _ = call('PATCH', f'/projects/{mpid}/unarchive', None, C); check('a reader cannot unarchive it', s, 403)
s, _ = call('PATCH', f'/nodes/{mpid}/unarchive', None, Bt); check('the manager restores it', s, 200)
s, _ = call('PUT', f'/tasks/{atid}', {'title': 'changed'}, A); check('restored: the task can be edited again', s, 200)
s, _ = call('PATCH', f'/nodes/{atid}/archive', None, A); check('a task can be archived on its own', s, 200)
s, lst = call('GET', '/tasks?archived=only', None, A); check('the archive lists the archived task', atid in {t['id'] for t in lst}, True)
s, tr = call('GET', f'/nodes/{mpid}/tree', None, A); check('an archived task is left out of its project tree (mind map)', atid in {c['id'] for c in tr.get('children', [])}, False)
s, _ = call('PUT', f'/tasks/{atid}', {'isArchived': False}, A); s2, r = call('GET', f'/tasks/{atid}', None, A)
check('isArchived cannot be changed through a normal update', r.get('isArchived'), True)
s, _ = call('PATCH', f'/nodes/{atid}/unarchive', None, A); check('the task is restored', s, 200)
s, _ = call('DELETE', f'/projects/{mpid}', None, Bt); check('the manager cannot delete it (/projects)', s, 403)
s, _ = call('DELETE', f'/nodes/{mpid}', None, Bt); check('the manager cannot delete it (/nodes)', s, 403)
s, _ = call('DELETE', f'/nodes/{msid}', None, Bt); check('the manager cannot delete a subproject either', s, 403)
s, _ = call('PATCH', f'/nodes/{mpid}/move', {'parentId': bqid}, Bt); check('the manager cannot move it under their own project (move)', s, 403)
s, _ = call('PUT', f'/nodes/{mpid}', {'parentId': bqid}, Bt); check('the manager cannot move it under their own project (/nodes)', s, 403)
s, _ = call('PUT', f'/projects/{mpid}', {'parentId': bqid}, Bt); check('the manager cannot move it under their own project (/projects)', s, 403)
s, _ = call('PATCH', f'/nodes/{msid}/move', {'parentId': None}, Bt); check('the manager cannot pull a subproject out to the top level', s, 403)
s, _ = call('DELETE', f'/nodes/{msid}', None, A); check('the owner deletes the subproject', s, [200, 204])
s, _ = call('DELETE', f'/trash/{msid}', None, Bt); check('the manager cannot purge it from the trash', s, 403)
s, _ = call('DELETE', f'/trash/{msid}', None, A); check('the owner purges it', s, [200, 204])
s, lst = call('GET', '/projects', None, C)
check('a reader sees who owns a shared project', next((p.get('owner') or {}).get('username') for p in lst if p['id'] == mpid), 'alice')
s, lst = call('GET', '/projects', None, A); check('no owner label on your own projects', 'owner' in next(p for p in lst if p['id'] == mpid), False)
for m, path, body in (('PUT', f'/projects/{mpid}/duplicate', None), ('PUT', f'/nodes/{mpid}/duplicate', None), ('POST', '/templates', {'nodeId': mpid, 'name': 'x'})):
    s, _ = call(m, path, body, C); check(f'a reader cannot take a copy ({path})', s, 403)
s, tp = call('POST', '/templates', {'nodeId': mpid, 'name': 'Managed template'}, Bt); check('the manager saves it as a template', s, 201)
call('DELETE', f'/templates/{tp["id"]}', None, Bt)
s, cp = call('PUT', f'/projects/{mpid}/duplicate', None, Bt)
check('a manager\'s copy is theirs: owned and created by them, not shared, no owner label', (s, cp['ownerId'] == bid, cp.get('createdBy') == bid), (200, True, True))
s, _ = call('GET', f'/projects/{cp["id"]}', None, A); check('the original owner does not get the copy', s, 404)
s, _ = call('DELETE', f'/projects/{cp["id"]}', None, Bt); check('the manager deletes their copy', s, [200, 204])
s, _ = call('DELETE', f'/projects/{mpid}', None, A); check('the owner deletes the project', s, [200, 204])

# --- 4c. public share links: only the owner publishes; the link shows the subtree read-only without a
#         session, never people; a Manager, a stranger and a revoked/expired/switched-off link get nothing
def shared(raw):
    """The public view: the token goes in the body (the page keeps it in the URL fragment), never in a URL."""
    req = urllib.request.Request(f'{B}/shared', data=json.dumps({'token': raw}).encode(), method='POST')
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, context=CTX) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, ''
s, sp = call('POST', '/projects', {'name': 'Public plan'}, A); spid = sp['id']
s, st = call('POST', '/tasks', {'title': 'Public task', 'projectId': spid, 'description': 'shown'}, A); stid = st['id']
s, _ = call('POST', '/tasks', {'title': 'Public subtask', 'parentTaskId': stid}, A)
s, _ = call('POST', f'/projects/{spid}/users', {'userId': bid, 'permission': 'admin'}, A); check('alice makes bob manager of the public project', s, [200, 201])
s, _ = call('POST', '/share-links', {'nodeId': spid, 'acknowledged': True}, Bt); check('a Manager cannot publish the project', s, 403)
s, _ = call('POST', '/share-links', {'nodeId': stid, 'acknowledged': True}, Bt); check('a Manager cannot publish a task in it', s, 403)
s, _ = call('POST', '/share-links', {'nodeId': spid, 'acknowledged': True}, C); check('a stranger cannot publish it (404)', s, 404)
s, _ = call('POST', '/share-links', {'nodeId': spid}, A); check('publishing needs the confirmation', s, 400)
s, _ = call('POST', '/share-links', {'nodeId': spid, 'acknowledged': True, 'expiresAt': '2020-01-01T00:00:00Z'}, A); check('an expiry in the past is refused', s, 400)
s, sl = call('POST', '/share-links', {'nodeId': spid, 'acknowledged': True}, A); check('the owner publishes the project', s, 201)
check('the raw token is handed out once', sl.get('rawToken', '').startswith('nos_'), True)
s, body = shared(sl['rawToken']); check('the link opens without a session', s, 200)
check('it shows the project, its tasks and subtasks', all(x in body for x in ('Public plan', 'Public task', 'Public subtask', 'shown')), True)
check('it shows no people or internals', any(x in body for x in ('alice', 'ownerId', 'createdBy', 'tokenHash')), False)
s, tl = call('POST', '/share-links', {'nodeId': stid, 'acknowledged': True}, A); check('the owner publishes a task too', s, 201)
s, _ = call('PATCH', f'/nodes/{stid}/archive', None, A); check('the owner archives the task', s, 200)
time.sleep(0.5)  # links are revoked right after the archive (in the background)
check('archiving revoked the task\'s link', shared(tl['rawToken'])[0], 404)
s, r = call('GET', f'/share-links/node/{stid}', None, A); check('...it is gone from the list', (s, r.get('links')), (200, []))
s, body = shared(sl['rawToken']); check('the project link leaves out the archived task and its subtask', (s, any(x in body for x in ('Public task', 'Public subtask'))), (200, False))
s, _ = call('POST', '/share-links', {'nodeId': stid, 'acknowledged': True}, A); check('no new link on an archived task', s, 409)
s, _ = call('PATCH', f'/nodes/{stid}/unarchive', None, A); check('the owner restores the task', s, 200)
s, body = shared(sl['rawToken']); check('restored: the project link shows it again', 'Public task' in body, True)
s, r = call('GET', f'/share-links/node/{spid}', None, Bt); check('a Manager sees no links and may not share', (s, r.get('canShare'), r.get('links')), (200, False, []))
s, _ = call('GET', f'/share-links/node/{spid}', None, C); check('a stranger cannot list the links (404)', s, 404)
s, r = call('GET', f'/share-links/node/{spid}', None, A); check('the owner lists the link, without its hash', (s, r['canShare'], len(r['links']), 'tokenHash' in json.dumps(r)), (200, True, 1, False))
s, _ = call('DELETE', f'/share-links/{sl["id"]}', None, Bt); check('a Manager cannot revoke it (404)', s, 404)
s, mine = call('GET', '/share-links', None, Bt); check('it is not in bob\'s own list', any(x['id'] == sl['id'] for x in mine), False)
check('unknown share token', shared('nos_' + '0' * 48)[0], 404)
check('malformed share token', shared('../../health')[0], [400, 404])
s, _ = call('GET', f'/shared/{sl["rawToken"]}'); check('a token in the URL path is not accepted', s, 404)
s, tl = call('POST', '/share-links', {'nodeId': stid, 'acknowledged': True}, A); check('the owner publishes one task', s, 201)
s, body = shared(tl['rawToken']); check('a task link shows the task and its subtasks only', (s, 'Public subtask' in body, 'Public plan' in body), (200, True, False))
if SQL:
    def setting(v): subprocess.run(SQL, shell=True, input=f"INSERT INTO app_settings (`key`, value) VALUES ('publicShareLinks', '{v}') ON DUPLICATE KEY UPDATE value = '{v}';", text=True, check=True, capture_output=True)
    setting('false')
    check('a link stops working while public links are off', shared(sl['rawToken'])[0], 404)
    s, _ = call('POST', '/share-links', {'nodeId': spid, 'acknowledged': True}, A); check('no new links while they are off', s, 403)
    s, cfg = call('GET', '/auth/config'); check('the config tells the UI they are off', cfg.get('publicShareLinks'), False)
    setting('true')
    check('it works again when they are back on', shared(sl['rawToken'])[0], 200)
s, _ = call('DELETE', f'/share-links/{sl["id"]}', None, A); check('the owner revokes the link', s, 204)
check('a revoked link is gone', shared(sl['rawToken'])[0], 404)
s, _ = call('DELETE', f'/tasks/{stid}', None, A); check('alice trashes the published task', s, [200, 204])
check('a link to a trashed task is gone', shared(tl['rawToken'])[0], 404)
time.sleep(1)  # activity is written asynchronously
s, r = call('GET', f'/activity?projectId={spid}', None, A)
got = [e['action'] for e in r['items']] if s == 200 else []
check('creating and revoking links is in the activity log', ('project.share_link_created' in got, 'project.share_link_revoked' in got, 'task.share_link_created' in got), (True, True, True))
s, _ = call('DELETE', f'/projects/{spid}', None, A); check('alice deletes the public project', s, [200, 204])

# --- 5. team roles: manager (own team only) / member / outsider / app admin
def team_role(tok, team_id, username):
    s, ms = call('GET', f'/team-members?teamId={team_id}', None, tok)
    return next((m for m in ms if m['user']['username'] == username), None) if s == 200 else None

s, team = call('POST', '/teams', {'name': 'Smoke team'}, A); check('alice creates a team (a one-person team is fine)', s, 201)
tm = team['id']
s, ms = call('GET', f'/team-members?teamId={tm}', None, A)
check('the creator is the first manager', [(m['user']['username'], m['role']) for m in ms], [('alice', 'manager')])
s, _ = call('GET', f'/teams/{tm}', None, C); check('outsider cannot view the team', s, 404)
s, _ = call('GET', f'/team-members?teamId={tm}', None, C); check('outsider cannot list its members', s, 404)
s, lst = call('GET', '/teams', None, C); check('team is not in the outsider list', tm in [t['id'] for t in lst], False)
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': cid}, C); check('outsider cannot add themselves', s, 404)
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': bid, 'role': 'manager'}, A)
check('a manager cannot add someone as manager (role field rejected)', s, 400)
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': bid}, A); check('manager adds a member', s, 201)
check('new members are plain members', (team_role(A, tm, 'bob') or {}).get('role'), 'member')
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': bid}, A); check('adding twice is a conflict', s, 409)
s, _ = call('GET', f'/teams/{tm}', None, Bt); check('member can view the team', s, 200)
s, ms = call('GET', f'/team-members?teamId={tm}', None, Bt)
check("a member sees the other members' public fields only", (s, all(set(m['user']) <= {'id', 'username', 'name', 'avatarUrl'} for m in ms)), (200, True))
s, _ = call('PUT', f'/teams/{tm}', {'name': 'x'}, Bt); check('member cannot edit the team', s, 403)
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': cid}, Bt); check('member cannot add members', s, 403)
s, _ = call('DELETE', f'/team-members/{team_role(A, tm, "alice")["id"]}', None, Bt); check('member cannot remove members', s, 403)
s, _ = call('DELETE', f'/teams/{tm}', None, Bt); check('member cannot delete the team', s, 403)
s, au = call('GET', '/teams/assignable-users', None, Bt); check('member can assign to nobody via the team', au, [])
s, au = call('GET', '/teams/assignable-users', None, A); check('manager can assign to every team member', [u['username'] for u in au], ['bob'])
s, other = call('POST', '/teams', {'name': 'Carol team'}, C); check('carol creates her own team', s, 201)
s, _ = call('PUT', f'/teams/{tm}', {'name': 'x'}, C); check("another team's manager cannot edit this team", s, 404)
s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': cid}, C); check("another team's manager cannot add to this team", s, 404)
s, _ = call('PUT', f'/teams/{tm}', {'description': 'edited by its manager'}, A); check('manager edits their own team', s, 200)

# --- 5a. a project shared with a team at creation; moving a personal task into a project
s, _ = call('POST', '/projects', {'name': 'x', 'teamId': tm}, C); check('carol cannot create a project shared with a team she is not in', s, 403)
s, tp = call('POST', '/projects', {'name': 'Team project', 'teamId': tm}, A); check('alice creates a project shared with her team', s, 201)
s, lst = call('GET', '/projects', None, Bt); check('a team member sees the team project', tp['id'] in [p['id'] for p in lst], True)
s, tps = call('GET', f'/teams/{tm}/projects', None, Bt); check('a team member lists the team projects', (s, [p['permission'] for p in tps if p['id'] == tp['id']]), (200, ['write']))
s, _ = call('GET', f'/teams/{tm}/projects', None, C); check('an outsider cannot list the team projects', s, 404)
# sharing outside the project's teams is for the owner only, and every change is logged
s, _ = call('POST', f"/projects/{tp['id']}/users", {'userId': bid, 'permission': 'admin'}, A); check('the owner makes a team member Manager', s, [200, 201])
s, _ = call('POST', f"/projects/{tp['id']}/users", {'userId': cid, 'permission': 'read'}, Bt); check("a Manager cannot share with someone outside the project's teams", s, 403)
s, _ = call('POST', f"/projects/{tp['id']}/users", {'userId': cid, 'permission': 'read'}, A); check('the owner can', s, [200, 201])
s, _ = call('PUT', f"/projects/{tp['id']}/users/{cid}", {'permission': 'write'}, Bt); check("a Manager cannot raise an outsider's access", s, 403)
s, _ = call('DELETE', f"/projects/{tp['id']}/users/{cid}", None, Bt); check('a Manager can take an outsider out', s, [200, 204])
time.sleep(1)
s, r = call('GET', f"/activity?projectId={tp['id']}", None, A)
shares = [e['changes'] for e in r.get('items', []) if e['action'] == 'project.share_changed'] if s == 200 else []
check('every share change is in the project activity (team at creation, manager, outsider in and out)', len(shares), 4)
check('the outsider grant is flagged', all(c.get('outsideTeam') for c in shares if (c.get('target') or {}).get('id') == cid), True)
# ...and not through a team either: a team the Manager runs could take in anyone, before or after the grant
s, adhoc = call('POST', '/teams', {'name': 'Bob ad-hoc'}, Bt); check('the Manager makes a team of his own', s, 201)
s, _ = call('POST', '/team-members', {'teamId': adhoc['id'], 'userId': cid}, Bt); check('...and puts an outsider in it', s, 201)
s, _ = call('POST', f"/projects/{tp['id']}/teams", {'teamId': adhoc['id'], 'permission': 'admin'}, Bt); check("a Manager cannot share with a team outside the project's teams", s, 403)
s, _ = call('GET', f"/projects/{tp['id']}", None, C); check('so the outsider still cannot open the project', s, 404)
s, _ = call('DELETE', f"/teams/{adhoc['id']}", None, Bt)
s, _ = call('DELETE', f"/projects/{tp['id']}/users/{bid}", None, A)  # bob keeps only the team's access below
# assignment never opens a project: a team member without access is neither offered nor accepted
s, cl = call('POST', '/projects', {'name': 'Closed'}, A)
s, ct = call('POST', '/tasks', {'title': 'closed task', 'projectId': cl['id']}, A)
s, au = call('GET', f"/teams/assignable-users?nodeId={ct['id']}", None, A); check('the picker leaves out team members without access to the project', (s, au), (200, []))
s, _ = call('POST', f"/tasks/{ct['id']}/assignees", {'userId': bid}, A); check('nor can they be assigned a task in it', s, 400)
s, _ = call('GET', f"/tasks/{ct['id']}", None, Bt); check('and they still cannot open it', s, 404)
s, _ = call('DELETE', f"/projects/{cl['id']}", None, A)
s, mine = call('POST', '/tasks', {'title': 'personal', 'assigneeId': bid}, A); check('alice creates a personal task for bob', s, 201)
s, _ = call('PUT', f"/tasks/{mine['id']}", {'parentId': tp['id']}, Bt); check("an assignee cannot move the creator's personal task into a project", s, 403)
s, _ = call('PATCH', f"/nodes/{mine['id']}/move", {'parentId': tp['id']}, Bt); check('nor through /nodes/:id/move', s, 403)
# The creator of the top-level task owns the whole personal tree; an assignee cannot carry it off in two steps.
s, bsub = call('POST', '/nodes', {'type': 'task', 'title': 'subtask by the assignee', 'parentId': mine['id']}, Bt); check('the assignee adds a subtask', s, 201)
s, _ = call('GET', f"/tasks/{bsub['id']}", None, A); check("the creator opens the assignee's subtask in her own task", s, 200)
s, _ = call('POST', '/nodes', {'type': 'task', 'title': 'x', 'parentId': bsub['id']}, A); check('...and adds to it', s, 201)
s, hold = call('POST', '/tasks', {'title': 'holder'}, Bt)
s, _ = call('PATCH', f"/nodes/{mine['id']}/move", {'parentId': hold['id']}, Bt); check("an assignee cannot move the creator's task under his own task", s, 403)
s, _ = call('PATCH', f"/nodes/{bsub['id']}/move", {'parentId': hold['id']}, Bt); check('...nor his subtask in it', s, 403)
s, _ = call('PATCH', f"/nodes/{bsub['id']}/move", {'parentId': None}, Bt); check('...nor to his top level', s, 403)
s, _ = call('GET', f"/tasks/{mine['id']}", None, A); check('the creator still has her task', s, 200)
s, _ = call('DELETE', f"/tasks/{mine['id']}/assignees/{bid}", None, A); check('the creator unassigns him', s, [200, 204])
s, _ = call('GET', f"/nodes/{bsub['id']}", None, Bt); check('...which ends his access, also to the subtask he created', s, 404)
s, _ = call('PATCH', f"/nodes/{bsub['id']}/move", {'parentId': hold['id']}, Bt); check('...so he cannot move it away either', s, 404)
s, _ = call('DELETE', f"/tasks/{hold['id']}", None, Bt)
s, _ = call('PUT', f"/tasks/{mine['id']}", {'parentId': pid}, A); check('the creator moves the personal task into a project', s, 200)
s, _ = call('PUT', f"/tasks/{mine['id']}", {'parentId': None}, A); check('and back out of it', s, 200)
s, sub = call('POST', '/projects', {'name': 'Subproject', 'parentId': tp['id']}, A); check('alice creates a subproject of the team project', s, 201)
s, sp = call('GET', f"/projects/{sub['id']}", None, Bt); check('a team member opens the subproject (inherited from its parent)', (s, sp.get('access')), (200, 'write'))
s, _ = call('GET', f"/projects/{sub['id']}", None, C); check('an outsider cannot open the subproject', s, 404)
s, _ = call('POST', '/projects', {'name': 'x', 'parentId': pid}, C); check("carol cannot create a subproject in alice's project", s, 404)
s, _ = call('POST', '/projects', {'name': 'x', 'parentId': mine['id']}, A); check('a project cannot go under a task', s, 400)
s, _ = call('PUT', f"/projects/{tp['id']}", {'parentId': sub['id']}, A); check('a project cannot go under its own subproject', s, 400)
s, _ = call('PUT', f"/projects/{sub['id']}", {'parentId': None}, A); check('the owner moves the subproject to the top level', s, 200)
s, _ = call('GET', f"/projects/{sub['id']}", None, Bt); check('which ends the inherited access', s, 404)
s, _ = call('DELETE', f'/team-members/{team_role(A, tm, "alice")["id"]}', None, A); check('the last manager cannot leave the team', s, 400)
s, _ = call('PATCH', f'/admin/teams/{tm}/members/{team_role(A, tm, "bob")["id"]}/role', {'role': 'manager'}, A)
check('a manager cannot appoint managers', s, 403)
s, _ = call('GET', '/admin/teams', None, A); check('a manager cannot use the admin team list', s, 403)

# --- 5a2. what is left after access ends, and what a collaborator may not take: lena owns, milo collaborates, nora is outside
lid, LE = user('lena'); mid, MI = user('milo'); nid, NO = user('nora')
s, lp = call('POST', '/projects', {'name': 'Lena project'}, LE); lp = lp['id']
s, lq = call('POST', '/projects', {'name': 'Lena secret project'}, LE); lq = lq['id']
s, l2 = call('POST', '/projects', {'name': 'Lena second'}, LE); l2 = l2['id']
s, mp = call('POST', '/projects', {'name': 'Milo project'}, MI); mp = mp['id']
for p in (lp, l2): call('POST', f'/projects/{p}/users', {'userId': mid, 'permission': 'write'}, LE)
mk = lambda tok, title, **k: call('POST', '/tasks', {'title': title, **k}, tok)[1]['id']
lt = mk(LE, 'lena task', projectId=lp)
# a task does not leave for other owners
for what, m, path, body in (('move', 'PATCH', f'/nodes/{lt}/move', {'parentId': mp}), ('task edit', 'PUT', f'/tasks/{lt}', {'parentId': mp}),
                            ('node edit', 'PUT', f'/nodes/{lt}', {'parentId': mp}), ('bulk', 'POST', '/tasks/bulk', {'ids': [lt], 'data': {'parentId': mp}}),
                            ('move to the top', 'PATCH', f'/nodes/{lt}/move', {'parentId': None})):
    s, _ = call(m, path, body, MI); check(f"a collaborator cannot take the owner's task away ({what})", s, 403)
s, _ = call('PATCH', f'/nodes/{lt}/move', {'parentId': l2}, MI); check('...but may move it between projects of the same owner', s, 200)
s, _ = call('PATCH', f'/nodes/{lt}/move', {'parentId': lp}, MI); check('...and back', s, 200)
s, ms = call('POST', '/projects', {'name': 'Milo sub', 'parentId': lp}, MI); check("a collaborator creates a subproject; it belongs to the owner of the project above", (s, ms.get('ownerId')), (201, lid))
s, md = call('PUT', f'/projects/{ms["id"]}/duplicate', None, MI); check('...and so does a copy of it', (s, md.get('ownerId')), (200, lid))
s, _ = call('POST', f'/projects/{ms["id"]}/users', {'userId': nid, 'permission': 'read'}, MI); check('...so they cannot share it', s, 403)
s, _ = call('POST', '/share-links', {'nodeId': ms['id'], 'acknowledged': True}, MI); check('...nor publish it', s, 403)
s, mt = call('POST', '/teams', {'name': 'Milo team'}, MI); mt = mt['id']
s, _ = call('POST', '/projects', {'name': 'x', 'parentId': lp, 'teamId': mt}, MI); check('...nor open one to their own team while creating it', s, 403)
s, _ = call('PATCH', f'/nodes/{lt}/move', {'parentId': ms['id']}, MI); check('a task moves into the subproject', s, 200)
s, gone = call('PATCH', f'/nodes/{lt}/move', {'parentId': lq}, LE); check('the owner moves it on to another project', s, 200)
time.sleep(1)
s, r = call('GET', f'/activity?projectId={ms["id"]}', None, MI)
out = [e for e in r.get('items', []) if e['nodeId'] == lt and e['projectId'] is None]
check('the project it left says so, but not where to', [e['changes'] for e in out], [{'parentId': {'from': ms['id'], 'to': None}}])
call('PATCH', f'/nodes/{lt}/move', {'parentId': lp}, LE)
# the activity names nothing the relation and share lists hide
other_end = mk(LE, 'hidden other end', projectId=lq)
call('POST', f'/tasks/{lt}/relations', {'relatedTaskId': other_end, 'kind': 'related'}, LE); time.sleep(1)
s, r = call('GET', f'/activity?projectId={lp}', None, MI); acts = [e['action'] for e in r.get('items', [])]
check('a collaborator sees that a link was made, not to what', ('task.relation_changed' in acts, 'hidden other end' in json.dumps(r)), (True, False))
check('...and nothing about who has access', 'project.share_changed' in acts, False)
s, r = call('GET', f'/activity?projectId={lp}', None, LE)
check('the owner sees both', ('hidden other end' in json.dumps(r), 'project.share_changed' in [e['action'] for e in r['items']]), (True, True))
# deleting for good is for the owner
doomed = mk(MI, 'milo made this', projectId=lp)
s, _ = call('DELETE', f'/tasks/{doomed}', None, MI); check('a collaborator deletes their own task in the project', s, 200)
s, r = call('GET', '/trash', None, MI); check('...the trash says it is not theirs to purge', [e['canPurge'] for e in r if e['id'] == doomed], [False])
s, _ = call('DELETE', f'/trash/{doomed}', None, MI); check('...and refuses it', s, 403)
s, r = call('GET', '/trash', None, LE); check('the owner may', [e['canPurge'] for e in r if e['id'] == doomed], [True])
s, _ = call('POST', f'/trash/{doomed}/restore', None, LE); check('...or brings it back', s, [200, 201])
# webhooks, comments, attachments and notifications after leaving
call('PUT', f'/projects/{lp}/users/{mid}', {'permission': 'admin'}, LE)
s, wh = call('POST', '/webhooks', {'url': 'https://example.com/hook', 'projectId': lp, 'active': False}, MI); check('a Manager adds a project webhook', s, 201)
s, r = call('GET', f'/webhooks?projectId={lp}', None, LE); check('the owner sees whose it is', [(w['author']['username'], w['stopped']) for w in r], [('milo', False)])
s, mc = call('POST', '/comments', {'taskId': lt, 'content': 'by milo'}, MI); check('milo comments', s, 201)
def upload(tok, task):
    data = b'--XX\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nx\r\n--XX--\r\n'
    req = urllib.request.Request(B + f'/attachments/upload?taskId={task}', data=data, method='POST')
    req.add_header('Content-Type', 'multipart/form-data; boundary=XX'); req.add_header('Authorization', 'Bearer ' + tok)
    with urllib.request.urlopen(req, context=CTX) as r: return json.loads(r.read())['id']
ma = upload(MI, lt)
s, _ = call('GET', f'/comments/{mc["id"]}', None, MI); check('...and opens the comment', s, 200)
s, _ = call('DELETE', f'/projects/{lp}/users/{mid}', None, LE); check('lena removes milo', s, 200)
call('PUT', f'/tasks/{lt}', {'title': 'after milo left', 'description': 'after milo left'}, LE)
call('POST', '/comments', {'taskId': doomed, 'content': 'on what milo created'}, LE)
for m, path, body in (('GET', f'/comments/{mc["id"]}', None), ('PUT', f'/comments/{mc["id"]}', {'content': 'x'}), ('DELETE', f'/comments/{mc["id"]}', None)):
    s, _ = call(m, path, body, MI); check(f'milo can no longer {m} his comment', s, 404)
s, one = call('GET', f'/attachments/{ma}', None, MI); check('his own file stays his, without the task', (s, one.get('node')), (200, {'id': lt}))
s, r = call('GET', '/attachments', None, MI); check('...also in his list', (s, 'after milo left' in json.dumps(r)), (200, False))
s, r = call('GET', f'/webhooks?projectId={lp}', None, LE); check('his project webhook has stopped', [w['stopped'] for w in r], [True])
s, _ = call('PUT', f'/webhooks/{wh["id"]}', {'active': False}, LE); s, r = call('GET', f'/webhooks?projectId={lp}', None, LE)
check('...until the owner takes it over', [(w['author']['username'], w['stopped']) for w in r], [('lena', False)])
time.sleep(1); s, r = call('GET', '/notifications', None, MI); check('and nothing tells him about comments there', [n['type'] for n in r if n.get('nodeId') == doomed], [])
# a team opens projects: an API token cannot let anyone in, nor delete a team
step_up(MI)
s, lk = call('POST', '/tokens', {'name': 'milo agent', 'scope': 'delete', 'approvalKinds': []}, MI); lk = lk['rawToken']
s, _ = call('POST', '/team-members', {'teamId': mt, 'userId': nid}, lk); check('an API token cannot add a team member', s, 403)
s, _ = call('DELETE', f'/teams/{mt}', None, lk); check('...nor delete a team', s, 403)
s, _ = call('POST', '/team-members', {'teamId': mt, 'userId': nid}, MI); check('with a session it works', s, 201)

# --- 5b. ideas: private to the creator; a team share is read-only; a project parent grants nothing
s, idea = call('POST', '/ideas', {'text': 'private idea', 'projectId': pid}, A); check('alice creates an idea under her project', s, 201)
iid = idea['id']
s, _ = call('POST', '/ideas', {'text': 'x', 'projectId': pid}, C); check("carol cannot attach an idea to alice's project", s, 404)
s, _ = call('POST', '/ideas', {'text': 'x', 'createdBy': aid}, Bt); check('idea createdBy spoof rejected', s, 400)
ids = lambda rows: [r['id'] for r in rows]
s, lst = call('GET', '/ideas', None, Bt); check('a project writer does not see the idea in /ideas', (s, iid in ids(lst)), (200, False))
s, ch = call('GET', f'/nodes/{pid}/children', None, Bt); check("the idea is not among the project's children", (s, iid in ids(ch)), (200, False))
s, tr = call('GET', f'/nodes/{pid}/tree', None, Bt); check("the idea is not in the project's tree", (s, iid in ids(tr.get('children') or [])), (200, False))
s, nl = call('GET', '/nodes', None, Bt); check('the idea is not in /nodes', (s, iid in ids(nl)), (200, False))
s, nl = call('GET', '/nodes?type=idea', None, A); check('/nodes?type=idea lists nothing, not even for the creator', (s, nl), (200, []))
s, pr = call('GET', f'/projects/{pid}', None, Bt); check("the idea is not in the project's children", (s, iid in ids(pr.get('children') or [])), (200, False))
for name, m, path, body in [
    ('bob GET /nodes/:idea', 'GET', f'/nodes/{iid}', None),
    ('bob PUT /nodes/:idea', 'PUT', f'/nodes/{iid}', {'title': 'x'}),
    ('bob DELETE /nodes/:idea', 'DELETE', f'/nodes/{iid}', None),
    ('bob GET /tasks/:idea', 'GET', f'/tasks/{iid}', None),
    ('bob PUT /ideas/:id', 'PUT', f'/ideas/{iid}', {'text': 'pwned'}),
    ('bob DELETE /ideas/:id', 'DELETE', f'/ideas/{iid}', None),
    ('bob share /ideas/:id/teams', 'PUT', f'/ideas/{iid}/teams', {'teamIds': [tm]}),
]:
    s, _ = call(m, path, body, Bt); check(name + ' denied', s, 404)
s, _ = call('PUT', f'/ideas/{iid}/teams', {'teamIds': [other['id']]}, A); check("alice cannot share with a team she is not in", s, 403)
s, sh = call('PUT', f'/ideas/{iid}/teams', {'teamIds': [tm]}, A); check('alice shares the idea with her team', (s, sh['sharedTeamIds']), (200, [tm]))
s, lst = call('GET', '/ideas', None, Bt); mine = [i for i in lst if i['id'] == iid]
check('a team member sees the shared idea, read-only view', (s, len(mine), mine and mine[0]['isMine'], mine and mine[0]['sharedTeamIds']), (200, 1, False, []))
s, lst = call('GET', '/ideas', None, C); check('a non-member does not see it', (s, iid in ids(lst)), (200, False))
s, _ = call('PUT', f'/ideas/{iid}', {'text': 'pwned'}, Bt); check('a team member cannot edit the shared idea', s, 403)
s, _ = call('DELETE', f'/ideas/{iid}', None, Bt); check('a team member cannot delete the shared idea', s, 403)
s, _ = call('PUT', f'/ideas/{iid}/teams', {'teamIds': []}, Bt); check('a team member cannot change the sharing', s, 403)
s, _ = call('PUT', f'/ideas/{iid}', {'done': True}, Bt); check('a team member cannot tick the shared idea off', s, 403)
s, _ = call('PUT', f'/ideas/{iid}', {'inbox': False}, Bt); check('a team member cannot sort the shared idea', s, 403)
s, _ = call('POST', f'/ideas/{iid}/convert', {'to': 'task'}, Bt); check('a team member cannot convert the shared idea', s, 403)
s, _ = call('POST', f'/ideas/{iid}/convert', {'to': 'task'}, C); check('a stranger cannot convert it (404)', s, 404)
s, _ = call('GET', f'/nodes/{iid}', None, Bt); check('sharing does not open the generic node endpoint', s, 404)
s, _ = call('PUT', f'/ideas/{iid}/teams', {'teamIds': []}, A); check('alice stops sharing', s, 200)
s, lst = call('GET', '/ideas', None, Bt); check('the team member loses sight of it', (s, iid in ids(lst)), (200, False))
s, _ = call('DELETE', f'/ideas/{iid}', None, A); check('alice deletes her idea', s, [200, 204])

# --- 5c. Inbox: only the creator's own unsorted items; nobody else can see or sort them
s, ib_task = call('POST', '/tasks', {'title': 'inbox task', 'inbox': True}, A); check('alice captures a task into her Inbox', (s, ib_task.get('inbox')), (201, True))
s, ib_ptask = call('POST', '/tasks', {'title': 'project task', 'project': {'id': pid}, 'inbox': True}, A)
check('a task captured into a project is not in the Inbox', (s, ib_ptask.get('inbox')), (201, False))
s, ib_idea = call('POST', '/ideas', {'text': 'inbox idea', 'inbox': True}, A); check('alice captures an idea into her Inbox', (s, ib_idea.get('inbox')), (201, True))
s, lst = call('GET', '/tasks?inbox=true', None, A); check("alice's Inbox lists her task only", (s, ids(lst)), (200, [ib_task['id']]))
s, lst = call('GET', '/ideas?inbox=true', None, A); check("alice's Inbox lists her idea", (s, ids(lst)), (200, [ib_idea['id']]))
s, lst = call('GET', '/tasks?inbox=true', None, Bt); check("bob's Inbox does not show alice's task", (s, ib_task['id'] in ids(lst), ib_ptask['id'] in ids(lst)), (200, False, False))
s, lst = call('GET', '/ideas?inbox=true', None, Bt); check("bob's Inbox does not show alice's idea", (s, ib_idea['id'] in ids(lst)), (200, False))
s, _ = call('PUT', f"/tasks/{ib_task['id']}", {'inbox': False}, Bt); check("bob cannot sort alice's personal task (404)", s, 404)
s, _ = call('PUT', f"/tasks/{ib_ptask['id']}", {'inbox': True}, Bt); check('a project writer cannot put the creator\'s task into an Inbox', s, 403)
s, _ = call('PUT', f"/ideas/{ib_idea['id']}", {'inbox': False}, Bt); check("bob cannot sort alice's idea (404)", s, 404)
s, ib_conv = call('POST', f"/ideas/{ib_idea['id']}/convert", {'to': 'task'}, A); check('alice converts her Inbox idea to a task', (s, ib_conv.get('type')), (201, 'task'))
s, ib_ctask = call('GET', f"/tasks/{ib_conv['id']}", None, A); check('the task keeps the idea text as its description and stays in the Inbox', (s, ib_ctask.get('description'), ib_ctask.get('inbox')), (200, 'inbox idea', True))
s, _ = call('PUT', f"/tasks/{ib_task['id']}", {'inbox': False}, A); check('alice marks her task as sorted', s, 200)
s, lst = call('GET', '/tasks?inbox=true', None, A); check('the sorted task left the Inbox', (s, ib_task['id'] in ids(lst), ib_conv['id'] in ids(lst)), (200, False, True))
s, _ = call('PUT', f"/tasks/{ib_conv['id']}", {'parentId': pid}, A); check('alice moves the converted task into her project', s, 200)
s, lst = call('GET', '/tasks?inbox=true', None, A); check('moving it into a project empties the Inbox', (s, ids(lst)), (200, []))

# --- 6. activity log: visible only to those who can read the item; deletions stay visible; admin sees all
time.sleep(1)  # entries are written asynchronously after the action
eid, E = user('erin')  # has no access to alice's project (bob was shared on it earlier)
def acts(token, qs):
    s, r = call('GET', '/activity?' + qs, None, token)
    return s, ([e['action'] for e in r['items']] if s == 200 else r)
s, got = acts(A, f'nodeId={tid}'); check('alice sees her task history', (s, 'task.created' in got), (200, True))
s, got = acts(A, f'projectId={pid}'); check('alice sees her project feed', (s, 'project.created' in got and 'task.created' in got), (200, True))
s, _ = acts(E, f'nodeId={tid}'); check('a stranger cannot read the history of her task', s, 404)
s, _ = acts(E, f'projectId={pid}'); check('a stranger cannot read the feed of her project', s, 404)
s, r = call('GET', '/activity?scope=mine', None, E)
check("a stranger's own feed holds none of alice's items", (s, [e for e in r['items'] if e['nodeId'] in (tid, pid)]), (200, []))
s, _ = call('GET', '/activity', None, E); check('activity needs exactly one selector', s, 400)
s, _ = call('GET', f'/activity?nodeId={tid}&scope=mine', None, A); check('activity rejects two selectors', s, 400)
s, _ = call('GET', '/admin/activity', None, E); check('a normal user cannot use the admin audit log', s, 403)
s, gone = call('POST', '/tasks', {'title': 'short lived', 'projectId': pid}, A)
s, _ = call('DELETE', f'/tasks/{gone["id"]}', None, A); check('alice deletes a task', s, [200, 204])
time.sleep(1)
s, got = acts(A, f'projectId={pid}'); check('a deleted task stays in the project feed', (s, 'task.deleted' in got), (200, True))
s, _ = acts(A, f'nodeId={gone["id"]}'); check('the deleted task itself is gone (404)', s, 404)
s, _ = acts(E, f'projectId={pid}'); check('the deletion is still hidden from a stranger', s, 404)

# --- 7. two-factor authentication (TOTP): setup, two-step sign-in, replay, recovery codes, API tokens
gid, G = user('gina')
step_up(G)
s, tok = call('POST', '/tokens', {'name': 'gina script', 'scope': 'write', 'approvalKinds': []}, G)
s, st = call('GET', '/user/mfa', None, G); check('2FA starts off', (s, st.get('enabled'), st.get('required')), (200, False, False))
s, _ = call('POST', '/user/mfa/setup', {'password': 'wrong-password'}, G); check('2FA setup needs the right password', s, 400)
s, st = call('POST', '/user/mfa/setup', {'password': 'password123'}, G); gsecret = st['secret']
check('setup returns a secret and an otpauth URI', (s, st['uri'].startswith('otpauth://totp/')), (200, True))
s, _ = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'})
check('a setup that is not confirmed yet does not change sign-in', (s, 'access_token' in _), (200, True))
s, _ = call('POST', '/user/mfa/enable', {'code': '000000'}, G); check('a wrong code does not switch 2FA on', s, 400)
used = totp(gsecret)
s, en = call('POST', '/user/mfa/enable', {'code': used}, G); grec = en['recoveryCodes']
check('the first code switches 2FA on and returns 10 recovery codes', (s, len(grec)), (200, 10))
s, _ = call('GET', '/projects', None, G); check('the session that switched it on keeps working', s, 200)
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'})
check('the password alone now yields only a challenge', (s, l.get('mfaRequired'), 'access_token' in l), (200, True, False))
challenge = l['mfaToken']
s, _ = call('GET', '/projects', None, challenge); check('the challenge is not an access token', s, 401)
s, _ = call('POST', '/auth/login/code', {'mfaToken': challenge, 'code': '000000'}); check('a wrong code is refused', s, 401)
s, _ = call('POST', '/auth/login/code', {'mfaToken': challenge, 'code': used}); check('a code that was already used is refused (replay)', s, 401)
s, _ = call('POST', '/auth/login/code', {'mfaToken': G, 'code': totp(gsecret, 1)}); check('an access token is not a challenge', s, 401)
s, r = call('POST', '/auth/login/code', {'mfaToken': challenge, 'code': totp(gsecret, 1)})
check('challenge + a fresh code signs in', (s, 'access_token' in r), (200, True))
G2 = r['access_token']
s, r = call('POST', '/auth/login/code', {'mfaToken': challenge, 'code': totp(gsecret, -1)})
check('a challenge opens one session only', (s, 'expired' in str(r)), (401, True))
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'})
s, r = call('POST', '/auth/login/code', {'mfaToken': l['mfaToken'], 'code': grec[0].upper()}); check('a recovery code signs in', s, 200)
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'})
s, _ = call('POST', '/auth/login/code', {'mfaToken': l['mfaToken'], 'code': grec[0]}); check('a recovery code works only once', s, 401)
s, st = call('GET', '/user/mfa', None, G2); check('one recovery code is used up', st.get('recoveryCodesLeft'), 9)
s, me = call('GET', '/users/me', None, G2); check('/users/me shows 2FA on', (s, bool(me.get('totpEnabledAt'))), (200, True))
s, _ = call('GET', '/user/mfa', None, tok['rawToken']); check('an API token cannot reach the 2FA settings', s, 403)
s, r = call('POST', '/user/step-up', {'password': 'password123'}, G2); check('with 2FA on, a password for a confirmation says that a code is needed (a page from before)', (s, r.get('code'), r.get('proof')), (400, 'STEP_UP_PROOF', 'code'))
# a new phone: the old app works until the new one is confirmed
s, _ = call('POST', '/user/mfa/replace', {'password': 'password123', 'code': '000000'}, G2); check('changing the authenticator app needs a right code', s, 400)
s, _ = call('POST', '/user/mfa/replace', {'password': 'password123', 'code': grec[2]}, tok['rawToken']); check('...and no API token starts it', s, 403)
s, ch = call('POST', '/user/mfa/replace', {'password': 'password123', 'code': grec[2]}, G2); check('...a recovery code will do', (s, sorted(ch)), (200, ['change', 'secret', 'uri']))
s, _ = call('POST', '/user/mfa/replace/confirm', {'change': ch['change'], 'code': '000000'}, G2); check('a wrong code from the new app changes nothing', s, 400)
s, _ = call('POST', '/user/mfa/replace/confirm', {'change': ch['change'], 'code': totp(ch['secret'])}, G); check('another session cannot finish the change', s, 400)
s, r = call('POST', '/user/mfa/replace/confirm', {'change': ch['change'], 'code': totp(ch['secret'])}, G2); check('the new app is confirmed, with new recovery codes', (s, len(r.get('recoveryCodes', []))), (200, 10))
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'})
s, _ = call('POST', '/auth/login/code', {'mfaToken': l['mfaToken'], 'code': totp(gsecret, 1)}); check('the old app no longer signs in', s, 401)
s, _ = call('POST', '/auth/login/code', {'mfaToken': l['mfaToken'], 'code': grec[3]}); check('...nor do the old recovery codes', s, 401)
s, _ = call('POST', '/auth/login/code', {'mfaToken': l['mfaToken'], 'code': totp(ch['secret'], 1)}); check('the new app does', s, 200)
s, _ = call('GET', '/users/me', None, G); check('the other sessions were signed out', s, 401)
s, _ = call('POST', '/user/mfa/replace/confirm', {'change': ch['change'], 'code': totp(ch['secret'], 1)}, G2); check('a change is used once', s, 400)
grec = r['recoveryCodes']
s, _ = call('POST', '/user/mfa/disable', {'password': 'password123', 'code': '000000'}, G2); check('switching off needs a right code', s, 400)
s, _ = call('POST', '/user/mfa/disable', {'password': 'password123', 'code': grec[1]}, G2); check('gina switches 2FA off (recovery code)', s, 204)
s, r = call('POST', '/user/step-up', {'code': '123456'}, G2); check('with 2FA off, a code for a confirmation says that the password is needed', (s, r.get('code'), r.get('proof')), (400, 'STEP_UP_PROOF', 'password'))
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'}); check('sign-in is one step again', (s, 'access_token' in l), (200, True))

# --- 7b. single sign-on (OIDC): nothing usable while off, forged flows refused, identities stay private
s, cfg = call('GET', '/auth/config'); check('no sign-in providers while single sign-on is off', (s, cfg.get('ssoProviders')), (200, []))
s, _ = call('POST', '/auth/oidc/nope/start'); check('an unknown provider cannot be started', s, 404)
forged = json.dumps({'id': 'x', 'providerId': 1, 'purpose': 'login', 'state': 's', 'nonce': 'n', 'verifier': 'v', 'expiresAt': 9999999999999})
s, _ = call('POST', '/auth/oidc/callback', {'flow': forged, 'query': 'code=c&state=s'}); check('a hand-written (unsealed) flow is refused', s, 401)
s, _ = call('POST', '/auth/oidc/callback', {'flow': 'enc:v1:00000000:AAAA:AAAA', 'query': 'code=c'}); check('a forged sealed flow is refused', s, 401)
s, _ = call('POST', '/auth/oidc/callback', {'query': 'code=c'}); check('the callback validates its input', s, 400)
s, r = call('GET', '/user/identities', None, A); check('alice has no linked accounts', (s, r), (200, []))
s, l = call('POST', '/auth/login', {'username': 'alice', 'password': 'password123'}); A2 = l['access_token']  # a new session, without a step-up
s, r = call('POST', '/user/identities/nope/link', None, A2); check('linking needs a recent step-up (a linked sign-in outlives a password change)', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
s, st2 = call('POST', '/tokens', {'name': 'step-up probe', 'scope': 'write'}, A)
s, _ = call('PUT', f'/tokens/{st2["id"]}/access', {'scope': 'add'}, A2); check('a session without a step-up may take access from a token', s, 200)
s, r = call('PUT', f'/tokens/{st2["id"]}/access', {'scope': 'write'}, A2); check('...but not give it more', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
s, r = call('PUT', f'/tokens/{st2["id"]}/access', {'scope': 'add', 'approvalKinds': []}, A2); check('...nor stop it asking for approval', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
s, _ = call('DELETE', f'/tokens/{st2["id"]}', None, A2); check('...and may delete it', s, 204)
s, _ = call('POST', '/user/step-up', {'password': 'password123'}, A2); check('alice steps up', s, 200)
s, l = call('POST', '/auth/login', {'username': 'gina', 'password': 'password123'}); G2 = l['access_token']
tries = [call('POST', *p, G2)[0] for p in (('/user/step-up', {'password': 'x'}), ('/user/settings/password', {'oldPassword': 'x', 'newPassword': 'password1234'}), ('/user/settings/email', {'email': 'gina2@example.com', 'password': 'x'}), ('/user/mfa/setup', {'password': 'x'}), ('/user/deletion/request', {'password': 'x'}))]
check('wrong passwords are refused wherever they are asked for again', tries, [400] * 5)
s, _ = call('POST', '/user/settings/password', {'oldPassword': 'password123', 'newPassword': 'password1234'}, G2); check('...and count together: the session is blocked, even with the right one', s, 429)
s, _ = call('POST', '/user/identities/nope/link', None, A); check('linking an unknown provider is refused', s, 404)
s, _ = call('POST', '/user/identities/link/callback', {'flow': forged, 'query': 'code=c'}, A); check('a forged link flow is refused', s, 401)
s, _ = call('POST', '/user/identities/link/callback', {'flow': forged, 'query': 'code=c'}); check('linking needs a session', s, 401)
s, _ = call('DELETE', '/user/identities/999999', None, A); check('unlinking a missing identity is a 404', s, 404)
s, _ = call('GET', '/user/identities', None, tok['rawToken']); check('an API token cannot reach linked accounts', s, 403)
s, _ = call('GET', '/admin/sso/providers', None, Bt); check('a normal user cannot list identity providers', s, 403)
s, _ = call('POST', '/admin/sso/providers', {'slug': 'x', 'name': 'X', 'issuer': 'https://idp.example', 'clientId': 'x'}, Bt); check('a normal user cannot add one', s, 403)
s, _ = call('GET', f'/admin/sso/users/{aid}/identities', None, Bt); check("a normal user cannot see someone's linked accounts", s, 403)

if SQL:
    did, D = user('dave')
    subprocess.run(SQL, shell=True, input="UPDATE users SET role='admin' WHERE username='dave';", text=True, check=True, capture_output=True)
    bm = team_role(A, tm, 'bob')['id']; am = team_role(A, tm, 'alice')['id']
    # Admin changes need a step-up (password re-entered in this session); reading does not.
    s, _ = call('GET', '/admin/users', None, D); check('an admin reads without a step-up', s, 200)
    s, r = call('PATCH', f'/admin/teams/{tm}/members/{bm}/role', {'role': 'manager'}, D)
    check('an admin change without a step-up is refused', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
    s, r = call('POST', '/admin/users', {'username': 'invitee', 'email': 'invitee@example.com'}, D)
    check('adding a user without a step-up is refused', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
    s, _ = call('POST', '/user/step-up', {'password': 'wrong-password'}, D); check('step-up refuses a wrong password', s, 400)
    # The admin counts as manager of every team, but only as an admin: a session with a step-up, never a token.
    s, r = call('POST', '/team-members', {'teamId': tm, 'userId': did}, D); check('the admin cannot join a team without a step-up', (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
    s, r = call('PUT', f'/teams/{tm}', {'requireMfa': False}, D); check("...nor change a team's settings", (s, r.get('code')), (403, 'STEP_UP_REQUIRED'))
    s, _ = call('GET', f'/team-members?teamId={tm}', None, D); check('reading a team needs no step-up', s, 200)
    s, _ = call('POST', '/user/step-up', {'password': 'password123'}, D); check('an admin steps up', s, 200)
    s, dtk = call('POST', '/tokens', {'name': 'admin script', 'scope': 'write', 'approvalKinds': []}, D); DT = dtk['rawToken']
    s, _ = call('POST', '/team-members', {'teamId': tm, 'userId': did}, DT); check("an admin's API token cannot add the admin to a team", s, 403)
    s, _ = call('GET', f'/team-members?teamId={tm}', None, DT); check("...nor list another team's members", s, 404)
    s, _ = call('GET', f'/teams/{tm}/projects', None, DT); check("...nor list another team's projects", s, 404)
    s, _ = call('DELETE', f"/tokens/{dtk['id']}", None, D)
    # Plugins: the admin switches the chat webhook on; each user sets up their own, write-only address.
    s, pl = call('GET', '/admin/plugins', None, D); check('admin lists the built-in plugins', (s, [p['key'] for p in pl]), (200, ['chat-webhook', 'sso', 'telegram']))
    tg = next(p for p in pl if p['key'] == 'telegram')
    check('the Telegram bot token is a write-only secret', [(f['key'], f['kind'], f.get('value')) for f in tg['fields']], [('botToken', 'secret', None)])
    s, _ = call('PATCH', '/admin/plugins/telegram', {'enabled': True}, D); check('Telegram cannot be switched on without a bot token', s, 400)
    s, _ = call('PATCH', '/admin/plugins/telegram', {'config': {'botToken': 'not-a-token'}}, D); check('a malformed bot token is refused', s, 400)
    s, _ = call('PATCH', '/admin/plugins/chat-webhook', {'config': {'allowedHosts': 'https://bad/x'}}, D); check('bad allowed hosts are refused', s, 400)
    s, pl = call('PATCH', '/admin/plugins/chat-webhook', {'enabled': True}, D); check('admin switches the chat webhook on', (s, pl.get('enabled')), (200, True))
    s, pub = call('GET', '/plugins', None, Bt); check('users see it offered', (s, [p['key'] for p in pub]), (200, ['chat-webhook']))
    s, _ = call('PUT', '/user/plugins/chat-webhook', {'settings': {'url': 'http://127.0.0.1/hook'}}, Bt); check('an internal chat address is refused', s, 400)
    s, _ = call('PUT', '/user/plugins/chat-webhook', {'types': ['nope'], 'settings': {'url': 'https://8.8.8.8/hook'}}, Bt); check('unknown notification types are refused', s, 400)
    s, mine = call('PUT', '/user/plugins/chat-webhook', {'types': ['task_assigned'], 'settings': {'url': 'https://8.8.8.8/hook-of-bob'}}, Bt)
    check('bob sets up his chat, and the address is never returned', (s, mine.get('enabled'), 'hook-of-bob' in json.dumps(mine), [f.get('isSet') for f in mine['fields'] if f['key'] == 'url']), (200, True, False, [True]))
    s, theirs = call('GET', '/user/plugins', None, C); check('carol sees her own (empty) settings, not bob\'s', (s, [p['configured'] for p in theirs]), (200, [False]))
    stored = subprocess.run(SQL, shell=True, input='SELECT settings FROM user_plugin_settings;', text=True, capture_output=True).stdout
    check('the chat address is stored encrypted', ('enc:v1:' in stored, 'hook-of-bob' in stored), (True, False))
    s, ex = call('GET', '/user/export', None, Bt)
    check('the data export lists the channel but not its address', (s, [c['plugin'] for c in ex.get('notificationChannels', [])], 'hook-of-bob' in json.dumps(ex)), (200, ['chat-webhook'], False))
    s, pl = call('PATCH', '/admin/plugins/chat-webhook', {'enabled': False}, D); check('admin switches it off again', (s, pl.get('enabled')), (200, False))
    s, _ = call('GET', '/user/plugins', None, Bt); check('...and it is no longer offered', (s, _), (200, []))
    # Single sign-on. There is no identity provider here, so a provider and identities are put in the database.
    def sql(q): return subprocess.run(SQL, shell=True, input=q, text=True, capture_output=True, check=True).stdout.strip()
    sso = {'slug': 'smoke', 'name': 'Smoke IdP', 'issuer': 'https://idp.invalid', 'clientId': 'noagenda'}
    s, r = call('GET', '/admin/sso/providers', None, D)
    check('admin reads the providers and the redirect URI to register', (s, r.get('providers'), r.get('redirectUri', '').endswith('/user/login/sso')), (200, [], True))
    s, r = call('POST', '/admin/sso/providers', {**sso, 'issuer': 'http://idp.example'}, D); check('a plain-http issuer is refused', s, 400)
    s, r = call('POST', '/admin/sso/providers', {**sso, 'issuer': 'https://127.0.0.1/realms/x'}, D)
    check('an issuer on an internal address is refused (SSRF)', (s, 'OpenID configuration' in str(r)), (400, True))
    s, _ = call('POST', '/admin/sso/providers', {**sso, 'slug': 'Bad Slug'}, D); check('a bad slug is refused', s, 400)
    sql("INSERT INTO oidc_providers (slug, name, issuer, clientId) VALUES ('smoke', 'Smoke IdP', 'https://idp.invalid', 'noagenda');")
    pvid = int(sql("SELECT id FROM oidc_providers WHERE slug = 'smoke';"))
    s, cfg = call('GET', '/auth/config'); check('a provider is not offered while the plugin is off', cfg.get('ssoProviders'), [])
    s, pl = call('PATCH', '/admin/plugins/sso', {'enabled': True}, D); check('admin switches single sign-on on', (s, pl.get('enabled')), (200, True))
    s, cfg = call('GET', '/auth/config'); check('...and its button is public', cfg.get('ssoProviders'), [{'slug': 'smoke', 'name': 'Smoke IdP'}])
    s, _ = call('POST', '/auth/oidc/smoke/start'); check('an unreachable provider fails cleanly', s, 400)
    s, r = call('GET', '/admin/sso/providers', None, D)
    check('the provider list never carries a client secret', (s, 'clientSecret' in json.dumps(r), r['providers'][0].get('hasClientSecret')), (200, False, False))
    s, _ = call('PATCH', f'/admin/sso/providers/{pvid}', {'name': 'Smoke SSO'}, D); check('renaming needs no new discovery', s, 200)
    s, _ = call('PATCH', f'/admin/sso/providers/{pvid}', {'issuer': 'https://idp2.invalid'}, D); check('a new issuer is checked first', s, 400)
    sql(f"INSERT INTO user_identities (userId, providerId, subject, email) VALUES ({aid}, {pvid}, 'sub-alice', 'alice@idp.test'), ({bid}, {pvid}, 'sub-bob', 'bob@idp.test');")
    bob_identity = int(sql(f"SELECT id FROM user_identities WHERE userId = {bid};"))
    s, r = call('GET', '/user/identities', None, A); check('alice sees only her own linked account', (s, [i['email'] for i in r]), (200, ['alice@idp.test']))
    s, _ = call('DELETE', f'/user/identities/{bob_identity}', None, A); check("alice cannot unlink bob's account", s, 404)
    s, r = call('GET', f'/admin/sso/users/{bid}/identities', None, D); check("the admin sees bob's linked account", (s, [i['providerName'] for i in r]), (200, ['Smoke SSO']))
    s, _ = call('DELETE', f'/admin/sso/identities/{bob_identity}', None, D); check("the admin unlinks bob's account", s, 204)
    s, r = call('GET', '/user/identities', None, Bt); check('...and it is gone for bob', (s, r), (200, []))
    s, _ = call('DELETE', f'/admin/sso/providers/{pvid}', None, D); check('admin deletes the provider', s, 204)
    s, r = call('GET', '/user/identities', None, A); check('the accounts linked through it go with it', (s, r), (200, []))
    s, pl = call('PATCH', '/admin/plugins/sso', {'enabled': False}, D); check('admin switches single sign-on off again', (s, pl.get('enabled')), (200, False))
    s, r = call('POST', '/admin/users', {'username': 'invitee', 'email': 'invitee@example.com', 'language': 'cs'}, D)
    check('the admin adds a user with a pending invite', (s, r.get('user', {}).get('isEmailConfirmed'), bool(r.get('user', {}).get('invitedAt'))), (201, False, True))
    iid = r['user']['id']
    s, _ = call('POST', '/admin/users', {'username': 'invitee', 'email': 'other@example.com'}, D); check('a taken username is refused', s, 409)
    s, _ = call('POST', '/admin/users', {'username': 'x', 'email': 'not-an-email'}, D); check('the new user is validated', s, 400)
    s, _ = call('POST', '/auth/login', {'username': 'invitee', 'password': 'password123'}); check('an invited user cannot sign in before activating', s, [401, 403])
    s, inv = call('POST', f'/admin/users/{iid}/invite', None, D); check('the admin resends a pending invite', s, 200)
    if inv.get('inviteLink'):  # no SMTP: the admin gets the link to pass on, so the smoke test can follow it
        tok = urllib.parse.parse_qs(urllib.parse.urlparse(inv['inviteLink']).query)['token'][0]
        s, _ = call('POST', '/auth/password/reset', {'token': tok, 'password': 'password123'}); check('the invitee chooses a password', s, [200, 201, 204])
        s, _ = call('POST', '/auth/login', {'username': 'invitee', 'password': 'password123'}); check('the activated invitee signs in', s, 200)
        s, _ = call('POST', f'/admin/users/{iid}/invite', None, D); check('no invite once the account is activated', s, 400)
    s, _ = call('POST', f'/admin/users/{did}/invite', None, D); check('no invite for an account that signed up itself', s, 400)
    s, all_teams = call('GET', '/admin/teams', None, D)
    check('app admin lists every team with members', (s, {tm, other['id']} <= {t['id'] for t in all_teams}), (200, True))
    s, _ = call('GET', f'/teams/{tm}', None, D); check('app admin can view any team', s, 200)
    s, _ = call('PATCH', f'/admin/teams/{tm}/members/{bm}/role', {'role': 'owner'}, D); check('unknown team role rejected', s, 400)
    s, _ = call('PATCH', f'/admin/teams/{tm}/members/{bm}/role', {'role': 'manager'}, D); check('app admin appoints a manager', s, 200)
    s, _ = call('PUT', f'/teams/{tm}', {'description': 'edited by bob'}, Bt); check('the new manager can edit the team', s, 200)
    s, _ = call('DELETE', f'/team-members/{am}', None, Bt); check('a manager still cannot remove another manager', s, 403)
    s, _ = call('PATCH', f'/admin/teams/{tm}/members/{am}/role', {'role': 'member'}, D); check('app admin demotes a manager', s, 200)
    s, _ = call('PUT', f'/teams/{tm}', {'name': 'x'}, A); check('a demoted manager loses the rights', s, 403)
    s, r = call('PATCH', f'/admin/teams/{tm}/members/{bm}/role', {'role': 'member'}, D); check('the last manager cannot be demoted', s, 400)
    s, _ = call('DELETE', f'/team-members/{bm}', None, D); check('the last manager cannot be removed, even by the admin', s, 400)
    s, r = call('DELETE', f'/admin/users/{bid}', None, D)
    check('the last manager of a team cannot be deleted', (s, 'only manager of: Smoke team' in str(r)), (409, True))
    s, r = call('DELETE', f'/admin/users/{cid}', None, D)
    check('the last manager of a one-person team cannot be deleted either', (s, 'only manager of: Carol team' in str(r)), (409, True))
    s, _ = call('PATCH', f'/admin/teams/{tm}/members/{am}/role', {'role': 'manager'}, D); check('app admin appoints a second manager', s, 200)
    s, _ = call('DELETE', f'/admin/users/{bid}', None, D); check('a manager can be deleted once another manager remains', s, 204)
    s, _ = call('GET', f'/teams/{tm}', None, A); check('the team survives its manager', s, 200)
    s, r = call('GET', f'/admin/activity?projectId={pid}&action=task.deleted', None, D)
    check('app admin sees the deletion across projects', (s, [e['nodeId'] for e in r['items']] == [gone['id']]), (200, True))
    s, r = call('GET', '/admin/activity?limit=5', None, D)
    check('app admin pages the whole audit log', (s, len(r['items']), r['next'] is not None), (200, 5, True))
    s, _ = call('GET', '/admin/activity?actorId=abc', None, D); check('admin filters are validated', s, 400)

    # The admin can hand one project to someone else (or take it over), with a reason for the audit trail.
    s, ep = call('POST', '/projects', {'name': 'Erin project'}, E)
    s, _ = call('POST', f'/admin/projects/{ep["id"]}/transfer', {'toUserId': did, 'reason': 'Erin is away'}, E)
    check('a normal user cannot transfer projects', s, 403)
    s, _ = call('POST', f'/admin/projects/{ep["id"]}/transfer', {'toUserId': did}, D); check('a transfer needs a reason', s, 400)
    s, _ = call('POST', f'/admin/projects/{ep["id"]}/transfer', {'toUserId': eid, 'reason': 'noop'}, D)
    check('no transfer to the current owner', s, 400)
    s, _ = call('POST', f'/admin/projects/{tid}/transfer', {'toUserId': did, 'reason': 'a task'}, D); check('only projects can be transferred', s, 404)
    s, r = call('POST', f'/admin/projects/{ep["id"]}/transfer', {'toUserId': did, 'reason': 'Erin is away'}, D)
    check('the admin takes a project over', (s, r.get('ownerId')), (200, did))
    s, r = call('GET', f'/nodes/{ep["id"]}', None, E); check('the previous owner stays its Manager', (s, r.get('access')), (200, 'admin'))
    s, r = call('GET', f'/nodes/{ep["id"]}', None, D); check('the new owner manages it', (s, r.get('access')), (200, 'admin'))
    time.sleep(1)
    s, r = call('GET', f'/admin/activity?projectId={ep["id"]}&action=project.owner_changed', None, D)
    check('the takeover and its reason are in the audit trail',
          (s, [e['changes'] for e in r['items']]), (200, [{'owner': {'from': 'erin', 'to': 'dave'}, 'reason': 'Erin is away'}]))
    s, r = call('GET', '/notifications', None, E)
    check('the previous owner is told', (s, any(n.get('type') == 'project_transferred_away' for n in r)), (200, True))

    # Deleting a user can hand their projects to someone else instead of deleting them.
    fid, F = user('frank')
    s, fp = call('POST', '/projects', {'name': 'Frank shared'}, F)
    s, ft = call('POST', '/tasks', {'title': 'frank task', 'projectId': fp['id']}, F)
    call('POST', f'/projects/{fp["id"]}/users', {'userId': eid, 'permission': 'write'}, F)
    s, owned = call('GET', f'/admin/users/{fid}/projects', None, D)
    check('admin lists what a user owns', (s, [(p['id'], p['shares']) for p in owned]), (200, [(fp['id'], 1)]))
    s, _ = call('GET', f'/admin/users/{fid}/projects', None, E); check('a normal user cannot list owned projects', s, 403)
    s, _ = call('DELETE', f'/admin/users/{fid}?transferProjectsTo={fid}', None, D); check('no transfer to the deleted user', s, 400)
    s, _ = call('DELETE', f'/admin/users/{fid}?transferProjectsTo=999999', None, D); check('no transfer to an unknown user', s, 400)
    s, _ = call('GET', f'/projects/{fp["id"]}', None, F); check('a refused delete changes nothing', s, 200)
    s, _ = call('DELETE', f'/admin/users/{fid}?transferProjectsTo={did}', None, D); check('admin deletes frank, keeping his projects', s, 204)
    s, r = call('GET', f'/nodes/{fp["id"]}', None, D)
    check('the admin now owns the project and manages it', (s, r.get('ownerId'), r.get('access')), (200, did, 'admin'))
    s, _ = call('GET', f'/tasks/{ft["id"]}', None, D); check('its tasks survive', s, 200)
    s, _ = call('PUT', f'/tasks/{ft["id"]}', {'title': 'still shared'}, E); check('its sharing survives', s, 200)
    time.sleep(1)
    s, r = call('GET', f'/admin/activity?projectId={fp["id"]}&action=project.owner_changed', None, D)
    check('the transfer is in the audit trail', (s, [e['changes']['owner'] for e in r['items']]), (200, [{'from': {'deletedUser': True}, 'to': 'dave'}]))

    # 2FA requirements: per team (a manager with 2FA sets it) and for all admins (admin setting).
    s, _ = call('PATCH', '/admin/settings', {'requireAdminMfa': 'true'}, D); check('requiring admin 2FA needs 2FA on your own account', s, 400)
    s, _ = call('PUT', f'/teams/{tm}', {'requireMfa': True}, A); check('a manager without 2FA cannot require it from the team', s, 400)
    dsecret, drec, _ = enroll(D)
    stored = subprocess.run(SQL, shell=True, input="SELECT totpSecret FROM users WHERE username='dave';", text=True, capture_output=True).stdout
    check('the 2FA secret is stored encrypted', ('enc:v1:' in stored, dsecret in stored), (True, False))
    stored = subprocess.run(SQL, shell=True, input="SELECT totpRecoveryCodes FROM users WHERE username='dave';", text=True, capture_output=True).stdout
    check('recovery codes are stored as keyed hashes only', (stored.count('mac:v1:'), any(c.replace('-', '') in stored for c in drec)), (10, False))
    s, _ = call('PUT', f'/teams/{tm}', {'requireMfa': True}, D); check('dave (2FA on, manager of every team) requires 2FA in the team', s, 200)
    s, me = call('GET', '/users/me', None, A); check('alice (a member) is told to set up 2FA', (s, me.get('mfaEnrollmentRequired')), (200, True))
    s, r = call('GET', '/projects', None, A); check('until then everything else is refused', (s, r.get('code')), (403, 'MFA_ENROLLMENT_REQUIRED'))
    s, _ = call('GET', '/projects', None, E); check('a user outside the team is not affected', s, 200)
    asecret, arec, _ = enroll(A)
    s, _ = call('GET', '/projects', None, A); check('after setting it up alice works again', s, 200)
    s, _ = call('POST', '/user/mfa/disable', {'password': 'password123', 'code': arec[0]}, A); check('a required 2FA cannot be switched off', s, 403)
    s, _ = call('POST', f'/admin/users/{aid}/mfa/reset', None, E); check('a normal user cannot reset 2FA', s, 403)
    s, _ = call('POST', f'/admin/users/{did}/mfa/reset', None, D); check('the admin cannot reset their own 2FA there', s, 403)
    s, _ = call('POST', f'/admin/users/{aid}/mfa/reset', None, D); check("the admin resets alice's 2FA (lost phone)", s, 204)
    s, r = call('GET', '/projects', None, A); check('...and alice must set it up again', (s, r.get('code')), (403, 'MFA_ENROLLMENT_REQUIRED'))
    s, _ = call('PUT', f'/teams/{tm}', {'requireMfa': False}, D); check('the requirement is switched off', s, 200)
    s, _ = call('GET', '/projects', None, A); check('alice works without 2FA again', s, 200)
    s, _ = call('PATCH', '/admin/settings', {'requireAdminMfa': 'true'}, D); check('dave requires 2FA from all admins', s, 200)
    s, _ = call('POST', '/user/step-up', {'password': 'password123'}, D); check('with 2FA on, the password alone does not step up', s, 400)
    s, _ = call('POST', '/user/step-up', {'code': totp(dsecret, 1)}, D); check('a code from the app steps up', s, 200)
    s, _ = call('POST', '/user/mfa/disable', {'password': 'password123', 'code': drec[0]}, D); check('an admin cannot switch off 2FA while admins must use it', s, 403)
    s, _ = call('PATCH', '/admin/settings', {'requireAdminMfa': 'false'}, D); check('the admin requirement is switched off', s, 200)
    s, _ = call('POST', '/user/mfa/disable', {'password': 'password123', 'code': drec[1]}, D); check('dave switches his 2FA off', s, 204)

    # Single-user mode. Destructive (every other account is deleted), so it runs last.
    s, r = call('GET', '/admin/single-user', None, D); check('single-user mode starts off', (s, r.get('enabled')), (200, False))
    s, r = call('GET', f'/admin/single-user/preview?userId={did}', None, D)
    check('the preview counts the accounts to delete', (s, r.get('users', 0) >= 3), (200, True))
    s, _ = call('GET', f'/admin/single-user/preview?userId={eid}', None, D); check('only an admin can be the sole user', s, 400)
    s, _ = call('GET', '/admin/single-user', None, E); check('a normal user cannot see the switch', s, 403)
    ok = {'userId': did, 'backupConfirmed': True, 'privateDataConfirmed': True, 'confirmUsername': 'dave'}
    s, _ = call('POST', '/admin/single-user/enable', {**ok, 'backupConfirmed': False}, D); check('enable needs the backup box', s, 400)
    s, _ = call('POST', '/admin/single-user/enable', {**ok, 'confirmUsername': 'Dave'}, D); check('enable needs the exact username', s, 400)
    s, _ = call('PATCH', '/admin/settings', {'singleUserMode': 'true'}, D); check('the generic settings API cannot flip the mode', s, 400)
    s, _ = call('POST', '/comments', {'content': 'from alice', 'taskId': tid}, A); check('alice comments before the switch', s, 201)
    s, r = call('POST', '/admin/single-user/enable', ok, D); check('dave switches to single-user mode', (s, r.get('enabled'), r.get('userId')), (200, True, did))
    s, _ = call('POST', '/admin/single-user/enable', ok, D); check('a second enable is refused', s, 409)
    s, cfg = call('GET', '/auth/config'); check('config reports the mode and closed registration', (cfg.get('singleUserMode'), cfg.get('registrationEnabled')), (True, False))
    s, _ = call('POST', '/users', {'username': 'latecomer', 'email': 'late@example.com', 'password': 'password123'}); check('registration is closed', s, 403)
    s, _ = call('POST', '/auth/login', {'username': 'erin', 'password': 'password123'}); check('the other accounts are gone', s, 401)
    s, r = call('GET', '/teams', None, D); check('teams are off', (s, r.get('message')), (403, 'Not available in single-user mode'))
    s, _ = call('GET', '/users?q=dav', None, D); check('the user picker is off', s, 403)
    s, _ = call('GET', f'/projects/{pid}/users', None, D); check('project sharing is off', s, 403)
    s, r = call('GET', f'/nodes/{pid}', None, D); check("alice's project now belongs to dave", (s, r.get('ownerId'), r.get('access')), (200, did, 'admin'))
    s, r = call('GET', f'/tasks/{tid}', None, D); check('its tasks too', s, 200)
    s, r = call('GET', f'/comments?taskId={tid}', None, D)
    check("alice's comment stays, now under dave", (s, len(r) > 0 and all(c['author']['id'] == did for c in r)), (200, True))
    s, r = call('POST', '/tasks', {'title': 'solo task', 'projectId': pid}, D); check('dave keeps working', s, 201)
    s, r = call('POST', '/admin/single-user/disable', {}, D); check('dave switches back to multi-user mode', (s, r.get('enabled')), (200, False))
    s, cfg = call('GET', '/auth/config'); check('the config follows', cfg.get('singleUserMode'), False)
    s, _ = call('GET', '/teams', None, D); check('teams are back', s, 200)
    s, r = call('GET', f'/nodes/{pid}', None, D); check('nothing moves back', r.get('ownerId'), did)
else:
    print('SKIP app-admin team checks (set SQL_CMD to run them)')

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
