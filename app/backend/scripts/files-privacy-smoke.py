#!/usr/bin/env python3
"""
Uploaded files and personal data against a real database: file names, photos without their position, the storage quota,
short descriptions in lists, the data export, and what is left in the database and the uploads folder after an account
is deleted (or its projects are handed over).

!! Run ONLY against a disposable database. SQL_CMD and BASE_URL as in authz-smoke.py; UPLOADS = the API's uploads folder
   (on this host). Start the API with TRUST_PROXY=1, USER_STORAGE_QUOTA_MB=1 and ACCOUNT_PURGE_INTERVAL_SECONDS=3.
Usage:  BASE_URL=http://127.0.0.1:3000 SQL_CMD=... UPLOADS=uploads python3 scripts/files-privacy-smoke.py [name of a test ...]
"""
import json, os, random, struct, subprocess, sys, time, traceback, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor

B = os.environ.get('BASE_URL', 'http://127.0.0.1:3000')
SQL = os.environ['SQL_CMD']
UP = os.environ['UPLOADS']
PW = 'password123'
results = []

def raw(method, path, data=None, token=None, ctype='application/json'):
    req = urllib.request.Request(B + path, data, {'Content-Type': ctype}, method=method)
    req.add_header('X-Forwarded-For', '10.%d.%d.%d' % (random.randrange(256), random.randrange(256), random.randrange(1, 255)))
    if token: req.add_header('Authorization', 'Bearer ' + token)
    try:
        with urllib.request.urlopen(req, timeout=90) as r: return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e: return e.code, e.read(), e.headers

def http(method, path, body=None, token=None):
    s, text, _ = raw(method, path, None if body is None else json.dumps(body).encode(), token)
    try: return s, json.loads(text) if text else None
    except ValueError: return s, text.decode('utf-8', 'replace')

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
    return u['id'], ok('POST', '/auth/login', {'username': n, 'password': PW})['access_token'], n

def form(field, name, ctype, data):
    b = 'XbX'
    return f'--{b}\r\nContent-Disposition: form-data; name="{field}"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + f'\r\n--{b}--\r\n'.encode(), f'multipart/form-data; boundary={b}'

def upload(token, task, name, data=b'hello', ctype='text/plain'):
    body, kind = form('file', name, ctype, data); s, r, _ = raw('POST', f'/attachments/upload?taskId={task}', body, token, kind)
    return s, json.loads(r)

def set_avatar(token, data):
    body, kind = form('avatar', 'me.jpg', 'image/jpeg', data); s, r, _ = raw('PUT', '/user/settings/avatar/upload', body, token, kind)
    return s, json.loads(r)

def stored(attachment): return os.path.join(UP, os.path.basename(sql(f'SELECT path FROM attachments WHERE id = {attachment}')))
def task(token, title, **more): return ok('POST', '/tasks', {'title': title, **more}, token)['id']
def project(token, name): return ok('POST', '/projects', {'name': name}, token)['id']
def share(owner, p, who): ok('POST', f'/projects/{p}/users', {'userId': who, 'permission': 'write'}, owner)
def gone(path):
    for _ in range(20):  # files go just after the answer
        if not os.path.exists(path): return True
        time.sleep(.1)
    return False

def segment(marker, body): return bytes([0xff, marker]) + struct.pack('>H', len(body) + 2) + body
# A JPEG as a phone writes it: turned (orientation 6), with a position and a comment.
TIFF = b'MM\0*' + struct.pack('>IHHHIHHI', 8, 1, 0x0112, 3, 1, 6, 0, 0) + b'GPS 50.0875 14.4213'
PHOTO = b'\xff\xd8' + segment(0xe1, b'Exif\0\0' + TIFF) + segment(0xfe, b'GPS comment') + segment(0xdb, b'\0' * 65) + segment(0xda, b'\0' * 6) + b'\x01\xff\x00\x02' + b'\xff\xd9' + b'GPS after the end'

