// A minimal OpenID Connect provider for the browser test only (never for real use): authorization code
// flow with PKCE (S256), client_secret_post / client_secret_basic, RS256 ID tokens. Node built-ins only.
//
// The test decides who signs in: the authorize page is a form with the `sub`, email and "email verified"
// to put in the ID token, plus Cancel (answers `error=access_denied`).
//
// Two addresses on purpose: the backend reaches the provider inside the Docker network (ISSUER, used for
// discovery, token and keys), the browser on a published port (BROWSER_BASE, the authorize page).
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';

const env = (name, fallback) => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};
const ISSUER = env('ISSUER', 'https://mock-idp:9443');
const BROWSER_BASE = env('BROWSER_BASE', 'https://localhost:9443');
const CLIENT_ID = env('CLIENT_ID');
const CLIENT_SECRET = env('CLIENT_SECRET');
const REDIRECT_URI = env('REDIRECT_URI');
const PORT = Number(env('PORT', '9443'));

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'e2e-' + randomBytes(4).toString('hex');
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };

/** code -> what the token request must match and what the ID token says. Single use, 60 s. */
const codes = new Map();

const b64url = (buf) => Buffer.from(buf).toString('base64url');
function idToken(claims) {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: KID }));
  const body = b64url(JSON.stringify(claims));
  return `${head}.${body}.${b64url(sign('sha256', Buffer.from(`${head}.${body}`), privateKey))}`;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function send(res, status, body, headers = {}) {
  const json = typeof body !== 'string';
  res.writeHead(status, {
    'content-type': json ? 'application/json' : 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(json ? JSON.stringify(body) : body);
}
const redirect = (res, url) => send(res, 302, '', { location: url });
async function form(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return new URLSearchParams(raw);
}

/** The authorize request parameters, checked; an error string when the request is not acceptable. */
function checkAuthorize(p) {
  if (p.get('client_id') !== CLIENT_ID) return 'unknown client_id';
  if (p.get('redirect_uri') !== REDIRECT_URI) return `redirect_uri must be ${REDIRECT_URI}`;
  if (p.get('response_type') !== 'code') return 'response_type must be code';
  if (p.get('code_challenge_method') !== 'S256' || !p.get('code_challenge')) return 'PKCE (S256) is required';
  if (!p.get('scope')?.split(' ').includes('openid')) return 'scope must include openid';
  if (!p.get('state') || !p.get('nonce')) return 'state and nonce are required';
  return null;
}
const PASS_ON = ['client_id', 'redirect_uri', 'response_type', 'scope', 'state', 'nonce', 'code_challenge', 'code_challenge_method'];

function loginPage(p) {
  const hidden = PASS_ON.map((k) => `<input type="hidden" name="${k}" value="${esc(p.get(k))}">`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mock IdP sign-in</title></head>
<body><h1>Mock IdP</h1><form method="post" action="${BROWSER_BASE}/authorize">${hidden}
<p><label>Subject (sub) <input id="sub" name="sub" required></label></p>
<p><label>Email <input id="email" name="email" type="email"></label></p>
<p><label><input id="email_verified" name="email_verified" type="checkbox" value="true" checked> Email verified</label></p>
<p><button type="submit" name="action" value="login">Sign in</button>
<button type="submit" name="action" value="cancel" formnovalidate>Cancel</button></p></form></body></html>`;
}

function clientAuth(req, body) {
  const basic = /^Basic (.+)$/i.exec(req.headers.authorization ?? '');
  if (basic) {
    const [id, secret] = Buffer.from(basic[1], 'base64').toString().split(':').map(decodeURIComponent);
    return id === CLIENT_ID && secret === CLIENT_SECRET;
  }
  return body.get('client_id') === CLIENT_ID && body.get('client_secret') === CLIENT_SECRET;
}

async function token(req, res) {
  const body = await form(req);
  if (!clientAuth(req, body)) return send(res, 401, { error: 'invalid_client' });
  if (body.get('grant_type') !== 'authorization_code') return send(res, 400, { error: 'unsupported_grant_type' });
  const grant = codes.get(body.get('code'));
  codes.delete(body.get('code'));
  if (!grant || grant.expires < Date.now()) return send(res, 400, { error: 'invalid_grant', error_description: 'unknown or used code' });
  if (body.get('redirect_uri') !== grant.redirectUri) return send(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
  const challenge = b64url(createHash('sha256').update(body.get('code_verifier') ?? '').digest());
  if (challenge !== grant.codeChallenge) return send(res, 400, { error: 'invalid_grant', error_description: 'PKCE check failed' });
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: ISSUER, sub: grant.sub, aud: CLIENT_ID, iat: now, exp: now + 300, nonce: grant.nonce };
  if (grant.email) Object.assign(claims, { email: grant.email, email_verified: grant.emailVerified });
  send(res, 200, {
    access_token: b64url(randomBytes(24)),
    token_type: 'Bearer',
    expires_in: 300,
    id_token: idToken(claims),
  });
}

const tls = { key: readFileSync(env('TLS_KEY', '/certs/idp.key')), cert: readFileSync(env('TLS_CERT', '/certs/idp.pem')) };
createServer(tls, async (req, res) => {
  const url = new URL(req.url, BROWSER_BASE);
  console.log(req.method, url.pathname);
  try {
    if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      return send(res, 200, {
        issuer: ISSUER,
        authorization_endpoint: `${BROWSER_BASE}/authorize`,
        token_endpoint: `${ISSUER}/token`,
        jwks_uri: `${ISSUER}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        scopes_supported: ['openid', 'email', 'profile'],
      });
    }
    if (req.method === 'GET' && url.pathname === '/jwks') return send(res, 200, { keys: [jwk] });
    if (req.method === 'GET' && url.pathname === '/authorize') {
      const problem = checkAuthorize(url.searchParams);
      return problem ? send(res, 400, `<p>Bad request: ${esc(problem)}</p>`) : send(res, 200, loginPage(url.searchParams));
    }
    if (req.method === 'POST' && url.pathname === '/authorize') {
      const p = await form(req);
      const problem = checkAuthorize(p);
      if (problem) return send(res, 400, `<p>Bad request: ${esc(problem)}</p>`);
      const back = new URL(p.get('redirect_uri'));
      back.searchParams.set('state', p.get('state'));
      if (p.get('action') === 'cancel') {
        back.searchParams.set('error', 'access_denied');
        return redirect(res, back.href);
      }
      const code = b64url(randomBytes(24));
      codes.set(code, {
        sub: p.get('sub'),
        email: p.get('email') || null,
        emailVerified: p.get('email_verified') === 'true',
        nonce: p.get('nonce'),
        codeChallenge: p.get('code_challenge'),
        redirectUri: p.get('redirect_uri'),
        expires: Date.now() + 60_000,
      });
      back.searchParams.set('code', code);
      return redirect(res, back.href);
    }
    if (req.method === 'POST' && url.pathname === '/token') return await token(req, res);
    send(res, 404, { error: 'not_found' });
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server_error' });
  }
}).listen(PORT, () => console.log(`mock IdP on :${PORT}, issuer ${ISSUER}, browser ${BROWSER_BASE}`));
