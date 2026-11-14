import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRODUCT_NAME } from '@/brand';
import { Controller } from '@/content/controller';
import { textContrast } from '@/lib/color';
import { ATTR_UI, OVERLAY_TAG } from '@/lib/ns';
import { defaultSettings, withHost, type Settings } from '@/lib/settings';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures } from './helpers/fixture';

const controllers: Controller[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.stop();
  removeAllFixtures();
});

function start(doc: Document, settings: Settings = defaultSettings(), hostname = 'shop.example') {
  const counts: number[] = [];
  const controller = new Controller({
    doc,
    rules: loadRules(),
    settings,
    hostname,
    hooks: { onCount: (count) => counts.push(count) },
  });
  controllers.push(controller);
  controller.start();
  return { controller, counts };
}

/** The overlay's shadow root, or null when there is no overlay. */
function ui(doc: Document): ShadowRoot | null {
  return doc.querySelector(OVERLAY_TAG)?.shadowRoot ?? null;
}

function button(root: ShadowRoot, action: string, id?: string): HTMLButtonElement {
  const selector = id ? `[data-action="${action}"][data-id="${id}"]` : `[data-action="${action}"]`;
  const found = root.querySelector<HTMLButtonElement>(selector);
  if (!found) throw new Error(`no button for ${selector}`);
  return found;
}

function key(target: Element, name: string): void {
  const view = target.ownerDocument.defaultView as Window & typeof globalThis;
  target.dispatchEvent(new view.KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true }));
}

describe('overlay on a page with findings', () => {
  it('pins a numbered, named badge button to each flagged element', async () => {
    const page = await loadFixture('confirmshaming');
    const { counts } = start(page.doc);
    const root = ui(page.doc)!;

    const badges = Array.from(root.querySelectorAll<HTMLButtonElement>('.badge'));
    expect(badges.map((b) => b.textContent)).toEqual(['1', '2', '3']);
    for (const badge of badges) {
      expect(badge.localName).toBe('button');
      expect(badge.getAttribute('aria-label')).toMatch(/^Finding \d: Guilt-trip button\. Show details\.$/);
    }
    expect(counts).toEqual([3]);

    // Each badge sits just left of its element, level with its first line,
    // without covering the element's text.
    await vi.waitFor(() => expect(badges.every((b) => !b.hidden)).toBe(true));
    const target = page.doc.querySelector('#exit-decline')!.getBoundingClientRect();
    const badge = badges[0]!.getBoundingClientRect();
    expect(badge.right).toBeLessThanOrEqual(target.left);
    expect(target.left - badge.right).toBeLessThanOrEqual(6);
    expect(Math.abs(badge.top + badge.height / 2 - (target.top + target.height / 2))).toBeLessThanOrEqual(3);
  });

  it('lives in a shadow root on a host marked as ours, and never covers the page', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const host = page.doc.querySelector<HTMLElement>(OVERLAY_TAG)!;
    expect(host.hasAttribute(ATTR_UI)).toBe(true);
    expect(host.parentElement).toBe(page.doc.documentElement);
    expect(host.shadowRoot).not.toBeNull();
    // The host is a zero-size, click-through box: only its own controls take clicks.
    const style = page.doc.defaultView!.getComputedStyle(host);
    expect(style.pointerEvents).toBe('none');
    expect(host.getBoundingClientRect().width).toBe(0);
    const middle = page.doc.elementFromPoint(640, 30);
    expect(middle?.closest(OVERLAY_TAG)).toBeNull();
  });

  it('opens a labelled region from the launcher and moves focus to its heading', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    const launcher = button(root, 'open-panel');
    expect(launcher.textContent).toBe('3 findings');
    expect(launcher.getAttribute('aria-label')).toBe(`${PRODUCT_NAME}: 3 findings on this page. Open the list.`);
    expect(launcher.getAttribute('aria-expanded')).toBe('false');

    launcher.click();
    const panel = root.querySelector<HTMLElement>('.panel')!;
    expect(panel.hidden).toBe(false);
    expect(panel.getAttribute('role')).toBe('region');
    const heading = root.getElementById(panel.getAttribute('aria-labelledby')!)!;
    expect(heading.localName).toBe('h2');
    expect(heading.textContent).toBe(`${PRODUCT_NAME}: 3 findings`);
    expect(root.activeElement).toBe(heading);
    expect(root.querySelectorAll('.item')).toHaveLength(3);
    expect(launcher.hidden).toBe(true);
  });

  it('closes on Escape and returns focus to the launcher', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    const launcher = button(root, 'open-panel');
    launcher.click();
    key(root.activeElement!, 'Escape');
    expect(root.querySelector<HTMLElement>('.panel')!.hidden).toBe(true);
    expect(launcher.hidden).toBe(false);
    expect(root.activeElement).toBe(launcher);
  });

  it('opens the panel on the right finding when a badge is activated', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    root.querySelectorAll<HTMLButtonElement>('.badge')[1]!.click();
    const focused = root.activeElement as HTMLElement;
    expect(focused.localName).toBe('h3');
    expect(focused.textContent).toBe('2Guilt-trip button');
  });

  it('says what each finding is in words: title, severity, explanation, and the text on the page', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    const item = root.querySelector('.item')!;
    expect(item.querySelector('h3')!.textContent).toBe('1Guilt-trip button');
    expect(item.querySelector('.severity')!.textContent).toContain('Medium concern');
    expect(item.querySelector('.explain')!.textContent).toBe(
      'This button tries to make you feel bad for saying no. It only means "No thanks."',
    );
    expect(item.querySelector('.excerpt')!.textContent).toBe('On the page: “I prefer paying full price”');
  });
});

