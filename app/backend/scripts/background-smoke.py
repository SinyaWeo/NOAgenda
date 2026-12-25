#!/usr/bin/env python3
"""
Work that goes on after a request, against a real database and local receivers: webhooks and chat channels (order,
repeats, a long backlog, outages, locked accounts), reminders, the notification list, and stopping the server.

!! Run ONLY against a disposable database. SQL_CMD and BASE_URL as in authz-smoke.py; start the API with TRUST_PROXY=1 and
   WEBHOOK_ALLOW_PRIVATE=true (the receivers are on 127.0.0.1). API_PID: its process id. The last test STOPS that process.
Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD=... API_PID=... python3 scripts/background-smoke.py [name of a test ...]
"""
import json, os, random, signal, subprocess, sys, threading, time, traceback, urllib.error, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ['SQL_CMD']
PID = int(os.environ.get('API_PID') or 0)
PW = 'password123'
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

def until(read, test, wait=20):
    end = time.time() + wait
    while True:
        v = read()
        if test(v) or time.time() > end: return v
        time.sleep(.25)

class Receiver:
    """A webhook receiver: `answer(n)` gives (status, delay) of the n-th request."""
    def __init__(self, answer=lambda n: (200, 0)):
        self.got = []; me = self; lock = threading.Lock()
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                with lock: n = len(me.got); me.got.append({'id': self.headers.get('X-NOAgenda-Delivery'), 'signed': bool(self.headers.get('X-NOAgenda-Signature')), **body})
                status, wait = answer(n); time.sleep(wait)
                try: self.send_response(status); self.send_header('Content-Length', '0'); self.end_headers()
                except OSError: pass
            def log_message(self, *a): pass
        class Server(ThreadingHTTPServer): request_queue_size = 200; daemon_threads = True
        srv = Server(('127.0.0.1', 0), Handler); self.url = f'http://127.0.0.1:{srv.server_port}/secret-path'
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    def wait(self, n, most=20): until(lambda: len(self.got), lambda x: x >= n, most); time.sleep(.5); return self.got

def task(token, title, **more): return ok('POST', '/tasks', {'title': title, **more}, token)['id']
def hook(token, url, **more): return ok('POST', '/webhooks', {'url': url, 'event': '*', **more}, token)['id']
def shared(A, b, permission):
    p = ok('POST', '/projects', {'name': 'P'}, A)['id']; ok('POST', f'/projects/{p}/users', {'userId': b, 'permission': permission}, A)
    return p
def notes(token): return ok('GET', '/notifications', None, token)

def locked():
    _, Adm = user('adm', True); ok('POST', '/user/step-up', {'password': PW}, Adm); ok('PATCH', '/admin/plugins/chat-webhook', {'enabled': True}, Adm)
    _, A = user('own'); b, Bt = user('lck'); p = shared(A, b, 'admin'); own, proj, chat, other = (Receiver() for _ in range(4))
    hook(Bt, own.url); hook(Bt, proj.url, projectId=p); hook(A, other.url)
    ok('POST', '/user/step-up', {'password': PW}, Bt); ok('PUT', '/user/plugins/chat-webhook', {'enabled': True, 'settings': {'url': chat.url, 'format': 'slack'}}, Bt)
    t = task(A, 'T', parentId=p); ok('POST', f'/tasks/{t}/assignees', {'userId': b}, A)
    def happens(text): ok('POST', '/comments', {'taskId': t, 'content': text}, A)
    happens('before'); [r.wait(n) for r, n in ((own, 3), (proj, 3), (chat, 2))]; before = [len(r.got) for r in (own, proj, chat)]
    check('an account that works gets webhooks and chat messages', all(before))
    sql(f'UPDATE users SET isLocked = 1 WHERE id = {b}'); seen = len(other.got); happens('after the lock'); other.wait(seen + 1); time.sleep(1)
    check('a locked one gets nothing more: own webhook, project webhook, chat', [len(r.got) for r in (own, proj, chat)], before)
    check('the project says that its webhook stopped', [w['stopped'] for w in ok('GET', f'/webhooks?projectId={p}', None, A)], [True])
    sql(f'UPDATE users SET isLocked = 0 WHERE id = {b}'); happens('unlocked'); [r.wait(n + 1) for r, n in zip((own, proj, chat), before)]
    check('and all three work again once unlocked', [len(r.got) for r in (own, proj, chat)], [n + 1 for n in before])
    team = ok('POST', '/teams', {'name': 'Strict'}, Adm)['id']; ok('POST', '/team-members', {'teamId': team, 'userId': b}, Adm)
    chat.wait(before[2] + 2)  # being added to a team is a message of its own
    sql(f'UPDATE teams SET requireMfa = 1 WHERE id = {team}')
    seen = len(other.got); happens('no 2FA'); other.wait(seen + 1); time.sleep(1)
    check('nor does one that still has to set up the two-factor sign-in its team asks for', [len(r.got) for r in (own, proj, chat)], [before[0] + 1, before[1] + 1, before[2] + 2])

