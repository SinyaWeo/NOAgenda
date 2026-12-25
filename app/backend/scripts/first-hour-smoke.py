#!/usr/bin/env python3
"""
First hour smoke test: signing up, correcting a mistyped address, signing in by name or address, invitations (time zone,
terms, links checked before use), links per address, accounts nobody confirms, and the operator's command-line scripts.

Needs a DISPOSABLE database and a mail sink with a Mailpit-compatible API. The API: SMTP_HOST/SMTP_PORT at the sink,
LOGIN_RATE_LIMIT=100, REGISTRATION_RATE_LIMIT=100, TRUST_PROXY=1, ACCOUNT_PURGE_INTERVAL_SECONDS=3. SQL_CMD runs SQL
("mysql ... -N"). Run it in the backend folder after a build (it starts dist/scripts), with the API's DB_* settings.

  BASE_URL=... MAILPIT_URL=... SQL_CMD="..." python3 scripts/first-hour-smoke.py
"""
import json, os, re, shlex, subprocess, sys, time, urllib.error, urllib.request
B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000'); M = os.environ.get('MAILPIT_URL', 'http://127.0.0.1:8025')
SQL = os.environ['SQL_CMD']; run = str(int(time.time()))[-6:]; PW = 'first hour pass 1'
results = []; count = 0

def call(method, path, body=None, token=None, ip=None):
    global count; count += 1
    req = urllib.request.Request(B + path, data=json.dumps(body).encode() if body is not None else None, method=method)
    req.add_header('Content-Type', 'application/json'); req.add_header('X-Forwarded-For', ip or f'10.20.{count // 250}.{count % 250 + 1}')
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try: r = urllib.request.urlopen(req); s = r.status
    except urllib.error.HTTPError as e: r = e; s = e.code
    t = r.read().decode()
    try: return s, json.loads(t) if t else None
    except ValueError: return s, t

def check(name, got, want):
    results.append(got == want); print(('PASS ' if got == want else 'FAIL ') + name + ('' if got == want else f'  (got {got}, want {want})'))

def sql(q): return subprocess.run(shlex.split(SQL), input=q, text=True, capture_output=True, check=True).stdout.strip()
def script(name, *args, **env):
    r = subprocess.run(['node', f'dist/scripts/{name}.js', *args], text=True, capture_output=True, env={**os.environ, **env})
    return r.returncode, r.stdout + r.stderr
def mails(to):
    with urllib.request.urlopen(M + '/api/v1/messages?limit=300') as r: return [m for m in json.load(r)['messages'] if m['To'][0]['Address'] == to]
def link(to, n=1):
    """The token in the newest mail to this address, once there are `n` of them."""
    for _ in range(40):
        found = mails(to)
        if len(found) >= n:
            with urllib.request.urlopen(f"{M}/api/v1/message/{found[0]['ID']}") as r: return re.search(r'token=([0-9a-f]{64})', json.load(r)['Text']).group(1)
        time.sleep(.25)
    raise SystemExit(f'no mail {n} for {to}')
def register(name, mail, **more): return call('POST', '/users', {'username': name, 'email': mail, 'password': PW, **more})
def login(name, pw=PW): return call('POST', '/auth/login', {'username': name, 'password': pw})
verify = lambda t: call('POST', '/auth/email/verify', {'token': t})[0]
correct = lambda name, mail, pw=PW: call('POST', '/auth/email/correct', {'username': name, 'password': pw, 'email': mail})
row = lambda name, cols: sql(f"SELECT {cols} FROM users WHERE username = '{name}'")
at = lambda n: f'{n}{run}@example.com'

# --- names
check('a username of spaces only is refused', register('   ', at('blank'))[0], 400)
check('one that looks like an address too', register(at('ann'), at('blank'))[0], 400)
s, u = register(f'  ann{run} ', at('ann'), timezone='Europe/Prague'); check('spaces around it are dropped', (s, u.get('username')), (201, f'ann{run}'))
check('config tells the pages what they need', {k: call('GET', '/auth/config')[1].get(k) for k in ('mailEnabled', 'confirmDays')}, {'mailEnabled': True, 'confirmDays': 7})

# --- a mistyped address
register(f'bob{run}', at('typo')); old = link(at('typo'))
s, r = login(f'bob{run}'); check('signing in too early names the address', (s, r.get('code'), r.get('email')), (403, 'EMAIL_NOT_VERIFIED', at('typo')))
check('correcting it needs the password', correct(f'bob{run}', at('bob'), 'wrong password')[0], 401)
check("somebody else's address is refused", correct(f'bob{run}', at('ann'))[0], 409)
check('the right password corrects it', correct(f'bob{run}', at('bob')), (200, {'sent': True}))
check('the link to the wrong address is dead', verify(old), 400)
new = link(at('bob')); check('the one to the right address works', verify(new), 204)
check('after that nothing is corrected without a session', correct(f'bob{run}', at('other'))[0], 400)
check('the wrong address is free again', register(f'tim{run}', at('typo'))[0], 201)

