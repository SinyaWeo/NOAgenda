#!/usr/bin/env python3
"""
Smoke test of the public demo (DEMO_MODE=true): visitors share the example accounts, so nobody may see, sign out or lock out the
others, change the administration or send anything out, and the reset must leave nothing of what they made.

!! Run ONLY against a disposable database: it EMPTIES it (seed --reset as the demo does it).

Usage:  DEMO_MODE=true SQL_CMD='mariadb -uroot -p... noagenda_ci -N' BASE_URL=http://127.0.0.1:3000 python3 scripts/demo-smoke.py
Run from app/backend after `npm run build`, with the API's DB_* variables, JWT_SECRET and SECRETS_KEY set. The API needs DEMO_MODE=true and
TRUST_PROXY=1 (each visitor gets an address of their own).
"""
import json, os, subprocess, sys, threading, urllib.error, urllib.request
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000'); SQL = os.environ['SQL_CMD']; SEED = ['node', 'dist/scripts/seed.js', '--reset']
PW = 'password123'; IP1, IP2 = '203.0.113.10', '198.51.100.77'
DISABLED = (403, 'This action is disabled on the demo')
results = []

def call(method, path, body=None, token=None, ip=IP1):
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method)
    req.add_header('Content-Type', 'application/json'); req.add_header('X-Forwarded-For', ip); req.add_header('User-Agent', 'Browser of ' + ip)
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req) as r: s, t = r.status, r.read().decode()
    except urllib.error.HTTPError as e: s, t = e.code, e.read().decode()
    try: return s, json.loads(t)
    except ValueError: return s, t
def ok(*a, **k):
    s, r = call(*a, **k); assert s < 300, (a, s, r); return r
def said(m, p, body=None, token=None):
    s, r = call(m, p, body, token); return s, r.get('message') if isinstance(r, dict) else r
def sql(q): return subprocess.run(SQL, shell=True, input=q, capture_output=True, text=True, check=True).stdout.strip()
def seed(): subprocess.run(SEED, check=True, capture_output=True, text=True, env={**os.environ, 'DEMO_MODE': 'true'})
def check(name, got, want):
    good = got == want; results.append(good); print(('PASS ' if good else 'FAIL ') + name + ('' if good else f'  (got {got}, want {want})'))
def login(name, ip): return ok('POST', '/auth/login', {'username': name, 'password': PW}, ip=ip)['access_token']
def rows():
    tables = sql("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'").split()
    return dict(l.split('\t') for l in sql(' UNION ALL '.join(f"SELECT '{t}', COUNT(*) FROM `{t}`" for t in tables)).splitlines())
def orphans():
    keys = sql("SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE "
               'WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL')
    keys = [k.split('\t') for k in keys.splitlines()]; assert len(keys) > 30, keys
    found = sql(' UNION ALL '.join(f"SELECT '{t}.{c}', COUNT(*) FROM `{t}` a LEFT JOIN `{r}` b ON b.`{rc}` = a.`{c}` WHERE a.`{c}` IS NOT NULL AND b.`{rc}` IS NULL"
                                   for t, c, r, rc in keys))
    return [l for l in found.splitlines() if not l.endswith('\t0')]

assert os.environ.get('DEMO_MODE') == 'true' and ok('GET', '/auth/config')['demoMode'], 'both this script and the API need DEMO_MODE=true'
seed(); fresh = rows()
check('the reset gives the ten example users and the default quotes', (fresh['users'], fresh['quotes'], fresh['user_sessions']), ('10', '30', '0'))

# --- two visitors in one account
one, two = login('bob', IP1), login('bob', IP2)
seen = ok('GET', '/user/sessions', token=two, ip=IP2)
check('a visitor sees only their own session', [(x['ipAddress'], x['current']) for x in seen], [(IP2, True)])
export = ok('GET', '/user/export', token=two, ip=IP2)
check('...also in the data export', ([x['ipAddress'] for x in export['sessions']], IP1 in json.dumps(export)), ([IP2], False))
other = ok('GET', '/user/sessions', token=one)[0]['id']
check("...and cannot end somebody else's", call('DELETE', f'/user/sessions/{other}', token=two)[0], 404)
check('...who stays signed in', call('GET', '/users/me', token=one)[0], 200)
check('their own they can end', (call('DELETE', f"/user/sessions/{seen[0]['id']}", token=two)[0], call('GET', '/users/me', token=two)[0]), (204, 401))

