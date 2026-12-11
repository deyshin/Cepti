import { afterEach, describe, expect, it, vi } from 'vitest';
import { FieldBlur, blurCss } from '@/capture/blur';
import type { EncodedFrame } from '@/capture/webm';
import { isAllowedUploadUrl, requestUpload, sendHelpRequest } from '@/help/client';
import { describeBrowser } from '@/help/device';
import { cleanAnswers, fieldForServerError, validateAnswers, type HelpAnswers } from '@/help/form';
import { draftKeys, isUntouched, memoryDrafts, newDraft, parseDraft, type HelpDraft } from '@/help/draft';
import { HelpPanel, type HelpPanelApi } from '@/help/panel';
import { dataUrlToBlob, formatSize, formatTime, spokenTime } from '@/help/pictures';
import { answersAsText, helpFormData } from '@/help/submission';
import { compileHelp, compileRecording, loadHelpRules, loadRecordingRules } from '@/rules/help';
import helpJson from '@/rules/help.json';
import recordingJson from '@/rules/recording.json';
import { RuleError } from '@/rules';
import { removeSandboxes, sandbox, wait } from './helpers/fixture';

const rules = loadHelpRules();
const recordingRules = loadRecordingRules();

afterEach(() => {
  removeSandboxes();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const clone = <T>(value: T): T => structuredClone(value);

// ── Rules ────────────────────────────────────────────────────────────────

describe('help rules', () => {
  it('load and send requests to the practice over https only', () => {
    expect(rules.intake.endpoint).toBe('https://www.a11ypract.org/api/intake');
    expect(rules.intake.channel).toBe('extension');
    const raw = clone(helpJson) as Record<string, unknown> & { intake: Record<string, unknown> };
    raw.intake.endpoint = 'http://www.a11ypract.org/api/intake';
    expect(() => compileHelp(raw)).toThrow(RuleError);
  });

  it('offer exactly the symptoms the intake API takes, "Something else" last', () => {
    // From data/conditions.ts in the a11ypract.org site. An id the API does not know is dropped there.
    expect(rules.symptoms.map((s) => s.id)).toEqual([
      'nameless-button',
      'zoom-collapse',
      'mouse-lock',
      'timeout-amnesia',
      'captcha-wall',
      'captionless-media',
      'faded-text',
      'cryptic-errors',
      'cancel-maze',
      'surprise-fees',
      'loud-yes-quiet-no',
      'something-else',
    ]);
    const raw = clone(helpJson);
    raw.symptoms = raw.symptoms.slice(0, -1);
    expect(() => compileHelp(raw)).toThrow(/something-else/);
  });

  it('refuse choices the intake API does not take', () => {
    const raw = clone(helpJson);
    raw.builderChoices[0]!.id = 'public';
    expect(() => compileHelp(raw)).toThrow(/builderChoices/);
  });

  it('refuse codecs a WebM file cannot hold', () => {
    const raw = clone(recordingJson);
    raw.codecs = ['avc1.42001f'];
    expect(() => compileRecording(raw)).toThrow(/codecs\[0\]/);
  });

  it('blur fields with valid selectors, never password fields', () => {
    expect(recordingRules.blur.fields.length).toBeGreaterThan(3);
    expect(recordingRules.blur.fields.join(' ')).toContain(':not([type=password])');
  });
});

// ── Field blur ───────────────────────────────────────────────────────────

describe('field blur', () => {
  const css = blurCss(recordingRules.blur);

  function page(): { doc: Document; frame: HTMLIFrameElement } {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width: 800px; height: 600px; border: 0;';
    sandbox((container) => container.append(frame));
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><style>
      #strong input { filter: none !important; }
    </style></head><body>
      <input id="text" value="typed secret">
      <input id="email" type="email" value="dan@example.org">
      <input id="search" type="search" value="query">
      <input id="file" type="file">
      <textarea id="area">more secret</textarea>
      <select id="list"><option>Iowa</option></select>
      <div id="editable" contenteditable="true">rich text</div>
      <div id="not-editable" contenteditable="false">plain</div>
      <div id="box" role="textbox">custom</div>
      <input id="password" type="password" value="hunter2">
      <input id="check" type="checkbox" checked>
      <input id="radio" type="radio">
      <input id="submit" type="submit" value="Go">
      <button id="button">Go</button>
      <p id="text-node">Plain words</p>
      <div id="strong"><input id="strong-input" value="page tries to unblur"></div>
      <div id="host"></div>
    </body></html>`);
    doc.close();
    const shadow = doc.getElementById('host')!.attachShadow({ mode: 'open' });
    const inner = doc.createElement('input');
    inner.id = 'shadow-input';
    shadow.append(inner);
    return { doc, frame };
  }

  const filterOf = (el: Element) => el.ownerDocument.defaultView!.getComputedStyle(el).filter;

  it('blurs text fields, lists and editable areas, in shadow roots too', () => {
    const { doc } = page();
    const blur = new FieldBlur(doc, css);
    blur.on();
    for (const id of ['text', 'email', 'search', 'file', 'area', 'list', 'editable', 'box', 'strong-input']) {
      expect(filterOf(doc.getElementById(id)!), id).toMatch(/^blur\(/);
    }
    const inner = doc.getElementById('host')!.shadowRoot!.getElementById('shadow-input')!;
    expect(filterOf(inner)).toMatch(/^blur\(/);
    blur.off();
  });

  it('leaves alone what is not typed into, and password fields', () => {
    const { doc } = page();
    const blur = new FieldBlur(doc, css);
    blur.on();
    for (const id of ['password', 'check', 'radio', 'submit', 'button', 'text-node', 'not-editable']) {
      expect(filterOf(doc.getElementById(id)!), id).toBe('none');
    }
    blur.off();
  });

  it('never blurs by less than the minimum, however small the text', () => {
    const { doc } = page();
    const input = doc.getElementById('text') as HTMLInputElement;
    input.style.fontSize = '8px';
    const blur = new FieldBlur(doc, css);
    blur.on();
    expect(filterOf(input)).toBe(`blur(${recordingRules.blur.minRadiusPx}px)`);
    blur.off();
  });

  it('takes the blur away completely when it is switched off', () => {
    const { doc } = page();
    const blur = new FieldBlur(doc, css);
    blur.on();
    blur.off();
    expect(filterOf(doc.getElementById('text')!)).toBe('none');
    expect(doc.adoptedStyleSheets).toHaveLength(0);
    expect(blur.active).toBe(false);
  });

  it('reaches closed shadow roots through the extension\'s view of them', () => {
    const { doc } = page();
    const closedHost = doc.createElement('div');
    doc.body.append(closedHost);
    const closed = closedHost.attachShadow({ mode: 'closed' });
    const field = doc.createElement('input');
    closed.append(field);
    // The page's own view: closed roots are out of reach.
    const pageView = new FieldBlur(doc, css);
    pageView.on();
    expect(filterOf(field)).toBe('none');
    pageView.off();
    // A content script's view (chrome.dom.openOrClosedShadowRoot) sees them.
    const extensionView = new FieldBlur(doc, css, (el) => (el === closedHost ? closed : el.shadowRoot));
    extensionView.on();
    expect(filterOf(field)).toMatch(/^blur\(/);
    extensionView.off();
    expect(filterOf(field)).toBe('none');
  });

  it('puts itself back when the page drops it, and finds shadow roots made later', async () => {
    const { doc } = page();
    const blur = new FieldBlur(doc, css);
    blur.on();
    doc.adoptedStyleSheets = [];
    const lateHost = doc.createElement('div');
    doc.body.append(lateHost);
    const late = doc.createElement('textarea');
    lateHost.attachShadow({ mode: 'open' }).append(late);
    await wait(700);
    expect(filterOf(doc.getElementById('text')!)).toMatch(/^blur\(/);
    expect(filterOf(late)).toMatch(/^blur\(/);
    blur.off();
  });
});

// ── Answers ──────────────────────────────────────────────────────────────

function answers(overrides: Partial<HelpAnswers> = {}): HelpAnswers {
  return {
    story: 'The checkout button has no name.',
    where: 'https://shop.example/checkout',
    symptoms: ['nameless-button'],
    setup: 'Google Chrome 143 on Windows, NVDA',
    urgent: false,
    meet: 'none',
    callPlatform: '',
    meetNeeds: '',
    name: '',
    email: '',
    follow: true,
    builder: 'private',
    credit: 'none',
    creditName: '',
    creditLink: '',
    ...overrides,
  };
}

describe('help answers', () => {
  it('are cleaned like the intake API cleans them', () => {
    const clean = cleanAnswers(
      answers({
        story: '  Line one\r\nLine two‮ reversed\u0007  ',
        name: ' Sam \n Lee ',
        callPlatform: 'Zoom',
        meetNeeds: 'Captions',
        creditName: 'Sam',
        creditLink: 'https://sam.example',
      }),
    );
    expect(clean.story).toBe('Line one\nLine two reversed');
    expect(clean.name).toBe('Sam Lee');
    // Follow-up answers to choices not made are dropped.
    expect(clean.callPlatform).toBe('');
    expect(clean.meetNeeds).toBe('');
    expect(clean.creditName).toBe('');
    expect(clean.creditLink).toBe('');
    // Updates go by email; without one there are none.
    expect(clean.follow).toBe(false);
  });

  it('need a story', () => {
    expect(validateAnswers(cleanAnswers(answers({ story: '   ' })), rules.limits)).toEqual({ story: 'Tell us what happened' });
  });

  it('need an email for a call or for the team to make contact', () => {
    expect(validateAnswers(answers({ meet: 'call' }), rules.limits).email).toMatch(/set up the call/);
    expect(validateAnswers(answers({ builder: 'contact' }), rules.limits).email).toMatch(/so the team can contact you/);
    expect(validateAnswers(answers({ email: 'not an address' }), rules.limits).email).toMatch(/like name@example.org/);
    expect(validateAnswers(answers({ email: 'sam@example.org', meet: 'call' }), rules.limits)).toEqual({});
  });

  it('need a name to credit, and a web link if one is given', () => {
    expect(validateAnswers(answers({ credit: 'handle' }), rules.limits).creditName).toBe('Enter the name or handle to show');
    expect(validateAnswers(answers({ credit: 'full' }), rules.limits).creditName).toBe('Enter the full name to show');
    const link = validateAnswers(answers({ credit: 'full', creditName: 'Sam Lee', creditLink: 'javascript:alert(1)' }), rules.limits);
    expect(link.creditLink).toMatch(/https:\/\//);
  });

  it('must fit the limits', () => {
    const errors = validateAnswers(answers({ story: 'x'.repeat(rules.limits.story + 1) }), rules.limits);
    expect(errors.story).toBe('Keep this under 20,000 characters');
  });

  it('map the API’s field names to the form’s', () => {
    expect(fieldForServerError('p1-where')).toBe('where');
    expect(fieldForServerError('p1-setup')).toBe('setup');
    expect(fieldForServerError('files')).toBe('pictures');
    expect(fieldForServerError('email')).toBe('email');
  });
});

describe('help request form data', () => {
  it('uses the intake API’s field names, story mode, and the extension channel', () => {
    const picture = new Blob(['jpeg'], { type: 'image/jpeg' });
    const data = helpFormData(
      answers({ symptoms: ['nameless-button', 'faded-text'], urgent: true, email: 'sam@example.org', meet: 'call', callPlatform: 'Zoom' }),
      { channel: 'extension', pictures: [{ blob: picture, name: 'page-1.jpg' }], recording: 'recordings/abc.webm' },
    );
    expect(data.get('mode')).toBe('story');
    expect(data.get('story')).toBe('The checkout button has no name.');
    expect(data.get('p1-where')).toBe('https://shop.example/checkout');
    expect(data.getAll('p1-symptoms')).toEqual(['nameless-button', 'faded-text']);
    expect(data.get('p1-setup')).toBe('Google Chrome 143 on Windows, NVDA');
    expect(data.get('urgent')).toBe('yes');
    expect(data.get('meet')).toBe('call');
    expect(data.get('callPlatform')).toBe('Zoom');
    expect(data.get('email')).toBe('sam@example.org');
    expect(data.get('follow')).toBe('yes');
    expect(data.get('builder')).toBe('private');
    expect(data.get('credit')).toBe('none');
    expect(data.get('channel')).toBe('extension');
    expect(data.get('recording')).toBe('recordings/abc.webm');
    const file = data.get('files') as File;
    expect(file.name).toBe('page-1.jpg');
    // The web form's bot traps are not sent.
    expect(data.has('website')).toBe(false);
    expect(data.has('started')).toBe(false);
  });

  it('leaves out what was not given', () => {
    const data = helpFormData(answers({ follow: false, setup: '' }), { channel: 'extension', pictures: [], recording: null });
    for (const name of ['urgent', 'callPlatform', 'meetNeeds', 'name', 'email', 'follow', 'creditName', 'creditLink', 'files', 'recording']) {
      expect(data.has(name), name).toBe(false);
    }
  });

  it('can be written out as text for an email', () => {
    const text = answersAsText(answers({ name: 'Sam' }), {
      meet: { none: 'No need', 'office-hours': 'At office hours', call: 'By call' },
      builder: { private: 'Yes, privately', contact: 'Contact me', none: 'No' },
      credit: { none: 'No credit', handle: 'Handle', full: 'Full' },
      symptoms: { 'nameless-button': 'A nameless button' },
    });
    expect(text).toContain('What happened:\nThe checkout button has no name.');
    expect(text).toContain('Sounds like: A nameless button');
    expect(text).toContain('Name: Sam');
    expect(text).toContain('Tell the team: Yes, privately');
  });
});

// ── Network client ───────────────────────────────────────────────────────

function respond(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('help client', () => {
  it('sends without cookies, referrer or redirects, and reads the case number', async () => {
    const fake = respond(200, { ok: true, caseNumber: 'AP-2650-KTQC', autoReply: 'sent' });
    vi.stubGlobal('fetch', fake);
    const body = new FormData();
    const result = await sendHelpRequest(rules.intake.endpoint, body, 1000);
    expect(result).toEqual({ ok: true, caseNumber: 'AP-2650-KTQC', autoReply: 'sent' });
    const [url, init] = vi.mocked(fake).mock.calls[0]!;
    expect(url).toBe(rules.intake.endpoint);
    expect(init).toMatchObject({ method: 'POST', body, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  });

  it('reports field errors and each kind of refusal', async () => {
    vi.stubGlobal('fetch', respond(400, { ok: false, reason: 'invalid', errors: { story: 'Tell us what happened', bad: 3 } }));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({
      ok: false,
      reason: 'invalid',
      errors: { story: 'Tell us what happened' },
    });
    vi.stubGlobal('fetch', respond(400, { ok: false, reason: 'too-fast' }));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'too-fast' });
    vi.stubGlobal('fetch', respond(429, { ok: false, reason: 'rate-limited' }));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'rate-limited' });
    vi.stubGlobal('fetch', respond(413, { ok: false, reason: 'too-large' }));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'too-large' });
    vi.stubGlobal('fetch', respond(502, { ok: false, reason: 'delivery' }));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'delivery' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'network' });
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new DOMException('slow', 'TimeoutError'))));
    expect(await sendHelpRequest('https://x.example', new FormData(), 1000)).toEqual({ ok: false, reason: 'timeout' });
  });

  it('uploads only to listed hosts, over https', () => {
    expect(isAllowedUploadUrl('https://vercel.com/api/blob/?pathname=r.webm', ['vercel.com'])).toBe(true);
    expect(isAllowedUploadUrl('http://vercel.com/api/blob/', ['vercel.com'])).toBe(false);
    expect(isAllowedUploadUrl('https://vercel.com.evil.example/', ['vercel.com'])).toBe(false);
    expect(isAllowedUploadUrl('https://user:pw@vercel.com/', ['vercel.com'])).toBe(false);
    expect(isAllowedUploadUrl('not a url', ['vercel.com'])).toBe(false);
  });

  it('takes an upload address only if it is on a listed host and the id is plain', async () => {
    const meta = { type: 'video/webm', size: 1000, seconds: 4 };
    vi.stubGlobal(
      'fetch',
      respond(200, {
        ok: true,
        uploadUrl: 'https://vercel.com/api/blob/?pathname=recordings/a.webm',
        recording: 'recordings/a.webm',
        headers: { 'x-api-version': '11', Authorization: 'Bearer stolen', 'Content-Type': 'video/webm' },
      }),
    );
    const ticket = await requestUpload(rules.intake.uploadEndpoint, meta, ['vercel.com'], 1000);
    expect(ticket).toEqual({
      ok: true,
      uploadUrl: 'https://vercel.com/api/blob/?pathname=recordings/a.webm',
      recording: 'recordings/a.webm',
      headers: { 'x-api-version': '11', 'Content-Type': 'video/webm' },
    });
    vi.stubGlobal('fetch', respond(200, { ok: true, uploadUrl: 'https://evil.example/put', recording: 'a' }));
    expect(await requestUpload(rules.intake.uploadEndpoint, meta, ['vercel.com'], 1000)).toEqual({ ok: false, reason: 'refused' });
    vi.stubGlobal('fetch', respond(200, { ok: true, uploadUrl: 'https://vercel.com/x', recording: 'a b<c>' }));
    expect(await requestUpload(rules.intake.uploadEndpoint, meta, ['vercel.com'], 1000)).toEqual({ ok: false, reason: 'refused' });
    vi.stubGlobal('fetch', respond(404, {}));
    expect(await requestUpload(rules.intake.uploadEndpoint, meta, ['vercel.com'], 1000)).toEqual({ ok: false, reason: 'unavailable' });
  });
});

// ── Small helpers ────────────────────────────────────────────────────────

describe('help helpers', () => {
  it('describe the browser briefly', () => {
    expect(
      describeBrowser({
        userAgent: '',
        userAgentData: {
          brands: [
            { brand: 'Not)A;Brand', version: '99' },
            { brand: 'Google Chrome', version: '143' },
            { brand: 'Chromium', version: '143' },
          ],
          platform: 'Windows',
        },
      }),
    ).toBe('Google Chrome 143 on Windows');
    expect(
      describeBrowser({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      }),
    ).toBe('Microsoft Edge 143 on macOS');
    expect(describeBrowser({ userAgent: 'something odd' })).toBe('');
  });

  it('format sizes and times like the web form', () => {
    expect(formatSize(350_000)).toBe('350 KB');
    expect(formatSize(4_000_000)).toBe('4 MB');
    expect(formatSize(12_540_000)).toBe('12.5 MB');
    expect(formatTime(5_400)).toBe('0:05');
    expect(formatTime(160_000)).toBe('2:40');
    expect(spokenTime(80_000)).toBe('1 minute 20 seconds');
    expect(spokenTime(1_000)).toBe('1 second');
    expect(spokenTime(0)).toBe('0 seconds');
  });

  it('turn a picture data URL back into a file', () => {
    const blob = dataUrlToBlob('data:image/jpeg;base64,/9j/4AAQ');
    expect(blob?.type).toBe('image/jpeg');
    expect(blob?.size).toBe(6);
    expect(dataUrlToBlob('nonsense')).toBeNull();
  });
});

// ── Drafts: an unsent request, kept while the popup is closed ────────────

describe('help drafts', () => {
  it('keep the answers apart from the pictures, and write pictures only when asked', async () => {
    const drafts = memoryDrafts();
    const draft = newDraft('https://shop.example/checkout', 'Google Chrome 143 on Windows');
    draft.answers.story = 'The button has no name.';
    draft.pictures = [{ dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', name: 'page-1.jpg' }];
    await drafts.save(7, draft, true);
    const keys = draftKeys(7);
    expect(drafts.entries.get(keys.draft)).not.toHaveProperty('pictures');
    expect(drafts.entries.get(keys.pictures)).toEqual(draft.pictures);

    // A keystroke writes the answers only; the pictures stay as they were.
    draft.answers.story = 'The button has no name at all.';
    draft.pictures = [];
    await drafts.save(7, draft, false);
    const loaded = await drafts.load(7);
    expect(loaded?.answers.story).toBe('The button has no name at all.');
    expect(loaded?.pictures).toHaveLength(1);

    await drafts.remove(7);
    expect(drafts.entries.size).toBe(0);
    expect(await drafts.load(7)).toBeNull();
  });

  it('are checked when read back: anything else is ignored or set to the defaults', () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft({ version: 2, answers: {} })).toBeNull();
    const draft = parseDraft(
      {
        version: 1,
        open: true,
        answers: { story: 'Hi', builder: 'everyone', credit: 'famous', follow: 'yes', urgent: 1 },
        recording: true,
        trim: { start: 3, end: 2 },
        sendingSince: 'soon',
      },
      [{ dataUrl: 'https://tracker.example/x.png', name: 'x.png' }, { dataUrl: 'data:image/jpeg;base64,AA', name: 'page-1.jpg' }],
    )!;
    expect(draft.answers).toMatchObject({ story: 'Hi', email: '', builder: 'private', credit: 'none', follow: true, urgent: false });
    expect(draft.pictures).toEqual([{ dataUrl: 'data:image/jpeg;base64,AA', name: 'page-1.jpg' }]);
    expect(draft.recording).toBe(true);
    expect(draft.trim).toBeNull();
    expect(draft.sendingSince).toBeNull();
    expect(draft.open).toBe(true);
  });

  it('count as untouched until the requester writes or adds something', () => {
    const fresh = newDraft('https://shop.example/', 'Chrome');
    const draft = newDraft('https://shop.example/', 'Chrome');
    draft.open = false;
    draft.answers.story = '   ';
    expect(isUntouched(draft, fresh)).toBe(true);
    draft.answers.story = 'It broke.';
    expect(isUntouched(draft, fresh)).toBe(false);
    const recorded = newDraft('https://shop.example/', 'Chrome');
    recorded.recording = true;
    expect(isUntouched(recorded, fresh)).toBe(false);
    const changed = newDraft('https://shop.example/', 'Chrome');
    changed.answers.builder = 'none';
    expect(isUntouched(changed, fresh)).toBe(false);
  });
});

// ── The help form in the popup ───────────────────────────────────────────

/** Five seconds of made-up frames, a key frame each second. */
function fakeFrames(): EncodedFrame[] {
  const frames: EncodedFrame[] = [];
  for (let t = 0; t < 5000; t += 250) frames.push({ t, key: t % 1000 === 0, data: new Uint8Array(1000).fill(t % 251) });
  return frames;
}

const TAB = 7;
const PICTURE = 'data:image/jpeg;base64,/9j/4AAQ';

type FakeApi = HelpPanelApi & { sent: FormData[]; drafts: ReturnType<typeof memoryDrafts> };

function fakeApi(overrides: Partial<HelpPanelApi> = {}): FakeApi {
  const sent: FormData[] = [];
  const drafts = memoryDrafts();
  return {
    sent,
    drafts,
    startRecording: vi.fn(async () => ({ ok: true }) as const),
    stopRecording: vi.fn(async () => undefined),
    recordStatus: vi.fn(async () => null),
    collectRecording: vi.fn(async () => ({
      frames: fakeFrames(),
      track: { codecId: 'V_VP8', width: 640, height: 360 } as const,
      durationMs: 5000,
      stopped: 'asked' as const,
    })),
    dropRecording: vi.fn(),
    takePicture: vi.fn(async () => ({ ok: true, dataUrl: PICTURE, width: 10, height: 10 }) as const),
    requestUpload: vi.fn(async () => ({ ok: true, uploadUrl: 'https://vercel.com/api/blob/?pathname=r.webm', recording: 'recordings/r.webm', headers: {} }) as const),
    upload: vi.fn(async (_ticket, _blob, onProgress) => {
      onProgress(0.5);
      onProgress(1);
      return { ok: true } as const;
    }),
    send: vi.fn(async (data: FormData) => {
      sent.push(data);
      return { ok: true, caseNumber: 'AP-2650-KTQC', autoReply: 'sent' } as const;
    }),
    copyText: vi.fn(async () => true),
    stopShortcut: vi.fn(async () => 'Alt+Shift+S'),
    saveDraft: vi.fn(async (draft: HelpDraft | null, withPictures: boolean) => {
      if (draft) return drafts.save(TAB, draft, withPictures);
      await drafts.remove(TAB);
      return true;
    }),
    close: vi.fn(),
    back: vi.fn(),
    ...overrides,
  };
}

interface RenderOptions {
  source?: { tabId: number | null; address: string };
  draft?: HelpDraft | null;
}

function render(api: HelpPanelApi, options: RenderOptions = {}): { panel: HelpPanel; root: HTMLElement } {
  let root!: HTMLElement;
  sandbox((container) => {
    root = document.createElement('main');
    container.append(root);
  });
  const panel = new HelpPanel({
    doc: document,
    root,
    product: 'TestProduct',
    rules,
    recordingRules,
    source: options.source ?? { tabId: TAB, address: 'https://shop.example/checkout' },
    setup: 'Google Chrome 143 on Windows',
    canRecord: true,
    draft: options.draft ?? null,
    api,
  });
  return { panel, root };
}

const $ = <T extends HTMLElement>(root: HTMLElement, selector: string) => root.querySelector<T>(selector)!;

function type(root: HTMLElement, id: string, value: string): void {
  const field = $<HTMLInputElement | HTMLTextAreaElement>(root, `#${id}`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function choose(root: HTMLElement, id: string): void {
  $<HTMLInputElement>(root, `#${id}`).click();
}

async function submit(root: HTMLElement): Promise<void> {
  $<HTMLButtonElement>(root, '#send').click();
  await wait(20);
}

/** The draft as the popup would find it next time it opens. */
function kept(api: FakeApi): Promise<HelpDraft | null> {
  return api.drafts.load(TAB);
}

describe('help form in the popup', () => {
  it('asks a few things, with the page and browser filled in and the web form’s defaults', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    await panel.start();
    for (const control of root.querySelectorAll<HTMLInputElement>('input, textarea')) {
      const label = root.querySelector(`label[for="${control.id}"]`);
      expect(label?.textContent?.trim(), `label for #${control.id}`).toBeTruthy();
    }
    for (const fieldset of root.querySelectorAll('fieldset')) expect(fieldset.querySelector('legend')?.textContent).toBeTruthy();
    expect(root.querySelector('h2')?.textContent).toBe('Show us where it hurts');
    expect($<HTMLButtonElement>(root, '#help-back').getAttribute('aria-label')).toBe('Back to the findings');

    // In view: the story, the recording or picture, the email and its updates choice.
    const more = $<HTMLDetailsElement>(root, '#more');
    expect(more.open).toBe(false);
    for (const id of ['story', 'record-start', 'picture-take', 'email', 'follow']) expect(more.contains($(root, `#${id}`)), id).toBe(false);
    // Folded away, already answered: the page, the browser, the name, telling the team, credit, urgency.
    expect($<HTMLInputElement>(root, '#where').value).toBe('https://shop.example/checkout');
    expect($<HTMLTextAreaElement>(root, '#setup').value).toBe('Google Chrome 143 on Windows');
    for (const id of ['where', 'setup', 'name', 'builder-private', 'credit-none', 'urgent']) expect(more.contains($(root, `#${id}`)), id).toBe(true);
    expect($<HTMLInputElement>(root, '#builder-private').checked).toBe(true);
    expect($<HTMLInputElement>(root, '#credit-none').checked).toBe(true);
    expect($<HTMLInputElement>(root, '#urgent').checked).toBe(false);
    // Ticked, as on the web form, so never folded away.
    expect($<HTMLInputElement>(root, '#follow').checked).toBe(true);
    // No symptom list and no meeting choices: the web form keeps those.
    expect(root.querySelector('[name="symptoms"], [name="meet"]')).toBeNull();

    // Right above Send: the privacy note decided for the web form, and what is sent.
    const privacy = $<HTMLDetailsElement>(root, '#privacy');
    expect(privacy.textContent).toContain(rules.privacyNote);
    expect(privacy.compareDocumentPosition($(root, '#send')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect($(root, '#send-summary').textContent).toBe(
      "We get the page address and your device and tools. We tell the product's team privately, without your name.",
    );
    expect($(root, '#send').getAttribute('aria-describedby')).toBe('send-summary');
    // Nothing to delete or keep yet.
    expect($(root, '#discard').hidden).toBe(true);
    expect(await kept(api)).toBeNull();
  });

  it('says what is sent as the requester changes it', () => {
    const { root } = render(fakeApi());
    type(root, 'story', 'The checkout button has no name.');
    type(root, 'email', 'sam@example.org');
    choose(root, 'builder-none');
    expect($(root, '#send-summary').textContent).toBe(
      "We get your words, the page address, your device and tools and your email. We don't tell the product's team.",
    );
    choose(root, 'builder-contact');
    expect($(root, '#send-summary').textContent).toMatch(/We tell the product's team, and they can contact you\.$/);
  });

  it('shows follow-up questions only for the choices that need them', () => {
    const { root } = render(fakeApi());
    expect($(root, '#creditName-field').hidden).toBe(true);
    expect($(root, '#creditLink-field').hidden).toBe(true);
    choose(root, 'credit-full');
    expect($(root, '#creditName-field').hidden).toBe(false);
    expect($(root, '#creditLink-field').hidden).toBe(false);
    expect($(root, '#creditName-label').textContent).toBe('Full name to show (required)');
  });

  it('keeps the request while the popup is closed, and nothing before there is something to keep', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    panel.shown();
    await wait(5);
    expect(await kept(api)).toBeNull();
    type(root, 'story', 'The checkout button has no name.');
    await wait(5);
    expect(panel.started).toBe(true);
    expect((await kept(api))?.answers.story).toBe('The checkout button has no name.');
    expect((await kept(api))?.open).toBe(true);
    expect($(root, '#discard').hidden).toBe(false);

    // Back to the findings: the popup opens on them next time.
    $<HTMLButtonElement>(root, '#help-back').click();
    await wait(5);
    expect(api.back).toHaveBeenCalledOnce();
    expect((await kept(api))?.open).toBe(false);
  });

  it('lists what is wrong, links each problem to its field, opens More choices for one in there, and sends nothing', async () => {
    const api = fakeApi();
    const { root } = render(api);
    choose(root, 'credit-handle');
    await submit(root);
    expect(api.send).not.toHaveBeenCalled();
    const summary = $(root, '.error-summary');
    expect(summary.hidden).toBe(false);
    expect(document.activeElement).toBe(summary);
    expect([...summary.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Tell us what happened', 'Enter the name or handle to show']);
    expect($<HTMLDetailsElement>(root, '#more').open).toBe(true);
    const story = $(root, '#story');
    expect(story.getAttribute('aria-invalid')).toBe('true');
    expect(story.getAttribute('aria-describedby')).toBe('story-hint story-error');
    expect($(root, '#story-error').textContent).toBe('Error: Tell us what happened');
    summary.querySelector('a')!.click();
    expect(document.activeElement).toBe(story);
  });

  it('sends the answers, shows the case number until Done, and keeps nothing after', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    type(root, 'story', 'The checkout button has no name.');
    type(root, 'email', 'sam@example.org');
    await submit(root);
    expect(api.send).toHaveBeenCalledOnce();
    const data = api.sent[0]!;
    expect(Object.fromEntries(data.entries())).toEqual({
      mode: 'story',
      story: 'The checkout button has no name.',
      'p1-where': 'https://shop.example/checkout',
      'p1-setup': 'Google Chrome 143 on Windows',
      meet: 'none',
      email: 'sam@example.org',
      follow: 'yes',
      builder: 'private',
      credit: 'none',
      channel: 'extension',
    });
    const heading = $(root, '#sent-title');
    expect(document.activeElement).toBe(heading);
    expect(root.textContent).toContain('AP-2650-KTQC');
    expect(root.textContent).toContain('We emailed it to sam@example.org.');
    // Until Done, only the receipt is kept: the request itself is gone from the device.
    const receipt = await kept(api);
    expect(receipt?.sent).toEqual({ caseNumber: 'AP-2650-KTQC', autoReply: 'sent', email: 'sam@example.org' });
    expect(receipt?.answers.story).toBe('');
    expect(api.drafts.entries.get(draftKeys(TAB).pictures)).toEqual([]);

    $<HTMLButtonElement>(root, '#sent-done').click();
    await wait(5);
    expect(await kept(api)).toBeNull();
    expect(api.back).toHaveBeenCalledOnce();
    expect(panel.finished).toBe(true);
  });

  it('shows the case number again when the popup opens before Done', async () => {
    const draft = { ...newDraft('', ''), sent: { caseNumber: 'AP-2650-KTQC', autoReply: 'no-email', email: '' } };
    const { root, panel } = render(fakeApi(), { draft });
    await panel.start();
    expect(root.querySelector('#help-form')).toBeNull();
    expect($(root, '.case').textContent).toBe('AP-2650-KTQC');
  });

  it('puts the API’s field errors on the right fields', async () => {
    const api = fakeApi({ send: vi.fn(async () => ({ ok: false, reason: 'invalid', errors: { 'p1-where': 'Keep this under 1,000 characters' } }) as const) });
    const { root } = render(api);
    type(root, 'story', 'Something broke.');
    await submit(root);
    expect($(root, '#where-error').textContent).toBe('Error: Keep this under 1,000 characters');
    expect($(root, '#where').getAttribute('aria-invalid')).toBe('true');
    expect($<HTMLDetailsElement>(root, '#more').open).toBe(true);
  });

  it('offers email instead when sending fails, and keeps the answers', async () => {
    const api = fakeApi({ send: vi.fn(async () => ({ ok: false, reason: 'network' }) as const) });
    const { root } = render(api);
    type(root, 'story', 'Something broke.');
    await submit(root);
    const alert = $(root, '.alert');
    expect(alert.hidden).toBe(false);
    expect(document.activeElement).toBe(alert);
    const mail = alert.querySelector<HTMLAnchorElement>('a.btn')!;
    expect(mail.href.startsWith(`mailto:${rules.email}?subject=Help%20request&body=`)).toBe(true);
    expect(decodeURIComponent(mail.href)).toContain('Something broke.');
    expect($<HTMLTextAreaElement>(root, '#story').value).toBe('Something broke.');
    const draft = await kept(api);
    expect(draft?.answers.story).toBe('Something broke.');
    expect(draft?.sendingSince).toBeNull();
  });

  it('warns when the popup closed while the request was sending', async () => {
    const draft = newDraft('https://shop.example/checkout', 'Chrome');
    draft.answers.story = 'Something broke.';
    draft.sendingSince = Date.now() - 5000;
    const api = fakeApi();
    const { root, panel } = render(api, { draft });
    await panel.start();
    const alert = $(root, '.alert');
    expect(alert.hidden).toBe(false);
    expect(alert.textContent).toContain('This closed while your request was sending, so it may have reached us.');
    expect((await kept(api))?.sendingSince).toBeNull();
  });

  it('records: keeps the request first, gets out of the way, then shows the recording to check and trim, and sends exactly that', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    $<HTMLButtonElement>(root, '#record-start').click();
    await wait(10);
    expect(api.startRecording).toHaveBeenCalledOnce();
    // The request said it has a recording before the recording started: the popup may close any moment.
    const firstSave = vi.mocked(api.saveDraft).mock.calls.findIndex(([draft]) => draft?.recording === true);
    expect(firstSave).toBeGreaterThanOrEqual(0);
    expect(vi.mocked(api.saveDraft).mock.invocationCallOrder[firstSave]!).toBeLessThan(vi.mocked(api.startRecording).mock.invocationCallOrder[0]!);
    expect(api.close).toHaveBeenCalledOnce();
    expect($(root, '#record-status').textContent).toContain('Alt+Shift+S');
    expect($(root, '#record-stop').hidden).toBe(false);

    await panel.recordingStopped();
    expect($(root, '#preview').hidden).toBe(false);
    expect(document.activeElement).toBe($(root, '#preview-title'));
    expect($(root, '#record-status').textContent).toBe('Recording stopped.');
    // Text boxes are blurred, but the rest of the page is not.
    expect($(root, '#personal-hint').hidden).toBe(false);
    const start = $<HTMLInputElement>(root, '#trim-start');
    const end = $<HTMLInputElement>(root, '#trim-end');
    expect(end.max).toBe('5');
    start.value = '2';
    start.dispatchEvent(new Event('input', { bubbles: true }));
    end.value = '4';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    expect(start.getAttribute('aria-valuetext')).toBe('2 seconds');
    expect($(root, '#trim-summary').textContent).toMatch(/^Sends 0:02: from 0:02 to 0:04\. About \d+ KB\.$/);
    expect($(root, '#send-summary').textContent).toContain('a 0:02 recording');
    await wait(5);
    expect((await kept(api))?.trim).toEqual({ start: 2, end: 4 });

    type(root, 'story', 'Watch the recording.');
    await submit(root);
    expect(api.requestUpload).toHaveBeenCalledOnce();
    const [meta] = vi.mocked(api.requestUpload).mock.calls[0]!;
    expect(meta).toMatchObject({ type: 'video/webm', seconds: 2 });
    const uploaded = vi.mocked(api.upload).mock.calls[0]![1];
    expect(uploaded.size).toBe(meta.size);
    // Two seconds of frames, plus the file's own bytes.
    expect(uploaded.size).toBeGreaterThan(8 * 1000);
    expect(uploaded.size).toBeLessThan(9 * 1000 + 1000);
    expect(api.sent[0]!.get('recording')).toBe('recordings/r.webm');
    // Sent: the recorder lets go of it.
    expect(api.dropRecording).toHaveBeenCalled();
  });

  it('picks up where it was when the popup opens again: answers, pictures, the recording and its trim', async () => {
    const draft = newDraft('https://shop.example/checkout', 'Chrome');
    draft.answers.story = 'The total changes at the last step.';
    draft.answers.credit = 'handle';
    draft.answers.creditName = 'Sam';
    draft.pictures = [{ dataUrl: PICTURE, name: 'page-1.jpg' }];
    draft.recording = true;
    draft.trim = { start: 1, end: 3 };
    // Handed over before: no news about why it stopped.
    const api = fakeApi({
      collectRecording: vi.fn(async () => ({
        frames: fakeFrames(),
        track: { codecId: 'V_VP8', width: 640, height: 360 } as const,
        durationMs: 5000,
        stopped: null,
      })),
    });
    const { root, panel } = render(api, { draft });
    expect($<HTMLTextAreaElement>(root, '#story').value).toBe('The total changes at the last step.');
    expect($<HTMLInputElement>(root, '#credit-handle').checked).toBe(true);
    expect($<HTMLInputElement>(root, '#creditName').value).toBe('Sam');
    expect($(root, '#creditName-field').hidden).toBe(false);
    expect($(root, '#discard').hidden).toBe(false);
    await panel.start();
    expect(root.querySelectorAll('#picture-list li')).toHaveLength(1);
    expect($(root, '#preview').hidden).toBe(false);
    expect($<HTMLInputElement>(root, '#trim-start').value).toBe('1');
    expect($<HTMLInputElement>(root, '#trim-end').value).toBe('3');
    expect($(root, '#record-status').textContent).toBe('');
    expect(document.activeElement).not.toBe($(root, '#preview-title'));
  });

  it('shows the recording under way when the popup opens on the recorded tab', async () => {
    const draft = newDraft('https://shop.example/checkout', 'Chrome');
    draft.recording = true;
    const api = fakeApi({
      recordStatus: vi.fn(async () => ({ recording: true, tabId: TAB, thisTab: false, elapsedMs: 4000, paused: false, maxSeconds: 180, shortcut: 'Alt+Shift+S' })),
    });
    const { root, panel } = render(api, { draft });
    await panel.start();
    expect($(root, '#record-stop').hidden).toBe(false);
    expect($(root, '#record-start').hidden).toBe(true);
    expect(api.collectRecording).not.toHaveBeenCalled();
    $<HTMLButtonElement>(root, '#record-stop').click();
    expect(api.stopRecording).toHaveBeenCalledOnce();
  });

  it('says when the recording was lost', async () => {
    const draft = newDraft('https://shop.example/checkout', 'Chrome');
    draft.recording = true;
    const api = fakeApi({ collectRecording: vi.fn(async () => null) });
    const { root, panel } = render(api, { draft });
    await panel.start();
    expect($(root, '#record-status').textContent).toBe('The recording was lost. Please record it again.');
    expect($(root, '#preview').hidden).toBe(true);
    expect((await kept(api))?.recording ?? false).toBe(false);
  });

  it('can send without the recording when it does not upload', async () => {
    const api = fakeApi({
      upload: vi.fn(async () => ({ ok: false, reason: 'network' }) as const),
      collectRecording: vi.fn(async () => ({
        frames: fakeFrames(),
        track: { codecId: 'V_VP8', width: 640, height: 360 } as const,
        durationMs: 5000,
        stopped: 'time' as const,
      })),
    });
    const { root, panel } = render(api);
    $<HTMLButtonElement>(root, '#record-start').click();
    await wait(10);
    await panel.recordingStopped();
    expect($(root, '#record-status').textContent).toBe('Recording stopped at the 3-minute limit.');
    type(root, 'story', 'Watch the recording.');
    await submit(root);
    expect(api.send).not.toHaveBeenCalled();
    const alert = $(root, '.alert');
    expect(alert.textContent).toContain("The recording didn't send");
    const without = [...alert.querySelectorAll('button')].find((b) => b.textContent === 'Send without the recording')!;
    without.click();
    await wait(20);
    expect(api.send).toHaveBeenCalledOnce();
    expect(api.sent[0]!.has('recording')).toBe(false);
  });

  it('deletes a recording when asked, and tells the recorder', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    $<HTMLButtonElement>(root, '#record-start').click();
    await wait(10);
    await panel.recordingStopped();
    $<HTMLButtonElement>(root, '#record-delete').click();
    expect($(root, '#preview').hidden).toBe(true);
    expect(api.dropRecording).toHaveBeenCalled();
    expect(document.activeElement).toBe($(root, '#record-start'));
    await wait(5);
    expect(await kept(api)).toBeNull();
  });

  it('explains how to allow recording when the browser says no, and keeps no recording', async () => {
    const api = fakeApi({ startRecording: vi.fn(async () => ({ ok: false, reason: 'no-permission' }) as const) });
    const { root } = render(api);
    $<HTMLButtonElement>(root, '#record-start').click();
    await wait(10);
    expect($(root, '#record-status').textContent).toBe(
      'To record this page, close this, press the TestProduct button in the toolbar again, and try once more.',
    );
    expect($(root, '#record-stop').hidden).toBe(true);
    expect(api.close).not.toHaveBeenCalled();
    expect(await kept(api)).toBeNull();
  });

  it('cannot record or take a picture while another tab is recorded', async () => {
    const api = fakeApi({
      recordStatus: vi.fn(async () => ({ recording: true, tabId: 99, thisTab: false, elapsedMs: 0, paused: false, maxSeconds: 180, shortcut: '' })),
    });
    const { root, panel } = render(api);
    await panel.start();
    expect($<HTMLButtonElement>(root, '#record-start').disabled).toBe(true);
    expect($<HTMLButtonElement>(root, '#picture-take').disabled).toBe(true);
    expect($(root, '#record-status').textContent).toBe('Another tab is being recorded for a help request. Stop that recording first.');
    panel.otherTabRecording(false);
    expect($<HTMLButtonElement>(root, '#record-start').disabled).toBe(false);
  });

  it('takes pictures of the page, keeps them, describes them, and removes them', async () => {
    const api = fakeApi();
    const { root } = render(api);
    $<HTMLButtonElement>(root, '#picture-take').click();
    await wait(10);
    $<HTMLButtonElement>(root, '#picture-take').click();
    await wait(10);
    const images = root.querySelectorAll<HTMLImageElement>('#picture-list img');
    expect([...images].map((img) => img.alt)).toEqual(['Picture 1, of the page', 'Picture 2, of the page']);
    expect($(root, '#personal-hint').hidden).toBe(false);
    expect((await kept(api))?.pictures).toHaveLength(2);
    const remove = root.querySelectorAll<HTMLButtonElement>('#picture-list button');
    expect(remove[0]!.getAttribute('aria-label')).toBe('Remove picture 1');
    remove[0]!.click();
    expect(root.querySelectorAll('#picture-list li')).toHaveLength(1);
    expect($(root, '#pictures-status').textContent).toBe('Picture 1 removed. 1 picture left.');
    await wait(5);
    expect((await kept(api))?.pictures).toHaveLength(1);
    type(root, 'story', 'See the picture.');
    await submit(root);
    expect(api.sent[0]!.getAll('files')).toHaveLength(1);
  });

  it('says so when the pictures cannot be kept while the popup is closed', async () => {
    const api = fakeApi({ saveDraft: vi.fn(async (_draft, withPictures: boolean) => !withPictures) });
    const { root } = render(api);
    $<HTMLButtonElement>(root, '#picture-take').click();
    await wait(10);
    expect($(root, '#pictures-status').textContent).toBe(
      "These pictures can't be kept while this is closed. Send your request before you click away.",
    );
  });

  it('holds to the picture limits', async () => {
    const api = fakeApi();
    const { root } = render(api);
    for (let i = 0; i <= rules.pictures.max; i += 1) {
      $<HTMLButtonElement>(root, '#picture-take').click();
      await wait(5);
    }
    type(root, 'story', 'Pictures.');
    await submit(root);
    expect(api.send).not.toHaveBeenCalled();
    expect($(root, '#pictures-error').textContent).toBe('Error: Send up to 6 pictures at a time. You can reply to your confirmation email with more.');
  });

  it('deletes the whole request, after asking', async () => {
    const api = fakeApi();
    const { root, panel } = render(api);
    type(root, 'story', 'Never mind.');
    $<HTMLButtonElement>(root, '#picture-take').click();
    await wait(10);
    $<HTMLButtonElement>(root, '#discard').click();
    const confirm = $(root, '#discard-confirm');
    expect(confirm.hidden).toBe(false);
    expect(confirm.getAttribute('role')).toBe('group');
    expect(document.activeElement).toBe($(root, '#discard-no'));
    $<HTMLButtonElement>(root, '#discard-no').click();
    expect(confirm.hidden).toBe(true);
    expect(document.activeElement).toBe($(root, '#discard'));

    $<HTMLButtonElement>(root, '#discard').click();
    $<HTMLButtonElement>(root, '#discard-yes').click();
    await wait(10);
    expect(await kept(api)).toBeNull();
    expect(api.drafts.entries.size).toBe(0);
    expect(api.dropRecording).toHaveBeenCalled();
    expect(api.back).toHaveBeenCalledOnce();
    expect(panel.finished).toBe(true);
  });

  it('works without a linked page: nothing to record or picture', () => {
    const { root } = render(fakeApi(), { source: { tabId: null, address: '' } });
    expect($<HTMLButtonElement>(root, '#record-start').disabled).toBe(true);
    expect($<HTMLButtonElement>(root, '#picture-take').disabled).toBe(true);
  });
});
