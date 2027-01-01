// Centralized API utility for SvelteKit frontend
// Set your backend base URL here or use an environment variable
import { t } from './i18n/translate';
import { knownServerMessage, localizeServerMessage } from './i18n/server-messages';
import { needsStepUp, requestStepUp } from './stepUp.svelte';
import { mfaGate, needsMfaEnrollment } from './mfa.svelte';
import {
	fetchWithin,
	isNetworkError,
	markMissed,
	markOffline,
	markOnline,
	markStale,
	noAnswer,
	readWithin,
	silenceLimit,
	within
} from './network.svelte';
import { cacheGet, cachePut, clearOfflineData } from './offline-cache';

/** Where the admin re-enters their password (see `StepUpDialog.svelte`). */
export const STEP_UP_PATH = '/user/step-up';

/** Largest `limit` the list endpoints accept (MAX_PAGE_SIZE in the backend's node.dto.ts); a larger one is rejected with 400. */
export const MAX_PAGE_SIZE = 500;

export const API_BASE: string = (import.meta.env.VITE_API_BASE as string) || 'http://localhost:3000';

function extractApiErrorMessage(rawText: string, fallback = 'Request failed'): string {
	if (!rawText) return fallback;
	try {
		const parsed = JSON.parse(rawText) as { message?: string | string[] };
		if (Array.isArray(parsed.message)) return parsed.message.join(', ');
		if (typeof parsed.message === 'string' && parsed.message.trim().length > 0) return parsed.message;
	} catch {
		// rawText is not JSON; return it directly.
	}
	return rawText;
}

/** What some answers carry besides the message: which refusal it is, and what there is now (`TEXT_CHANGED`). */
interface ErrorDetails {
	code?: string;
	current?: string;
	/** `TEXT_CHANGED` of a document: the version `current` is. */
	version?: number;
	/** `STEP_UP_PROOF`: what the server wants instead. */
	proof?: string;
}

function errorDetails(rawText: string): ErrorDetails {
	try {
		const { code, current, version, proof } = JSON.parse(rawText) as Record<string, unknown>;
		return {
			code: typeof code === 'string' ? code : undefined,
			current: typeof current === 'string' ? current : undefined,
			version: typeof version === 'number' ? version : undefined,
			proof: typeof proof === 'string' ? proof : undefined
		};
	} catch {
		return {};
	}
}

/** Error from a failed API call. `status` is the HTTP status. */
export class ApiError extends Error {
	status: number;
	code?: string;
	current?: string;
	version?: number;
	proof?: string;
	constructor(message: string, status: number, details: ErrorDetails = {}) {
		super(message);
		this.name = 'ApiError';
		this.status = status;
		this.code = details.code;
		this.current = details.current;
		this.version = details.version;
		this.proof = details.proof;
	}
}

/**
 * Build the Error to throw for a failed response. Validation/conflict messages from the
 * server are shown as they are (they say what to fix); permission, rate-limit and
 * server errors get one consistent, friendly wording.
 */
export async function apiError(res: Response, fallback?: string): Promise<ApiError> {
	const raw = await res.text().catch(() => '');
	// A specific server message ("A valid invite code is required...", "Registration is closed") beats
	// our generic wording; only the framework's bare defaults are replaced. Known server messages are
	// translated into the current language, unknown ones are shown as sent.
	const server = extractApiErrorMessage(raw, '');
	const isGeneric =
		!server ||
		/^(forbidden( resource)?|not found|unauthorized|bad request|payload too large)$/i.test(server.trim());
	const specific = () => localizeServerMessage(server);
	let message: string;
	switch (res.status) {
		case 403:
			message = isGeneric ? t('errors.forbidden') : specific();
			break;
		case 404:
			message = isGeneric ? t('errors.notFound') : specific();
			break;
		case 413:
			message = isGeneric ? t('errors.tooLarge') : specific();
			break;
		case 429:
			message = t('errors.rateLimited');
			break;
		// The server is restarting, its database is away or its disk is full; or the proxy cannot reach it.
		case 502:
		case 503:
		case 504:
		case 507:
			message = knownServerMessage(server) ?? t('errors.server.unavailable');
			break;
		default:
			message =
				res.status >= 500
					? t('errors.serverError')
					: server
						? specific()
						: (fallback ?? t('errors.requestFailed'));
	}
	return new ApiError(message, res.status, errorDetails(raw));
}

