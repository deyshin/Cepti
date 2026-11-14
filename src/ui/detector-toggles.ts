import { updateSettings } from '@/lib/ext-storage';
import type { Settings } from '@/lib/settings';
import { h } from '@/overlay/finding-item';
import type { DetectorMeta } from '@/rules';
import type { DetectorId } from '@/types';

/**
 * The list of detector switches, shared by the popup and the options page.
 * Each switch is a native checkbox with a label, so it works with every input
 * method and announces its own state.
 */
export function renderDetectorToggles(
  container: HTMLElement,
  metas: DetectorMeta[],
  settings: Settings,
  onChanged: (settings: Settings) => void,
): void {
  const doc = container.ownerDocument;
  container.replaceChildren(
    ...metas.map((meta) => {
      const id = `detector-${meta.id}`;
      const input = h(doc, 'input', { type: 'checkbox', id, 'data-detector': meta.id });
      input.checked = settings.detectors[meta.id];
      input.addEventListener('change', () => {
        void setDetector(meta.id, input.checked).then(onChanged);
      });
      return h(
        doc,
        'div',
        { class: 'check' },
        input,
        h(
          doc,
          'label',
          { for: id },
          h(doc, 'span', { class: 'name' }, meta.title),
          h(doc, 'span', { class: 'desc' }, meta.summary),
        ),
      );
    }),
  );
}

/** Brings the switches in line with settings changed elsewhere, without rebuilding them. */
export function syncDetectorToggles(container: HTMLElement, settings: Settings): void {
  for (const input of Array.from(container.querySelectorAll<HTMLInputElement>('input[data-detector]'))) {
    const id = input.getAttribute('data-detector') as DetectorId;
    if (input.checked !== settings.detectors[id]) input.checked = settings.detectors[id];
  }
}

function setDetector(id: DetectorId, on: boolean): Promise<Settings> {
  return updateSettings((current) => ({ ...current, detectors: { ...current.detectors, [id]: on } }));
}