def names():
    _, A, _ = user('nam'); t = task(A, 'x'); name = 'Příloha č. 1 – žádost.txt'
    s, r = upload(A, t, name)
    check('an accented file name arrives as it is', (s, r.get('filename')), (201, name))
    check('...and the answer does not say where the server keeps the file', 'path' in r, False)
    check('...it is downloaded under that name', "filename*=UTF-8''P%C5%99%C3%ADloha%20%C4%8D.%201%20%E2%80%93%20%C5%BE%C3%A1dost.txt" in raw('GET', f"/attachments/{r['id']}/download", None, A)[2]['Content-Disposition'])
    check('a name cannot be turned around', upload(A, t, 'a\u202etxt.exe.txt')[1].get('filename'), 'atxt.exe.txt')
    s, _ = upload(A, t, 'x' * 300 + '.txt')
    check('a name that is too long is refused', s, 400)
    body, kind = form('file', 'Přehled úkolů.csv', 'text/csv', 'title\nÚkol\n'.encode())
    s, r, _ = raw('POST', '/import/csv', body, A, kind)
    check('an import is named after the file', (s, json.loads(r).get('name')), (201, 'Přehled úkolů'))

def refusals():
    _, A, _ = user('ref'); t = task(A, 'x')
    check('an unwanted type says so', upload(A, t, 'a.exe', b'MZ', 'application/x-msdownload')[1]['message'], "File type 'application/x-msdownload' is not allowed")
    check('a false picture says so', 'content does not match its type' in upload(A, t, 'a.png', b'no picture', 'image/png')[1]['message'])

def quota():
    _, A, _ = user('own'); b, Bt, _ = user('mem'); p = project(A, 'P'); share(A, p, b); mine = task(Bt, 'mine')
    check('a big file fits', upload(Bt, task(A, 'x', parentId=p), 'big.txt', b'z' * 1000000)[0], 201)
    check('a second one is over the quota', upload(Bt, mine, 'n.txt', b'z' * 100000)[0], 413)
    ok('DELETE', f'/projects/{p}/users/{b}', None, A)
    check('files left in a project the user lost do not count', upload(Bt, mine, 'n.txt', b'z' * 100000)[0], 201)
    check('...others still do', upload(Bt, mine, 'n.txt', b'z' * 1000000)[0], 413)

def avatar():
    u, A, _ = user('ava')
    s, r = set_avatar(A, PHOTO); file = os.path.join(UP, 'avatars', os.path.basename(r['avatarUrl'])); data = open(file, 'rb').read()
    check('a photo is kept without its position', (s, b'GPS' in data, data[-2:]), (200, False, b'\xff\xd9'))
    check('...and stays turned', b'Exif\0\0MM' in data and struct.pack('>HHIH', 0x0112, 3, 1, 6) in data)
    check('a cut photo is refused', set_avatar(A, PHOTO[:60])[0], 400)
    with ThreadPoolExecutor(6) as ex: codes = list(ex.map(lambda _: set_avatar(A, PHOTO)[0], range(6)))
    left = lambda: [f for f in os.listdir(os.path.join(UP, 'avatars')) if f.startswith(f'avatar-{u}-')]
    time.sleep(.5); check('six at the same moment leave one file, the one in use', (codes, left()), ([200] * 6, [os.path.basename(ok('GET', '/users/me', None, A)['avatarUrl'])]))
    ok('DELETE', '/user/settings/avatar', None, A); time.sleep(.3)
    check('the photo can be removed, with its file', (ok('GET', '/users/me', None, A).get('avatarUrl'), left()), (None, []))

def lists():
    a, A, _ = user('lis'); long = 'příliš žluťoučký 🎉 ' * 200; p = project(A, 'P'); ok('PUT', f'/projects/{p}', {'description': long}, A)
    t = task(A, 'long', parentId=p, description=long); s = task(A, 'short', parentId=p, description='all of it'); sub = task(A, 'sub', parentId=t, description=long)
    def seen(rows, id): x = next(x for x in rows if x['id'] == id); return len(x['description'] or ''), x.get('descriptionShortened', False)
    cut = lambda got: 400 < got[0] <= 501 and got[1]
    for path in (f'/tasks?projectId={p}', '/tasks', '/tasks?limit=50&sort=dueDate', '/nodes?type=task', f'/nodes/{p}/children'):
        rows = ok('GET', path, None, A); check(f'GET {path.replace(str(p), ":id")} has only the beginning of a long description', cut(seen(rows, t)))
        check('...and the whole of a short one', seen(rows, s), (9, False))
    check('GET /projects too', cut(seen(ok('GET', '/projects', None, A), p)))
    one = ok('GET', f'/tasks/{t}', None, A)
    check('one task and one project come whole', (one['description'], ok('GET', f'/projects/{p}', None, A)['description']), (long, long))
    check('...with short children', cut(seen(one['children'], sub)))
    check('a search still finds text further on', [x['id'] for x in ok('GET', '/nodes?type=task&search=all%20of%20it', None, A)], [s])
    tpl = ok('POST', '/templates', {'nodeId': p, 'name': 'T'}, A)['id']; copy = ok('POST', f'/templates/{tpl}/use', {'name': 'Copy'}, A)['id']
    check('a copy keeps whole descriptions', sql(f"SELECT COUNT(*) FROM nodes WHERE parentId = {copy} AND CHAR_LENGTH(description) > 3000"), '1')

