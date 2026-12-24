export type ToastType = 'success' | 'error' | 'info';

/** A button in the toast, e.g. Undo. Running it dismisses the toast. */
export interface ToastAction {
	label: string;
	run: () => void | Promise<void>;
}

export interface ToastItem {
	id: number;
	message: string;
	type: ToastType;
	/** Milliseconds on screen; `null` stays until it is closed. */
	duration: number | null;
	action?: ToastAction;
}

/** More than this and the oldest makes room: errors do not go away by themselves. */
const MAX_TOASTS = 5;

let nextId = 0;
let held = false;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

/** The toasts on screen, oldest first (rendered once by `Toast.svelte`). */
export const toasts = $state<ToastItem[]>([]);

/** Remove a toast now and cancel its pending auto-dismiss timer. */
export function dismissToast(id: number): void {
	const timer = timers.get(id);
	if (timer !== undefined) {
		clearTimeout(timer);
		timers.delete(id);
	}
	const index = toasts.findIndex((t) => t.id === id);
	if (index !== -1) toasts.splice(index, 1);
	if (toasts.length === 0) held = false;
}

function startTimer({ id, duration }: ToastItem): void {
	if (held || duration === null) return;
	timers.set(
		id,
		setTimeout(() => dismissToast(id), duration)
	);
}

/** Keep every toast while someone points at one or has the focus in it. */
export function holdToasts(): void {
	held = true;
	for (const timer of timers.values()) clearTimeout(timer);
	timers.clear();
}

/** They have left: each toast gets its whole time again. */
export function releaseToasts(): void {
	if (!held) return;
	held = false;
	for (const toast of toasts) startTimer(toast);
}

/**
 * Show a toast and return its id (for `dismissToast`). With an `action`, the toast stays longer by default
 * (8 s) so there is time to use it, and an error stays until it is closed. The same message again replaces the
 * one on screen.
 */
export function showToast(
	message: string,
	type: ToastType = 'success',
	duration?: number,
	action?: ToastAction
): number {
	const id = ++nextId;
	const same = toasts.find((t) => t.message === message && t.type === type);
	if (same) dismissToast(same.id);
	if (toasts.length >= MAX_TOASTS) dismissToast(toasts[0].id);
	const toast: ToastItem = {
		id,
		message,
		type,
		duration: duration ?? (type === 'error' ? null : action ? 8000 : 3000),
		...(action ? { action } : {})
	};
	toasts.push(toast);
	startTimer(toast);
	return id;
}
