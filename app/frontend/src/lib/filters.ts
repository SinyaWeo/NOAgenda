import { addDaysKey, dayBounds, dayKeyOf } from '#lib/calendar.js';
import type { DuePreset, FilterCriteria } from '#lib/types.js';
import { t } from '#lib/i18n/translate.js';
import type { MessageKey } from '#lib/i18n/messages/index.js';

const DUE_PRESETS: readonly DuePreset[] = ['overdue', 'today', 'week', 'month', 'none'];

/** How many days after today each due preset reaches. */
const DAYS_AHEAD: Partial<Record<string, number>> = { today: 0, week: 7, month: 30 };

/**
 * Map saved-filter criteria to GET /tasks query parameters.
 *
 * `due: 'none'` (tasks WITHOUT a due date) has no server parameter, so nothing is added for it
 * here: callers must request the list and keep only the tasks with `!dueDate` themselves
 * (see `needsClientDueFilter`). Days are those of `timeZone` (`userTimeZone()`), whatever zone the browser is in. Sorting and paging are the caller's business.
 */
export function criteriaToQuery(
	criteria: FilterCriteria,
	timeZone: string,
	now: Date = new Date()
): URLSearchParams {
	const q = new URLSearchParams();
	if (criteria.status) q.set('status', criteria.status);
	if (criteria.priority !== undefined && criteria.priority !== null)
		q.set('priority', String(criteria.priority));
	if (criteria.projectId !== undefined && criteria.projectId !== null) {
		q.set('projectId', String(criteria.projectId));
		// A subtask belongs to the project as much as the task it is part of.
		q.set('includeSubtasks', 'true');
	}
	if (criteria.search && criteria.search.trim()) q.set('search', criteria.search.trim());
	if (criteria.hideDone) q.set('excludeDone', 'true');
	if (criteria.due === 'overdue') {
		// The API applies the day rule: a whole-day task is overdue only once its day has ended.
		q.set('overdue', 'true');
		q.set('excludeDone', 'true');
	}
	const ahead = criteria.due ? DAYS_AHEAD[criteria.due] : undefined;
	if (ahead !== undefined) {
		const today = dayKeyOf(now, timeZone);
		q.set('dueAfter', dayBounds(today, timeZone).start.toISOString());
		q.set('dueBefore', dayBounds(addDaysKey(today, ahead), timeZone).end.toISOString());
	}
	return q;
}

/** Longest search text the API takes. */
export const MAX_SEARCH = 100;

/** Criteria given in a link to the task list: `?search=` ("show all results") and `?due=` (the dashboard). */
export function criteriaFromParams(params: Pick<URLSearchParams, 'get'>): FilterCriteria {
	const due = DUE_PRESETS.find((d) => d === params.get('due'));
	return cleanCriteria({ search: params.get('search')?.trim().slice(0, MAX_SEARCH), due });
}

/** True when the criteria cannot be fully expressed as server params (tasks without a due date). */
export function needsClientDueFilter(criteria: FilterCriteria): boolean {
	return criteria.due === 'none';
}

/** Translated text for a dynamic key; unknown values (e.g. a status added later) fall back to the raw value. */
function lookup(key: string, fallback: string): string {
	const text = t(key as MessageKey);
	return text === key ? fallback : text;
}

/** The name of a project; null: it is deleted or out of the viewer's reach; undefined: not known (yet). */
export type ProjectNameOf = (id: number) => string | null | undefined;

/**
 * Short human-readable chips for the criteria, in the current language, e.g. ["Status: Open", "Due: next 7 days"].
 * `projectName` comes from `loadFilterProjects`. */
export function describeCriteria(
	c: FilterCriteria | null | undefined,
	projectName: ProjectNameOf = () => undefined
): string[] {
	if (!c) return [];
	const chips: string[] = [];
	if (c.status)
		chips.push(t('filters.chip.status', { value: lookup(`common.status.${c.status}`, c.status) }));
	if (c.priority !== undefined && c.priority !== null)
		chips.push(
			t('filters.chip.priority', { value: lookup(`common.priority.${c.priority}`, String(c.priority)) })
		);
	if (c.projectId !== undefined && c.projectId !== null) {
		const name = projectName(c.projectId);
		if (name === null) chips.push(t('filters.chip.projectGone'));
		else if (name) chips.push(t('filters.chip.project', { name }));
		else chips.push(t('filters.chip.projectId', { id: c.projectId }));
	}
	if (c.search && c.search.trim()) chips.push(t('filters.chip.search', { value: c.search.trim() }));
	if (c.due) chips.push(t('filters.chip.due', { value: lookup(`filters.due.${c.due}`, c.due) }));
	if (c.hideDone) chips.push(t('filters.chip.hideDone'));
	return chips;
}

/** Drop empty values so only meaningful keys are sent to the backend (it rejects unknown keys). */
export function cleanCriteria(c: FilterCriteria): FilterCriteria {
	const out: FilterCriteria = {};
	if (c.status) out.status = c.status;
	if (c.priority !== undefined && c.priority !== null && !Number.isNaN(c.priority)) out.priority = c.priority;
	if (c.projectId !== undefined && c.projectId !== null && !Number.isNaN(c.projectId))
		out.projectId = c.projectId;
	if (c.search && c.search.trim()) out.search = c.search.trim();
	if (c.due) out.due = c.due;
	if (c.hideDone) out.hideDone = true;
	return out;
}