def deleted_project():
    _, A = user('own'); b, Bt = user('mem'); p = shared(A, b, 'read'); r = Receiver(); hook(Bt, r.url); ok('DELETE', f'/projects/{p}', None, A)
    check("a member's webhook hears that the project was deleted", [g['event'] for g in r.wait(1, 5)], ['project.deleted'])

def repeats():
    _, A = user('rty'); r = Receiver(lambda n: (500 if n == 0 else 200, 0)); hook(A, r.url); t = task(A, 'old'); r.wait(1); ok('PUT', f'/tasks/{t}', {'title': 'new'}, A)
    got = r.wait(3); check('a failed delivery is repeated under the same id', [(g['event'], g['id'] == got[0]['id']) for g in got], [('task.created', True), ('task.updated', False), ('task.created', True)])
    check('and events can be put in order', [g['data']['title'] for g in sorted(got, key=lambda g: g['occurredAt'])], ['old', 'old', 'new'])

def backlog():
    a, A = user('big'); rs = [Receiver(lambda n: (200, .01)) for _ in range(2)]; [hook(A, r.url) for r in rs]; p = ok('POST', '/projects', {'name': 'P'}, A)['id']; [r.wait(1) for r in rs]
    sql(f"INSERT INTO nodes (type, title, status, parentId, createdBy) SELECT 'task', CONCAT('t', seq), 'open', {p}, {a} FROM seq_1_to_500"); ids = [int(x) for x in sql(f'SELECT id FROM nodes WHERE parentId = {p}').split()]
    ok('POST', '/tasks/schedule', {'changes': [{'id': i, 'startDate': None, 'dueDate': '2027-02-01'} for i in ids]}, A)
    check('a change of 500 tasks reaches two webhooks completely', [len({g['data']['id'] for g in r.wait(501, 40)} - {p}) for r in rs], [500, 500])

def silent():
    """Many people whose webhook never answers, with long texts waiting for it."""
    dead = Receiver(lambda n: (200, 8)); fine = Receiver(); g, G = user('ear'); hook(G, fine.url); task(G, 'first'); fine.wait(1); crowd = [user('mute') for _ in range(12)]
    for u, T in crowd: sql(f"INSERT INTO webhook (url, event, active, userId) VALUES ('{dead.url}', '*', 1, {u})")
    def busy(ut):
        u, T = ut; text = "CONCAT(seq, REPEAT('ř', 19000))"
        sql(f"INSERT INTO nodes (type, title, status, createdBy, description) SELECT 'task', 'long', 'open', {u}, {text} FROM seq_1_to_200"); ids = [int(x) for x in sql(f'SELECT id FROM nodes WHERE createdBy = {u}').split()]
        for n in range(3): ok('POST', '/tasks/bulk', {'ids': ids, 'data': {'priority': n + 1}}, T)
    with ThreadPoolExecutor(3) as ex: list(ex.map(busy, crowd))
    took = []
    for i in range(3): t0 = time.time(); task(G, f'n{i}'); fine.wait(i + 2); took.append(round(time.time() - t0, 1))
    check(f'12 people whose webhook never answers do not hold up another one ({took} s)', len(fine.got) == 4 and max(took) < 3)
    n, N = user('new'); young = Receiver(); hook(N, young.url); t0 = time.time(); [task(N, f'n{i}') for i in range(20)]; young.wait(20, 40)
    check(f'a new webhook gets its turn among them and loses nothing ({time.time() - t0:.0f} s)', len(young.got), 20)
    if PID:
        mb = int(next(l for l in open(f'/proc/{PID}/status') if l.startswith('VmRSS')).split()[1]) // 1024
        check(f'7,200 changes of long tasks waiting for them do not fill the memory ({mb} MB)', mb < 650)
    dropped = sql('SELECT COUNT(*) FROM webhook WHERE droppedAt IS NOT NULL AND userId IN (%s)' % ','.join(str(u) for u, _ in crowd))
    check('...and their webhooks say that events were dropped', int(dropped) > 0); sql('DELETE FROM webhook WHERE userId IN (%s)' % ','.join(str(u) for u, _ in crowd))

