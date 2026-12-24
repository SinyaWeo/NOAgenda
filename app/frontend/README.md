# NOAgenda frontend

The web interface: Svelte 5, SvelteKit, Tailwind CSS 4 and Flowbite-Svelte. Setup is described in the
[main README](../../README.md).

- `src/routes/`: pages
- `src/lib/`: shared code; `components/` for components, `i18n/` for texts (see [its README](src/lib/i18n/README.md))
- `src/service-worker/`: offline use of the app
- `src/assets/app.css`: global styles and the Tailwind configuration

| Command         | What it does                                         |
| --------------- | ---------------------------------------------------- |
| `npm run dev`   | Start with reload (needs `.env`, see `.env.example`) |
| `npm run build` | Production build to `build/` (needs `VITE_API_BASE`) |
| `npm run check` | Type check                                           |
| `npm test`      | Unit tests                                           |
| `npm run lint`  | ESLint; `npm run format:check` checks the formatting |

Every text a user sees needs an English and a Czech version. Browser tests are in [`e2e/`](../../e2e/README.md).
