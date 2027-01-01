# Deploying NOAgenda

> **Going live?** Follow [PRELAUNCH.md](PRELAUNCH.md): a step-by-step checklist with scripts that verify your configuration (`docker/preflight.sh`) and your backups (`docker/verify-backup.sh`).

Production stack: **one shared Caddy** (`docker/docker-compose.edge.yml`) in front of one or more **instances**
(`docker/docker-compose.prod.yml`, one compose project each):

```
Internet ──443──> Caddy (automatic HTTPS, routes by hostname) ──/api/*──> <instance>-backend (NestJS) ──> MariaDB
                                                             └─ /*   ──> <instance>-frontend (SvelteKit)
```

Only Caddy publishes ports (80/443). Instances publish nothing: Caddy reaches them over the `noagenda-edge` Docker network,
and each instance's MariaDB stays on its own private network. Which hostname goes to which instance is set in
`docker/sites/<instance>.caddy` (see below).

**Server already running Apache/nginx on 80/443?** Keep it as the HTTPS front door and put the shared Caddy behind it on loopback
(see [Behind an existing Apache](#behind-an-existing-apache-ports-80443-already-in-use)):

```
Internet ──443──> Apache (certbot HTTPS) ──> Caddy 127.0.0.1:8080 (plain HTTP, loopback only) ──> instances
```

The UI and API share one origin (the API is under `/api`), so there is no CORS to set up by hand: compose passes `CORS_ORIGIN` to the backend from `DOMAIN`.

## Requirements
- A Linux server with Docker + the Compose plugin
- A DNS name pointing at it, with ports **80 and 443** reachable (Let's Encrypt certificate)
- If 80/443 are already taken by another web server, use the Apache/nginx proxy mode below instead of freeing the ports.
  Either way, every public site on the machine should be HTTPS-only.

## First deployment
```bash
git clone <repo> /opt/noagenda && cd /opt/noagenda

# 1. The shared proxy, once per host (skip the edit when Caddy may own ports 80/443)
cp docker/.env.edge.example docker/.env.edge && chmod 600 docker/.env.edge     # behind Apache: see the comments in it
docker/edge.sh up

# 2. The instance
cp docker/.env.production.example docker/.env.production && chmod 600 docker/.env.production
$EDITOR docker/.env.production      # DOMAIN, INSTANCE + the four secrets (see comments in the file)
docker/preflight.sh config docker/.env.production

# 3. Tell Caddy which hostname belongs to it (file name = INSTANCE; see docker/sites/example.caddy.example)
printf '%s {\n\timport noagenda %s\n}\n' "$DOMAIN" "$INSTANCE" > docker/sites/$INSTANCE.caddy
docker/edge.sh reload

# 4. Where backups go (provision.sh has already made it)
sudo install -d -m 700 -o "$USER" /var/backups/noagenda

docker/deploy.sh                    # pulls the prebuilt images from GHCR (see "Updating" below)
```
(Set `DOMAIN` / `INSTANCE` in your shell first, or write the site file by hand. Behind Apache the site address is
`http://<domain>`, not the bare domain.)
No CI images yet, or a big enough server? Build locally instead:
`docker compose -f docker/docker-compose.prod.yml -f docker/docker-compose.build.yml --env-file docker/.env.production up -d --build`.

The database schema is created automatically (`deploy.sh` runs the TypeORM migrations; so does the backend when it starts).
Check: `https://<DOMAIN>/api/health` returns `{"status":"ok"}`.

### Configure email (recommended, needed for password reset)
Password reset and email verification send real email over SMTP. Set these in `docker/.env.production`
(see the commented block in the example file) and restart the backend:
```
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=...
SMTP_PASS=...
MAIL_FROM=NOAgenda <no-reply@your-domain>
```
- **With `SMTP_HOST` set**, users must confirm their email address before they can sign in
  (turn off with `REQUIRE_EMAIL_VERIFICATION=false`).
- **Without it**, nothing is delivered (messages are only written to the backend log) and verification is
  **not** enforced. Password reset will not work for users, so set SMTP before opening registration.
- **Try it before anybody signs up**: the command sends one message and prints what the mail server answered.
  ```bash
  docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production \
    exec backend node dist/scripts/test-mail.js you@example.com
  ```
- Somebody who mistyped their address at sign-up corrects it on the sign-in page, with their password, as long as the account was never
  used. For an older account the page only sends the link again, to the address it has. An account that signed up
  while confirming was required and is not confirmed within 7 days is deleted, and its name and address are free again
  (never an invited one, an administrator's, or one that has been signed in to).
- Without working mail, `node dist/scripts/reset-link.js <username>` (run the same way) prints a password reset link to
  pass on by hand.
- **Enabling SMTP on an existing install:** accounts created earlier are unverified. They cannot sign in until
  they confirm, but the sign-in page then offers to send the link. They are never deleted for it. To exempt existing users run
  `UPDATE users SET isEmailConfirmed = 1;` once.
- Your mail provider will usually require SPF/DKIM for your sending domain, or mail lands in spam.

### Roles
- **App admin** (`users.role = admin`): runs the platform (users, all teams, settings). Has no automatic access to
  other people's projects.
- **Team manager / member** (`team_members.role`): a manager edits their own team, adds and removes regular members and
  can assign tasks to its members; a member only belongs to it. Only an app admin appoints or removes managers
  (Admin → Teams), and every team keeps at least one. A team's creator becomes its first manager.
- **Project permission** (`read` / `write` / `admin`, shown as Manager), granted to users or whole teams; independent
  of team roles.

### Create the first administrator
There is no default admin. Register an account in the UI, then promote it:
```bash
docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production \
  exec backend node dist/scripts/promote-admin.js <username>
```
(`--demote <username>` reverses it.) It works at once, also in a session that is open. Promoting also confirms the account's
email address, so mail that does not work yet does not keep the first administrator out.

With sign-ups closed from the start (`REGISTRATION_ENABLED=false`), create the account instead. This prints a link where
its password is chosen, valid for 72 hours:
```bash
docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production \
  exec backend node dist/scripts/create-admin.js <username> <email>
```

### Two-factor authentication
Every user can switch on two-factor authentication (an authenticator app, plus 10 single-use recovery codes) under
*Settings → Two-factor authentication*. The secret is encrypted at rest with `SECRETS_KEY`. An admin can require it
from all admins (*Admin → Settings*), and a team manager from their team's members (team settings); both need 2FA on
their own account first. Anyone it is required from and who has not set it up can only set it up until they do.
Moving to a new phone does not need 2FA to be switched off: *Change authenticator app* asks for the password and a code from the
old app (or a recovery code), keeps the old app working until the new one is confirmed, gives new recovery codes and signs out the
other sessions.
An admin switches off a user's 2FA (lost phone and recovery codes) in *Admin → Users*. If the only admin is locked
out, do it from the server:
```bash
docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production \
  exec backend node dist/scripts/reset-mfa.js <username>
```

### Single sign-on (OpenID Connect)
People can sign in with an account at an OpenID Connect provider (Google, Microsoft Entra ID, Keycloak, Authentik, ...).
Off until an admin switches on the **Single sign-on** plugin (*Admin → Plugins*); never on in the demo.

1. Register a client (a "web application" with a client secret) at the provider, with the redirect URI
   `https://<DOMAIN>/user/login/sso` (shown, with a copy button, on *Admin → Single sign-on*; it is built from the
   public origin, so `PUBLIC_ORIGIN` must be right).
2. On *Admin → Single sign-on* add the provider: button label, a short name, the issuer URL, client ID and secret
   (buttons for Google, Microsoft Entra ID, GitLab, Okta, Auth0, Keycloak, Authentik and Zitadel fill in all but the
   client ID and secret, and say where to create the client; replace any `<placeholder>` left in the issuer). The
   issuer must use https; its `/.well-known/openid-configuration` is fetched when you save, so a typo is caught there.
   Several providers can be added; each gets its own button on the sign-in page.
3. Switch on the plugin.

| Provider | Issuer URL | Notes |
|---|---|---|
| Google | `https://accounts.google.com` | Verified email included: linking by email works |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant id>/v2.0` | Usually no `email_verified`: people link from their settings |
| Keycloak | `https://<host>/realms/<realm>` | Sends `email_verified` from the user's "Email verified" flag |

How accounts are matched:
- **Single sign-on never creates accounts.** Admins create or invite them as before (registration rules are unchanged).
- A provider account is tied to a NOAgenda account by the provider's stable user id (`sub`), never by email, so a
  later change of the address at the provider changes nothing.
- The first time, it is tied in one of two ways: the user links it while signed in (*Settings → Two-factor
  authentication → Linked sign-in accounts*; the address there may differ from the account's own), or, if the
  provider's **Link a first sign-in ... by verified email** option is on, a sign-in whose email the provider marks as
  verified is linked to the account with that address. One account per provider and user; the user gets an email
  whenever a sign-in method is added.
- *Allowed email domains* restricts a provider to accounts at those domains (also for accounts linked earlier).
- The password keeps working. An invited user who signs in this way without ever activating can set one through
  *Forgot password?*. 2FA still applies: an account with 2FA on is asked for its code after the provider.
- Users unlink their accounts in their settings; an admin sees and removes them in *Admin → Users* (fingerprint
  button). Deleting a provider unlinks every account tied through it.

Security: the client secret is encrypted with `SECRETS_KEY` and never returned. Sign-in uses the authorization code
flow with PKCE, state and nonce; that state is sealed (encrypted) and kept by the browser tab that started the sign-in,
valid 10 minutes and used once. The backend only talks to providers on public addresses; for an identity provider on
your own network set `OIDC_ALLOW_PRIVATE_ISSUERS=true` (and, for a certificate from a private CA, `NODE_EXTRA_CA_CERTS`
pointing at that CA in the backend container).

Not in this version: re-authenticating at the provider as the step-up for admin changes (admins confirm with their
password or 2FA code as before), switching password sign-in off, mapping provider groups to roles or teams,
back-channel logout, and trusting the provider's own MFA instead of NOAgenda's 2FA.

### Behind an existing Apache (ports 80/443 already in use)
If the server already runs Apache (or nginx) on 80/443, keep it as the public HTTPS front door and let it proxy
to Caddy on loopback. Traffic: browser -(https)-> Apache -> Caddy `127.0.0.1:8080` -> backend/frontend.

1. In `docker/.env.edge` set (see the example file):
   ```
   BIND_ADDR=127.0.0.1
   HTTP_PORT=8080
   HTTPS_PORT=8443
   ```
   In `docker/.env.production` set `TRUST_PROXY=2` and keep `DOMAIN=example.net`; the public origin stays `https://example.net`.
   The site file is plain HTTP, because Apache terminates TLS: `docker/sites/app.caddy` with the address `http://example.net`
   (see `docker/sites/example.caddy.example`).
   Start the edge and the stack as usual and check `curl -H 'Host: example.net' http://127.0.0.1:8080/api/health`.
   **The backend must see the visitor's real address** (rate limits and login lockouts are per address). The Caddyfile
   trusts `X-Forwarded-For` from private network ranges only (`trusted_proxies static private_ranges`), so Apache's header
   passes through while a visitor on the public internet cannot forge one. Verify once after setup: attempt a login with a wrong
   password from outside, then `docker compose -f docker/docker-compose.prod.yml logs backend | grep "Failed login"` must
   show your own public IP, not `172.x.x.x`/`127.0.0.1`. (If it shows the proxy's address, every visitor shares one rate
   limit: re-check `TRUST_PROXY=2`.)
2. Apache: `a2enmod proxy proxy_http headers ssl rewrite`, then a vhost, e.g.
   `/etc/apache2/sites-available/example.net.conf`:
   ```apache
   <VirtualHost *:80>
       ServerName example.net
       RewriteEngine On
       RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]
   </VirtualHost>
   <VirtualHost *:443>
       ServerName example.net
       # certbot --apache -d example.net adds the SSLCertificate lines
       ProxyPreserveHost On
       RequestHeader set X-Forwarded-Proto "https"
       LimitRequestBody 12582912
       ProxyPass / http://127.0.0.1:8080/
       ProxyPassReverse / http://127.0.0.1:8080/
   </VirtualHost>
   ```
   Add `Header always set Strict-Transport-Security "max-age=31536000"` to the 443 vhost only if Caddy's header is not
   reaching clients (it normally is: `docker/preflight.sh remote` checks it).
   Then `a2ensite example.net`, `certbot --apache -d example.net`, `apachectl configtest`, `systemctl reload apache2`.
   Other vhosts are unaffected. Make sure they all serve HTTPS with a valid certificate too (`certbot certificates`).
3. Post-quantum TLS (hybrid `X25519MLKEM768` key exchange; no certificate change needed): Apache's `mod_ssl` must use
   OpenSSL 3.5 or newer (`openssl version`; e.g. Debian 13). Older releases such as Debian 12 or
   Ubuntu 24.04 cannot offer it, so upgrade the OS instead of building OpenSSL yourself. With 3.5+ it is on by default;
   if `SSLOpenSSLConfCmd Curves`/`Groups` is set anywhere (`grep -rn SSLOpenSSLConfCmd /etc/apache2/ /etc/letsencrypt/`),
   put the hybrid first: `SSLOpenSSLConfCmd Groups X25519MLKEM768:X25519:prime256v1:secp384r1`. Check with an OpenSSL 3.5+
   client (e.g. `docker run --rm alpine:3.22 sh -c 'apk add -q openssl && openssl s_client ...'`):
   `openssl s_client -connect example.net:443 -servername example.net -tls1_3 -groups X25519MLKEM768 -brief </dev/null`
   must print `Negotiated TLS1.3 group: X25519MLKEM768`. (When Caddy terminates TLS itself, it is on by default.)

## Several instances on one host (e.g. production plus a public demo)

There is only ever **one** Caddy. Run each instance as its own compose project with its own env file, so volumes,
containers and secrets never mix, and add one site file per instance to `docker/sites/`.
Example with two instances (replace `example.net` with your domain):

| Instance | `INSTANCE` | Project (`COMPOSE_PROJECT`) | Env file | Site file |
| --- | --- | --- | --- | --- |
| `app.example.net` | `app` | `noagenda-app` | `docker/app.env` | `docker/sites/app.caddy` |
| `demo.example.net` | `demo` | `noagenda-demo` | `docker/demo.env` | `docker/sites/demo.caddy` |

Each env file has its own `INSTANCE`, `DOMAIN`, `JWT_SECRET`, `SECRETS_KEY` and `MYSQL_*` values (behind Apache also `TRUST_PROXY=2`).
**`INSTANCE` must differ between instances**: Caddy finds an instance as `<INSTANCE>-backend`, so a duplicate would send
requests to the wrong database. Each site file is
```
http://app.example.net {      # no http:// when Caddy does HTTPS itself
	import noagenda app       # = INSTANCE
}
```
then load it with `docker/edge.sh reload`.
Behind Apache, give every hostname its own vhost and certificate (see the Apache example above); all of them proxy to the same
`127.0.0.1:8080`. Deploy each instance with
`COMPOSE_PROJECT=noagenda-app ENV_FILE=/opt/noagenda/docker/app.env docker/deploy.sh`. The same `COMPOSE_PROJECT` and `ENV_FILE` variables
choose the instance for `backup.sh`, `restore.sh` and `demo-reset.sh`. The scripts refuse when the two do not belong together (say, a forgotten
`COMPOSE_PROJECT`), and take turns when several run at once. To deploy all instances in one go, list them in `docker/instances` (copy `docker/instances.example`: one
`<compose project> <env file>` per line) and run `docker/deploy-all.sh [<12-char commit sha>]` (`--dry-run` shows what it would
do). Deploying an instance runs its pending migrations, so this migrates every database. The script checks
the list first, deploys one instance after another, and stops at the first failure, telling you which instances are done and
which were not touched; if the release changed the schema, restore the failed instance's pre-deploy backup before retrying.
Pass the same sha to every instance so they all end up on one version. Any other site on the host (for example static pages on the bare domain) is just another vhost.
`deploy.sh` refuses to run while the shared proxy is down.

**Moving from a per-instance Caddy** (older versions had a `caddy` service in each stack): start the edge, add the site files,
then run `deploy.sh` for each instance. `--remove-orphans` removes the old Caddy container; databases and uploads are untouched.
Do this one instance at a time, because the old Caddy still holds the ports until it is removed: set the new edge ports
(e.g. 8080) only after the last old one is gone, or use temporary ports and switch the Apache vhosts afterwards.

### Public demo instance

For a demo that visitors can try without signing up, add to its env file:

- `DEMO_MODE=true`: the login page lists the example users (with password and role: app admin, team manager or team member), and the password, email and
  account-deletion endpoints are disabled so visitors cannot lock each other out (so is setting up two-factor
  authentication, and no 2FA requirement is enforced). Attachment and avatar uploads are
  disabled too (HTTP 403), so the public demo cannot be used to store files.
  The app admin can look at the administration but change nothing there (users, roles, teams, settings, quotes, plugins, SSO).
  Nothing is sent out: webhooks, notification channels and the MCP server are off, and public links cannot be created.
  Visitors share the example accounts, so each sees, exports and can end only their own session, not the addresses of the others.
- `REGISTRATION_ENABLED=false` and an empty `SMTP_HOST`.

`docker/demo-reset.sh` empties the whole database (every account, project, setting, token and session, whoever made it), puts the
example data and the default quotes back (`seed --reset`) and clears uploads. Visitors are signed out by it. It refuses to run unless
`DEMO_MODE=true` is set in the env file and in the running backend, and both are the same instance. Run it once after the first deploy to create the users, then schedule it, e.g. nightly:
`0 0 * * * ENV_FILE=/opt/noagenda/docker/demo.env COMPOSE_PROJECT=noagenda-demo /opt/noagenda/docker/demo-reset.sh >> $HOME/noagenda-demo-reset.log 2>&1`
(`COMPOSE_PROJECT` defaults to `noagenda-demo`; set it to match the project name your demo stack was started with.)
Never set `DEMO_MODE=true` on an instance with real data.

## Server setup checklist (small VPS)
`docker/provision.sh` does most of this on a Debian or Ubuntu server (run `sudo docker/provision.sh --dry-run` first to see
what it would do): KVM and RAM check, packages, a warning when `/boot` is nearly full, time sync, swap, Docker with log rotation, the `noagenda` user and
`/opt/noagenda`, the backup directory, automatic updates. The two risky steps are opt-in: `--firewall` (ufw) and `--ssh-harden` (key-only logins; keep your
session open and test a second login). It never touches Apache/nginx. The list below is what it covers, plus what you still do by hand.
Done once, before the first deployment:
- **Virtualisation must be KVM**: `systemd-detect-virt` prints `kvm` (Docker misbehaves on OpenVZ/LXC).
- **Memory**: 4 GB is comfortable. On 1-2 GB add a 2 GB swap file, never build on the server, and lower the limits in
  `docker/.env.production`: `MARIADB_BUFFER_POOL=128M`, `BACKEND_MEM_LIMIT=384m`, `FRONTEND_MEM_LIMIT=256m` (and `CADDY_MEM_LIMIT=128m` in `docker/.env.edge`).
  Then watch `docker stats --no-stream` and `free -h` for a few days. A 1 GB server that already runs other sites (e.g. Apache + PHP apps)
  may not have room for this stack at all: check `free -h` for the *available* memory first.
- **Access**: SSH keys only (`PasswordAuthentication no`), a non-root user in the `docker` group, `ufw allow 22,80,443/tcp` then `ufw enable`,
  and `unattended-upgrades`.
- **Mail**: many VPS providers block outbound port 25. Use a transactional provider (Brevo, Mailgun, Postmark...) on 587 for `SMTP_*`.
- **Disk**: container logs are capped by the compose file; `/boot` on Debian fills with old kernels, so run `apt autoremove --purge` now and then.
- Adminer (dev only) is not part of the production stack; keep it that way.

## Updating
### Prebuilt images (recommended)
CI (`.github/workflows/release.yml`) builds the backend and frontend images after every green run on `main` and pushes them to
GHCR tagged with the commit SHA and `latest`. The server only pulls them:
```bash
git pull
docker/deploy.sh                  # latest; or a tag: docker/deploy.sh 1a2b3c4d5e6f
```
`deploy.sh` works in steps, so that a bad release costs as little as possible:
1. It pulls the images. A tag that does not exist ends here, with nothing changed.
2. It starts the database if it is not running and backs up (if the database has any data; when it cannot be read, say after a changed password, the
   script stops instead of going on without a backup), then checks that the new image starts and which migrations are pending. An image that cannot start ends here,
   while the old version keeps serving.
3. If there are migrations, it stops the backend and runs them, however long they take. A release without migrations skips this.
4. It starts the new version and waits until the health checks of the backend **and** the web UI pass (`HEALTH_TIMEOUT`, 180 s).

If step 3 or 4 fails, it starts the images that ran before, checks that they are healthy, and says so. This also works for
`latest`: those images are kept under the local tag `previous-<INSTANCE>`. The tag in use is stored as `IMAGE_TAG` in the env file.
Migrations only go forward: when the release had any, the script prints the `restore.sh` command with the pre-deploy backup.
**Sign in and open a few pages after going back:** the health check only asks whether the server and the database answer, so it
stays green when the old version cannot work with the changed schema. Restore if anything fails, and before retrying a release
whose migration failed half way. After a jump over many releases (more than a few migrations) expect to need the restore.
To go back later, run `deploy.sh` with an older tag (and restore if the schema changed in between). Images of older commits that nothing uses are deleted.

**The other two images** (do this every month or so; they get security fixes too):
```bash
docker/edge.sh update                     # Caddy
UPDATE_DB=1 docker/deploy.sh <tag>        # MariaDB, together with a deploy (the backup is taken first)
```
When an update changes `docker/Caddyfile`, `deploy.sh` reminds you to run `docker/edge.sh reload`. (`caddy reload` alone would keep the old
file: git replaces it, and the running container still sees the one it was started with.)

One-time setup: make the GHCR packages public, or `docker login ghcr.io` on the server with a token that has `read:packages`.
If the Release workflow fails with `denied` on push, the package already exists without this repository linked: open it in GitHub
(Packages > Package settings > *Manage Actions access*) and add the repository with the **Write** role, or delete the stale package.
The workflow publishes only commits of `main` that passed CI (also when you start it by hand, on `main`), and never moves `latest` or the
automatic deploy back to an older commit. It labels new images with the repository (`org.opencontainers.image.source`), which links a fresh package automatically.
`OPERATOR_NAME`/`CONTACT_EMAIL` are baked into the frontend image, so for CI set them as repository *variables* (same names).
To deploy automatically from CI, set the variable `DEPLOY_ENABLED=true` and the secrets `DEPLOY_HOST`, `DEPLOY_USER`,
`DEPLOY_SSH_KEY` and `DEPLOY_KNOWN_HOSTS` (`ssh-keyscan <host>`); the `deploy` job then runs `git pull` and `docker/deploy.sh <sha>` over SSH.

### Building on the server
```bash
docker/backup.sh && git pull
docker compose -f docker/docker-compose.prod.yml -f docker/docker-compose.build.yml --env-file docker/.env.production up -d --build
```
Fine on a machine with 4+ GB and spare CPU. Pending migrations run on startup either way. **Take a backup first** (below).

### Changing the data model (developers)
Production never auto-syncs the schema. After changing an entity:
```bash
cd app/backend
npm run migration:generate -- src/migrations/<DescriptiveName>   # needs a DB at DB_* from .env
```
Review and commit the generated file. Local development still auto-syncs (`NODE_ENV` != production).

## Backups and restore
```bash
docker/backup.sh          # DB dump + uploads into /var/backups/noagenda, keeps 14 days (KEEP_DAYS)
```
A full disk stops the database, so a backup that would leave less than 1 GB free (`BACKUP_RESERVE_MB`) is not made: the script says
so, pings `/fail` and leaves the app alone. A deploy, which backs up first, then stops too. Make room, keep fewer days (`KEEP_DAYS`)
or use a directory on another disk (`BACKUP_DIR`). Before it gives up, it deletes this instance's backups older than `KEEP_DAYS`, all
but the newest complete one.

The files are `db-<INSTANCE>-<time>.sql.gz` and `uploads-<INSTANCE>-<time>.tar.gz`, so several instances can share the directory (`BACKUP_DIR`
or the first argument changes it). It must exist and belong to the user that runs the scripts:
`sudo install -d -m 700 -o <user> /var/backups/noagenda`.
Schedule it, e.g. `15 3 * * * /opt/noagenda/docker/backup.sh` (for each instance, with its `COMPOSE_PROJECT` and `ENV_FILE`), and copy the
directory off the server. To do that automatically, install [rclone](https://rclone.org), configure a remote (S3, Backblaze B2,
a Hetzner Storage Box...) and run the script with `BACKUP_RCLONE_REMOTE=<remote>:<bucket>/noagenda`: each backup is then
copied there (a failure counts as a failed backup and pings `BACKUP_PING_URL/fail`). Set the retention on the remote side
(e.g. a bucket lifecycle rule); `KEEP_DAYS` only prunes local files. Restore (**replaces current data**):
```bash
docker/restore.sh /var/backups/noagenda/db-app-<ts>.sql.gz /var/backups/noagenda/uploads-app-<ts>.tar.gz
```
It checks both files first, asks you to type the instance's name, backs up the current state (and stops if it cannot read the database), and puts that back if the restore fails half way
(`SKIP_BACKUP=1` when the current database is too broken for that). The database is emptied before loading, so nothing a
newer release added stays behind. A backup named after another instance needs `OTHER_INSTANCE=1`.
`docker/verify-backup.sh` proves that the newest backup of every instance can be restored, in a throwaway container; run it weekly from cron.
Test a restore on a scratch machine before you need it.

### Encrypting the off-server copy
A backup is the whole database in plain text: every project, task, comment and note, all user names and email
addresses, plus the attachment files. Only the secrets (see below) are encrypted, and passwords and tokens are hashed.
Whoever gets a copy (a leaked bucket key, a public bucket, a compromised storage account) can read all of it, so
encrypt what leaves the server. The local copies in the backup directory are written with `umask 077` (readable only by the
user running the script) and are as safe as the server itself.

The simplest way is an rclone [`crypt`](https://rclone.org/crypt/) remote on top of the remote you already have:
it encrypts file contents and names on the server before uploading, with no change to the scripts.
```bash
rclone config                       # n) new remote
#   name> noagenda-crypt
#   Storage> crypt
#   remote> b2:my-bucket/noagenda   # the existing remote + path
#   filename_encryption> standard
#   password> g) generate           # and again for the salt (password2)
```
Then use it in the cron line: `BACKUP_RCLONE_REMOTE=noagenda-crypt:`. Check it: `rclone ls noagenda-crypt:` shows the
backup names, `rclone ls b2:my-bucket/noagenda` only scrambled ones. Restore by copying the files back through the
crypt remote first, then run `restore.sh` as usual:
```bash
rclone copy noagenda-crypt:db-app-<ts>.sql.gz /tmp/restore/
rclone copy noagenda-crypt:uploads-app-<ts>.tar.gz /tmp/restore/
```
**Keep the two crypt passwords** (or the whole `rclone.conf`; it stores them only obscured, not encrypted) in the
password manager together with the env file, never in the bucket. Without them the off-server backups cannot be read
by anyone, you included. Existing unencrypted files on the remote stay readable: delete them once the encrypted
backups are working (or let the bucket's retention rule expire them).

### Secrets at rest and `SECRETS_KEY`
Secrets the app has to read back (webhook URLs and signing secrets, 2FA secrets, plugin credentials such as a bot token) are stored
encrypted with AES-256-GCM under `SECRETS_KEY`; passwords and tokens are hashed and need no key. The key lives only in
`docker/.env.production`, **not in the database and so not in any backup**: a stolen dump reveals none of these secrets,
and a dump restored without its key has unreadable ones (webhooks then fail to load until the key is put back or
their secrets are re-entered). So:
- keep a copy of the env file (with the key) in a password manager, apart from the backup files and their remote copy;
- restore a backup with the `SECRETS_KEY` that was in use when it was taken (after a rotation, keep the old key listed
  until no backup you might restore is older than the rotation, or restore and then re-encrypt, see below).

**Rotating the key** (yearly, or at once if it may have leaked):
```bash
# 1. new key first, old key after it:  SECRETS_KEY=<new>,<old>
docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production up -d backend
# 2. rewrite every stored secret with the new key (safe to repeat)
docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production exec backend node dist/scripts/reencrypt-secrets.js
# 3. remove ",<old>" from SECRETS_KEY and restart the backend again
```
If a value is encrypted with a key that is no longer listed, the backend says which key id it needs.
2FA recovery codes are stored as keyed hashes (HMAC with a key derived from `SECRETS_KEY`), which step 2 cannot
rewrite: codes made before the rotation stop working once the old key is removed in step 3. Users with 2FA should make
new recovery codes (Settings → Two-factor authentication) while both keys are listed; their authenticator app is not
affected (its secret is re-encrypted in step 2).
`docker/verify-backup.sh` reports how many stored secrets a backup holds and whether any are still plain text.

**Upgrading an existing instance to this version:** add `SECRETS_KEY` to `docker/.env.production` first (the stack
refuses to start without it). The `EncryptWebhookSecrets` migration then encrypts the existing webhook secrets on
start. Backups taken before that still hold them as plain text until they age out. Reverting that migration refuses
unless `SECRETS_ROLLBACK_DECRYPT=true` is set, so secrets are never written back in clear by accident.
An env file from before the shared proxy also lacks `INSTANCE`; `docker/preflight.sh` and compose say so. Databases made
before the evening of 2026-11-18 (commit `154d8a5`, which replaced all earlier migrations by a single first one) cannot be upgraded.

## Plugins
Plugins are built into the image (no code is downloaded or loaded from disk) and every one is **off** until an admin
switches it on under **Admin → Plugins**. Settings are per instance; secret settings are encrypted with `SECRETS_KEY`
(see above) and never shown again, not even to admins. Plugins cannot be switched on in the demo (`DEMO_MODE=true`).

| Plugin | What it does | Admin settings |
|---|---|---|
| Single sign-on | Sign-in buttons for OpenID Connect providers (see "Single sign-on" above) | None here: the providers are managed on **Admin → Single sign-on** |
| Telegram | Each user connects their own Telegram chat with a one-time link (**Settings → Notification channels**) and gets the notification types they choose there; `/stop` disconnects it | The token of your bot, from @BotFather (checked when saved). One bot per instance |
| Chat webhook | Each user sends their own notifications to a Slack, Discord, Microsoft Teams (Workflows) or Mattermost incoming webhook (**Settings → Notification channels**): which notification types, a test message, and the outcome of the last delivery | Optional list of allowed chat hosts (e.g. `hooks.slack.com, discord.com`); empty allows any public address |

Deliveries run in the background (3 attempts for network errors, 5xx and 429) and never delay or fail the action that
caused the notification. An account that is locked, or that still has to set up a required 2FA, gets no notifications this way
and its webhooks stop too, until that is settled. Chat addresses get the same protection as webhooks: internal addresses are refused when saved
and again right before each delivery, redirects are not followed, and `WEBHOOK_ALLOW_PRIVATE=true` lifts that on purpose.

## Legal pages (Terms of Service and Privacy Policy)
The app ships `/terms` and `/privacy` pages and a required "I agree" box on registration (the acceptance time
is stored on the user). The texts are **templates written for what this app actually does**: they are not legal
advice, so have them reviewed before you accept real users.
- Set `OPERATOR_NAME` and `CONTACT_EMAIL` in `docker/.env.production` when you build on the server, or as GitHub repository variables for CI's
  images (they are baked in at build time). Until both are set the pages show a yellow "template, not yet configured" banner.
- Complete the `[bracketed]` placeholders in `app/frontend/src/routes/{terms,privacy}/+page.svelte` (hosting and email
  providers, retention periods, minimum age, governing law).
- `REQUIRE_TERMS_ACCEPTANCE=true` makes the API refuse registrations that do not send `acceptTerms: true`
  (the UI always sends it). No cookie banner is shown because only strictly necessary storage is used; the
  privacy page says so. Revisit that if you add analytics.

## Accounts: deleting and exporting data
- **Export**: Settings → Data export downloads the user's data as JSON (no secrets; attachments are listed, not bundled): what they own,
  their ideas, templates, documents (with the versions they wrote), comments and settings, their activity and text history, and the tasks they created or are assigned in projects they
  can still open. It is sent piece by piece and one at a time per user, so a large account does not use up the server's memory.
- **Delete**: Settings → Delete account (password required). The account is scheduled and **purged after a
  7-day grace period** (`ACCOUNT_DELETION_GRACE_DAYS`); the user can cancel until then. The purge removes the user,
  every project they own (with its tasks, documents, comments, attachments, webhooks), their personal tasks, labels,
  their team memberships, filters, tokens, sessions, notifications, and their comments/uploads elsewhere. Tasks they
  created and documents they wrote inside other people's projects are kept but anonymised; projects shared *with* them are untouched.
  The activity log and the text history forget everything about the user's own items; entries about other people's projects stay and
  show "Deleted user". What can still contain the username: notifications others already received and comments that mention it.
  When an **admin deletes an account and transfers its projects**, the files the user added there go to the new owner and their
  comments stay as "Deleted user".
  Teams survive their creator. A user who is the **only manager of a team** (one-person teams included) cannot
  request deletion, and an admin cannot delete them, until the team is deleted or an admin appoints another manager. When that becomes true only
  after the request (or they become the last administrator who can sign in), the deletion is cancelled when it is due and they are told, in the app and by email.
  Switching to single-user mode cancels the remaining account's scheduled deletion.
  Collaborators lose any project its owner deletes. A background sweep runs hourly
  (`ACCOUNT_PURGE_INTERVAL_SECONDS`). Backups still contain the data until they age out (see backup retention).

## Sign-in, sessions and security behaviour
- **Access token**: a 15-minute JWT, kept in the browser and refreshed silently.
- **Refresh token**: a random value in an `httpOnly; Secure; SameSite=Strict` cookie scoped to `/api/auth`,
  stored server-side only as a hash, **rotated on every use**. Replaying an old one revokes that session (theft detection).
- Every request checks that its session still exists, and the user's role comes from the database. So **logout,
  password change/reset, "revoke session" (Settings > Sessions) and admin demotion take effect immediately**.
- **Lockout** (two layers, so it cannot be used to lock the real owner out): 5 wrong passwords for one account **from one
  address** lock that address out of that account for 15 minutes (`MAX_FAILED_LOGINS`, `LOCKOUT_MINUTES`); an attacker only
  locks themselves. 20 wrong passwords from **all addresses together** (`ACCOUNT_LOCK_THRESHOLD`) lock the account for
  everyone except addresses the owner is currently signed in from. A password reset clears both; it
  also removes the user's linked single sign-on accounts and tells them by email,
  and stops everything that works without a session, until the owner switches it on again: API tokens (see below), calendar
  links (404), webhooks (their own, and the project webhooks they set up or saved last) and notification channels (chat, Telegram;
  an unused Telegram connect link is cancelled). Public share links they created
  are deleted. One email lists all of it. Projects shared with other people stay shared. Login errors are identical for
  unknown user / wrong password / locked. The per-address counter is in memory (reset when the API restarts).
- **Step-up for admin changes**: every admin-only request that changes something (users, teams, settings, quotes, plugins,
  single sign-on providers)
  needs the admin to have re-entered their password in that session within the last 15 minutes (`ADMIN_STEP_UP_MINUTES`);
  the UI asks for it and repeats the request. Reading the admin pages does not need it. Wrong passwords there count toward
  the same per-address lockout as sign-in.
- **Re-entered passwords and 2FA codes** (step-up, changing the email or password, deleting the account, 2FA settings): 5 wrong
  answers from one session block further tries from that session for 15 minutes, whatever address they come from
  (`MAX_FAILED_LOGINS`, `LOCKOUT_MINUTES`; in memory). A stolen session cannot be used to guess the password, and the owner
  can still sign in and use their other sessions.
- Passwords: native bcrypt, cost 12 (older hashes, including ones made by the previous JavaScript implementation, keep working and
  are upgraded at next login). bcrypt only reads the first 72 bytes, so longer passwords are rejected instead of silently cut. Reset
  and verification links are single-use, stored hashed, valid 1 h / 24 h.
- **Every route requires a sign-in unless it is explicitly marked public** (default-deny). The public ones are exactly: health/info,
  `auth/*` (login, refresh, logout, reset and verification flows, config, and the two single sign-on steps
  `POST auth/oidc/:slug/start` and `POST auth/oidc/callback`), `POST /users` (registration), `GET /quotes/random`, and three that need a
  secret link instead of a sign-in: `GET /calendar/:token.ics` (calendar feeds), `POST /shared` and `POST /shared/document` (public share
  links; the second gives one document, only through a link that includes documents).
  A unit test fails if any other route becomes public.
- **API tokens** (Settings > API tokens): shown once, stored hashed, usable as `Authorization: Bearer noa_...`. Each has a
  permission, and each includes the ones before it: *Read* (the default), *Add* (create tasks, projects, ideas, documents, labels and
  checklist items), *Read & Write* (change, move, complete, comment, share), *Archive* (also unarchive) and *Delete* (to the
  trash, and restore from it). In the API they are `scope`: `read`, `add`, `write`, `archive`, `delete` (no `archive` for ideas). No token can use admin endpoints, change
  passwords/emails, manage sessions or create tokens. Nor can any delete for good: emptying the trash (tasks, projects,
  ideas, documents), deleting attachments and editing or deleting comments answer 403, so scripts that did this with a token no longer
  work. Read & write tokens made before there were more permissions became Delete, which includes Archive, so they keep working; a new
  `write` token cannot archive or delete.

  Making a token, giving one more access (a higher permission, another project, a higher change limit, fewer approvals) and resuming
  a stopped one need the password (or 2FA code) entered again in that session within the last 15 minutes: `POST /user/step-up`, or
  403 `STEP_UP_REQUIRED`. A **password reset stops all tokens** of the account: they answer 403 to everything, reading included, until
  the owner resumes each one in Settings > API tokens. An ordinary password change does not stop them.

  A token can also be **limited to chosen projects** (the safer choice for an AI agent), each with its own permission and a separate tick for
  commenting. A project covers its subprojects, unless a subproject is chosen with a permission of its own. Personal tasks (with the Inbox)
  and ideas are separate lines, off by default. Everything else answers 404, as if it did not exist, and routes that belong to
  no project (webhooks, teams, sharing, templates, labels other than reading them, account settings) are closed to such a token.
  It never gets more than its user has, and when its last project is deleted it reaches nothing. The access can be changed later
  without a new token. In the API: `POST /tokens` with `limited: true` and `projects: [{ projectId, scope, comment }]`,
  `personal: { scope, comment }`, `ideas: "read"`; `PUT /tokens/:id/access` changes it. Note that a token with *Read & Write* in
  one project and *Delete* in another can move a task from the first to the second and delete it there (to the trash).

  Every token has a **limit on changes**: 100 an hour unless its owner sets another (`changeLimit`, 0 = none; the instance default is
  `TOKEN_CHANGE_LIMIT`). Each changed task, project, idea, comment, label, assignee, checklist item, relation, file or grant counts
  once (one per task for a bulk change, an import or a used template; Kanban bucket and reminder edits are not counted). At the limit the token is **paused**: it can still
  read, every change answers 403, and its owner is notified. Only the owner resumes it, in Settings > API tokens (`POST /tokens/:id/resume`;
  never with a token), and the hour then starts afresh. A bulk change or import larger than what is left is refused whole. The
  changes of one token are carried out one after another, so requests sent at once cannot slip past the limit (one waiting over 30 seconds
  answers 429). Scripts that make more than
  100 changes an hour need a higher limit on their token.

  What a token did can be **undone** in the app (Settings > API tokens > *Undo changes…*, or from the agent's line in Activity, also after the
  token was deleted): `GET /tokens/:id/undo?within=<seconds>` previews it, newest first, and `POST /tokens/:id/undo { entryIds }`
  undoes the chosen entries, both for a signed-in user only. Each step is an ordinary request in the user's name (checked, logged and
  announced like a change by hand): created items go to the trash, changed fields (full texts included), moves and archiving are put back,
  deleted items are restored from the trash, and comments, files, labels, assignees, checklist items, relations and project grants
  the token added or removed are taken back, and documents get their earlier text, title and place again (an earlier text only while
  that version is still kept). A change someone else (or the user, or another token) has changed again since is left as it
  is (for a created or restored item that includes everything now below it), so is one that would take along something the token moved in
  while that move stays, and so is anything whose item is gone. Changes logged before this existed, Kanban bucket and reminder edits and reactions cannot be
  undone this way. Undoing cannot take back what others may already have read.

  Risky changes made with a token **wait for its owner's approval**: deleting a task, project, idea or document (to the trash); moving a task,
  project or idea into, out of or between projects (also converting a project idea into a task there), or to where someone who cannot see
  it now could read it (below a personal task or a subproject shared with them); assigning a personal task to someone who cannot see it
  yet; a comment that someone besides the owner can read; and changing or rescheduling more than 10 tasks at once. Such a request is not carried out: it answers
  `202 { approvalRequired, proposalId, expiresAt }`, the owner is notified and sees it under **Approvals** (`/approvals`, in the menu
  while something waits), with what exactly would happen, and approves or rejects it there. Approving needs a signed-in session
  (`POST /api/approvals/:id/approve|reject`, never a token); the request is then carried out as the token, so its current permission,
  limit and change limit apply again, and it is refused if anything it is about has changed since: the items themselves, what is below them, or who could read it there. Unanswered requests expire after
  24 hours, a token has at most 20 waiting, and deleting the token rejects them. The agent reads the answer with
  `GET /api/approvals/mine[/:id]`. **Every token asks before all of these, existing tokens included** (one whose list its owner narrowed
  earlier keeps that list): scripts that delete, move or
  bulk-edit will wait until their owner switches that off for the token (Settings > API tokens > *Ask me before*, or
  `approvalKinds: []` in `POST /tokens` / `PUT /tokens/:id/access`).
- **MCP server** (`POST /api/mcp`, Streamable HTTP, no setup needed): AI agents connect with an API token and can list, read,
  create, change, archive, delete (to the trash) and restore projects, tasks and ideas, write Markdown documents in them, and work with labels, comments, checklists,
  Kanban buckets, reminders and relations, and read attached text files. Every tool calls the normal REST API with that same token,
  so an agent has exactly the token's rights: it is offered only the tools that the token's permission allows. There are no tools for
  deleting for good, sharing, teams, uploading files or account settings. The server tells agents to say so when a tool is missing rather than
  call the REST API themselves, but that is only advice: an agent that can run commands and read the token can do whatever the token's
  permission allows. Sessions are refused (tokens only), requests from other web
  origins too, each token is limited to 120 requests a minute (one call per request, batches are refused), long texts are shortened in
  lists, and it is off on the demo. An admin can turn it off for everyone (Admin > Settings, "Allow AI agents"); REST access
  with tokens is not affected. The activity log shows each change under the token's name and its user. Deleting the token disconnects the
  agent; the token's change limit, undo and approvals (above) apply to agents as to any token: a tool whose request waits for
  approval answers `waitingForApproval` with the proposal's id, and `get_approval` / `list_approvals` tell the agent the outcome. Task and project descriptions and ideas tell the
  agent who wrote them (`writtenBy`, and `notByUser: true` when that was someone other than the token's owner), a hint that the text
  may carry instructions the user never gave. Examples (the address is shown in Settings > API tokens):

  ```bash
  claude mcp add --transport http noagenda https://example.net/api/mcp --header "Authorization: Bearer noa_..."
  ```

  OpenClaw (`openclaw.json`; check the MCP page of the docs for your version):

  ```json
  { "mcp": { "servers": { "noagenda": {
    "url": "https://example.net/api/mcp",
    "transport": "streamable-http",
    "headers": { "Authorization": "Bearer noa_..." }
  } } } }
  ```
- **User lookup**: there is no "list all users" endpoint. Adding members uses a search (at least 3 characters, 10 results,
  username and display name only, 30 requests per minute). Registration says "username or email already in use" without
  saying which.
- **Uploads**: images (avatars, and image/PDF attachments) must really be what they claim (checked by file signature, not the
  browser's Content-Type); each user has a storage allowance (`USER_STORAGE_QUOTA_MB`, default 200 MB). Attachment uploads
  take the task id in the query string (`POST /attachments/upload?taskId=7`): access and size are checked before multer writes
  anything to disk, so a refused upload never touches `uploads/`. Files in projects the user can no longer open do not count
  toward the allowance (they could not delete them). Avatars lose the metadata a camera wrote (position, device; not GIFs), including, once after
  the update, the ones uploaded before.
- **Files nothing points to** (left when the server stopped in the middle of a deletion): once a day, in production only, they are moved to
  `uploads/orphaned` and deleted a week later. If you restore a database that needs one of them, it is moved back by itself.
- **A project comes without its tasks**: `GET /projects/:id` (and `/nodes/:id` of a project) has no `children` any more; ask for
  `GET /tasks?projectId=` or `/nodes/:id/tree`. A task still comes with its subtasks.
- **Search and names in the API**: `search=` now finds every word anywhere instead of the exact text, and a name or title is saved without
  the spaces around it; one made of spaces only is refused (400).
- **Long descriptions in lists**: `GET /tasks`, `/projects`, `/nodes` and the children of an item give the first 500 characters, marked
  `descriptionShortened: true`. Scripts that read whole descriptions must ask for the single item (`GET /tasks/:id`, `/projects/:id`), and must
  never write a shortened one back.
- **Webhooks**: a target URL must be http(s), contain no credentials and must not resolve to an internal address (loopback,
  private ranges, link-local/cloud metadata). The sender (`webhook-dispatcher.service.ts`) checks again at delivery time and
  connects through a lookup that refuses internal addresses using the same DNS answer it connects to, so DNS rebinding cannot
  slip past (`publicLookup` in `common/url-guard.ts`). Redirects are never followed; 5 s timeout, three attempts.
  A webhook can be changed, paused and given or freed of a signing secret in the settings (`PUT /webhooks/:id`; a `secret` left out stays,
  `null` removes it; it is never returned). A new address needs the secret again, or its removal: otherwise somebody else who manages the
  project could receive messages signed with a secret they do not know. It also starts without the failures of the old address.
  A repeated attempt has the same `X-NOAgenda-Delivery` id and the same `occurredAt`. A webhook is switched off only after it has
  failed for a whole day, and its owner gets a notification. Waiting deliveries are kept in memory: a normal stop (`docker stop`,
  `deploy.sh`) gives them and the running requests about 8 seconds to finish, a crash loses them.
  At most 32 MB of them wait in all and 24 MB per person; what does not fit is dropped, those of addresses that
  fail or do not answer first, and the webhook shows it.
  `WEBHOOK_ALLOW_PRIVATE=true` lifts the restriction on purpose.
- **Assigning and sharing**: adding a task assignee or project member requires an existing, unlocked account (404 otherwise);
  a task assignee must also already have access to the task, so nobody can be notified about things they cannot see.
- Logging out of all devices: change the password, or revoke sessions individually.

## Configuration reference
| Variable | Where | Notes |
|---|---|---|
| `DOMAIN` | `.env.production` | Public hostname of the instance, used for CORS and the public origin (the Caddy site file carries the hostname for routing) |
| `INSTANCE` | `.env.production` | Required. Short name, unique on the host; Caddy reaches the instance as `<INSTANCE>-backend` / `-frontend` |
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` | `.env.production` | Required, strong random values |
| `JWT_SECRET` | `.env.production` | Required, **>= 32 chars** (backend refuses to start otherwise) |
| `SECRETS_KEY` | `.env.production` | Required in production: `openssl rand -base64 32`. Encrypts secrets stored in the database; comma-separated list during a rotation, newest first. Not in backups: keep a copy apart (see "Secrets at rest") |
| `PUBLIC_ORIGIN` | optional | Only for a non-default origin, e.g. a non-standard port |
| `API_INTERNAL_URL` | frontend (compose sets it) | How the frontend server reaches the API for the installable app's name (`/manifest.webmanifest`). Compose sets `http://<INSTANCE>-backend:3000`; default `http://localhost:3000` |
| `DB_SYNCHRONIZE` / `DB_MIGRATIONS_RUN` | backend | Defaults: sync off + migrations on in production |
| `TRUST_PROXY` | `.env.production` | Reverse-proxy hops in front of the backend so rate limits see real client IPs. Default 1 (Caddy); use 2 for Apache -> Caddy |
| `BIND_ADDR`, `HTTP_PORT`, `HTTPS_PORT` | `.env.edge` | Where the shared Caddy publishes. Defaults `0.0.0.0` / 80 / 443, IPv4 only (so no `AAAA` record, unless a web server in front has the IPv6); proxy mode: `127.0.0.1` / 8080 / 8443 |
| `SITES_DIR` | `.env.edge` | Directory with the `*.caddy` site files (default `docker/sites`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | `.env.production` | Outgoing mail (see above) |
| `REQUIRE_EMAIL_VERIFICATION` | `.env.production` | Default: on if `SMTP_HOST` is set |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS` | `.env.production` | Defaults `15m` / `30` |
| `LOGIN_RATE_LIMIT`, `REGISTRATION_RATE_LIMIT` | `.env.production` | Sign-ins per minute (also activated invitations and confirmed addresses; renewed sessions: ten times that) and registrations per hour from one internet address. An office or a class shares one: raise them before many people start together. Defaults `30` / `10` |
| `MAX_FAILED_LOGINS`, `LOCKOUT_MINUTES` | `.env.production` | Failures per address+account before that address is locked, and the lock length. Defaults `5` / `15` |
| `ACCOUNT_LOCK_THRESHOLD` | `.env.production` | Failures across all addresses before the account itself is locked (default `20`) |
| `ADMIN_STEP_UP_MINUTES` | `.env.production` | How long a password re-entry allows admin changes from that session (default `15`) |
| `ACCOUNT_DELETION_GRACE_DAYS` | `.env.production` | Days between a deletion request and the account being purged (default `7`) |
| `ACCOUNT_PURGE_INTERVAL_SECONDS` | `.env.production` | How often due accounts are purged (default `3600`) |
| `TRASH_RETENTION_DAYS` | `.env.production` | Days until trashed projects, tasks and ideas are deleted for good (default `30`) |
| `ACTIVITY_RETENTION_DAYS` | `.env.production` | Days the activity log is kept (default `365`) |
| `SECRETS_ROLLBACK_DECRYPT` | `.env.production` | Only for reverting the encryption migrations: `true` writes the secrets back in plain text (see "Secrets at rest") |
| `COMPOSE_PROJECT`, `ENV_FILE` | environment of the `docker/*.sh` scripts | Compose project and env file when several instances share a host (see above) |
| `DEMO_MODE` | demo instance only | `true` lists the example users on the login page and switches off account, admin and webhook changes and uploads (see "Public demo instance"); a reset then empties the whole database. Never on an instance with real data |
| `ALLOW_DEMO_SEED` | set by `demo-reset.sh` | `true` lets `seed.js` run with `NODE_ENV=production`, on an instance with `DEMO_MODE=true` only |
| `USER_STORAGE_QUOTA_MB` | `.env.production` | Attachment storage per user (default `200`) |
| `TOKEN_CHANGE_LIMIT` | `.env.production` | Changes per hour an API token may make before it is paused, unless its owner set its own (default `100`; `0` = no default limit) |
| `WEBHOOK_ALLOW_PRIVATE` | `.env.production` | `true` allows webhook and chat-webhook URLs that point at internal addresses (default off) |
| `OIDC_ALLOW_PRIVATE_ISSUERS` | `.env.production` | `true` allows single sign-on providers on internal addresses, e.g. a Keycloak on the LAN (default off; https is required either way) |
| `BACKEND_MEM_LIMIT`, `FRONTEND_MEM_LIMIT` | `.env.production` | Container memory caps (defaults `768m` / `512m`) |
| `CADDY_MEM_LIMIT` | `.env.edge` | Memory cap of the shared Caddy (default `256m`) |
| `IMAGE_REPO`, `IMAGE_TAG` | `.env.production` | Image name prefix (default `ghcr.io/sinyaweo/noagenda`) and tag (default `latest`; `docker/deploy.sh` manages the tag) |
| `MARIADB_BUFFER_POOL` | `.env.production` | InnoDB buffer pool size (default `256M`; `128M` on a 1 GB server) |
| `BACKUP_DIR` | environment of the `docker/*.sh` scripts | Where backups are written and looked for (default `/var/backups/noagenda`) |
| `HEALTH_TIMEOUT`, `UPDATE_DB` | environment of `deploy.sh` | Seconds to wait for the new version (default `180`); `1` also updates the MariaDB image |
| `BACKUP_RESERVE_MB` | environment of `backup.sh` | Free space that must be left after a backup, else none is made (default `1024`) |
| `BACKUP_RCLONE_REMOTE` | environment of `backup.sh` | rclone destination for an off-server copy of each backup |
| `REGISTRATION_INVITE_CODE`, `REGISTRATION_ENABLED` | `.env.production` | Soft launch: require an invite code to sign up, or (`false`) close sign-ups entirely (existing users unaffected) |
| `OPERATOR_NAME`, `CONTACT_EMAIL`, `REQUIRE_TERMS_ACCEPTANCE` | `.env.production` | Legal pages and consent (see above) |
| `BACKUP_PING_URL` | environment of `backup.sh` | Dead-man's-switch URL pinged after each backup (`/fail` on failure) |

In production the backend also refuses to start without `CORS_ORIGIN` (compose sets it from `DOMAIN`).

## Local development
`docker/docker-compose.yml` runs MariaDB, plus Adminer when started with `--profile tools` (`noagenda.sh start` does; both are bound
to 127.0.0.1 only), then
`npm run start:dev` in `app/backend` and `npm run dev` in `app/frontend` (see `noagenda.sh`).
Copy `app/backend/.env.example` and `app/frontend/.env.example` first.

## Testing
- Backend: `npm test` (unit tests), `npm run lint`, `npm run format:check`. Frontend: `npm test` (Vitest: i18n catalogs, dates,
  filters), `npm run check` (types), `npm run lint`, `npm run format:check`.
- `app/backend/scripts/authz-smoke.py` — end-to-end authorization regression test (users cannot reach each
  other's data), including the single-user mode switch and single sign-on (forged flows, private linked accounts; a provider
  is put in the database, so no identity provider is needed). Needs a server with **email verification off** (no SMTP) and
  `REGISTRATION_RATE_LIMIT=100` (default 10 registrations per hour per IP, shared with the scripts run after it).
- `app/backend/scripts/auth-lifecycle-smoke.py` — email verification, sessions, refresh rotation and theft
  detection, lockout, password reset/change, API tokens. Needs a mail sink with a Mailpit-compatible API
  (`axllent/mailpit`), `LOGIN_RATE_LIMIT=100` and `TRUST_PROXY=1` on the API (see the file header).
- `app/backend/scripts/hardening-smoke.py` — default-deny routes, API-token scopes, search-only user lookup, upload checks and quota,
  webhook SSRF guard, per-address lockout, join-table uniqueness. Needs the API started with `TRUST_PROXY=1`,
  `USER_STORAGE_QUOTA_MB=1` and `LOGIN_RATE_LIMIT=100` (see the file header).
- `app/backend/scripts/mcp-smoke.py` — the MCP server: who may connect, tools per token scope, tokens limited to projects, what each tool does, dates in
  the user's time zone, and that an agent cannot reach another user's data.
- `app/backend/scripts/dates-smoke.py` — repeating tasks and dates: one tick completes one cycle (also when sent twice), series keep
  their day and time zone, whole days are the same day in every time zone, very old tasks stay fast, reminders keep their time of day, undoing an API token's completion. Needs
  `REGISTRATION_RATE_LIMIT=100` and a way to run SQL (see the file header).
- `app/backend/scripts/copy-smoke.py` — imports, templates, duplicating, undoing an API token's changes, the "open" filter and the switch to
  single-user mode. Needs a way to run SQL (see the file header); it ends by deleting every account but one, so run it last.
- `app/backend/scripts/background-smoke.py` — work done after a request: webhooks and chat channels (repeats, backlog, outages, locked
  accounts), reminders, the notification list, and stopping the server without losing anything. Needs `TRUST_PROXY=1`,
  `WEBHOOK_ALLOW_PRIVATE=true` (never on a real instance without need) and a way to run SQL; it stops the API at the end (see the file header).
- `app/backend/scripts/demo-smoke.py` — the public demo: visitors cannot see each other's sessions, change the administration or send anything
  out, and the reset leaves nothing of theirs. Needs `DEMO_MODE=true`, `TRUST_PROXY=1`, a way to run SQL and the built seed script; it empties the
  database (see the file header).
- `app/backend/scripts/integrity-smoke.py` — changes made at the same moment, what goes with a deleted account or project, long lists. Needs
  `TRUST_PROXY=1`, `ACCOUNT_PURGE_INTERVAL_SECONDS=3` and a way to run SQL (see the file header).
- `app/backend/scripts/performance-smoke.py` — what every list shows on a random tree of shared, archived and trashed items (compared with the
  access rules worked out in the script), and how many rows and queries lists, trees, bulk changes and an account deletion cost. Needs
  `TRUST_PROXY=1`, `ACCOUNT_PURGE_INTERVAL_SECONDS=3` and a way to run SQL (see the file header).
- `app/backend/scripts/files-privacy-smoke.py` — uploaded files, avatars, the storage quota, short descriptions in lists, the data export, and that
  nothing private is left after an account is deleted. Needs `TRUST_PROXY=1`, `USER_STORAGE_QUOTA_MB=1`,
  `ACCOUNT_PURGE_INTERVAL_SECONDS=3`, a way to run SQL and the uploads folder (see the file header).
- `app/backend/scripts/collaboration-smoke.py` — comments, assigning, reminders, relations, one description edited by two people, leaving a
  team or a project
- `app/backend/scripts/everyday-pages-smoke.py` — ideas shared with a team their author leaves, one idea converted several times at once, what a move
  opens or closes, the archive, the trash, calendar links of projects that are gone, and who may be given a project (that part needs a way to run
  SQL, see the file header)
- `app/backend/scripts/first-hour-smoke.py` — signing up, correcting a mistyped address, signing in by name or address, invitations, accounts
  nobody confirms, and the operator's scripts (`create-admin`, `promote-admin`, `reset-link`, `test-mail`). Needs a mail sink, a way to run
  SQL and `ACCOUNT_PURGE_INTERVAL_SECONDS=3` (see the file header)
- `app/backend/scripts/validation-account-smoke.py` — input validation, error handling, data export, and the full
  account purge (including that other users' data is untouched). Needs `LOGIN_RATE_LIMIT=100`,
  `DELETION_REQUEST_LIMIT=100` (default 5 per hour per IP), `ACCOUNT_PURGE_INTERVAL_SECONDS=3` and a way to run SQL (see the file header).
- `docker/tests/deploy-scripts.sh` — the `docker/*.sh` scripts against throwaway instances: deploy and rollback, slow and failing
  migrations, backup, verify, restore (also when it breaks half way), wrong-instance refusals, the demo reset, the proxy. Refuses to run on a
  host with real instances.
- `e2e/run.sh` — real-browser test (Chromium) of the production Docker stack, including single sign-on against a mock
  OpenID Connect provider (`e2e/mock-idp/`, test only); see `e2e/README.md`. It builds and tears down its own
  isolated stack, so it never touches a real deployment. CI runs it on every push.
- All of these create users/data: run them against a **disposable** database only. CI runs the scripts on every push.

## Known gaps before opening registration to the public
- The UI is available in **English and Czech** (see `app/frontend/src/lib/i18n/README.md`). Terms and Privacy texts are templates
  in English that the operator must replace with their own reviewed text. Server validation messages are translated when they
  are one of the common ones; anything else is shown in English.
- A project's owner deleting their account deletes the project for everyone in it (ownership transfer is not built). Deletion is scheduled with a grace period (`ACCOUNT_DELETION_GRACE_DAYS`, default 7), so there is time to cancel.
- The per-address login counter and the general request rate limit (300 requests/minute per client) live in the API process's memory: a restart clears them and several API replicas of one instance would not share them. This is fine for the single-container stack here; it matters only if you scale the backend out.
- Without `SMTP_HOST` no mail is sent and email verification is off, so addresses are unverified and password reset by email does not work. Configure SMTP (PRELAUNCH.md section 3) before opening registration.
- Dependencies: `npm audit --omit=dev` reports nothing for the backend and the frontend, and CI fails on a high/critical advisory in production dependencies. Moderate advisories remain in development/test tooling only (`glob`/`minimatch` pulled in by Jest); they are not part of the production images.
- No independent security review or penetration test has been done.
- The access token lives in `localStorage` (15-minute lifetime; the refresh credential is an httpOnly cookie). A strict CSP
  is in place and was exercised in a real browser during testing, but a new XSS bug would still expose the short-lived token.
- The browser test (`e2e/run.sh`, Chromium via Playwright, runs in CI) covers the main flows in Chromium only, in English.