describe('fixing from the overlay', () => {
  it('fixes one finding, keeps focus in its card, and can undo', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller, counts } = start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    const id = controller.getState().findings[0]!.id;
    const target = page.doc.querySelector('#exit-decline')!;

    const fix = button(root, 'fix', id);
    fix.focus();
    fix.click();

    expect(target.textContent).toBe('No thanks');
    expect(controller.getState().findings[0]!.status).toBe('fixed');
    expect(root.querySelector('.item .state')!.textContent).toContain('Fixed');
    // The Fix button is gone; focus moved to Undo in the same card, not lost.
    expect(root.activeElement).toBe(button(root, 'undo', id));
    expect(root.querySelector('[role="status"]')!.textContent).toBe('Fixed: Guilt-trip button.');
    expect(root.querySelectorAll('.badge')).toHaveLength(2);
    expect(counts.at(-1)).toBe(2);

    // A fixed finding stays listed after the detectors run again.
    controller.runNow();
    expect(controller.getState().findings.map((f) => f.status)).toEqual(['fixed', 'open', 'open']);

    button(root, 'undo', id).click();
    expect(target.textContent).toBe('I prefer paying full price');
    expect(controller.getState().findings[0]!.status).toBe('open');
    expect(root.activeElement).toBe(button(root, 'fix', id));
    expect(counts.at(-1)).toBe(3);
  });

  it('fixes everything with "Fix all"', async () => {
    const page = await loadFixture('prechecked');
    const { controller, counts } = start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    const fixAll = button(root, 'fix-all');
    expect(fixAll.textContent).toBe('Fix all (5)');

    fixAll.click();
    expect(page.doc.querySelector<HTMLInputElement>('#insurance')!.checked).toBe(false);
    expect(page.doc.querySelector<HTMLInputElement>('#newsletter')!.checked).toBe(false);
    expect(page.doc.querySelector<HTMLInputElement>('#partners')!.checked).toBe(false);
    expect(page.doc.querySelector<HTMLInputElement>('#autoship')!.checked).toBe(false);
    expect(page.doc.querySelector('#priority')!.getAttribute('aria-checked')).toBe('false');
    // Honest boxes are untouched.
    expect(page.doc.querySelector<HTMLInputElement>('#remember')!.checked).toBe(true);

    expect(controller.getState().findings.every((f) => f.status === 'fixed')).toBe(true);
    expect(counts.at(-1)).toBe(0);
    expect(fixAll.disabled).toBe(true);
    expect(root.querySelector('.panel-title')!.textContent).toBe(`${PRODUCT_NAME}: 0 findings`);
    expect(root.querySelectorAll('.badge')).toHaveLength(0);
  });

  it('does not mistake its own untick, or a page script’s tick, for the user’s choice', async () => {
    const page = await loadFixture('prechecked');
    const { controller } = start(page.doc);
    const id = controller.getState().findings[0]!.id;
    const insurance = page.doc.querySelector<HTMLInputElement>('#insurance')!;

    // Fix, then undo: the box is ticked again, and it is still a finding.
    controller.fix(id);
    expect(insurance.checked).toBe(false);
    controller.undo(id);
    expect(insurance.checked).toBe(true);
    controller.runNow();
    expect(controller.getState().findings.map((f) => f.status)).toEqual(['open', 'open', 'open', 'open', 'open']);

    // A page script ticking a box (which fires a trusted `change`) is not a human choice either.
    const giftwrap = page.doc.querySelector<HTMLInputElement>('#giftwrap')!;
    giftwrap.click();
    expect(giftwrap.checked).toBe(true);
    controller.runNow();
    expect(controller.getState().findings.map((f) => f.elementSelector)).toContain('#giftwrap');
  });

  it('reports a finding as open again when the page undoes the fix', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller } = start(page.doc);
    const id = controller.getState().findings[0]!.id;
    controller.fix(id);
    expect(controller.getState().findings[0]!.status).toBe('fixed');

    page.doc.querySelector('#exit-decline')!.textContent = 'I prefer paying full price';
    controller.runNow();
    expect(controller.getState().findings[0]!.status).toBe('open');
  });

  it('hides a finding on request and can bring it back', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller, counts } = start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    const id = controller.getState().findings[1]!.id;

    button(root, 'dismiss', id).click();
    expect(root.querySelectorAll('.item')).toHaveLength(2);
    expect(root.querySelectorAll('.badge')).toHaveLength(2);
    expect(counts.at(-1)).toBe(2);
    const showHidden = button(root, 'show-hidden');
    expect(showHidden.hidden).toBe(false);
    expect(showHidden.textContent).toBe('Show hidden (1)');

    showHidden.click();
    expect(root.querySelectorAll('.item')).toHaveLength(3);
    expect(showHidden.hidden).toBe(true);
  });
});

