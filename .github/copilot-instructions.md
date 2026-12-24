# Instructions for GitHub Copilot

The rules of this repository are in [`.claude/CLAUDE.md`](../.claude/CLAUDE.md): layout, architecture, commands and conventions.
Read it before changing code; it applies to every assistant. The most important points:

- Backend (`app/backend`): NestJS 12, TypeORM 1.x, MariaDB. Schema changes only through migrations; request bodies are DTO classes.
- Frontend (`app/frontend`): Svelte 5 with runes only and SvelteKit 3. No stores (`svelte/store`): shared state is a `$state` object
  in a `.svelte.ts` module. Tailwind CSS 4 is configured in CSS.
- Every text a user sees goes through the i18n catalog, in English and Czech.
- TypeScript is strict, without `any`. Run lint, format check and tests of the app you changed.
