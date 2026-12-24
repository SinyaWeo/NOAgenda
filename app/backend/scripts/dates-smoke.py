#!/usr/bin/env python3
"""
Dates and repeating tasks against a real database: one tick completes one cycle (also when sent twice, at once or
later), series keep their day and time zone, old tasks do not slow the server down, a task cannot start after it is
due, reminders keep their time of day, and undoing an API token's completion takes all of it back.

!! Run ONLY against a disposable database. SQL_CMD and BASE_URL as in authz-smoke.py; start the API with
   REGISTRATION_RATE_LIMIT=100.
Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD=... python3 scripts/dates-smoke.py
"""
import json, os, subprocess, sys, threading, time, urllib.error, urllib.request, uuid
from datetime import datetime, timedelta, timezone

B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ['SQL_CMD']
PW = 'password123'
results = []

def http(method, path, body=None, token=None):
    req = urllib.request.Request(B + path, None if body is None else json.dumps(body).encode(), {'Content-Type': 'application/json'}, method=method)
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=60) as r: status, text = r.status, r.read().decode()
    except urllib.error.HTTPError as e: status, text = e.code, e.read().decode()
    try: return status, json.loads(text) if text else None
    except ValueError: return status, text

def ok(method, path, body=None, token=None):
    s, r = http(method, path, body, token); assert s < 300, (method, path, s, r)
    return r

def check(name, got, want):
    good = got == want
    results.append(good); print(('PASS ' if good else 'FAIL ') + name + ('' if good else f'  (got {got}, want {want})'), flush=True)

def sql(q): return subprocess.run(SQL, shell=True, input=q, text=True, capture_output=True, check=True).stdout.strip()

def user(zone):
    n = 'dates' + uuid.uuid4().hex[:8]
    u = ok('POST', '/users', {'username': n, 'email': n + '@example.com', 'password': PW, 'timezone': zone})
    t = ok('POST', '/auth/login', {'username': n, 'password': PW})['access_token']
    ok('POST', '/user/step-up', {'password': PW}, t)
    return u['id'], t

iso = lambda d: d.strftime('%Y-%m-%dT%H:%M:%S.000Z')
def task(tok, **k): return ok('POST', '/tasks', {'title': 'T', **k}, tok)
def get(tok, t): return ok('GET', f"/tasks/{t['id']}", token=tok)
def done(tok, t, **k): return ok('PUT', f"/tasks/{t['id']}", {'status': 'done', **k}, tok)
def completions(t): return int(sql(f"SELECT COUNT(*) FROM task_completions WHERE nodeId = {t['id']}"))

noon = datetime.now(timezone.utc).replace(hour=12, minute=0, second=0, microsecond=0)
soon = iso(noon + timedelta(days=2))
aid, A = user('UTC')
pid, P = user('Europe/Prague')
hid, H = user('Pacific/Honolulu')
daily = dict(repeatMode='default', repeatAfter=1)

# ---- one tick, one cycle
seen = []
for bulk in (False, True):
    for _ in range(5):
        t = task(A, dueDate=soon, repeatCount=10, **daily)
        args = ('POST', '/tasks/bulk', {'ids': [t['id']], 'data': {'status': 'done'}}, A) if bulk else ('PUT', f"/tasks/{t['id']}", {'status': 'done'}, A)
        threads = [threading.Thread(target=http, args=args) for _ in range(4)]
        for x in threads: x.start()
        for x in threads: x.join()
        seen.append((get(A, t)['repeatCount'], completions(t)))
# Requests that come in after the first has finished are new ticks: never more completions than cycles counted down.
check('simultaneous ticks never complete one cycle twice', [10 - left for left, _ in seen], [n for _, n in seen])
t = task(A, dueDate=soon, repeatCount=10, **daily)
threads = [threading.Thread(target=http, args=('PUT', f"/tasks/{t['id']}", {'status': 'done', 'cycleDue': soon}, A)) for _ in range(8)]
for x in threads: x.start()
for x in threads: x.join()
check('eight ticks naming the same cycle complete it once', (get(A, t)['repeatCount'], completions(t)), (9, 1))
done(A, t, cycleDue=soon)
check('and so does one sent again later', (get(A, t)['repeatCount'], completions(t)), (9, 1))
done(A, t, cycleDue=get(A, t)['dueDate'])
check('the next cycle is completed by its own tick', (get(A, t)['repeatCount'], completions(t)), (8, 2))
t = task(A, repeatCount=10, **daily)
done(A, t, cycleDue=None); done(A, t, cycleDue=None)
check('also for a task without a due date', (get(A, t)['repeatCount'], completions(t)), (9, 1))