/**
 * The session is gone (refresh failed): clear it and go to the login page, remembering where we were. Changes
 * waiting to be sent stay on this device for the same account's next sign-in.
 */
export function sessionExpired(): Error {
	clearToken();
	// While signing out nothing stays: whoever does was asked about the changes not sent yet.
	const signingOut = signOutPending();
	void clearOfflineData({ keepQueue: !signingOut });
	if (typeof window !== 'undefined') {
		const here = window.location.pathname + window.location.search;
		const onLogin = window.location.pathname.startsWith('/user/login');
		window.location.href =
			onLogin || signingOut
				? '/user/login'
				: `/user/login?reason=expired&redirect=${encodeURIComponent(here)}`;
	}
	return new ApiError(t('errors.sessionExpired'), 401);
}

const ABSOLUTE = /^https?:\/\//i;

/** True when `path` is for our own API (a relative path, or an absolute URL on the API's origin). */
function isApiUrl(path: string): boolean {
	if (!ABSOLUTE.test(path)) return true;
	try {
		return (
			new URL(path).origin ===
			new URL(API_BASE, typeof window !== 'undefined' ? window.location.origin : undefined).origin
		);
	} catch {
		return false;
	}
}

export interface ApiRequest extends RequestInit {
	/**
	 * After how many ms without any answer to give up as if there was no connection (0: never). Reads do after
	 * `silenceLimit()`; a change does not, because it may still be saved: only one that can be repeated safely may set it.
	 */
	giveUpAfter?: number;
}

export async function apiFetch(path: string, options: ApiRequest = {}) {
	const isRead = !options.method || options.method === 'GET';
	const { giveUpAfter = isRead ? silenceLimit() : 0, ...init } = options;
	const url = ABSOLUTE.test(path) ? path : `${API_BASE}${path.startsWith('/') ? path : '/' + path}`;
	try {
		const response = await fetchWithin(
			url,
			{
				credentials: 'include', // send cookies if needed
				...init
			},
			giveUpAfter
		);
		// 4xx are normal outcomes (validation, permission, expired token that is retried): callers handle
		// them. Only server errors are worth a console line.
		if (response.status >= 500) console.error('API error:', response.status, response.statusText, url);
		markOnline();
		return response;
	} catch (err) {
		if (isNetworkError(err)) markOffline();
		// Never log request options/body: they can contain credentials.
		console.error('Network/API fetch error:', err, url);
		throw err;
	}
}

async function readBody<T>(res: Response): Promise<T> {
	return parseBody<T>(await res.text());
}

function parseBody<T>(text: string): T {
	return text ? JSON.parse(text) : ({} as T);
}

/** The error for a change that could not be sent because there is no connection. */
export const offlineError = () => new ApiError(t('errors.offline'), 0);

/**
 * One JSON request: attaches the Bearer token when `auth`, and turns failures into ApiError.
 * Signed-in reads keep a copy (`offline-cache.ts`) and fall back to it when there is no connection; a change
 * made without a connection fails with `offlineError()` (only `apiWriteQueued` keeps some for later).
 */
async function call<T>(
	auth: boolean,
	method: string,
	path: string,
	body?: unknown,
	extraHeaders: Record<string, string> = {},
	giveUpAfter?: number
): Promise<T> {
	const init: ApiRequest = { method, headers: { ...extraHeaders }, giveUpAfter };
	if (body !== undefined) {
		init.headers = { ...extraHeaders, 'Content-Type': 'application/json' };
		init.body = JSON.stringify(body);
	}
	const offlineCopy = auth && method === 'GET';
	let res: Response;
	let text: string | undefined;
	// Also of a change that is repeated when its answer does not come: one that breaks off is no answer.
	const readNow = method === 'GET' || !!giveUpAfter;
	try {
		res = auth ? await apiFetchAuth(path, init) : await apiFetch(path, init);
		if (readNow && res.ok) text = await readWithin(res);
	} catch (err) {
		if (!isNetworkError(err)) throw err;
		markOffline(); // also when the answer broke off in the middle
		if (offlineCopy) {
			const saved = await cacheGet<T>(path);
			if (saved) {
				markStale(saved.savedAt);
				return saved.body;
			}
			markMissed();
			throw err;
		}
		throw method === 'GET' ? err : offlineError();
	}
	if (auth && res.status === 401) throw sessionExpired();
	if (!res.ok) throw await apiError(res);
	const data = text === undefined ? await readBody<T>(res) : parseBody<T>(text);
	if (offlineCopy) void cachePut(path, data);
	return data;
}