def outage():
    a, A = user('out'); r = Receiver(lambda n: (404, 0)); w = hook(A, r.url)
    for i in range(25): task(A, f't{i}')
    h = until(lambda: ok('GET', f'/webhooks/{w}', None, A), lambda h: h['failureCount'] >= 25)
    check('a short outage does not switch a webhook off', (h['active'], h['failureCount'], notes(A)), (True, 25, []))
    sql(f'UPDATE webhook SET failingSince = NOW() - INTERVAL 25 HOUR WHERE id = {w}')
    for i in range(3): task(A, f'u{i}')
    h = until(lambda: ok('GET', f'/webhooks/{w}', None, A), lambda h: not h['active']); n = until(lambda: notes(A), len)
    check('a whole day does, and its owner is told once', (h['active'], [(x['type'], json.loads(x['params'])['title']) for x in n]), (False, [('webhook_disabled', '127.0.0.1')]))
    h = ok('PUT', f'/webhooks/{w}', {'active': True}, A); check('turned on again it starts afresh', (h['active'], h['failureCount'], h['failingSince']), (True, 0, None))
    e = Receiver(lambda n: (200, 0)); w = hook(A, e.url, secret='first')
    task(A, 'signed'); check('a webhook with a secret signs', [g['signed'] for g in e.wait(1, 5)], [True])
    h = ok('PUT', f'/webhooks/{w}', {'event': 'project.created'}, A); check('changing the event keeps the secret, which is not returned', (h['event'], h['hasSecret'], 'secret' in h), ('project.created', True, False))
    sql(f"UPDATE webhook SET failureCount = 19, failingSince = NOW() - INTERVAL 48 HOUR, lastError = 'old' WHERE id = {w}"); f = Receiver(lambda n: (500, 0))
    check('a new address needs the secret again', http('PUT', f'/webhooks/{w}', {'url': f.url}, A)[0], 400)
    h = ok('PUT', f'/webhooks/{w}', {'url': f.url, 'secret': 'second', 'event': 'project.created'}, A); check('...and starts without the failures of the old one', (h['failureCount'], h['failingSince'], h['lastError']), (0, None, None))
    ok('PUT', f'/webhooks/{w}', {'url': e.url, 'secret': 'first'}, A)
    h = ok('PUT', f'/webhooks/{w}', {'event': '*', 'secret': None}, A); check('the secret can be taken away', h['hasSecret'], False)
    task(A, 'unsigned'); check('...then nothing is signed', [g['signed'] for g in e.wait(2, 5)], [True, False])
    ok('PUT', f'/webhooks/{w}', {'active': False}, A); task(A, 'paused'); time.sleep(1); check('a paused one gets nothing', len(e.got), 2)

