# NOAgenda backend

The REST API: NestJS, TypeORM and MariaDB. Setup, demo data and tests are described in the [main README](../../README.md),
the configuration and the smoke tests in [DEPLOYMENT.md](../../DEPLOYMENT.md).

- `src/modules/<feature>/`: one folder per feature (entity, service, controller, module, `dto/`, `__tests__/`)
- `src/common/`: shared guards, decorators and helpers
- `src/migrations/`: database migrations
- `src/i18n/`: texts of emails and notifications (English and Czech)
- `src/scripts/`: seed and admin scripts
- `scripts/`: smoke tests against a running API, only for a throwaway database

| Command | What it does |
|---|---|
| `npm run start:dev` | Start with reload (needs `.env`, see `.env.example`) |
| `npm run build` | Build to `dist/` |
| `npm test`, `npm run lint`, `npm run format:check` | Checks that CI runs |
| `npm run migration:generate -- src/migrations/<Name>` | New migration after an entity changed |
| `npm run seed` | Example data for development |