describe('keeping up with the page', () => {
  it('notices new deceptive content added after load', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller } = start(page.doc);
    const late = page.doc.createElement('button');
    late.id = 'late-decline';
    late.textContent = 'No thanks, I like wasting money';
    page.doc.querySelector('main')!.append(late);

    await vi.waitFor(() => expect(controller.getState().findings).toHaveLength(4), { timeout: 5000 });
    expect(controller.getState().findings[3]!.elementSelector).toBe('#late-decline');
  });

  it('drops a finding when its element leaves the page', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller } = start(page.doc);
    page.doc.querySelector('.scrim')!.remove();
    await vi.waitFor(() => expect(controller.getState().findings).toHaveLength(2), { timeout: 5000 });
  });

  it('does not react to its own overlay', async () => {
    const page = await loadFixture('confirmshaming');
    const { controller } = start(page.doc);
    const run = vi.spyOn(controller as unknown as { run(): void }, 'run');
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    button(root, 'close-panel').click();
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(run).not.toHaveBeenCalled();
  });
});

describe('settings', () => {
  it('runs only the detectors that are switched on', async () => {
    const page = await loadFixture('prechecked');
    const settings = defaultSettings();
    settings.detectors.prechecked = false;
    const { controller } = start(page.doc, settings);
    expect(controller.getState().findings).toEqual([]);
    expect(ui(page.doc)).toBeNull();

    controller.setSettings(defaultSettings());
    expect(controller.getState().findings).toHaveLength(5);
  });

  it('hides badges when asked, but keeps the list', async () => {
    const page = await loadFixture('confirmshaming');
    const settings = { ...defaultSettings(), showBadges: false };
    start(page.doc, settings);
    const root = ui(page.doc)!;
    expect(root.querySelectorAll('.badge')).toHaveLength(0);
    expect(button(root, 'open-panel').hidden).toBe(false);
  });

  it('does nothing on a paused site and hands the page back when paused later', async () => {
    const page = await loadFixture('confirmshaming');
    const paused = withHost(defaultSettings(), 'pausedSites', 'shop.example', true);
    const { controller, counts } = start(page.doc, paused);
    expect(ui(page.doc)).toBeNull();
    expect(controller.getState()).toMatchObject({ paused: true, findings: [] });

    controller.setSettings(defaultSettings());
    expect(controller.getState().findings).toHaveLength(3);
    controller.fix(controller.getState().findings[0]!.id);
    expect(page.doc.querySelector('#exit-decline')!.textContent).toBe('No thanks');

    controller.setSettings(paused);
    expect(ui(page.doc)).toBeNull();
    expect(page.doc.querySelector('#exit-decline')!.textContent).toBe('I prefer paying full price');
    expect(counts.at(-1)).toBe(0);
  });

  it('removes itself and undoes its fixes when stopped', async () => {
    const page = await loadFixture('prechecked');
    const { controller } = start(page.doc);
    controller.fixAll();
    controller.stop();
    expect(page.doc.querySelector(OVERLAY_TAG)).toBeNull();
    expect(page.doc.querySelector<HTMLInputElement>('#insurance')!.checked).toBe(true);
    expect(page.doc.querySelector(`[${ATTR_UI}]`)).toBeNull();
  });
});