/** Helper: POST JSON and return parsed response or throw */
export const apiPost = <T>(path: string, body: unknown) => call<T>(false, 'POST', path, body);
/** Helper: PUT JSON and return parsed response or throw */
export const apiPut = <T>(path: string, body: unknown) => call<T>(false, 'PUT', path, body);
/** Helper: DELETE and return void or throw */
export const apiDelete = async (path: string): Promise<void> => void (await call(false, 'DELETE', path));
/** Helper: GET and return parsed JSON or throw */
export const apiGet = <T>(path: string) => call<T>(false, 'GET', path);

// --- Auth token storage ---
/** Store the (short-lived) access token in localStorage so it survives reloads. */
export function setToken(token: string) {
	lastRefreshFailure = 0;
	lastRefreshTrouble = 0;
	setSignOutPending(false);
	if (typeof localStorage !== 'undefined') {
		localStorage.setItem('access_token', token);
	}
	if (typeof sessionStorage !== 'undefined') {
		sessionStorage.removeItem('access_token');
	}
}
export function getToken(): string | null {
	if (typeof localStorage !== 'undefined') {
		const token = localStorage.getItem('access_token');
		if (token) return token;
	}
	if (typeof sessionStorage !== 'undefined') {
		const token = sessionStorage.getItem('access_token');
		if (token && typeof localStorage !== 'undefined') {
			localStorage.setItem('access_token', token);
			sessionStorage.removeItem('access_token');
		}
		return token;
	}
	return null;
}
export function clearToken() {
	if (typeof localStorage !== 'undefined') localStorage.removeItem('access_token');
	if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('access_token');
}

// --- Whose session this page shows ---
// Windows share the token, so another account may sign in in one while the others still show the previous one.
let pageAccount: number | null = null;

/** The account this page shows (null: nobody yet). Requests are then sent only with that account's token. */
export function setPageAccount(userId: number | null): void {
	pageAccount = userId;
}

