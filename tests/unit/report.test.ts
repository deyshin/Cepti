import { afterEach, describe, expect, it, vi } from 'vitest';
import { Controller } from '@/content/controller';
import { OVERLAY_TAG } from '@/lib/ns';
import { defaultSettings } from '@/lib/settings';
import { maskText, scrubText } from '@/report/redact';
import { redactEvents, type RecorderFactory } from '@/report/recorder';
import { buildReport, lightCopy, reportFileName, type Report } from '@/report/report';
import { snapshotElement } from '@/report/snapshot';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox } from './helpers/fixture';

const rules = loadRules().report;
const controllers: Controller[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.stop();
  removeAllFixtures();
  removeSandboxes();
});

describe('redaction', () => {
  it('masks every letter and digit and keeps the shape', () => {
    expect(maskText('Pay $45.44 now, Dan!')).toBe('xxx $00.00 xxx, xxx!');
    expect(maskText('Ünïcode ९')).toBe('xxxxxxx 0');
  });

  it('removes emails, card numbers and phone numbers from words that are kept', () => {
    const text = 'Mail dan@example.org, card 4242 4242 4242 4242, call +1 (555) 010-9999.';
    const out = scrubText(text, rules);
    expect(out).toBe('Mail [email], card [card number], call [phone number].');
  });
});

describe('page snapshot', () => {
  function form(): HTMLElement {
    return sandbox((container) => {
      const wrap = document.createElement('form');
      wrap.id = 'f';
      const heading = document.createElement('h2');
      heading.textContent = 'Sign in to Parcelly';
      const email = document.createElement('input');
      email.type = 'text';
      email.value = 'typed-secret@example.org';
      email.setAttribute('placeholder', 'Email address');
      const password = document.createElement('input');
      password.type = 'password';
      password.value = 'hunter2';
      const area = document.createElement('textarea');
      area.value = 'typed in a textarea';
      const link = document.createElement('a');
      link.href = 'https://example.org/reset?token=abc123';
      link.textContent = 'Forgot it?';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      const go = document.createElement('input');
      go.type = 'submit';
      go.setAttribute('value', 'Continue');
      wrap.append(heading, email, password, area, link, box, go);
      container.append(wrap);
    }).querySelector<HTMLElement>('#f')!;
  }

  it('never copies typed values, password fields or link targets, in either mode', () => {
    for (const unmask of [false, true]) {
      const json = JSON.stringify(snapshotElement(form(), unmask, rules));
      expect(json).not.toContain('typed-secret');
      expect(json).not.toContain('hunter2');
      expect(json).not.toContain('typed in a textarea');
      expect(json).not.toContain('token=abc123');
      expect(json).not.toContain('"password"');
      expect(json).toContain('typed text is never copied');
    }
  });

  it('masks words by default and keeps structure, styles and sizes', () => {
    const tree = snapshotElement(form(), false, rules);
    expect(tree.tag).toBe('form');
    const heading = tree.children!.find((child) => child.tag === 'h2')!;
    expect(heading.text).toBe('xxxx xx xx xxxxxxxx');
    expect(heading.style!['font-size']).toMatch(/px$/);
    expect(heading.box).toHaveLength(4);
    const box = tree.children!.find((child) => child.attrs?.type === 'checkbox')!;
    expect(box.attrs!.checked).toBe('true');
    expect(tree.children!.find((child) => child.attrs?.placeholder)!.attrs!.placeholder).toBe('xxxxx xxxxxxx');
  });

  it('keeps words when asked, including the caption of a button-type input', () => {
    const tree = snapshotElement(form(), true, rules);
    expect(tree.children!.find((child) => child.tag === 'h2')!.text).toBe('Sign in to Parcelly');
    expect(tree.children!.find((child) => child.attrs?.type === 'submit')!.text).toBe('Continue');
    expect(tree.children!.find((child) => child.tag === 'a')!.attrs!.href).toBe('(link)');
  });

  it('stops at the node limit', () => {
    const big = sandbox((container) => {
      for (let i = 0; i < 400; i++) container.append(document.createElement('span'));
    });
    const tree = snapshotElement(big, false, rules);
    expect(tree.children!.length).toBeLessThan(rules.maxNodes);
    expect(tree.omitted).toBe('too many parts');
  });
});