describe('overlay accessibility', () => {
  it('gives every control a target of at least 24 by 24 CSS pixels', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    await vi.waitFor(() => expect(root.querySelector<HTMLElement>('.badge')!.hidden).toBe(false));
    const controls = Array.from(root.querySelectorAll<HTMLElement>('button')).filter((b) => !b.hidden);
    expect(controls.length).toBeGreaterThan(8);
    for (const control of controls) {
      const rect = control.getBoundingClientRect();
      const name = control.getAttribute('aria-label') ?? control.textContent;
      expect(rect.width, `width of "${name}"`).toBeGreaterThanOrEqual(24);
      expect(rect.height, `height of "${name}"`).toBeGreaterThanOrEqual(24);
    }
  });

  it('gives every button an accessible name and ties action buttons to their finding', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    for (const control of Array.from(root.querySelectorAll('button'))) {
      const name = (control.getAttribute('aria-label') ?? control.textContent ?? '').trim();
      expect(name.length, control.outerHTML).toBeGreaterThan(0);
    }
    for (const control of Array.from(root.querySelectorAll('.item button'))) {
      const heading = root.getElementById(control.getAttribute('aria-describedby')!);
      expect(heading?.localName).toBe('h3');
    }
  });

  it('renders panel text with at least 4.5:1 contrast', async () => {
    const page = await loadFixture('confirmshaming');
    start(page.doc);
    const root = ui(page.doc)!;
    button(root, 'open-panel').click();
    // The panel fades in (when motion is allowed). Measure once it has settled.
    const panel = root.querySelector('.panel')!;
    await vi.waitFor(() => expect(page.doc.defaultView!.getComputedStyle(panel).opacity).toBe('1'));
    const samples = ['.panel-title', '.panel-intro', '.item-title', '.severity', '.explain', '.excerpt', '.btn', '.btn-primary'];
    for (const selector of samples) {
      const el = root.querySelector(selector)!;
      const contrast = textContrast(el);
      expect(contrast, selector).not.toBeNull();
      expect(contrast!.ratio, selector).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is not affected by hostile page styles', async () => {
    const page = await loadFixture('confirmshaming');
    const style = page.doc.createElement('style');
    style.textContent = `
      button, a, div, span, p, h2, h3, ol, li, section { font-size: 3px !important; color: red !important; }
      ${OVERLAY_TAG} { display: none !important; opacity: 0 !important; }
    `;
    page.doc.head.append(style);
    start(page.doc);
    const root = ui(page.doc)!;
    const host = page.doc.querySelector<HTMLElement>(OVERLAY_TAG)!;
    const view = page.doc.defaultView!;
    expect(view.getComputedStyle(host).display).toBe('block');
    expect(view.getComputedStyle(host).opacity).toBe('1');

    button(root, 'open-panel').click();
    const explain = root.querySelector('.explain')!;
    expect(view.getComputedStyle(explain).fontSize).toBe('14px');
    expect(view.getComputedStyle(explain).color).not.toBe('rgb(255, 0, 0)');
  });
});