# --- signing in
verify(link(at('ann')))
for what, name in (('the username', f'ann{run}'), ('the address', at('ann')), ('the address in capitals', at('ann').upper()), ('a space before the name', f' ann{run} ')):
    check(f'signing in with {what}', login(name)[0], 200)
check('...but not with a wrong password', login(at('ann'), 'wrong password')[0], 401)
register(f'old{run}', at('old')); sql(f"UPDATE users SET isEmailConfirmed = 1, username = '{at('bob')}' WHERE username = 'old{run}'")
tok = login(at('bob'))[1]['access_token']; check('an older username that is an address wins', call('GET', '/users/me', None, tok)[1]['email'], at('old'))

# --- letters per address
register(f'cat{run}', at('cat')); link(at('cat'))
check('asking for the link again is always accepted', {call('POST', '/auth/email/resend', {'email': at('cat')})[0] for _ in range(5)}, {204})
link(at('cat'), 2); time.sleep(1); check('two letters at most reach one address', len(mails(at('cat'))), 2)
check('the owner is told so', correct(f'cat{run}', at('cat')), (200, {'sent': False}))

# --- invitations
sql(f"UPDATE users SET role = 'admin' WHERE username = 'ann{run}'"); A = login(f'ann{run}')[1]['access_token']; call('POST', '/user/step-up', {'password': PW}, A)
check('an invited name may not be an address either', call('POST', '/admin/users', {'username': at('x'), 'email': at('x')}, A)[0], 400)
check('an account is invited', call('POST', '/admin/users', {'username': f'ivy{run}', 'email': at('ivy'), 'language': 'cs'}, A)[0], 201)
t = link(at('ivy')); look = lambda: call('POST', '/auth/password/check', {'token': t})
check('the link says for whom it is', (look(), look()), ((200, {'username': f'ivy{run}', 'invite': True}),) * 2)
s, _ = call('POST', '/auth/password/reset', {'token': t, 'password': PW, 'timezone': 'Nowhere/Land'}); check('a time zone that is none is refused', s, 400)
s, _ = call('POST', '/auth/password/reset', {'token': t, 'password': PW, 'timezone': 'Europe/Prague', 'acceptTerms': True}); check('it is activated', s, 204)
check('with the time zone and the accepted terms', row(f'ivy{run}', 'timezone, termsAcceptedAt IS NOT NULL'), 'Europe/Prague\t1')
check('a used link is known before a password is typed', look()[0], 400)
call('POST', '/auth/password/token', {'email': at('ivy')}); t = link(at('ivy'), 2); check('an ordinary reset link is told apart', look()[1], {'username': f'ivy{run}', 'invite': False})
call('POST', '/auth/password/reset', {'token': t, 'password': PW, 'timezone': 'UTC'}); check('...and changes no time zone', row(f'ivy{run}', 'timezone'), 'Europe/Prague')

# --- an office behind one address (LOGIN_RATE_LIMIT)
def office(path, n=40): return {call('POST', path, {'token': 'f' * 64, 'password': PW} if 'reset' in path else {'token': 'f' * 64}, ip='10.30.0.1')[0] for _ in range(n)}
check('many people of one office activate their invitations in a minute', [office('/auth/' + p) for p in ('password/check', 'password/reset', 'email/verify')], [{400}] * 3)

# --- accounts nobody confirms
for n in ('late', 'soon', 'used', 'legacy'): register(f'{n}{run}', at(n))
call('POST', '/admin/users', {'username': f'joe{run}', 'email': at('joe')}, A)
pid = call('POST', '/projects', {'name': 'Handed over'}, A)[1]['id']
check('no project is given to one that may be deleted', call('POST', f'/admin/projects/{pid}/transfer', {'toUserId': int(row(f'soon{run}', 'id')), 'reason': 'smoke test'}, A)[0], 400)
sql(f"""UPDATE users SET confirmBy = '2020-01-01' WHERE username IN ('late{run}', 'used{run}', 'joe{run}');
UPDATE users SET isEmailConfirmed = 1 WHERE username = 'used{run}';
UPDATE users SET confirmBy = NULL, createdAt = '2020-01-01' WHERE username = 'legacy{run}';""")
for _ in range(20):
    if not row(f'late{run}', 'id'): break
    time.sleep(.5)
check('an account nobody confirmed in time is deleted', row(f'late{run}', 'id'), '')
check('one still in time, a confirmed, an older and an invited one stay', [bool(row(f'{n}{run}', 'id')) for n in ('soon', 'used', 'legacy', 'joe')], [True] * 4)
check('its name and address are free again', register(f'late{run}', at('late'))[0], 201)