describe('building a report', () => {
  it('describes the page without its query string, and scrubs the note', async () => {
    const page = await loadFixture('choice');
    const report = buildReport(
      { reason: 'blocked', note: ' Could not cancel. Mail me: dan@example.org ', element: page.doc.querySelector('#cancel-link'), includeWords: false, screenshot: null, includeRecording: false },
      { doc: page.doc, rules, findings: [], app: { name: 'Testapp', version: '1.2.3' }, now: () => Date.UTC(2026, 10, 15, 9, 30, 5) },
    );
    expect(report.schema).toBe(1);
    expect(report.note).toBe('Could not cancel. Mail me: [email]');
    expect(report.page.address).not.toContain('?');
    expect(report.page.title).toMatch(/^[x\W]+$/);
    expect(report.element!.selector).toBe('#cancel-link');
    expect(report.element!.tree.text).toBe('xxxxxx xxxxxxxxxxxx');
    expect(reportFileName(report)).toBe('testapp-report-20261115-093005.json');
  });
});

describe('the report form on a page', () => {
  async function open(fixture: string) {
    const page = await loadFixture(fixture);
    const saved: Report[] = [];
    const controller = new Controller({
      doc: page.doc,
      rules: loadRules(),
      settings: defaultSettings(),
      appVersion: '0.0.0',
      hooks: { onSaveReport: (report) => saved.push(report) },
    });
    controllers.push(controller);
    controller.start();
    expect(controller.startReport()).toBe(true);
    const root = page.doc.querySelector(OVERLAY_TAG)!.shadowRoot!;
    return { page, controller, saved, root };
  }

  it('opens on a clean page, is a named region, and shows everything that will be saved', async () => {
    const { root } = await open('clean');
    const form = root.querySelector('.report')!;
    expect(form.getAttribute('role')).toBe('region');
    expect(root.getElementById(form.getAttribute('aria-labelledby')!)!.textContent).toBe('Save a report of this page');
    expect(root.activeElement).toBe(form.querySelector('h2'));
    expect(form.querySelectorAll('input[type="radio"]')).toHaveLength(4);
    const preview = JSON.parse(form.querySelector('.report-preview')!.textContent!);
    expect(preview.reason).toBe('deceptive');
    expect(preview.element).toBeNull();
    for (const control of Array.from(form.querySelectorAll<HTMLElement>('button, input'))) {
      const box = control.getBoundingClientRect();
      expect(box.width, control.outerHTML).toBeGreaterThanOrEqual(24);
      expect(box.height, control.outerHTML).toBeGreaterThanOrEqual(24);
    }
  });

  it('lets the user point at part of the page; that click does not reach the page', async () => {
    const { page, root, saved } = await open('choice');
    const view = page.doc.defaultView as Window & typeof globalThis;
    root.querySelector<HTMLElement>('[data-action="report-pick"]')!.click();
    expect(root.querySelector<HTMLElement>('.report')!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>('.pick-hint')!.hidden).toBe(false);

    const target = page.doc.querySelector<HTMLElement>('#cancel-link')!;
    let reached = 0;
    target.addEventListener('click', () => reached++);
    const click = new view.MouseEvent('click', { bubbles: true, cancelable: true });
    target.dispatchEvent(click);
    expect(reached).toBe(0);
    expect(click.defaultPrevented).toBe(true);

    const form = root.querySelector<HTMLElement>('.report')!;
    expect(form.hidden).toBe(false);
    expect(form.textContent).toContain('Marked: #cancel-link');
    // After marking, clicks reach the page again.
    target.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(reached).toBe(1);

    form.querySelector<HTMLInputElement>('#reason-blocked')!.click();
    const words = form.querySelector<HTMLInputElement>('#report-words')!;
    words.click();
    root.querySelector<HTMLElement>('[data-action="report-save"]')!.click();

    expect(saved).toHaveLength(1);
    expect(saved[0]!.reason).toBe('blocked');
    expect(saved[0]!.wordsIncluded).toBe(true);
    expect(saved[0]!.element!.tree.text).toBe('Cancel subscription');
    expect(saved[0]!.findings.map((f) => f.detector)).toContain('choice');
    expect(root.querySelector('.report')).toBeNull();
  });

  it('Escape cancels pointing, and Cancel closes the form without saving', async () => {
    const { page, root, saved } = await open('clean');
    const view = page.doc.defaultView as Window & typeof globalThis;
    root.querySelector<HTMLElement>('[data-action="report-pick"]')!.click();
    page.doc.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(root.querySelector<HTMLElement>('.report')!.hidden).toBe(false);
    root.querySelector<HTMLElement>('[data-action="report-cancel"]')!.click();
    expect(root.querySelector('.report')).toBeNull();
    expect(saved).toEqual([]);
  });
});

