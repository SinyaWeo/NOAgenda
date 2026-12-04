import { defineEnvVars } from '@sveltejs/kit/env';

/** Environment variables read when the frontend server starts (`$app/env/private`). */
export const variables = defineEnvVars({
	API_INTERNAL_URL: {
		description:
			'Base URL the frontend server uses to reach the API (no /api prefix), e.g. http://backend:3000 inside Docker. ' +
			'Used for the web app manifest (the instance name).',
		schema: (value) => (value?.trim() ? value.trim().replace(/\/+$/, '') : 'http://localhost:3000')
	}
});