def reminders():
    a, A = user('rem'); kept, back, arch, late = (task(A, x) for x in ('live', 'trashed', 'archived', 'long ago'))
    for t in (kept, back, arch, late): ok('POST', f'/tasks/{t}/reminders', {'reminderDate': '2030-01-01T09:00:00Z'}, A)
    ok('DELETE', f'/tasks/{back}', None, A); ok('PATCH', f'/nodes/{arch}/archive', {}, A); ok('DELETE', f'/tasks/{late}', None, A)
    sql(f"INSERT INTO nodes (type, title, status, createdBy) SELECT 'task', CONCAT('t', seq), 'open', {a} FROM seq_1_to_600; INSERT INTO task_reminders (nodeId, reminderDate, createdBy) SELECT id, UTC_TIMESTAMP(), {a} FROM nodes WHERE createdBy = {a} AND title LIKE 't%' AND title <> 'trashed'")
    sql(f'UPDATE task_reminders SET reminderDate = UTC_TIMESTAMP() WHERE nodeId IN ({kept},{back},{arch}); UPDATE task_reminders SET reminderDate = UTC_TIMESTAMP() - INTERVAL 10 DAY WHERE nodeId = {late}')
    count = lambda: int(sql(f"SELECT COUNT(*) FROM notifications WHERE userId = {a} AND type = 'task_reminder'"))
    first = until(count, lambda n: n > 0, 40); t0 = time.time(); n = until(count, lambda n: n >= 601, 30); took = time.time() - t0
    check(f'601 reminders of the same moment go out in one go ({took:.0f} s)', (n, took < 25), (601, True))
    check('the notification list gives the newest 100', len(notes(A)), 100)
    ok('POST', f'/trash/{back}/restore', None, A); ok('PATCH', f'/nodes/{arch}/unarchive', {}, A); ok('POST', f'/trash/{late}/restore', None, A)
    until(count, lambda n: n >= 603, 40); time.sleep(1); told = sql(f"SELECT nodeId FROM notifications WHERE userId = {a} AND nodeId IN ({back},{arch},{late}) ORDER BY nodeId").split()
    check('what came due in the trash or the archive is sent when the task is back, unless it is long past', told, [str(back), str(arch)])

def stopping():
    """The last one: stops the API, then looks into the database."""
    _, A = user('sdn'); b, _ = user('asg'); p = shared(A, b, 'write'); r = Receiver(lambda n: (200, .02)); ok('POST', '/webhooks', {'url': r.url, 'event': 'comment.created'}, A)
    t = task(A, 'T', parentId=p); ok('POST', f'/tasks/{t}/assignees', {'userId': b}, A); ok('POST', '/comments', {'taskId': t, 'content': 'first'}, A); r.wait(1, 30); seen = Counter({201: 1}); go = [True]
    def spam():
        while go[0]:
            try: s = http('POST', '/comments', {'taskId': t, 'content': 'c'}, A)[0]
            except Exception as e: s = 'refused' if 'refused' in str(e) else f'cut off: {e}'
            seen[s] += 1
            if s != 201: return
    th = [threading.Thread(target=spam) for _ in range(6)]; [x.start() for x in th]; time.sleep(1.5); t0 = time.time(); os.kill(PID, signal.SIGTERM); [x.join() for x in th]
    def alive():
        try: return open(f'/proc/{PID}/stat').read().rsplit(')', 1)[1].split()[0] != 'Z'
        except OSError: return False
    until(alive, lambda x: not x, 15); took = time.time() - t0
    check(f'the server stops in time ({took:.1f} s)', took < 10.5)
    check(f'no request is cut off {dict(seen)}', set(seen) <= {201, 503, 'refused'} and seen[201] > 0)
    rows = [int(sql(q)) for q in (f'SELECT COUNT(*) FROM comments WHERE nodeId = {t}', f"SELECT COUNT(*) FROM activities WHERE nodeId = {t} AND action = 'comment.created'", f"SELECT COUNT(*) FROM notifications WHERE userId = {b} AND type = 'task_comment'")]
    check('every comment is saved, in the activity, notified and delivered', rows + [len(r.got)], [seen[201]] * 4)

TESTS = [reminders, locked, deleted_project, repeats, backlog, outage]  # `silent` alone, it keeps the server busy
def run(f):
    if sys.argv[1:] and f.__name__ not in sys.argv[1:]: return
    try: f()
    except Exception: check(f'{f.__name__} ran to its end\n{traceback.format_exc()}', False)

with ThreadPoolExecutor(3) as ex: list(ex.map(run, TESTS))
run(silent)
if PID: run(stopping)
else: print('SKIP stopping the server (set API_PID to run it)')
failed = results.count(False)
print(f'\n{len(results) - failed}/{len(results)} checks passed')
sys.exit(1 if failed or not results else 0)