def export():
    _, A, _ = user('own'); b, Bt, _ = user('mem'); p = project(A, 'P'); share(A, p, b)
    lost = task(Bt, 'mine once', parentId=p); own = task(Bt, 'my own', description='first'); ok('PUT', f'/tasks/{own}', {'description': 'second'}, Bt)
    q = project(A, 'Q'); share(A, q, b); there = task(Bt, 'still there', parentId=q); ok('POST', '/ideas', {'text': 'an idea'}, Bt); ok('POST', f'/nodes/{own}/documents', {'title': 'Doc', 'content': 'my document'}, Bt); set_avatar(Bt, PHOTO)
    ok('DELETE', f'/projects/{p}/users/{b}', None, A); ok('PUT', f'/tasks/{lost}', {'title': 'SECRET', 'description': 'written later'}, A)
    s, text, h = raw('GET', '/user/export', None, Bt); e = json.loads(text)
    check('the export is a file', (s, 'attachment' in h['Content-Disposition']), (200, True))
    check('...nothing written in a project the user lost', b'SECRET' in text or b'written later' in text, False)
    check('...tasks in projects still open to them', there in [x['id'] for x in e['tasksCreatedInOtherProjects']])
    check('...ideas, earlier texts, activity and the avatar', (b'an idea' in text, 'first' in [x['description'] for x in e['textHistory']], len(e['activity']) > 3, bool(e['profile'].get('avatarImage'))), (True,) * 4)
    check('...documents', 'my document' in [x.get('content') for x in e['documents']])
    check('...no password', b'$2' in text or b'"password"' in text, False)
    with ThreadPoolExecutor(4) as ex: codes = sorted(ex.map(lambda _: raw('GET', '/user/export', None, Bt)[0], range(4)))
    check('at once, at least one is served and the others served or told to wait', (codes[0], set(codes) <= {200, 409}), (200, True))
    check('...and afterwards it works again', raw('GET', '/user/export', None, Bt)[0], 200)

def transfer():
    a, Adm, _ = user('adm', admin=True); b, Bt, name = user('lea'); p = project(Bt, 'Team project'); t = task(Bt, 'x', parentId=p); own = task(Bt, 'personal')
    f = upload(Bt, t, 'contract.txt')[1]['id']; f2 = stored(upload(Bt, own, 'private.txt')[1]['id']); ok('POST', '/comments', {'taskId': t, 'content': 'keep me'}, Bt)
    ok('POST', '/user/step-up', {'password': PW}, Adm)
    check('an account is deleted, its projects handed over', http('DELETE', f'/admin/users/{b}?transferProjectsTo={a}', None, Adm)[0], 204)
    files = ok('GET', f'/attachments?taskId={t}', None, Adm)
    check('...the files there belong to the new owner', [(x['id'], x['uploader']['id']) for x in files], [(f, a)])
    check('...and open', raw('GET', f'/attachments/{f}/download', None, Adm)[1], b'hello')
    check('...comments stay without an author', [(c['content'], c.get('author')) for c in ok('GET', f'/comments?taskId={t}', None, Adm)], [('keep me', None)])
    check('...private files are gone', gone(f2))
    check('...the name is nowhere in the history', name in json.dumps(ok('GET', f'/activity?projectId={p}', None, Adm)), False)