/** The account an access token belongs to; null when it cannot be read. */
export function tokenAccount(token: string | null): number | null {
	try {
		const payload = (token ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
		const { sub } = JSON.parse(atob(payload)) as { sub?: unknown };
		return Number.isInteger(Number(sub)) && Number(sub) > 0 ? Number(sub) : null;
	} catch {
		return null;
	}
}

/** True when another account than the one this page shows has signed in on this browser. */
export function otherAccountSignedIn(): boolean {
	const account = tokenAccount(getToken());
	return pageAccount !== null && account !== null && account !== pageAccount;
}

/** Ends a request of `account` when this page has signed out, or in as another one, since it began. */
function assertStill(account: number | null): void {
	if (account === null || pageAccount === account) return;
	throw pageAccount === null
		? new ApiError(t('errors.sessionExpired'), 401)
		: new ApiError(t('errors.accountChanged'), 409);
}

/** Start over as the account that is signed in now. */
export function switchAccount(): ApiError {
	if (typeof window !== 'undefined') window.location.reload();
	return new ApiError(t('errors.accountChanged'), 409);
}

// --- Session refresh ---
// The access token is short-lived (minutes). The long-lived credential is an
// httpOnly refresh cookie that scripts cannot read; the backend rotates it on use.
/**
 * `ok`: new access token; `rejected`: no valid session; `offline`: no answer; `unavailable`: an answer that says
 * nothing about the session (the server is restarting or busy, too many requests).
 */
export type RefreshResult = 'ok' | 'rejected' | 'offline' | 'unavailable';

let refreshInFlight: Promise<RefreshResult> | null = null;
/** Gives up the refresh under way: its answer, whenever it comes, must not open a session that has ended. */
let refreshStop: AbortController | null = null;

export function abandonRefresh(): void {
	refreshStop?.abort();
	refreshStop = null;
	refreshInFlight = null;
}
/**
 * When a refresh that gets no answer is given up. Callers stop waiting long before (`silenceLimit`), but the request goes on:
 * its answer carries the new cookie, and asking again with the old one would look like a stolen session.
 */
const REFRESH_LIMIT_MS = 60_000;

/** The refresh under way; `offline` when it stays without an answer. */
async function awaitRefresh(refresh: Promise<RefreshResult>): Promise<RefreshResult> {
	try {
		return await within(silenceLimit(), refresh);
	} catch (err) {
		if (!isNetworkError(err)) throw err;
		markOffline();
		return 'offline';
	}
}

let lastRefreshFailure = 0;
let lastRefreshTrouble = 0;

/**
 * Set while a sign-out has not reached the server yet (made offline). Until it has, the refresh cookie, which
 * scripts cannot delete, still works: it must not be used to sign in again.
 */
const SIGN_OUT_PENDING_KEY = 'noa.signOutPending';

export function signOutPending(): boolean {
	return typeof localStorage !== 'undefined' && localStorage.getItem(SIGN_OUT_PENDING_KEY) !== null;
}

function setSignOutPending(pending: boolean): void {
	if (typeof localStorage === 'undefined') return;
	try {
		if (pending) localStorage.setItem(SIGN_OUT_PENDING_KEY, '1');
		else localStorage.removeItem(SIGN_OUT_PENDING_KEY);
	} catch {
		// storage full or blocked: sign-out still works with a connection
	}
}

/**
 * Exchange the refresh cookie for a new access token. Concurrent callers share one
 * request (the cookie rotates, so parallel refreshes would race). Only `rejected`
 * means there is no valid session: `offline` and `unavailable` say nothing about it.
 */
export async function refreshAccessToken(): Promise<RefreshResult> {
	if (refreshInFlight) return awaitRefresh(refreshInFlight);
	if (signOutPending()) {
		await finishSignOut();
		return 'rejected';
	}
	if (Date.now() - lastRefreshTrouble < 3_000) return 'unavailable';
	// Don't hammer the server while logged out.
	if (Date.now() - lastRefreshFailure < 10_000) return 'rejected';
	const stop = new AbortController();
	const refresh = (async (): Promise<RefreshResult> => {
		let res: Response;
		try {
			res = await fetchWithin(
				`${API_BASE}/auth/refresh`,
				{ method: 'POST', credentials: 'include', signal: stop.signal },
				REFRESH_LIMIT_MS
			);
		} catch (err) {
			if (stop.signal.aborted) return 'rejected';
			if (isNetworkError(err)) markOffline();
			return 'offline';
		}
		markOnline();
		try {
			if (res.status === 401 || res.status === 403) {
				lastRefreshFailure = Date.now();
				return 'rejected';
			}
			const data = res.ok ? ((await res.json()) as { access_token?: string }) : {};
			if (data.access_token) {
				// Signed out while this was under way: do not bring the session back.
				if (stop.signal.aborted || signOutPending()) return 'rejected';
				setToken(data.access_token);
				return 'ok';
			}
		} catch {
			// not our API's answer (e.g. the page of a proxy or a hotel Wi-Fi)
		}
		if (stop.signal.aborted) return 'rejected';
		lastRefreshTrouble = Date.now();
		return 'unavailable';
	})().finally(() => {
		if (refreshInFlight === refresh) refreshInFlight = null;
	});
	refreshStop = stop;
	refreshInFlight = refresh;
	return awaitRefresh(refresh);
}

/**
 * Tell the server to end this session and drop the refresh cookie. Without a connection the sign-out is remembered
 * and finished later (`finishSignOut`); this browser does not use the session again in between.
 */
export async function endServerSession(): Promise<void> {
	setSignOutPending(true);
	// A refresh under way would set a new cookie after this one is dropped: wait for it a while, then give it up. The
	// server ends the session by the cookie before the last one too.
	if (refreshInFlight) await awaitRefresh(refreshInFlight);
	abandonRefresh();
	await finishSignOut();
}

/** Finish a sign-out the server has not confirmed yet, if there is one. */
export async function finishSignOut(): Promise<void> {
	if (!signOutPending()) return;
	try {
		const res = await fetchWithin(
			`${API_BASE}/auth/logout`,
			{ method: 'POST', credentials: 'include' },
			silenceLimit()
		);
		if (res.ok) setSignOutPending(false);
	} catch {
		// still offline
	}
}

/**
 * apiFetch with the Bearer token attached. If the access token is missing or has
 * expired, silently refreshes it from the cookie and retries once. When that cannot be decided right now, the
 * answer is not a 401 (which ends the session) but a 503, or a network error without a connection.
 */
export async function apiFetchAuth(path: string, options: ApiRequest = {}) {
	const isAuthEndpoint = path.startsWith('/auth/');
	const account = pageAccount;
	const send = async () => {
		// Never act for another account than the one on the screen.
		if (isApiUrl(path) && otherAccountSignedIn()) throw switchAccount();
		assertStill(account);
		const token = getToken();
		const headers = new Headers(options.headers); // accepts plain objects, arrays and Headers
		// The access token belongs to our API only: never send it to some other origin.
		if (token && isApiUrl(path)) headers.set('Authorization', `Bearer ${token}`);
		return apiFetch(path, { ...options, headers });
	};
	if (!getToken() && !isAuthEndpoint) await refreshAccessToken();
	let res = await send();
	if (res.status === 401 && !isAuthEndpoint) {
		assertStill(account);
		const refreshed = await refreshAccessToken();
		if (refreshed === 'ok') res = await send();
		else if (refreshed === 'offline') throw noAnswer();
		else if (refreshed === 'unavailable') return new Response(null, { status: 503 });
	}
	// An admin change needs the password again (step-up): ask for it, then send the request once more.
	if (path !== STEP_UP_PATH && (await needsStepUp(res)) && (await requestStepUp())) res = await send();
	// The account must set up 2FA first (e.g. a team just started requiring it): show the setup instead.
	if (await needsMfaEnrollment(res)) mfaGate.current = true;
	return res;
}

/**
 * Download an authenticated file. A plain <a href> cannot send the Bearer
 * header, so fetch it with auth, then hand the blob to the browser.
 */
export async function downloadAuthFile(path: string, filename: string): Promise<void> {
	const res = await apiFetchAuth(path);
	if (res.status === 401) throw sessionExpired();
	if (!res.ok) throw await apiError(res);
	saveFile(await res.blob(), filename);
}

/** Let the browser save a file made here. */
export function saveFile(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * A whole list, read page by page: `/tasks` and `/ideas` never return more than a page, so one read of them can leave
 * something out. `path` must not carry `page` or `limit`.
 */
export async function apiGetAll<T extends { id: number }>(path: string): Promise<T[]> {
	const all = new Map<number, T>();
	for (let page = 1; ; page++) {
		const rows = await apiGetAuth<T[]>(
			`${path}${path.includes('?') ? '&' : '?'}limit=${MAX_PAGE_SIZE}&page=${page}`
		);
		// By id: a task created meanwhile moves the pages, so one may come twice.
		for (const row of rows) all.set(row.id, row);
		if (rows.length < MAX_PAGE_SIZE) return [...all.values()];
	}
}

export const apiGetAuth = <T>(path: string) => call<T>(true, 'GET', path);
export const apiPostAuth = <T>(path: string, body: unknown) => call<T>(true, 'POST', path, body);
export const apiPutAuth = <T>(path: string, body: unknown) => call<T>(true, 'PUT', path, body);
export const apiPatchAuth = <T>(path: string, body: unknown) => call<T>(true, 'PATCH', path, body);
/**
 * A signed-in change that can be repeated safely, with its request headers (e.g. `Idempotency-Key`, see
 * `outbox.svelte.ts`): without an answer it is given up like one without a connection.
 */
export const apiSendAuth = <T>(
	method: string,
	path: string,
	body: unknown,
	headers: Record<string, string>
) => call<T>(true, method, path, body, headers, silenceLimit());
export const apiDeleteAuth = async (path: string): Promise<void> => void (await call(true, 'DELETE', path));