# ---- the day and zone of a series
t = task(P, dueDate='2027-01-31T11:00:00.000Z', repeatMode='monthly', repeatAfter=1)
check('the 31st comes back after February', [done(P, t)['dueDate'][:10] for _ in range(3)], ['2027-02-28', '2027-03-31', '2027-04-30'])
copy = ok('PUT', f"/tasks/{t['id']}/duplicate", {}, P)
check('in a copy too', done(P, copy)['dueDate'][:10], '2027-05-31')
project = ok('POST', '/projects', {'name': 'Shared'}, P)
ok('POST', f"/projects/{project['id']}/users", {'userId': hid, 'permission': 'write'}, P)
t = task(P, projectId=project['id'], dueDate='2027-01-11T07:00:00.000Z', dueHasTime=True, repeatMode='weekly', repeatAfter=1, repeatWeekdays='1')
check('Monday 08:00 in Prague stays so when a member in Honolulu completes it', done(H, t)['dueDate'], '2027-01-18T07:00:00.000Z')
s, r = http('PUT', f"/tasks/{t['id']}", {'repeatZone': 'UTC'}, P)
check('the zone of a series cannot be set through the API', s, 400)
t = task(P, dueDate='2027-03-27T09:00:00.000Z', dueHasTime=True, startDate='2027-03-26T08:00:00.000Z', startHasTime=True, repeatMode='default', repeatAfter=2)
ok('POST', f"/tasks/{t['id']}/reminders", {'reminderDate': '2027-03-26T08:00:00.000Z'}, P)
r = done(P, t)
rem = ok('GET', f"/tasks/{t['id']}/reminders", token=P)[0]['reminderDate']
check('due, start and reminder keep their time of day across a clock change', [r['dueDate'], r['startDate'], rem], ['2027-03-29T08:00:00.000Z', '2027-03-28T07:00:00.000Z', '2027-03-28T07:00:00.000Z'])

# ---- the calendar
now = datetime.now(timezone.utc)
window = f"/tasks/occurrences?from={iso(noon - timedelta(days=20))}&to={iso(noon + timedelta(days=5))}"
t = task(A, dueDate=iso(noon - timedelta(days=9)), repeatCount=4, **daily)
shown = [o['dueDate'][:10] for o in ok('GET', window, token=A) if o['taskId'] == t['id']]
check('an overdue series shows only cycles still to come, as many as are left', shown, [iso(noon + timedelta(days=i))[:10] for i in range(3)])
feed = ok('POST', '/calendar-feeds', {'name': 'F'}, A)
s, ics = http('GET', f"/calendar/{feed['rawToken']}.ics")
check("the calendar feed has today's cycle whatever the time", (s, f"task-{t['id']}-{noon:%Y%m%d}@noagenda" in ics), (200, True))
for mode in ('monthly', 'monthly_weekday', 'month_end', 'default', 'weekly', 'from_current_date'):
    task(A, dueDate='1900-01-05T12:00:00.000Z', repeatMode=mode, repeatAfter=1)
started = time.time(); ok('GET', window, token=A)
check('tasks from 1900 do not slow it down', time.time() - started < 1.5, True)
check('a year nobody means is refused', http('POST', '/tasks', {'title': 'x', 'dueDate': '1000-01-05T12:00:00.000Z'}, A)[0], 400)

# ---- start and due
day = noon + timedelta(days=3)
check('a task cannot start after it is due', http('POST', '/tasks', {'title': 'x', 'startDate': iso(day + timedelta(days=1)), 'dueDate': iso(day)}, A)[0], 400)
t = task(A, startDate=iso(day + timedelta(hours=2)), startHasTime=True, dueDate=iso(day))
move = {'id': t['id'], 'startDate': iso(day + timedelta(days=1, hours=2)), 'dueDate': iso(day + timedelta(days=1))}
check('an afternoon start on a whole-day due date can be moved', http('POST', '/tasks/schedule', {'changes': [move]}, A)[0], 200)

# ---- undo
tk = ok('POST', '/tokens', {'name': 'agent', 'scope': 'write', 'approvalKinds': []}, A)
for bulk in (False, True):
    t = task(A, status='open', dueDate='2027-01-31T12:00:00.000Z', repeatMode='monthly', repeatAfter=1, repeatCount=5)
    child = task(A, status='done', parentTaskId=t['id'])
    if bulk: ok('POST', '/tasks/bulk', {'ids': [t['id']], 'data': {'status': 'done'}}, tk['rawToken'])
    else: done(tk['rawToken'], t)
    assert completions(t) == 1 and get(A, child)['status'] == 'open'
    for _ in range(20):
        if sql(f"SELECT COUNT(*) FROM activities WHERE nodeId = {t['id']} AND apiTokenId = {tk['id']}") == '1': break
        time.sleep(.1)
    preview = ok('GET', f"/tokens/{tk['id']}/undo", token=A)
    entries = preview if isinstance(preview, list) else preview.get('items') or preview.get('entries')
    mine = [e['entry']['id'] for e in entries if e['entry']['nodeId'] == t['id']]
    ok('POST', f"/tokens/{tk['id']}/undo", {'entryIds': mine}, A)
    g = get(A, t)
    check(f"undoing a completion ({'bulk' if bulk else 'one task'}) takes back dates, count, history and subtasks",
          [g['dueDate'][:10], g['repeatCount'], completions(t), get(A, child)['status']], ['2027-01-31', 5, 0, 'done'])
t = task(A, dueDate=soon, **daily); done(A, t)
cid = sql(f"SELECT id FROM task_completions WHERE nodeId = {t['id']}")
undo = {'subtasks': [], 'items': []}
check('a stranger cannot take a completion back', http('POST', f"/tasks/{t['id']}/completions/{cid}/undo", undo, P)[0], 404)
check('nor can an API token', http('POST', f"/tasks/{t['id']}/completions/{cid}/undo", undo, tk['rawToken'])[0], 403)

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
