/**
 * The fields of a form that differ from what was loaded. Send only these: a field sent back unchanged would undo
 * what somebody else saved in it while the form was open.
 */
export function changedFields<T extends Record<string, unknown>>(loaded: T, now: T): Partial<T> {
	return Object.fromEntries(
		Object.entries(now).filter(([key, value]) => value !== loaded[key])
	) as Partial<T>;
}