describe('recording and picture', () => {
  it('trims addresses and removes typed values from recorded events', () => {
    const events = [
      { type: 4, data: { href: 'https://shop.example/cart?session=abc#pay', width: 800 } },
      { type: 2, data: { node: { type: 5, textContent: 'secret comment', id: 9 } } },
      { type: 2, data: { node: { attributes: { href: '/reset?token=xyz', src: 'a.png?v=2', value: 'typed', class: 'x' }, childNodes: [] } } },
    ];
    const json = JSON.stringify(redactEvents(events, rules));
    expect(json).toContain('https://shop.example/cart');
    expect(json).not.toMatch(/session=abc|token=xyz|v=2|typed|#pay|secret comment/);
    expect(json).toContain('"class":"x"');
    // The input is not changed.
    expect(JSON.stringify(events)).toContain('token=xyz');
  });

  async function open(options: { recorder?: RecorderFactory; picture?: string | null; record?: boolean }) {
    const page = await loadFixture('choice');
    const saved: Report[] = [];
    const settings = defaultSettings();
    settings.recordActions = options.record ?? false;
    let stopped = 0;
    const controller = new Controller({
      doc: page.doc,
      rules: loadRules(),
      settings,
      recorder:
        options.recorder ??
        (() => ({ stop: () => stopped++, size: () => 2, events: () => [{ type: 4, data: { href: 'https://x.example/a' } }, { type: 3 }] })),
      hooks: { onSaveReport: (report) => saved.push(report), onCapture: () => Promise.resolve(options.picture ?? null) },
    });
    controllers.push(controller);
    controller.start();
    controller.startReport();
    const root = page.doc.querySelector(OVERLAY_TAG)!.shadowRoot!;
    return { controller, saved, root, stopped: () => stopped, settings };
  }

  it('offers the recording only when recording is switched on, and saves it only when ticked', async () => {
    const off = await open({ record: false });
    expect(off.root.querySelector('#report-rec')).toBeNull();
    expect(off.root.querySelector('.report')!.textContent).toContain('Recording is off');
    off.root.querySelector<HTMLElement>('[data-action="report-save"]')!.click();
    expect(off.saved[0]!.recording).toBeNull();

    const on = await open({ record: true });
    const box = on.root.querySelector<HTMLInputElement>('#report-rec')!;
    expect(box.checked).toBe(false);
    box.click();
    expect(on.root.querySelector('.report-preview')!.textContent).toContain('recording of the last moments, 2 events');
    on.root.querySelector<HTMLElement>('[data-action="report-save"]')!.click();
    expect(on.saved[0]!.recording).toEqual({ format: 'rrweb', events: [{ type: 4, data: { href: 'https://x.example/a' } }, { type: 3 }] });
    // The copy kept in the browser leaves the heavy parts out and says so.
    expect(lightCopy(on.saved[0]!)).toMatchObject({ recording: null, screenshot: null, inFileOnly: ['recording'] });
  });

  it('stops recording when the setting is switched off or the site is paused', async () => {
    const { controller, stopped, settings } = await open({ record: true });
    controller.setSettings({ ...settings, recordActions: false });
    expect(stopped()).toBe(1);
    controller.setSettings({ ...settings, recordActions: true });
    controller.stop();
    expect(stopped()).toBe(2);
  });

  it('adds a picture when asked, with the add-on out of the frame, and says so when it cannot', async () => {
    const picture = 'data:image/jpeg;base64,AAAA';
    const { root, saved } = await open({ picture });
    const box = root.querySelector<HTMLInputElement>('#report-shot')!;
    box.click();
    await vi.waitFor(() => expect(root.querySelector<HTMLImageElement>('.report-thumb')!.hidden).toBe(false));
    expect(root.querySelector('.report-preview')!.textContent).toContain('picture of the page');
    expect((root.host as HTMLElement).style.visibility).not.toBe('hidden');
    root.querySelector<HTMLElement>('[data-action="report-save"]')!.click();
    expect(saved[0]!.screenshot).toEqual({ dataUrl: picture });

    const failing = await open({ picture: null });
    const again = failing.root.querySelector<HTMLInputElement>('#report-shot')!;
    again.click();
    await vi.waitFor(() => expect(failing.root.querySelector('#report-shot-help')!.textContent).toContain('could not be taken'));
    expect(again.checked).toBe(false);
  });
});
