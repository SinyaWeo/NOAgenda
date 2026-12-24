import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import svelte from 'eslint-plugin-svelte';
import svelteParser from 'svelte-eslint-parser';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

// Project rules (.claude/CLAUDE.md) that no plugin covers.
const OLD_TAILWIND =
	'/(^|[\\s:])(flex-(shrink|grow)|(bg|text|border|ring|divide|placeholder)-opacity-|outline-none)/';
const OLD_TAILWIND_MESSAGE = 'Tailwind 4 names: shrink-*, grow-*, bg-black/50, outline-hidden.';
const TEXT_MESSAGE = 'Text the user sees goes through t(...) (en + cs), see src/lib/i18n/README.md.';

const projectSyntax = [
	{
		selector: 'SvelteDirective[kind="EventHandler"]',
		message: 'Svelte 5: use an event attribute (onclick) or a callback prop, not on:event.'
	},
	{
		selector: 'SvelteElement[name.name=/^(slot|svelte:component)$/]',
		message: 'Svelte 5: use a snippet with {@render}, or the component itself as a tag.'
	},
	{ selector: `SvelteLiteral[value=${OLD_TAILWIND}]`, message: OLD_TAILWIND_MESSAGE },
	{ selector: `Literal[value=${OLD_TAILWIND}]`, message: OLD_TAILWIND_MESSAGE },
	{ selector: `TemplateElement[value.raw=${OLD_TAILWIND}]`, message: OLD_TAILWIND_MESSAGE }
];

const labelTitleOnly = [
	{
		selector: 'MemberExpression[object.name="label"][property.name="title"]',
		message:
			'Show a label through labelTitle(label): for a built-in label, title is only the English fallback.'
	}
];

const hardCodedText = [
	{
		// Example addresses are the same in every language.
		selector:
			'SvelteAttribute[key.name=/^(title|placeholder|alt|label|aria-label|aria-description)$/] > SvelteLiteral[value=/\\p{L}{2}/u]:not([value=/^(https?:\\S+|[\\w-]+(\\.[\\w-]+)+)$/])',
		message: TEXT_MESSAGE
	},
	{
		selector:
			':not(SvelteStyleElement, SvelteScriptElement, SvelteElement[name.name="code"]) > SvelteText[value=/\\p{L}{2}/u]',
		message: TEXT_MESSAGE
	}
];

export default defineConfig(
	{ ignores: ['build/**', '.svelte-kit/**', 'node_modules/**', 'static/**', 'scripts/**'] },
	js.configs.recommended,
	...tseslint.configs.recommended,
	...svelte.configs['flat/recommended'],
	prettier,
	...svelte.configs['flat/prettier'],
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node },
			// Type information for @typescript-eslint/no-deprecated.
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				tsconfigRootDir: import.meta.dirname
			}
		},
		rules: {
			// Current APIs only: anything a library or the platform marks @deprecated is an error.
			'@typescript-eslint/no-deprecated': 'error',
			// `_x` marks an intentionally unused value.
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
			],
			'@typescript-eslint/consistent-type-imports': 'error',
			// A lost promise loses its error too. Write `void f()` where not waiting is intended.
			'@typescript-eslint/no-floating-promises': [
				'error',
				{ allowForKnownSafeCalls: [{ from: 'package', package: '$app/navigation', name: 'goto' }] }
			],
			// Async callbacks are fine where the caller ignores the result; a promise used as a condition is not.
			'@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: false }],
			'svelte/no-at-const-tags': 'error',
			'no-restricted-imports': [
				'error',
				{
					paths: [
						{ name: 'svelte/store', message: 'Shared state lives in .svelte.ts modules that export $state.' },
						{ name: 'svelte/legacy', message: 'Svelte 5 runes only.' },
						{ name: '$app/stores', message: 'Use $app/state.' },
						{ name: '$app/environment', message: 'Use $app/env.' },
						{
							name: 'svelte',
							importNames: ['createEventDispatcher', 'beforeUpdate', 'afterUpdate'],
							message: 'Use callback props and $effect / $effect.pre.'
						},
						{
							name: '$app/navigation',
							importNames: ['invalidateAll', 'pushState', 'replaceState'],
							message: 'Use refreshAll() and goto(url, { shallow: true }).'
						},
						{
							name: '@sveltejs/kit',
							importNames: ['json', 'text'],
							message: 'Use Response.json() and new Response().'
						}
					],
					patterns: [
						{ group: ['$lib', '$lib/*'], message: 'Use #lib/... with the file extension.' },
						{ group: ['$env/*'], message: 'Use $app/env/public or $app/env/private.' }
					]
				}
			],
			'no-restricted-syntax': ['error', ...projectSyntax, ...labelTitleOnly, ...hardCodedText],
			// Links in this app are plain paths served by SvelteKit's router, not base-prefixed URLs.
			'svelte/no-navigation-without-resolve': 'off',
			// Best-effort calls (notification polling, sidebar state in localStorage...) may ignore a failure on purpose.
			'no-empty': ['error', { allowEmptyCatch: true }],
			// Placeholder tokens (\u0001/\u0002) are used on purpose to split translated sentences around markup.
			'no-control-regex': 'off',
			// Local Date/Map/URLSearchParams values used for one-off calculations are not reactive state.
			'svelte/prefer-svelte-reactivity': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: {
			parser: svelteParser,
			parserOptions: {
				parser: tseslint.parser,
				// vite.config.ts forces runes mode; without this, rules for it skip components that use no rune.
				svelteConfig: { compilerOptions: { runes: true } }
			}
		}
	},
	{
		// Where labelTitle itself lives, and the page that lists and edits the user's own labels.
		files: ['src/lib/labels.ts', 'src/routes/labels/+page.svelte'],
		rules: { 'no-restricted-syntax': ['error', ...projectSyntax, ...hardCodedText] }
	},
	{
		// Legal pages are written out per language, not through the catalog.
		files: [
			'src/lib/components/LegalPage.svelte',
			'src/routes/about/**',
			'src/routes/privacy/**',
			'src/routes/terms/**'
		],
		rules: { 'no-restricted-syntax': ['error', ...projectSyntax] }
	}
);
