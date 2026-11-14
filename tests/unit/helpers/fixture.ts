/// <reference types="vite/client" />

/**
 * Loads a page from `fixtures/` into a real, laid-out iframe.
 *
 * Detectors run against `frame.contentDocument`, exactly as they would against
 * a live page: scripts in the fixture run, styles apply, layout is real.
 */
const pages = import.meta.glob<string>('../../../fixtures/*.html', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export const FIXTURE_NAMES = Object.keys(pages)
  .map((path) => path.split('/').pop()!.replace(/\.html$/, ''))
  .sort();

export interface LoadedFixture {
  /** The fixture's document. Replaced by `reload()`. */
  doc: Document;
  frame: HTMLIFrameElement;
  /** Loads the page again, like pressing reload. Returns the new document. */
  reload(): Promise<Document>;
  remove(): void;
}

const loaded = new Set<LoadedFixture>();

export async function loadFixture(name: string): Promise<LoadedFixture> {
  const html = pages[`../../../fixtures/${name}.html`];
  if (html === undefined) throw new Error(`No fixture named "${name}". Have: ${FIXTURE_NAMES.join(', ')}`);

  const frame = document.createElement('iframe');
  frame.title = `fixture: ${name}`;
  frame.style.cssText = 'position: fixed; top: 0; left: 0; width: 1280px; height: 800px; border: 0; background: #fff;';

  const load = (): Promise<Document> =>
    new Promise((resolve, reject) => {
      frame.addEventListener(
        'load',
        () => (frame.contentDocument ? resolve(frame.contentDocument) : reject(new Error('fixture has no document'))),
        { once: true },
      );
      frame.srcdoc = html;
      if (!frame.isConnected) document.body.append(frame);
    });

  const fixture: LoadedFixture = {
    doc: await load(),
    frame,
    async reload() {
      fixture.doc = await load();
      return fixture.doc;
    },
    remove() {
      frame.remove();
      loaded.delete(fixture);
    },
  };
  loaded.add(fixture);
  return fixture;
}

/** Removes every fixture still on the page. Call from `afterEach`. */
export function removeAllFixtures(): void {
  for (const fixture of [...loaded]) fixture.remove();
}

/** Resolves after `ms` of real time. */
export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Builds a small throwaway document fragment in the test page and returns its container. */
export function sandbox(build: (container: HTMLElement) => void): HTMLElement {
  const container = document.createElement('div');
  container.dataset.sandbox = 'true';
  build(container);
  document.body.append(container);
  return container;
}

export function removeSandboxes(): void {
  for (const node of Array.from(document.querySelectorAll('[data-sandbox]'))) node.remove();
}