# --- the operator's scripts
code, out = script('promote-admin', f'soon{run}'); check('promote-admin', code, 0)
check('...also confirms the address: the first administrator can sign in', login(f'soon{run}')[0], 200)
code, out = script('create-admin', f'root{run}', at('root')); t = re.search(r'token=([0-9a-f]{64})&invite=1', out)
check('create-admin prints a link', (code, bool(t)), (0, True))
s, _ = call('POST', '/auth/password/reset', {'token': t.group(1), 'password': PW, 'timezone': 'Europe/Prague'}); check('...which opens the new account', (s, login(f'root{run}')[0], row(f'root{run}', 'role, timezone')), (204, 200, 'admin\tEurope/Prague'))
check('...and refuses a name that is taken, or an address as the name', (script('create-admin', f'root{run}', at('r2'))[0], script('create-admin', at('r3'), at('r3'))[0]), (1, 2))
code, out = script('reset-link', f'ivy{run}'); t = re.search(r'token=([0-9a-f]{64})', out)
s, _ = call('POST', '/auth/password/reset', {'token': t.group(1), 'password': PW + 'x'}); check('reset-link prints a link that works', (code, s, login(f'ivy{run}', PW + 'x')[0]), (0, 204, 200))
check('reset-link for nobody', script('reset-link', 'nobody-here')[0], 1)
code, out = script('test-mail', at('mailtest')); check('test-mail sends', (code, bool([time.sleep(1)] and mails(at('mailtest')))), (0, True))
code, out = script('test-mail', at('mailtest'), SMTP_PORT='1'); check('...and says why when it cannot', (code, 'ECONNREFUSED' in out), (1, True))
check('...or that no mail server is set', script('test-mail', at('mailtest'), SMTP_HOST='')[0], 1)

# --- a password reset ends what the old password started
from concurrent.futures import ThreadPoolExecutor
register(f'may{run}', at('may')); verify(link(at('may')))
def reset_link(name): return re.search(r'token=([0-9a-f]{64})', script('reset-link', name)[1]).group(1)
alive = 0
for i in range(3):
    old_pw, new_pw = (PW, PW + 'n') if i % 2 == 0 else (PW + 'n', PW); t = reset_link(f'may{run}')
    with ThreadPoolExecutor(12) as ex:
        tries = [ex.submit(lambda d: (time.sleep(d), login(f'may{run}', old_pw))[1], d / 40) for d in range(11)]
        time.sleep(0.12); s, _ = call('POST', '/auth/password/reset', {'token': t, 'password': new_pw}); answers = [x.result() for x in tries]
    alive += sum(1 for c, r in answers if c == 200 and call('GET', '/users/me', None, r['access_token'])[0] == 200)
    if i == 0: check('signing in while the password is reset: some come first', (s, any(c == 200 for c, _ in answers)), (204, True))
check('...and no session with the old password is left', alive, 0)

# --- who may correct an address, and what a stranger can ask for
register(f'zed{run}', at('zed')); sql(f"UPDATE users SET confirmBy = NULL WHERE username = 'zed{run}'")
s, r = login(f'zed{run}'); check('an account in use, its address not confirmed: nothing to correct', (s, r.get('correctable')), (403, False))
check('...the password alone does not change its address', (correct(f'zed{run}', at('evil'))[0], row(f'zed{run}', 'email')), (400, at('zed')))
check('...but sends the link again', correct(f'zed{run}', at('zed')), (200, {'sent': True}))
register(f'yan{run}', at('yan')); check('a new account may correct it', login(f'yan{run}')[1].get('correctable'), True)
sql(f"UPDATE users SET invitedAt = NOW(), confirmBy = NULL WHERE username = 'yan{run}'"); had = len(mails(at('yan')))
call('POST', '/auth/email/resend', {'email': at('yan')}); time.sleep(1); check('nobody gets a confirmation link for an invitation', len(mails(at('yan'))), had)

# --- a deletion that cannot be carried out
tok = login(at('ann'))[1]['access_token']; call('POST', '/teams', {'name': 'Only ann'}, tok)
sql(f"UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = NOW() - INTERVAL 1 DAY WHERE username = 'ann{run}'")
for _ in range(40):
    if row(f'ann{run}', 'isDeletionRequested') == '0': break
    time.sleep(0.25)
time.sleep(1); check('the only manager of a team is not deleted, and not later either', row(f'ann{run}', 'isDeletionRequested, deletionScheduledAt IS NULL'), '0\t1')
check('...and is told', ([n['type'] for n in call('GET', '/notifications', None, tok)[1]], any('was not deleted' in m['Subject'] for m in mails(at('ann')))), (['deletion_stopped'], True))

print(f'\n{sum(results)}/{len(results)} passed'); sys.exit(0 if all(results) else 1)
