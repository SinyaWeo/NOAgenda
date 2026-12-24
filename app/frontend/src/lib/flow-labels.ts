import type { AriaLabelConfig } from '@xyflow/svelte';
import { t } from '#lib/i18n/index.js';

/** The mind map library's built-in texts (buttons, keyboard help for screen readers) in the current language. */
export const flowLabels = (): Partial<AriaLabelConfig> => ({
	'node.a11yDescription.default': t('views.mindmap.a11y.node'),
	'node.a11yDescription.keyboardDisabled': t('views.mindmap.a11y.node'),
	'node.a11yDescription.ariaLiveMessage': ({ x, y }) => t('views.mindmap.a11y.moved', { x, y }),
	'edge.a11yDescription.default': t('views.mindmap.a11y.edge'),
	'controls.ariaLabel': t('views.mindmap.a11y.controls'),
	'controls.zoomIn.ariaLabel': t('views.mindmap.a11y.zoomIn'),
	'controls.zoomOut.ariaLabel': t('views.mindmap.a11y.zoomOut'),
	'controls.fitView.ariaLabel': t('views.mindmap.a11y.fitView'),
	'controls.interactive.ariaLabel': t('views.mindmap.a11y.interactive'),
	'handle.ariaLabel': t('views.mindmap.a11y.handle')
});