def deletion():
    o, O, _ = user('oth'); b, Bt, name = user('leaver'); P = 'PRIVATE' + name; p = project(O, 'Theirs'); share(O, p, b)
    q = project(Bt, P + 'p'); t = task(Bt, P + 't', description=P); ok('PUT', f'/tasks/{t}', {'description': P + '2'}, Bt); i = ok('POST', '/ideas', {'text': P + 'i'}, Bt)
    ok('PUT', f"/ideas/{i['id']}", {'text': P + 'i2'}, Bt); done = task(Bt, P + 'x'); ok('DELETE', f'/tasks/{done}', None, Bt); ok('DELETE', f'/trash/{done}', None, Bt)
    s = task(Bt, 'shared work', parentId=p); ok('PUT', f'/tasks/{s}', {'description': 'edited'}, Bt); ot = task(O, 'others', parentId=p)
    ok('POST', f'/tasks/{ot}/assignees', {'userId': b}, O); ok('POST', '/comments', {'taskId': t, 'content': P}, Bt); ok('POST', '/labels', {'title': P}, Bt); ok('POST', '/filters', {'name': P, 'filters': {}}, Bt)
    docs = lambda item, title, text: ok('POST', f'/{item}/documents', {'title': title, 'content': text}, Bt)['id']
    for item in (f'nodes/{t}', f'nodes/{q}', f"ideas/{i['id']}"): d = docs(item, P, P); ok('PUT', f'/{item}/documents/{d}', {'content': P + '2', 'versionWas': 1}, Bt)
    ok('DELETE', f'/nodes/{t}/documents/{docs(f"nodes/{t}", P, P)}', None, Bt)
    kept = docs(f'nodes/{p}', 'Spec', 'one'); ok('PUT', f'/nodes/{p}/documents/{kept}', {'content': 'two', 'versionWas': 1}, Bt)
    files = [stored(upload(Bt, x, P + '.txt')[1]['id']) for x in (t, s)]; files.append(os.path.join(UP, 'avatars', os.path.basename(set_avatar(Bt, PHOTO)[1]['avatarUrl'])))
    sql(f"DELETE FROM activities WHERE action = 'task.attachment_changed' AND nodeId = {s}")  # a file name others could see stays there
    check('the files are there before', all(map(os.path.exists, files)))
    sql(f'UPDATE users SET isDeletionRequested = 1, deletionScheduledAt = NOW() - INTERVAL 1 DAY WHERE id = {b}')
    for _ in range(40):
        if sql(f'SELECT COUNT(*) FROM users WHERE id = {b}') == '0': break
        time.sleep(.5)
    check('the account is deleted, with its files', all(map(gone, files)))
    cols = [c.split('\t') for c in sql("SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND DATA_TYPE IN ('char','varchar','text','mediumtext','longtext','json')").splitlines()]
    left = sql(' UNION ALL '.join(f"SELECT '{a}.{c}' FROM `{a}` WHERE `{c}` LIKE '%{name}%'" for a, c in cols)).split()
    check('neither the name nor any private text is left in any table', left, [])
    acts = ok('GET', f'/activity?projectId={p}', None, O)['items']; mine = [x for x in acts if x['nodeId'] == s]
    check('history of shared work stays, without a name', (len(mine) >= 2, {(x['actor']['id'], x['actor']['username']) for x in mine}), (True, {(b, None)}))
    doc = ok('GET', f'/nodes/{p}/documents/{kept}', None, O); past = ok('GET', f'/nodes/{p}/documents/{kept}/history', None, O)['items']
    check('a document in shared work stays, without its author', (doc['content'], doc['createdBy'], doc['updatedBy'], {(r['actor'] or {}).get('username') for r in past}), ('two', None, None, {None}))
    check('...others\' entries say "deleted user"', [x['changes']['assignee']['to'] for x in acts if x['action'] == 'task.assignee_changed'], [{'deletedUser': True}])
    check('...and so do entries about sharing', [x['changes']['target'].get('name') for x in acts if x['action'] == 'project.share_changed'], [None])
    check('...versions of the text stay too', {r['actor']['username'] for r in ok('GET', f'/node-revisions?nodeId={s}', None, O)['items']}, {None})

TESTS = [names, refusals, quota, avatar, lists, export, transfer, deletion]

def run(f):
    if sys.argv[1:] and f.__name__ not in sys.argv[1:]: return
    try: f()
    except Exception: check(f'{f.__name__} ran to its end\n{traceback.format_exc()}', False)

with ThreadPoolExecutor(3) as ex: list(ex.map(run, TESTS))
failed = results.count(False)
print(f'\n{len(results) - failed}/{len(results)} checks passed')
sys.exit(1 if failed or not results else 0)
