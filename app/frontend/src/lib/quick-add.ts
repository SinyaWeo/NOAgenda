import {
	addDaysKey,
	dayKey,
	dayKeyOf,
	keyParts,
	keyToDate,
	timeOn,
	weekdayOfKey,
	type DayKey
} from '#lib/calendar.js';
import { labelNames } from '#lib/labels.js';

/** Longest task title the API accepts (TaskCreateDto.title). */
export const MAX_TASK_TITLE = 255;
/** One task title per non-empty line, trimmed. */
export function taskTitles(text: string): string[] {
	return text
		.split(/\r\n|\r|\n/)
		.map((l) => l.trim())
		.filter(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------
// Natural-language quick add: "Call Jan tomorrow 14:00 !3 #phone +Home every week".
// Keywords are understood in English and Czech whatever the UI language (diacritics optional).
// A token whose field is already set, or that names an unknown label or project, stays in the title;
// a leading backslash keeps a word literally ("\today").

/** The repeat rule a quick-add line asks for, as the API's task fields. */
export interface QuickRepeat {
	repeatMode: 'default' | 'weekly' | 'monthly';
	repeatAfter: number;
	/** ISO weekday ("1" = Monday) for "every monday"; null = the due date's weekday. */
	repeatWeekdays: string | null;
}

export interface QuickAddContext {
	now: Date;
	/** The user's zone (`userTimeZone()`): days and times are read on its wall clock. */
	timeZone: string;
	/** Built-in labels (`builtinKey`) match their title in any language; a personal label of the same name wins. */
	labels: readonly { id: number; title: string; builtinKey?: string | null }[];
	projects: readonly { id: number; name: string }[];
}

export interface QuickAddResult {
	title: string;
	/** ISO instant: the given time of day, or noon of the day for a whole day (as the date pickers store it). */
	dueDate: string | null;
	/** A time of day was given ("14:00", "3pm"); send it as `dueHasTime`. */
	dueHasTime: boolean;
	priority: number | null;
	labelIds: number[];
	projectId: number | null;
	repeat: QuickRepeat | null;
}

// The word lists are Maps: a plain object also "has" the words it inherits, such as "constructor".
type Unit = 'day' | 'week' | 'month' | 'year';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

const WEEKDAYS = new Map<string, number>(
	Object.entries({
		monday: 1,
		tuesday: 2,
		wednesday: 3,
		thursday: 4,
		friday: 5,
		saturday: 6,
		sunday: 7,
		pondeli: 1,
		utery: 2,
		streda: 3,
		stredu: 3,
		ctvrtek: 4,
		patek: 5,
		sobota: 6,
		sobotu: 6,
		nedele: 7,
		nedeli: 7
	})
);

const UNITS = new Map<string, Unit>(
	Object.entries({
		day: 'day',
		days: 'day',
		den: 'day',
		dny: 'day',
		dni: 'day',
		dnu: 'day',
		week: 'week',
		weeks: 'week',
		tyden: 'week',
		tydny: 'week',
		tydnu: 'week',
		tydne: 'week',
		month: 'month',
		months: 'month',
		mesic: 'month',
		mesice: 'month',
		mesicu: 'month',
		year: 'year',
		years: 'year',
		rok: 'year',
		roky: 'year',
		let: 'year'
	})
);

const RELATIVE_DAYS = new Map<string, number>(
	Object.entries({ today: 0, dnes: 0, tomorrow: 1, zitra: 1, pozitri: 2 })
);
/** Weekdays as they follow "do" (by): "do pátku". */
const WEEKDAYS_AFTER_DO = new Map<string, number>(
	Object.entries({ pondeli: 1, utery: 2, stredy: 3, ctvrtka: 4, patku: 5, soboty: 6, nedele: 7 })
);
/** Months as they stand after a day: "5 March", "5 Mar", "5. března". */
const MONTHS = new Map<string, number>(
	[
		['january', 'jan', 'ledna'],
		['february', 'feb', 'unora'],
		['march', 'mar', 'brezna'],
		['april', 'apr', 'dubna'],
		['may', 'kvetna'],
		['june', 'jun', 'cervna'],
		['july', 'jul', 'cervence'],
		['august', 'aug', 'srpna'],
		['september', 'sep', 'sept', 'zari'],
		['october', 'oct', 'rijna'],
		['november', 'nov', 'listopadu'],
		['december', 'dec', 'prosince']
	].flatMap((names, i) => names.map((name): [string, number] => [name, i + 1]))
);
/** Months that may also come first ("March 5"). Not the Czech ones and not "Jan", which is a name too. */
const MONTH_FIRST =
	/^(january|feb|february|mar|march|apr|april|may|june?|july?|aug|august|sept?|september|oct|october|nov|november|dec|december)$/;
/** These also describe a thing ("Weekly report"): they repeat a task only where no plain word follows them. */
const REPEAT_ADJECTIVES = new Set(['daily', 'weekly', 'monthly', 'yearly', 'annually']);
const HOURS = new Set(['hodin', 'hodiny', 'hodinu', 'hod', 'h', "o'clock", 'o’clock']);
const REPEAT_WORDS = new Map<string, Unit>(
	Object.entries({
		daily: 'day',
		weekly: 'week',
		monthly: 'month',
		yearly: 'year',
		annually: 'year',
		denne: 'day',
		mesicne: 'month',
		rocne: 'year'
	})
);
const EVERY = new Set(['every', 'kazdy', 'kazdou', 'kazde', 'kazdych']);
const NEXT = new Set(['next', 'pristi']);
const IN = new Set(['in', 'za']);
const ONE = new Set(['a', 'an', 'one', 'jeden', 'jednu']);
const ON = new Set(['on', 'v', 've']);
const AT = new Set(['at', 'v', 've', 'o']);
/** Until when: "by friday". The Czech "do" is read only before Czech words and dates ("things to do tomorrow"). */
const BY = new Set(['by']);

const isoWeekday = (key: DayKey) => weekdayOfKey(key) || 7;

function addMonthsKey(key: DayKey, months: number): DayKey {
	const { year, month, day } = keyParts(key);
	const first = new Date(Date.UTC(year, month - 1 + months, 1));
	const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
	return dayKey(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(day, last));
}

function shift(key: DayKey, unit: Unit, n: number): DayKey {
	if (unit === 'day') return addDaysKey(key, n);
	if (unit === 'week') return addDaysKey(key, 7 * n);
	return addMonthsKey(key, unit === 'year' ? 12 * n : n);
}

/** The next day with this ISO weekday, today included unless `excludeToday`. */
function upcoming(today: DayKey, weekday: number, excludeToday = false): DayKey {
	let diff = (weekday - isoWeekday(today) + 7) % 7;
	if (diff === 0 && excludeToday) diff = 7;
	return addDaysKey(today, diff);
}

/** A real calendar day, or null for "31.2.". */
function validDay(year: number, month: number, day: number): DayKey | null {
	const key = dayKey(year, month, day);
	const p = keyParts(key);
	return p.year === year && p.month === month && p.day === day ? key : null;
}

/** The first day from `today` on with this day and month (29 February: the next leap year), or null for "31.2.". */
function nextDay(today: DayKey, month: number, day: number): DayKey | null {
	const { year } = keyParts(today);
	for (let y = year; y <= year + 8; y++) {
		const key = validDay(y, month, day);
		if (key && key >= today) return key;
	}
	return null;
}

function count(word: string): number | null {
	if (!/^\d{1,3}$/.test(word)) return null;
	const n = Number(word);
	return n >= 1 ? n : null;
}

function repeatEvery(unit: Unit, every: number): QuickRepeat {
	if (unit === 'day') return { repeatMode: 'default', repeatAfter: every, repeatWeekdays: null };
	if (unit === 'week') return { repeatMode: 'weekly', repeatAfter: every, repeatWeekdays: null };
	return { repeatMode: 'monthly', repeatAfter: unit === 'year' ? 12 * every : every, repeatWeekdays: null };
}

function stripQuotes(s: string): string {
	return s.startsWith('"') && s.endsWith('"') && s.length >= 2 ? s.slice(1, -1) : s;
}

/** Parse one quick-add line. Pure: everything it needs comes in `ctx`. */
export function parseQuickAdd(line: string, ctx: QuickAddContext): QuickAddResult {
	const words = line.match(/\\?[+#]"[^"]*"|\S+/g) ?? [];
	const used = words.map(() => false);
	const today = dayKeyOf(ctx.now, ctx.timeZone);
	/** A word as the lists have it: no case, no accents, no punctuation after it ("tomorrow.", "12.3.,"). */
	const at = (i: number) =>
		norm(words[i] ?? '')
			.replace(/[,;:!?]+$/, '')
			.replace(/(?<=\p{L})\.+$/u, '');

	// One object, not `let`s: TypeScript does not see assignments made inside the helpers below.
	const s: {
		day: DayKey | null;
		/** Named only by weekday, so a time already past today means that weekday next week: 7 days on. */
		step: number;
		time: { hour: number; minute: number } | null;
		priority: number | null;
		projectId: number | null;
		repeat: QuickRepeat | null;
		repeatWeekday: number | null;
		labelIds: number[];
	} = {
		day: null,
		step: 0,
		time: null,
		priority: null,
		projectId: null,
		repeat: null,
		repeatWeekday: null,
		labelIds: []
	};

	/** "14:00", "9:30", "3pm", "11:15am", also with "hodin" after it. */
	const parseTime = (i: number): number => {
		const w = at(i).replace(/\.$/, '');
		let m = /^(\d{1,2}):(\d{2})$/.exec(w);
		let hour: number;
		let minute: number;
		if (m) {
			hour = Number(m[1]);
			minute = Number(m[2]);
		} else {
			m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/.exec(w);
			if (!m) return 0;
			hour = Number(m[1]);
			minute = Number(m[2] ?? 0);
			if (hour < 1 || hour > 12) return 0;
			hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0);
		}
		if (hour > 23 || minute > 59) return 0;
		s.time = { hour, minute };
		return HOURS.has(at(i + 1)) ? 2 : 1;
	};

	/** What is a time only after "at" or "v": "v 9 hodin", "v 14.30", "at 9 o'clock". */
	const parseTimeAfterAt = (i: number): number => {
		const m = /^(\d{1,2})(?:\.(\d{2})|(h))?$/.exec(at(i));
		if (!m) return 0;
		const named = HOURS.has(at(i + 1));
		const hour = Number(m[1]);
		const minute = Number(m[2] ?? 0);
		if ((!m[2] && !m[3] && !named) || hour > 23 || minute > 59) return 0;
		s.time = { hour, minute };
		return named ? 2 : 1;
	};

	/** A day and month without a year (or with it, in the word at `yearAt`): how many words, or 0. */
	const takeDay = (day: number, month: number, yearAt: number): number => {
		const year = /^(\d{4})\.?$/.exec(at(yearAt))?.[1];
		const inYear =
			year && Number(year) >= 1900 && Number(year) <= 2200 ? validDay(Number(year), month, day) : null;
		s.day = inYear ?? nextDay(today, month, day);
		return inYear ? 1 : 0;
	};

	/** "12. 3.", "12. 3. 2027", "5 March", "5. března", "March 5th". */
	const parseSpacedDate = (i: number): number => {
		const day = /^(\d{1,2})(?:\.|st|nd|rd|th)?$/.exec(at(i))?.[1];
		if (day) {
			const month = MONTHS.get(at(i + 1));
			if (month) {
				const n = takeDay(Number(day), month, i + 2);
				return s.day ? 2 + n : 0;
			}
			const numbers = /^(\d{1,2})\.(\d{4})?$/.exec(at(i + 1));
			if (!/^\d{1,2}\.$/.test(at(i)) || !numbers) return 0;
			if (numbers[2]) {
				s.day = validDay(Number(numbers[2]), Number(numbers[1]), Number(day));
				return s.day ? 2 : 0;
			}
			const n = takeDay(Number(day), Number(numbers[1]), i + 2);
			return s.day ? 2 + n : 0;
		}
		// "May 5", but not "may 5": that is the verb.
		if (!MONTH_FIRST.test(at(i)) || (at(i) === 'may' && !words[i].startsWith('M'))) return 0;
		const after = /^(\d{1,2})(?:st|nd|rd|th)?\.?$/.exec(at(i + 1))?.[1];
		if (!after) return 0;
		const n = takeDay(Number(after), MONTHS.get(at(i)) as number, i + 2);
		return s.day ? 2 + n : 0;
	};

	const parseDate = (i: number): number => {
		const w = at(i);
		const the = w === 'the' ? 1 : 0;
		if (at(i + the) === 'day' && at(i + the + 1) === 'after' && at(i + the + 2) === 'tomorrow') {
			s.day = addDaysKey(today, 2);
			return the + 3;
		}
		const relative = RELATIVE_DAYS.get(w);
		if (relative !== undefined) {
			s.day = addDaysKey(today, relative);
			return 1;
		}
		const weekday = WEEKDAYS.get(w);
		if (weekday) {
			s.day = upcoming(today, weekday);
			s.step = 7;
			return 1;
		}
		if (NEXT.has(w)) {
			const nx = at(i + 1);
			const nextWeekday = WEEKDAYS.get(nx);
			if (nextWeekday) s.day = upcoming(today, nextWeekday, true);
			else if (UNITS.get(nx) === 'week') s.day = addDaysKey(today, 8 - isoWeekday(today));
			else if (UNITS.get(nx) === 'month')
				s.day = addMonthsKey(dayKey(keyParts(today).year, keyParts(today).month, 1), 1);
			else return 0;
			return 2;
		}
		if (IN.has(w)) {
			let k = 1;
			let n = 1;
			const c = count(at(i + 1));
			if (c !== null) {
				n = c;
				k = 2;
			} else if (ONE.has(at(i + 1))) k = 2;
			const unit = UNITS.get(at(i + k));
			if (!unit) return 0;
			s.day = shift(today, unit, n);
			return k + 1;
		}
		let m = /^(\d{4})-(\d{2})-(\d{2})\.?$/.exec(w);
		if (m) {
			s.day = validDay(Number(m[1]), Number(m[2]), Number(m[3]));
			return s.day ? 1 : 0;
		}
		m = /^(\d{1,2})\.(\d{1,2})\.(?:(\d{4})\.?)?$/.exec(w);
		if (m) {
			// "12.3." without a year means the next 12 March.
			s.day = m[3]
				? validDay(Number(m[3]), Number(m[2]), Number(m[1]))
				: nextDay(today, Number(m[2]), Number(m[1]));
			return s.day ? 1 : 0;
		}
		return parseSpacedDate(i);
	};

	/** A day with the word that leads to it: "on friday", "by tomorrow", "do pátku", "do 12.3.". */
	const parseLedDate = (i: number): number => {
		const w = at(i);
		const next = at(i + 1);
		if (BY.has(w) || (ON.has(w) && (WEEKDAYS.has(next) || (w === 'on' && !IN.has(next))))) {
			const n = parseDate(i + 1);
			return n && n + 1;
		}
		if (w !== 'do' || at(i - 1) === 'to') return 0;
		const weekday = WEEKDAYS_AFTER_DO.get(next);
		if (weekday) {
			s.day = upcoming(today, weekday);
			s.step = 7;
			return 2;
		}
		if (!/^(dnes|zitra|pozitri|\d.*)$/.test(next)) return 0;
		const n = parseDate(i + 1);
		return n && n + 1;
	};

	/** "týdně" (weekly) without its accents is also "týdne" (weeks), as in "3 týdne": only then does the number decide. */
	const isWeeklyInCzech = (i: number): boolean => {
		const word = (words[i] ?? '').toLowerCase().normalize('NFC');
		return word === 'týdně' || (word === 'tydne' && !/^\d+$/.test(words[i - 1] ?? ''));
	};

	/** The last "daily", "weekly", … of the line that may be its repeat rule. */
	let adjective = null as { at: number; unit: Unit } | null;

	const parseRepeat = (i: number): number => {
		const w = at(i);
		let unit = isWeeklyInCzech(i) ? 'week' : REPEAT_WORDS.get(w);
		let every = 1;
		let k = 1;
		if (unit && REPEAT_ADJECTIVES.has(w)) {
			adjective = { at: i, unit }; // decided once it is known what follows it
			return 0;
		}
		if (!unit) {
			if (!EVERY.has(w)) return 0;
			const c = count(at(i + 1));
			if (c !== null) {
				every = c;
				k = 2;
			}
			unit = UNITS.get(at(i + k));
			if (!unit) {
				const wd = WEEKDAYS.get(at(i + k));
				if (!wd || every !== 1) return 0;
				s.repeat = { repeatMode: 'weekly', repeatAfter: 1, repeatWeekdays: String(wd) };
				s.repeatWeekday = wd;
				return k + 1;
			}
			k++;
		}
		s.repeat = repeatEvery(unit, every);
		return k;
	};

	const tryAt = (i: number): number => {
		const raw = words[i];
		const pri = /^!([1-5])$/.exec(raw);
		if (pri) {
			if (s.priority !== null) return 0;
			s.priority = Number(pri[1]);
			return 1;
		}
		if (raw.length > 1 && raw.startsWith('#')) {
			const name = norm(stripQuotes(raw.slice(1)));
			const label =
				ctx.labels.find((l) => !l.builtinKey && norm(l.title) === name) ??
				ctx.labels.find((l) => l.builtinKey && labelNames(l).some((n) => norm(n) === name));
			if (!label || s.labelIds.includes(label.id)) return 0;
			s.labelIds.push(label.id);
			return 1;
		}
		if (raw.length > 1 && raw.startsWith('+')) {
			if (s.projectId !== null) return 0;
			const name = norm(stripQuotes(raw.slice(1)));
			const project = ctx.projects.find((p) => norm(p.name) === name);
			if (!project) return 0;
			s.projectId = project.id;
			return 1;
		}
		if (!s.repeat) {
			const n = parseRepeat(i);
			if (n) return n;
		}
		if (!s.day) {
			const n = parseDate(i) || parseLedDate(i);
			if (n) return n;
		}
		if (!s.time) {
			const n = parseTime(i);
			if (n) return n;
			const led = AT.has(at(i)) ? parseTime(i + 1) || (at(i) !== 'o' && parseTimeAfterAt(i + 1)) : 0;
			if (led) return led + 1;
		}
		return 0;
	};

	for (let i = 0; i < words.length;) {
		if (words[i].startsWith('\\') && words[i].length > 1) {
			words[i] = words[i].slice(1);
			i++;
			continue;
		}
		const n = tryAt(i);
		if (!n) {
			i++;
			continue;
		}
		for (let k = i; k < i + n; k++) used[k] = true;
		i += n;
	}

	if (!s.repeat && adjective && (adjective.at === words.length - 1 || used[adjective.at + 1])) {
		s.repeat = repeatEvery(adjective.unit, 1);
		used[adjective.at] = true;
	}

	const clock = s.time;
	// "Every monday" with a day that is no Monday starts on the first one after it.
	if (s.day && s.repeatWeekday) s.day = upcoming(s.day, s.repeatWeekday);
	// Without a day it is today, or the weekday a repeat names.
	if (!s.day && s.repeatWeekday) {
		s.day = upcoming(today, s.repeatWeekday);
		s.step = 7;
	} else if (!s.day && (s.repeat || clock)) {
		s.day = today;
		s.step = 1;
	}
	// A time that has passed today means the next such day, unless today itself was asked for.
	if (clock && s.day === today && s.step && timeOn(today, clock.hour, clock.minute, ctx.timeZone) <= ctx.now)
		s.day = addDaysKey(today, s.step);
	const due = s.day
		? clock
			? timeOn(s.day, clock.hour, clock.minute, ctx.timeZone)
			: keyToDate(s.day)
		: null;

	const title = words
		.filter((_, i) => !used[i])
		.join(' ')
		// What stood before a date that was taken out: "Call Jan, tomorrow".
		.replace(used.at(-1) ? /[\s,;]+$/ : /$/, '')
		.trim();
	return {
		title: title || line.trim(),
		dueDate: due ? due.toISOString() : null,
		dueHasTime: !!clock && !!due,
		priority: s.priority,
		labelIds: s.labelIds,
		projectId: s.projectId,
		repeat: s.repeat
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Suggestions while typing: "!" offers the priorities, "#" the user's labels, "+" the projects.

/** The `!…`, `#…` or `+…` word the caret is in; `start`/`end` cover the whole word, `query` is what follows the sign. */
export interface QuickToken {
	trigger: '!' | '#' | '+';
	query: string;
	start: number;
	end: number;
}

/**
 * The priority, label or project token being typed at `caret`, or null. `#"two words` / `+"two words`
 * (quote still open) count as one. A lone sign followed by a space is no token, so it stays plain text.
 */
export function tokenAtCaret(text: string, caret: number): QuickToken | null {
	const m = /(^|\s)(\\?)([!#+])("[^"\n]*|\S*)$/.exec(text.slice(0, caret));
	if (!m || m[2]) return null;
	const trigger = m[3] as QuickToken['trigger'];
	const start = m.index + m[1].length;
	const quoted = trigger !== '!' && m[4].startsWith('"');
	const rest = text.slice(caret);
	const tail = (quoted ? /^[^"\n]*"?/ : /^\S*/).exec(rest)?.[0] ?? '';
	const word = text.slice(start + 1, caret + tail.length);
	const query = quoted ? word.slice(1).replace(/"$/, '') : word;
	return { trigger, query, start, end: caret + tail.length };
}

/** Priorities 1–5 whose number is the query or whose name starts with it. */
export function prioritySuggestions(query: string, name: (priority: number) => string): number[] {
	const q = norm(query.trim());
	return [1, 2, 3, 4, 5].filter((p) => !q || String(p) === q || norm(name(p)).startsWith(q));
}

/** Items any of whose names contain the query (accents and case ignored), those with a name starting with it first. */
function matchByNames<T>(items: readonly T[], names: (item: T) => string[], query: string): T[] {
	const q = norm(query.trim());
	const rank = (item: T): number => {
		const all = names(item).map(norm);
		if (all.some((n) => n.startsWith(q))) return 0;
		return all.some((n) => n.includes(q)) ? 1 : -1;
	};
	return items
		.map((item) => ({ item, r: rank(item) }))
		.filter((x) => x.r >= 0)
		.sort((a, b) => a.r - b.r)
		.map((x) => x.item);
}

/** Labels matching the query by any of their names (built-ins: in every language), minus `exclude`. */
export function labelSuggestions<L extends { id: number; title: string; builtinKey?: string | null }>(
	labels: readonly L[],
	query: string,
	exclude: readonly number[] = []
): L[] {
	return matchByNames(
		labels.filter((l) => !exclude.includes(l.id)),
		labelNames,
		query
	);
}

/** Projects whose name matches the query. */
export function projectSuggestions<P extends { id: number; name: string }>(
	projects: readonly P[],
	query: string
): P[] {
	return matchByNames(
		projects.filter((p) => p.name),
		(p) => [p.name],
		query
	);
}

/** The text that names a label (`#`) or project (`+`) in quick add, quoted when the name has a space. */
export function nameToken(sign: '#' | '+', name: string): string {
	return /\s/.test(name) ? `${sign}"${name}"` : `${sign}${name}`;
}

/**
 * Projects as quick add knows them: by name, those that share one with the projects above it ("Garden / Shed"),
 * and by number where even that is the same. So a name always means one project, never silently the first.
 */
export function projectChoices(
	projects: readonly { id: number; name?: string | null; parentId?: number | null }[]
): { id: number; name: string }[] {
	const byId = new Map(projects.map((p) => [p.id, p]));
	const repeated = (names: string[]) => {
		const seen = new Set<string>();
		return new Set(names.map(norm).filter((n) => seen.size === seen.add(n).size));
	};
	const path = (id: number): string => {
		const names: string[] = [];
		const seen = new Set<number>();
		for (
			let p = byId.get(id);
			p && !seen.has(p.id);
			p = p.parentId != null ? byId.get(p.parentId) : undefined
		) {
			seen.add(p.id);
			names.unshift(p.name ?? '');
		}
		return names.join(' / ');
	};
	const plain = repeated(projects.map((p) => p.name ?? ''));
	const named = projects.map((p) => ({
		id: p.id,
		name: plain.has(norm(p.name ?? '')) ? path(p.id) : (p.name ?? '')
	}));
	const still = repeated(named.map((p) => p.name));
	return named.map((p) =>
		p.name && still.has(norm(p.name)) ? { id: p.id, name: `${p.name} (#${p.id})` } : p
	);
}

/** Labels the caret's line already names, not counting the token being typed. */
export function usedLabelIds(text: string, token: QuickToken, labels: QuickAddContext['labels']): number[] {
	const lineStart = text.lastIndexOf('\n', token.start - 1) + 1;
	const next = text.indexOf('\n', token.end);
	const lineEnd = next === -1 ? text.length : next;
	const line = text.slice(lineStart, token.start) + text.slice(token.end, lineEnd);
	return parseQuickAdd(line, { now: new Date(), timeZone: 'UTC', labels, projects: [] }).labelIds;
}

/** Replace the token with `insert` plus one space; the caret goes after that space. */
export function applySuggestion(
	text: string,
	token: QuickToken,
	insert: string
): { text: string; caret: number } {
	const before = text.slice(0, token.start) + insert;
	const after = text.slice(token.end);
	return { text: before + (/^[ \t]/.test(after) ? '' : ' ') + after, caret: before.length + 1 };
}