# --- the administration can be looked at, not changed
A = login('alice', IP2); ok('POST', '/user/step-up', {'password': PW}, A)
users = {u['username']: u['id'] for u in ok('GET', '/admin/users', token=A)}; bob = users['bob']
check('the admin can look around', [call('GET', p, token=A)[0] for p in ('/admin/settings', '/admin/activity', '/admin/teams', '/quotes')], [200] * 4)
for name, m, p, body in (
    ('lock a user', 'PATCH', f'/admin/users/{bob}/lock', {'locked': True}), ('delete a user', 'DELETE', f'/admin/users/{bob}', {}),
    ('change a role', 'PATCH', f'/admin/users/{bob}/role', {'role': 'admin'}), ('invite somebody', 'POST', '/admin/users', {'username': 'visitor', 'email': 'visitor@example.test'}),
    ('rename the app', 'PATCH', '/admin/settings', {'appName': 'Hacked'}), ('add a quote', 'POST', '/quotes', {'text': 'x'}),
): check(f'...not {name}', said(m, p, body, A), DISABLED)
check('bob can still sign in', bool(login('bob', IP1)), True)

# --- nothing is sent out
B1 = login('bob', IP1); pid = next(p['id'] for p in ok('GET', '/projects', token=B1))
check('no webhook can be made', said('POST', '/webhooks', {'url': 'https://example.com/x', 'event': '*'}, B1), DISABLED)
sql(f"INSERT INTO webhook (url, event, active, userId) VALUES ('https://192.0.2.1/x', '*', 1, {bob})"); hook = sql('SELECT MAX(id) FROM webhook')
check('...nor changed or tried', [said(m, p, {}, B1) for m, p in (('PUT', f'/webhooks/{hook}'), ('POST', f'/webhooks/{hook}/test'))], [DISABLED] * 2)

# --- what visitors leave behind, also what they could only make before the rules above
mine = ok('POST', '/projects', {'name': 'Mine'}, B1)['id']; task = ok('POST', '/tasks', {'title': 'Left behind', 'projectId': mine}, B1)['id']
ok('POST', '/comments', {'taskId': task, 'content': 'hello'}, B1); ok('POST', '/ideas', {'text': 'an idea'}, B1); ok('POST', '/labels', {'title': 'mine'}, B1)
ok('POST', '/calendar-feeds', {'name': 'x'}, B1); ok('POST', '/user/step-up', {'password': PW}, B1); ok('POST', '/tokens', {'name': 't', 'scope': 'read'}, B1)
sql("""INSERT INTO app_settings (`key`, value) VALUES ('appName', 'Hacked by a visitor'), ('mcpEnabled', 'false');
INSERT INTO users (username, email, password) VALUES ('visitor', 'visitor@example.test', 'x');
DELETE FROM quotes LIMIT 5; UPDATE quotes SET text = 'spam' LIMIT 3; UPDATE plugin SET enabled = 1; UPDATE users SET username = 'renamed' WHERE username = 'judy';""")

# --- the reset, while others keep typing
stop = threading.Event(); answers = []
def busy():
    while not stop.is_set(): answers.append(call('POST', '/comments', {'taskId': task, 'content': 'still here'}, B1)[0])
threads = [threading.Thread(target=busy) for _ in range(4)]
for t in threads: t.start()
try: seed()
finally: stop.set()
for t in threads: t.join()
after = rows()
check('everything is as after the first reset', {t: (fresh[t], n) for t, n in after.items() if fresh[t] != n}, {})
check('...with the default quotes, no setting, every plugin off', sql("SELECT (SELECT COUNT(*) FROM quotes WHERE text = 'spam'), (SELECT COUNT(*) FROM app_settings), (SELECT COUNT(*) FROM plugin WHERE enabled)"), '0\t0\t0')
check('...nothing points to a row that is gone', orphans(), [])
check('...who was typing got an answer, never a server error', (201 in answers, [a for a in answers if a >= 500]), (True, []))
check('...and is signed out', call('GET', '/users/me', token=B1)[0], 401)
check('the example users can sign in again', [bool(login(u, IP1)) for u in ('alice', 'judy')], [True, True])

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
