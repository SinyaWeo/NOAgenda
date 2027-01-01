# NOAgenda

A self-hosted task and project management app: projects, tasks, kanban boards, teams, reminders and more.

## Features

- **Projects and tasks** in a single hierarchy (projects, tasks and subtasks share one `node` model), with statuses,
  priorities, due dates, percent done, recurring tasks and task relations
- **Views**: every project shows as a list, Kanban board (its own buckets, each tied to a status), table, Gantt timeline, calendar or mind map, plus an upcoming-tasks page
- **Ideas**: private notes, optionally linked to a project and shareable with teams; tick them off or turn them into a task or project
- **Inbox**: jot down tasks and ideas on the dashboard first, one task per line, and sort them later
- **Quick add** that understands dates, times, priorities, labels, projects and repeats typed in the title
  (`Call the bank tomorrow 9:30 !3 #home +Flat every month`, also in Czech)
- **Optional time of day** on start and due dates; a task without one is due any time that day
- **Import** from Trello (board JSON), Todoist (project CSV), Vikunja (`data.json`) or any spreadsheet saved as CSV or tab-separated text
- **Calendar subscriptions**: a secret iCalendar URL per user or project for Google Calendar, Outlook or Apple Calendar
- **Documents**: Markdown texts in any task, project or idea, with a preview, version history, search, and import and
  download of `.md` files
- **Trash and version history**: deleted projects, tasks, ideas and documents stay in the trash for 30 days
  (`TRASH_RETENTION_DAYS`) and are restored together with everything below them; earlier titles and descriptions can be
  viewed and restored
- **Collaboration**: teams with managers and members, project sharing with permissions, comments, reactions, assignees, notifications
- **Single-user mode**: an admin can switch an instance to one person only (no teams, sharing, assignees or registration).
  The switch gives everything to that admin and deletes the other accounts, so it cannot be undone; switching back only
  re-enables the team features
- **Admin tools**: user management, team managers, the full audit trail, and handing a project to another user (or
  taking it over) with a logged reason, also when deleting an account so shared projects are not lost
- **Activity log**: an audit trail of changes to tasks and projects
- **Organization**: labels, saved filters, search across tasks, projects and documents
- **Reminders** and notifications in the app, by Telegram, Slack, Discord, Microsoft Teams or Mattermost
- **Webhooks** for integrations, plus **API tokens** (read, add, read & write, archive, or delete;
  for everything or only for chosen projects)
- **AI agents**: a built-in MCP server (`/api/mcp`) lets OpenClaw, Claude Code and other agents work with your projects,
  tasks and ideas through an API token, with exactly that user's rights (see [DEPLOYMENT.md](DEPLOYMENT.md))
- **Attachments** with per-user storage quotas, and a data export for every account
- **Sign-in options**: two-factor authentication with an authenticator app, and single sign-on with Google, Microsoft
  Entra ID, Keycloak or any OpenID Connect provider (several at once; it signs in existing accounts only)
- **Security by default**: JWT access tokens with rotating refresh cookies, default-deny routes, rate limiting and
  account lockout, email verification, account deletion with a grace period, and a password re-entry (step-up) before
  any admin change
- **Internationalization**: English and Czech (backend emails and notifications use each user's saved language)
- **Production-ready containers**: Caddy with automatic HTTPS, hardened containers, backup and restore scripts

## Tech stack

| Part | Technology |
|---|---|
| Backend | NestJS, TypeORM, MariaDB, `nestjs-i18n`, Passport (JWT) |
| Frontend | Svelte 5, SvelteKit (adapter-node), TailwindCSS 4, Flowbite-Svelte |
| Infrastructure | Docker Compose, Caddy, GitHub Actions, GitHub Container Registry |

## Repository layout

```
app/backend/    NestJS API: feature modules in src/modules/<feature>/
app/frontend/   SvelteKit UI: routes in src/routes/, shared code in src/lib/
docker/         Dev database compose file, production stack, Caddyfile, backup/deploy scripts
e2e/            Real-browser (Playwright) test of the production stack
site/           The project's website (static, English and Czech)
noagenda.sh     Helper script for local development
```

## Getting started (development)

**Requirements:** Node.js 22.17 or newer (CI uses Node 26), Docker with the Compose plugin.

```bash
# 1. Configure
cp docker/.env.example docker/.env                 # database passwords for the dev database
cp app/backend/.env.example app/backend/.env       # DB_* must match the passwords above
cp app/frontend/.env.example app/frontend/.env

# 2. Start the database, the backend and the frontend
./noagenda.sh start
```

The UI is then at <http://localhost:5173> and the API at <http://localhost:3000>. `./noagenda.sh stop` stops everything
and `./noagenda.sh test` runs the backend tests and the frontend type check.

To start the pieces by hand: `docker compose -f docker/docker-compose.yml up -d`, then `npm run start:dev` in
`app/backend` and `npm run dev` in `app/frontend`. Adminer (a database UI, bound to localhost only) runs with
`--profile tools`.

### Demo data

```bash
cd app/backend
npm run seed             # 10 example users (1 admin, 3 team managers, 6 members), 3 teams, shared projects
                         # and subtasks (password: password123)
npm run seed -- --reset  # delete the example users with their data and seed again
```

With `DEMO_MODE=true` a reset empties the **whole database** first, not only the example data.

The seeder refuses to run when `NODE_ENV=production`, unless the backend runs with `DEMO_MODE=true` and `ALLOW_DEMO_SEED=true` is given. That is how a public demo
instance resets itself; see "Several instances on one host" in [DEPLOYMENT.md](DEPLOYMENT.md).

### Database changes

Locally the schema syncs automatically. Production never auto-syncs: after changing an entity, generate a migration and
commit it.

```bash
cd app/backend
npm run migration:generate -- src/migrations/<DescriptiveName>
```

## Testing

```bash
cd app/backend  && npm test && npm run lint     # unit tests, lint
cd app/frontend && npm test && npm run check    # unit tests, type check
e2e/run.sh                                      # real browser against the production Docker stack
```

CI (`.github/workflows/ci.yml`) also runs authorization, hardening and auth-lifecycle smoke tests against a real API and
database, and checks that the entities and migrations have not drifted. See [DEPLOYMENT.md](DEPLOYMENT.md#testing) for
what each script covers.

## Deployment

The production stack is one shared Caddy (HTTPS, routes by hostname) in front of the frontend and backend of each instance, with MariaDB on an internal network. CI
builds the images and publishes them to GitHub Container Registry; the server only pulls them:

```bash
docker/edge.sh up                                           # the shared Caddy, once per host
cp docker/.env.production.example docker/.env.production   # then edit: domain, instance name, secrets
# add docker/sites/<instance>.caddy, see DEPLOYMENT.md
docker/deploy.sh
```

- [DEPLOYMENT.md](DEPLOYMENT.md): server setup, deploying, updating, rollback, backups, configuration reference
- [PRELAUNCH.md](PRELAUNCH.md): step-by-step checklist before opening the app to real users

A small VPS with 2-4 GB of RAM is enough for a small group.

## Contributing

Backend code lives under `app/backend/src/modules/<feature>/` (entity, service, controller, module, optional
`__tests__/`); shared backend code is in `src/common/`. The frontend mirrors the backend domains in `src/routes/`, with
shared code in `src/lib/`. When you change an API, update the backend controller and the matching frontend API call
together, and run lint, format check and tests before opening a pull request.

## Security

Please report security problems privately, see [SECURITY.md](SECURITY.md).

## License

NOAgenda is free software, licensed under the [GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).
If you run a modified version as a network service, you must offer its source code to the users of that service.
