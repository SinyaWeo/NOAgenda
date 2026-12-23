/**
 * Curated development milestones, newest first, starting with version 1.0.0. Texts:
 * auth.about.timeline.<id>.title/.body (en + cs). The About page shows the section only when there are entries.
 */
export interface TimelineEntry {
	id: string;
	/** ISO date (yyyy-mm-dd) */
	date: string;
}

export const TIMELINE: readonly TimelineEntry[] = [{ id: 'v1', date: '2026-12-23' }];
