/**
 * The help page: "Show us where it hurts".
 *
 * A form in the extension's own tab, never in the page that hurts, so nothing
 * the requester types can be read by that page. It asks what the web form at
 * a11ypract.org/request-help asks, in "In your own words" mode, plus two ways
 * to show the problem: record the page's tab (Chrome) and take a picture of it.
 * Recordings and pictures stay in memory until the requester presses Send
 * request; the "Check and send" list says exactly what will go.
 *
 * This module builds and runs the form. It takes everything that touches the
 * extension or the network as `HelpPageApi`, so it can be tested on its own.
 */
import { muxWebm, type EncodedFrame, type WebmTrack } from '@/capture/webm';
import { frameBytes, trimFrames, type TrimResult } from '@/capture/trim';
import type { HelpResult, PictureResult, StopReason } from '@/lib/messages';
import { HELP_STRINGS as S } from '@/lib/strings';
import { h } from '@/overlay/finding-item';
import type { HelpRules, RecordingRules } from '@/rules/help';
import type { SendResult, UploadResult, UploadTicket } from './client';
import {
  cleanAnswers,
  fieldForServerError,
  validateAnswers,
  type BuilderChoice,
  type CreditChoice,
  type FieldErrors,
  type HelpAnswers,
  type MeetChoice,
} from './form';
import { dataUrlToBlob, formatSize, formatTime, isPicture, preparePicture, spokenTime } from './pictures';
import { answersAsText, helpFormData, type Picture } from './submission';

export interface CollectedRecording {
  readonly frames: EncodedFrame[];
  readonly track: WebmTrack;
  readonly durationMs: number;
}

/** Everything the page does outside itself. */
export interface HelpPageApi {
  startRecording(): Promise<HelpResult>;
  stopRecording(): Promise<void>;
  /** The finished recording, from the offscreen document. */
  collectRecording(): Promise<CollectedRecording | null>;
  /** The page has the recording: the recorder can let go of it. */
  recordingTaken(): void;
  /** The requester deleted the recording, or sent it. */
  dropRecording(): void;
  takePicture(): Promise<PictureResult>;
  requestUpload(recording: { type: string; size: number; seconds: number }): Promise<UploadTicket>;
  upload(ticket: Extract<UploadTicket, { ok: true }>, blob: Blob, onProgress: (fraction: number) => void): Promise<UploadResult>;
  send(data: FormData): Promise<SendResult>;
  copyText(text: string): Promise<boolean>;
  /** The keyboard shortcut that stops a recording, like "Alt+Shift+S", or "" if none is set. */
  stopShortcut(): Promise<string>;
}

export interface HelpPageOptions {
  readonly doc: Document;
  /** The page is built inside this element. */
  readonly root: HTMLElement;
  readonly product: string;
  readonly rules: HelpRules;
  readonly recordingRules: RecordingRules;
  /** The page the requester came from: its tab, and its address without query or fragment. */
  readonly source: { readonly tabId: number | null; readonly address: string };
  /** The start of the "device, browser and tools" answer. */
  readonly setup: string;
  /** True where the browser can record a tab. */
  readonly canRecord: boolean;
  readonly api: HelpPageApi;
}

interface HeldPicture extends Picture {
  readonly url: string;
  readonly fromPage: boolean;
}

type RecordState = 'idle' | 'starting' | 'recording' | 'collecting' | 'ready';

/** Error summary order: the order of the questions on the page. */
const FIELD_ORDER = [
  'story',
  'where',
  'setup',
  'pictures',
  'callPlatform',
  'meetNeeds',
  'name',
  'email',
  'creditName',
  'creditLink',
];

export class HelpPage {
  private readonly doc: Document;
  private readonly rules: HelpRules;
  private readonly api: HelpPageApi;
  private readonly form: HTMLFormElement;
  private readonly summary: HTMLElement;
  private readonly alert: HTMLElement;
  private readonly controls = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
  private readonly errorTexts = new Map<string, HTMLElement>();
  private readonly hints = new Map<string, string>();
  private readonly announcer: HTMLElement;

  // Recording.
  private recordState: RecordState = 'idle';
  private recording: CollectedRecording | null = null;
  private trimmed: TrimResult | null = null;
  private previewUrl: string | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** The id the upload gave the recording; reset when the trim changes. */
  private uploadedRecording: string | null = null;
  private skipRecording = false;
  private readonly recordStart: HTMLButtonElement;
  private readonly recordStop: HTMLButtonElement;
  private readonly recordStatus: HTMLElement;
  private readonly preview: HTMLElement;
  private readonly previewTitle: HTMLElement;
  private readonly video: HTMLVideoElement;
  private readonly trimStart: HTMLInputElement;
  private readonly trimEnd: HTMLInputElement;
  private readonly trimStartValue: HTMLOutputElement;
  private readonly trimEndValue: HTMLOutputElement;
  private readonly trimSummary: HTMLElement;

  // Pictures.
  private pictures: HeldPicture[] = [];
  private readonly pictureList: HTMLUListElement;
  private readonly pictureStatus: HTMLElement;
  private readonly takePictureButton: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;

  // Sending.
  private sending = false;
  private sent = false;
  private readonly sendButton: HTMLButtonElement;
  private readonly sendStatus: HTMLElement;
  private readonly sendList: HTMLUListElement;

  constructor(private readonly options: HelpPageOptions) {
    const { doc, rules, api } = options;
    this.doc = doc;
    this.rules = rules;
    this.api = api;
    const x: Build = (tag, attributes = {}, ...children) => h(doc, tag, attributes, ...children);

    this.announcer = x('p', { class: 'vh', 'aria-live': 'polite' });
    this.summary = x('div', { class: 'error-summary', tabindex: '-1', hidden: '' });
    this.alert = x('div', { class: 'alert', tabindex: '-1', role: 'alert', hidden: '' });

    // ── Recording controls ──
    this.recordStart = x('button', { type: 'button', class: 'btn btn-primary', id: 'record-start' }, S.recordStart);
    this.recordStop = x('button', { type: 'button', class: 'btn', id: 'record-stop', hidden: '' }, S.recordStop);
    this.recordStatus = x('p', { class: 'status', id: 'record-status', role: 'status' });
    this.previewTitle = x('h4', { class: 'subtitle', id: 'preview-title', tabindex: '-1' }, S.previewHeading);
    this.video = x('video', { id: 'preview-video', controls: '', preload: 'metadata', 'aria-label': S.previewLabel });
    this.video.muted = true;
    this.trimStart = x('input', { type: 'range', id: 'trim-start', min: '0', max: '1', step: '1', value: '0' });
    this.trimEnd = x('input', { type: 'range', id: 'trim-end', min: '0', max: '1', step: '1', value: '1' });
    this.trimStartValue = x('output', { for: 'trim-start', id: 'trim-start-value' });
    this.trimEndValue = x('output', { for: 'trim-end', id: 'trim-end-value' });
    this.trimSummary = x('p', { class: 'hint', id: 'trim-summary' });
    const deleteButton = x('button', { type: 'button', class: 'btn', id: 'record-delete' }, S.deleteRecording);
    this.preview = x(
      'div',
      { class: 'preview', id: 'preview', hidden: '' },
      this.previewTitle,
      x('p', { class: 'hint' }, S.previewHint),
      this.video,
      x(
        'fieldset',
        { class: 'trim' },
        x('legend', {}, S.trimLegend),
        x('div', { class: 'range' }, x('label', { for: 'trim-start' }, S.trimStart), this.trimStart, this.trimStartValue),
        x('div', { class: 'range' }, x('label', { for: 'trim-end' }, S.trimEnd), this.trimEnd, this.trimEndValue),
        this.trimSummary,
      ),
      x('p', { class: 'hint' }, S.recordReplaceNote),
      x('div', { class: 'actions' }, deleteButton),
    );

    // ── Picture controls ──
    this.takePictureButton = x('button', { type: 'button', class: 'btn', id: 'picture-take' }, S.takePicture);
    const addButton = x('button', { type: 'button', class: 'btn', id: 'pictures', 'aria-describedby': 'pictures-hint' }, S.addPictures);
    this.fileInput = x('input', { type: 'file', accept: 'image/*', multiple: '', hidden: '', id: 'picture-files', tabindex: '-1' });
    this.pictureList = x('ul', { class: 'picture-list', id: 'picture-list' });
    this.pictureStatus = x('p', { class: 'status', role: 'status', id: 'pictures-status' });

    // ── Send ──
    this.sendButton = x('button', { type: 'submit', class: 'btn btn-primary btn-large', id: 'send' }, S.send);
    this.sendStatus = x('p', { class: 'status', role: 'status', id: 'send-status' });
    this.sendList = x('ul', { class: 'send-list', id: 'send-list' });

    this.form = x('form', { novalidate: '', 'aria-describedby': 'required-note', id: 'help-form' });
    this.form.append(
      x('p', { class: 'hint', id: 'required-note' }, S.requiredNote),
      this.summary,
      this.alert,
      this.whatSection(x),
      this.showSection(x, addButton),
      this.meetSection(x),
      this.reachSection(x),
      this.afterSection(x),
      this.sendSection(x),
    );

    const intro = x('p', { class: 'prose' }, S.intro(rules.practice));
    const from = options.source.address
      ? x('p', { class: 'prose from' }, `${S.fromPage} `, x('span', { class: 'address' }, options.source.address))
      : x('p', { class: 'prose from' }, S.noPage);
    options.root.replaceChildren(intro, from, this.form, this.announcer);

    this.wire(deleteButton, addButton);
    this.refreshRecordControls();
    this.refreshSendList();
  }

  // ── Building the form ──────────────────────────────────────────────────

  private whatSection(x: Build): HTMLElement {
    const { rules, options } = this;
    const symptoms = x(
      'fieldset',
      { class: 'group', 'aria-describedby': 'symptoms-hint' },
      x('legend', { class: 'legend' }, S.symptomsLegend),
      x('p', { class: 'hint', id: 'symptoms-hint' }, S.symptomsHint),
      ...rules.symptoms.map((symptom) => this.choice('checkbox', 'symptoms', `symptom-${symptom.id}`, symptom.id, symptom.label)),
    );
    const urgent = x(
      'fieldset',
      { class: 'group', 'aria-describedby': 'urgent-hint urgent-danger' },
      x('legend', { class: 'legend' }, S.urgentLegend),
      x('p', { class: 'hint', id: 'urgent-hint' }, S.urgentHint),
      this.choice('checkbox', 'urgent', 'urgent', 'yes', S.urgentLabel),
      x('p', { class: 'prose', id: 'urgent-danger' }, S.urgentDanger),
    );
    return x(
      'section',
      { class: 'section', 'aria-labelledby': 'what-title' },
      x('h2', { class: 'section-title', id: 'what-title' }, S.whatHeading),
      this.field('story', S.storyLabel, S.storyHint, this.textArea('story', 8, { 'aria-required': 'true' })),
      this.field('where', S.whereLabel, S.whereHint, this.textInput('where', options.source.address, { autocomplete: 'off', spellcheck: 'false' })),
      symptoms,
      this.field('setup', S.setupLabel, S.setupHint, this.textArea('setup', 2, {}, options.setup)),
      urgent,
    );
  }

  private showSection(x: Build, addButton: HTMLButtonElement): HTMLElement {
    const minutes = Math.round(this.options.recordingRules.maxSeconds / 60);
    const record = this.options.canRecord
      ? x(
          'div',
          { class: 'media-block', id: 'record-block' },
          x('h3', { class: 'subtitle', id: 'record-title' }, S.recordHeading),
          x('p', { class: 'hint', id: 'record-hint' }, S.recordHint(minutes)),
          x('p', { class: 'hint' }, S.recordSpeech),
          x('div', { class: 'actions' }, this.recordStart, this.recordStop),
          this.recordStatus,
          this.preview,
        )
      : x('div', { class: 'media-block', hidden: '' });
    const { pictures } = this.rules;
    return x(
      'section',
      { class: 'section', 'aria-labelledby': 'show-title' },
      x('h2', { class: 'section-title', id: 'show-title' }, S.showHeading),
      x('p', { class: 'prose' }, S.showIntro),
      record,
      x(
        'div',
        { class: 'media-block' },
        x('h3', { class: 'subtitle' }, S.picturesHeading),
        x('p', { class: 'hint', id: 'pictures-hint' }, S.picturesHint(pictures.max, formatSize(pictures.maxBytes))),
        this.errorText('pictures'),
        x('div', { class: 'actions' }, this.takePictureButton, addButton, this.fileInput),
        this.pictureStatus,
        this.pictureList,
      ),
    );
  }

  private meetSection(x: Build): HTMLElement {
    const choices: [MeetChoice, string, string | undefined][] = [
      ['none', S.meetNone, undefined],
      ['office-hours', S.meetOfficeHours, this.rules.officeHours],
      ['call', S.meetCall, S.meetCallHint],
    ];
    return x(
      'fieldset',
      { class: 'section group', id: 'meet', 'aria-describedby': 'meet-hint' },
      x('legend', {}, x('h2', { class: 'section-title' }, S.meetLegend)),
      x('p', { class: 'hint', id: 'meet-hint' }, S.meetHint),
      ...choices.map(([value, label, hint]) => this.choice('radio', 'meet', `meet-${value}`, value, label, hint, value === 'none')),
      this.field('callPlatform', S.callPlatformLabel, S.callPlatformHint, this.textInput('callPlatform', '', { autocomplete: 'off' })),
      this.field('meetNeeds', S.meetNeedsLabel, S.meetNeedsHint, this.textArea('meetNeeds', 2)),
    );
  }

  private reachSection(x: Build): HTMLElement {
    return x(
      'section',
      { class: 'section', 'aria-labelledby': 'reach-title' },
      x('h2', { class: 'section-title', id: 'reach-title' }, S.reachHeading),
      this.field('name', S.nameLabel, S.nameHint, this.textInput('name', '', { autocomplete: 'name' })),
      this.field('email', S.emailLabel, S.emailHint, this.textInput('email', '', { type: 'email', autocomplete: 'email', spellcheck: 'false' })),
      this.choice('checkbox', 'follow', 'follow', 'yes', S.followLabel, S.followHint, true),
    );
  }

  private afterSection(x: Build): HTMLElement {
    const builders = this.rules.builderChoices.map((choice) =>
      this.choice(
        'radio',
        'builder',
        `builder-${choice.id}`,
        choice.id,
        choice.id === 'private' ? `${choice.label}${S.recommended}` : choice.label,
        choice.id === 'contact' ? S.needsEmail : undefined,
        choice.id === 'private',
      ),
    );
    const credits = this.rules.creditChoices.map((choice) =>
      this.choice('radio', 'credit', `credit-${choice.id}`, choice.id, choice.label, undefined, choice.id === 'none'),
    );
    return x(
      'section',
      { class: 'section', 'aria-labelledby': 'after-title' },
      x('h2', { class: 'section-title', id: 'after-title' }, S.afterHeading),
      x(
        'fieldset',
        { class: 'group', 'aria-describedby': 'builder-hint' },
        x('legend', { class: 'legend' }, S.builderLegend),
        x('p', { class: 'hint', id: 'builder-hint' }, S.builderHint),
        ...builders,
      ),
      x(
        'fieldset',
        { class: 'group', 'aria-describedby': 'credit-hint' },
        x('legend', { class: 'legend' }, S.creditLegend),
        x('p', { class: 'hint', id: 'credit-hint' }, S.creditHint),
        ...credits,
        this.field('creditName', S.creditNameHandle, undefined, this.textInput('creditName', '', { autocomplete: 'off', 'aria-required': 'true' })),
        this.field(
          'creditLink',
          S.creditLinkLabel,
          S.creditLinkHint,
          this.textInput('creditLink', '', { type: 'url', inputmode: 'url', autocomplete: 'url', spellcheck: 'false' }),
        ),
      ),
    );
  }

  private sendSection(x: Build): HTMLElement {
    return x(
      'section',
      { class: 'section', 'aria-labelledby': 'send-title' },
      x('h2', { class: 'section-title', id: 'send-title' }, S.sendHeading),
      x('p', { class: 'prose' }, S.sendList(this.rules.practice)),
      this.sendList,
      x('p', { class: 'privacy' }, x('strong', {}, S.privacyLead), ` ${this.rules.privacyNote}`),
      x('div', { class: 'actions' }, this.sendButton),
      this.sendStatus,
    );
  }

  /** A label, an optional hint, a place for an error, then the control. */
  private field(id: string, label: string, hint: string | undefined, control: HTMLInputElement | HTMLTextAreaElement): HTMLElement {
    const doc = this.doc;
    this.controls.set(id, control);
    if (hint) this.hints.set(id, `${id}-hint`);
    this.describe(id);
    return h(
      doc,
      'div',
      { class: 'field', id: `${id}-field` },
      h(doc, 'label', { for: id, class: 'label', id: `${id}-label` }, label),
      ...(hint ? [h(doc, 'p', { class: 'hint', id: `${id}-hint` }, hint)] : []),
      this.errorText(id),
      control,
    );
  }

  private errorText(id: string): HTMLElement {
    const text = h(this.doc, 'p', { class: 'error', id: `${id}-error`, hidden: '' });
    this.errorTexts.set(id, text);
    return text;
  }

  private textInput(id: string, value: string, attributes: Record<string, string> = {}): HTMLInputElement {
    const input = h(this.doc, 'input', { type: 'text', id, name: id, class: 'input', ...attributes });
    input.value = value;
    return input;
  }

  private textArea(id: string, rows: number, attributes: Record<string, string> = {}, value = ''): HTMLTextAreaElement {
    const area = h(this.doc, 'textarea', { id, name: id, rows: String(rows), class: 'input', ...attributes });
    area.value = value;
    return area;
  }

  private choice(
    type: 'radio' | 'checkbox',
    name: string,
    id: string,
    value: string,
    label: string,
    hint?: string,
    checked = false,
  ): HTMLElement {
    const doc = this.doc;
    const input = h(doc, 'input', { type, name, id, value, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}) });
    input.checked = checked;
    return h(
      doc,
      'div',
      { class: 'check' },
      input,
      h(
        doc,
        'label',
        { for: id },
        h(doc, 'span', { class: 'name' }, label),
        ...(hint ? [h(doc, 'span', { class: 'desc', id: `${id}-hint` }, hint)] : []),
      ),
    );
  }

  private describe(id: string, error = false): void {
    const control = this.controls.get(id);
    if (!control) return;
    const ids = [this.hints.get(id), error ? `${id}-error` : undefined].filter(Boolean);
    if (ids.length > 0) control.setAttribute('aria-describedby', ids.join(' '));
    else control.removeAttribute('aria-describedby');
    if (error) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  }

  // ── Behavior ───────────────────────────────────────────────────────────

  private wire(deleteButton: HTMLButtonElement, addButton: HTMLButtonElement): void {
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    this.form.addEventListener('change', () => {
      this.refreshFollowUps();
      this.refreshSendList();
    });
    this.form.addEventListener('input', () => this.refreshSendList());
    this.recordStart.addEventListener('click', () => void this.startRecording());
    this.recordStop.addEventListener('click', () => void this.api.stopRecording());
    deleteButton.addEventListener('click', () => this.deleteRecording(true));
    this.trimStart.addEventListener('input', () => this.onTrim('start'));
    this.trimEnd.addEventListener('input', () => this.onTrim('end'));
    this.takePictureButton.addEventListener('click', () => void this.takePicture());
    addButton.addEventListener('click', () => this.fileInput.click());
    this.fileInput.addEventListener('change', () => void this.addFiles());
    this.refreshFollowUps();
  }

  /** Shows the follow-up questions that apply to the current choices. */
  private refreshFollowUps(): void {
    const meet = this.radio<MeetChoice>('meet');
    const credit = this.radio<CreditChoice>('credit');
    this.show('callPlatform', meet === 'call');
    this.show('meetNeeds', meet !== 'none');
    this.show('creditName', credit !== 'none');
    this.show('creditLink', credit === 'full');
    const label = this.doc.getElementById('creditName-label');
    if (label) label.textContent = credit === 'full' ? S.creditNameFull : S.creditNameHandle;
  }

  private show(id: string, visible: boolean): void {
    const field = this.doc.getElementById(`${id}-field`);
    if (field) field.hidden = !visible;
  }

  private radio<T extends string>(name: string): T {
    const checked = this.form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`);
    return (checked?.value ?? '') as T;
  }

  private checkbox(id: string): boolean {
    return this.form.querySelector<HTMLInputElement>(`#${id}`)?.checked ?? false;
  }

  private text(id: string): string {
    return this.controls.get(id)?.value ?? '';
  }

  /** What the requester entered, as typed. */
  private readAnswers(): HelpAnswers {
    return {
      story: this.text('story'),
      where: this.text('where'),
      symptoms: [...this.form.querySelectorAll<HTMLInputElement>('input[name="symptoms"]:checked')].map((box) => box.value),
      setup: this.text('setup'),
      urgent: this.checkbox('urgent'),
      meet: this.radio<MeetChoice>('meet') || 'none',
      callPlatform: this.text('callPlatform'),
      meetNeeds: this.text('meetNeeds'),
      name: this.text('name'),
      email: this.text('email'),
      follow: this.checkbox('follow'),
      builder: this.radio<BuilderChoice>('builder') || 'private',
      credit: this.radio<CreditChoice>('credit') || 'none',
      creditName: this.text('creditName'),
      creditLink: this.text('creditLink'),
    };
  }

  /** True when leaving the page would lose something the requester made. */
  get dirty(): boolean {
    if (this.sent) return false;
    const answers = this.readAnswers();
    return Boolean(answers.story.trim()) || this.recording !== null || this.pictures.length > 0 || this.recordState !== 'idle';
  }

  private say(text: string): void {
    // Cleared first so the same words are read again.
    this.announcer.textContent = '';
    setTimeout(() => {
      this.announcer.textContent = text;
    }, 50);
  }

  // ── Recording ──────────────────────────────────────────────────────────

  private refreshRecordControls(): void {
    const state = this.recordState;
    const noSource = this.options.source.tabId === null;
    this.recordStart.hidden = state === 'recording';
    this.recordStart.disabled = noSource || state === 'starting' || state === 'collecting' || this.sending;
    this.recordStop.hidden = state !== 'recording';
    this.takePictureButton.disabled = noSource || state === 'starting' || state === 'recording' || this.sending;
  }

  private async startRecording(): Promise<void> {
    if (this.recordState === 'starting' || this.recordState === 'recording') return;
    this.recordState = 'starting';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordStarting;
    const result = await this.api.startRecording();
    if (!result.ok) {
      this.recordState = this.recording ? 'ready' : 'idle';
      this.refreshRecordControls();
      this.recordStatus.textContent = this.failureText(result.reason, 'record');
      return;
    }
    // A new recording replaces the one being checked.
    this.deleteRecording(false);
    this.recordState = 'recording';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordGoing(await this.api.stopShortcut());
  }

  /** The background worker says the recording ended. */
  async recordingStopped(reason: StopReason): Promise<void> {
    if (this.recordState !== 'recording' && this.recordState !== 'starting') return;
    this.recordState = 'collecting';
    this.refreshRecordControls();
    const minutes = Math.round(this.options.recordingRules.maxSeconds / 60);
    const stopped = reason === 'time' ? S.recordStopped.time(minutes) : S.recordStopped[reason];
    this.recordStatus.textContent = stopped;
    const recording = await this.api.collectRecording();
    this.api.recordingTaken();
    if (!recording || recording.frames.length === 0) {
      this.recordState = 'idle';
      this.refreshRecordControls();
      this.recordStatus.textContent = S.recordLost;
      return;
    }
    this.recording = recording;
    this.recordState = 'ready';
    const seconds = Math.max(1, Math.ceil(recording.durationMs / 1000));
    for (const range of [this.trimStart, this.trimEnd]) range.max = String(seconds);
    this.trimStart.value = '0';
    this.trimEnd.value = String(seconds);
    this.preview.hidden = false;
    this.refreshRecordControls();
    this.updateTrim(true);
    this.previewTitle.focus();
    this.say(`${stopped} ${S.saidRecordingReady}`);
  }

  /** The recording could not be collected (the recorder closed). */
  recordingLost(): void {
    if (this.recordState === 'idle' || this.recordState === 'ready') return;
    this.recordState = 'idle';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordLost;
  }

  private onTrim(moved: 'start' | 'end'): void {
    const max = Number(this.trimEnd.max);
    let start = Number(this.trimStart.value);
    let end = Number(this.trimEnd.value);
    // At least one second, and the other handle gives way.
    if (end - start < 1) {
      if (moved === 'start') end = Math.min(max, start + 1);
      else start = Math.max(0, end - 1);
      if (end - start < 1) start = end - 1;
      this.trimStart.value = String(start);
      this.trimEnd.value = String(end);
    }
    this.updateTrim(false);
  }

  /** Trims the recording to the chosen seconds and shows exactly what will be sent. */
  private updateTrim(now: boolean): void {
    if (!this.recording) return;
    const start = Number(this.trimStart.value) * 1000;
    const end = Math.min(Number(this.trimEnd.value) * 1000, this.recording.durationMs);
    this.trimmed = trimFrames(this.recording.frames, start, end);
    this.uploadedRecording = null;
    this.trimStartValue.textContent = formatTime(start);
    this.trimEndValue.textContent = formatTime(end);
    this.trimStart.setAttribute('aria-valuetext', spokenTime(start));
    this.trimEnd.setAttribute('aria-valuetext', spokenTime(end));
    const length = formatTime(this.trimmed.durationMs);
    this.trimSummary.textContent = `${S.trimSummary(formatTime(this.trimmed.startMs), formatTime(this.trimmed.startMs + this.trimmed.durationMs), length)} ${S.recordingSize(formatSize(frameBytes(this.trimmed.frames)))}`;
    this.refreshSendList();
    clearTimeout(this.previewTimer);
    // Rebuilding the file is quick, but not on every step of a dragged slider.
    this.previewTimer = setTimeout(() => this.renderPreview(), now ? 0 : 250);
  }

  private trimmedFile(): Blob | null {
    if (!this.recording || !this.trimmed || this.trimmed.frames.length === 0) return null;
    return muxWebm(this.trimmed.frames, {
      track: this.recording.track,
      durationMs: this.trimmed.durationMs,
      app: this.options.product,
    });
  }

  private renderPreview(): void {
    const file = this.trimmedFile();
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = file ? URL.createObjectURL(file) : null;
    if (this.previewUrl) this.video.src = this.previewUrl;
    else this.video.removeAttribute('src');
  }

  private deleteRecording(byRequester: boolean): void {
    const had = this.recording !== null;
    clearTimeout(this.previewTimer);
    this.recording = null;
    this.trimmed = null;
    this.uploadedRecording = null;
    this.video.removeAttribute('src');
    this.video.load();
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = null;
    this.preview.hidden = true;
    if (this.recordState === 'ready') this.recordState = 'idle';
    this.refreshRecordControls();
    this.refreshSendList();
    if (byRequester && had) {
      this.api.dropRecording();
      this.recordStatus.textContent = S.saidRecordingDeleted;
      this.recordStart.focus();
    }
  }

  // ── Pictures ───────────────────────────────────────────────────────────

  private async takePicture(): Promise<void> {
    this.takePictureButton.disabled = true;
    this.pictureStatus.textContent = S.takingPicture;
    const result = await this.api.takePicture();
    this.refreshRecordControls();
    if (!result.ok) {
      this.pictureStatus.textContent = this.failureText(result.reason, 'picture');
      return;
    }
    const blob = dataUrlToBlob(result.dataUrl);
    if (!blob) {
      this.pictureStatus.textContent = S.pictureFailed;
      return;
    }
    this.addPicture({ blob, name: `page-${this.pictures.length + 1}.jpg` }, true);
  }

  private async addFiles(): Promise<void> {
    const files = [...(this.fileInput.files ?? [])];
    this.fileInput.value = '';
    if (files.length === 0) return;
    const notPictures = files.filter((file) => !isPicture(file));
    if (notPictures.length > 0) {
      this.pictureStatus.textContent = notPictures.map((file) => S.notAPicture(file.name)).join(' ');
    }
    const pictures = files.filter(isPicture);
    if (pictures.length === 0) return;
    this.pictureStatus.textContent = S.preparingPictures(pictures.length);
    const prepared = await Promise.all(pictures.map((file) => preparePicture(file, file.name, this.rules.pictures)));
    for (const picture of prepared) this.addPicture(picture, false);
  }

  private addPicture(picture: Picture, fromPage: boolean): void {
    const url = URL.createObjectURL(picture.blob);
    this.pictures.push({ ...picture, url, fromPage });
    this.renderPictures();
    this.refreshSendList();
    this.clearError('pictures');
    this.pictureStatus.textContent = S.saidPictureAdded(this.pictures.length);
  }

  private removePicture(index: number): void {
    const [removed] = this.pictures.splice(index, 1);
    if (removed) URL.revokeObjectURL(removed.url);
    this.renderPictures();
    this.refreshSendList();
    this.pictureStatus.textContent = S.saidPictureRemoved(index + 1, this.pictures.length);
    // Focus goes to the next picture's button, or back to the picture buttons.
    const next = this.pictureList.querySelectorAll<HTMLButtonElement>('button')[Math.min(index, this.pictures.length - 1)];
    (next ?? this.doc.getElementById('pictures'))?.focus();
  }

  private renderPictures(): void {
    const doc = this.doc;
    this.pictureList.replaceChildren(
      ...this.pictures.map((picture, index) => {
        const n = index + 1;
        const remove = h(doc, 'button', { type: 'button', class: 'btn' }, S.removePicture(n));
        remove.addEventListener('click', () => this.removePicture(index));
        return h(
          doc,
          'li',
          {},
          h(doc, 'img', { src: picture.url, alt: picture.fromPage ? S.pictureOfPage(n) : S.pictureAlt(n) }),
          h(doc, 'span', { class: 'hint' }, formatSize(picture.blob.size)),
          remove,
        );
      }),
    );
  }

  private pictureErrors(): FieldErrors {
    const { max, maxBytes } = this.rules.pictures;
    if (this.pictures.length > max) return { pictures: S.tooManyPictures(max) };
    const total = this.pictures.reduce((sum, picture) => sum + picture.blob.size, 0);
    if (total > maxBytes) return { pictures: S.picturesTooBig(formatSize(total), formatSize(maxBytes)) };
    return {};
  }

  // ── Check and send ─────────────────────────────────────────────────────

  private refreshSendList(): void {
    const items = S.sendItems;
    const answers = cleanAnswers(this.readAnswers());
    const lines: string[] = [];
    if (answers.story) lines.push(items.story);
    if (answers.where) lines.push(items.where(answers.where));
    if (answers.symptoms.length > 0) lines.push(items.symptoms(answers.symptoms.length));
    if (answers.setup) lines.push(items.setup);
    if (this.trimmed && this.trimmed.frames.length > 0 && !this.skipRecording) {
      lines.push(items.recording(formatTime(this.trimmed.durationMs)));
    }
    if (this.pictures.length > 0) lines.push(items.pictures(this.pictures.length));
    if (answers.name) lines.push(items.name);
    if (answers.email) lines.push(items.email);
    lines.push(items.choices);
    this.sendList.replaceChildren(...lines.map((line) => h(this.doc, 'li', {}, line)));
  }

  private async submit(): Promise<void> {
    if (this.sending || this.sent) return;
    if (this.recordState === 'recording' || this.recordState === 'starting' || this.recordState === 'collecting') {
      this.recordStatus.focus();
      return;
    }
    this.hideAlert();
    const answers = cleanAnswers(this.readAnswers());
    const errors = { ...validateAnswers(answers, this.rules.limits), ...this.pictureErrors() };
    if (Object.keys(errors).length > 0) {
      this.showErrors(errors);
      return;
    }
    this.showErrors({});
    this.setSending(true);
    try {
      const recording = await this.uploadIfNeeded();
      if (recording === false) return;
      const data = helpFormData(answers, {
        channel: this.rules.intake.channel,
        pictures: this.pictures,
        recording,
      });
      this.sendStatus.textContent = S.saidSending;
      const result = await this.api.send(data);
      if (result.ok) {
        this.finish(result.caseNumber, result.autoReply, answers.email);
        return;
      }
      if (result.reason === 'invalid') {
        const mapped: FieldErrors = {};
        for (const [key, message] of Object.entries(result.errors)) mapped[fieldForServerError(key)] = message;
        this.showErrors(mapped);
        return;
      }
      this.showSendFailure(result.reason, answers);
    } finally {
      if (!this.sent) this.setSending(false);
    }
  }

  /**
   * Uploads the trimmed recording, if there is one to send. Resolves to its id,
   * null when there is none, or false when the upload failed (the alert says so).
   */
  private async uploadIfNeeded(): Promise<string | null | false> {
    if (this.skipRecording) return null;
    if (this.uploadedRecording) return this.uploadedRecording;
    const file = this.trimmedFile();
    if (!file || !this.trimmed) return null;
    this.sendStatus.textContent = S.uploading(0);
    const ticket = await this.api.requestUpload({ type: file.type, size: file.size, seconds: this.trimmed.durationMs / 1000 });
    if (!ticket.ok) {
      this.showUploadFailure(ticket.reason === 'too-large');
      return false;
    }
    let shown = -1;
    const uploaded = await this.api.upload(ticket, file, (fraction) => {
      const percent = Math.floor(fraction * 100);
      // Every ten percent: a status read aloud on every percent would never stop talking.
      if (percent >= shown + 10 || percent === 100) {
        shown = percent;
        this.sendStatus.textContent = S.uploading(percent);
      }
    });
    if (!uploaded.ok) {
      this.showUploadFailure(uploaded.reason === 'too-large');
      return false;
    }
    this.uploadedRecording = ticket.recording;
    return ticket.recording;
  }

  private setSending(sending: boolean): void {
    this.sending = sending;
    // aria-disabled, not disabled: a disabled button drops the keyboard focus to the page.
    // submit() ignores presses while sending.
    if (sending) this.sendButton.setAttribute('aria-disabled', 'true');
    else this.sendButton.removeAttribute('aria-disabled');
    this.sendButton.textContent = sending ? S.sending : S.send;
    if (!sending) this.sendStatus.textContent = '';
    this.refreshRecordControls();
  }

  private finish(caseNumber: string, autoReply: string, email: string): void {
    this.sent = true;
    this.api.dropRecording();
    this.deleteRecording(false);
    for (const picture of this.pictures) URL.revokeObjectURL(picture.url);
    this.pictures = [];
    const doc = this.doc;
    const heading = h(doc, 'h2', { class: 'section-title', id: 'sent-title', tabindex: '-1' }, S.sentHeading);
    const reply =
      autoReply === 'sent'
        ? S.replySent(email)
        : autoReply === 'failed' || autoReply === 'limit'
          ? S.replyFailed
          : S.replyNone(this.rules.officeHours);
    const done = h(
      doc,
      'section',
      { class: 'sent', 'aria-labelledby': 'sent-title' },
      heading,
      h(doc, 'p', { class: 'prose' }, `${S.sentCase} `, h(doc, 'strong', { class: 'case' }, caseNumber), '.'),
      h(doc, 'p', { class: 'prose' }, reply),
      h(doc, 'p', { class: 'prose' }, S.closeTab),
    );
    this.form.replaceWith(done);
    heading.focus();
  }

  // ── Errors and alerts ──────────────────────────────────────────────────

  private failureText(reason: Exclude<HelpResult, { ok: true }>['reason'], what: 'record' | 'picture'): string {
    const product = this.options.product;
    switch (reason) {
      case 'no-permission':
        return what === 'record' ? S.recordNoPermission(product) : S.pictureNoPermission(product);
      case 'busy':
        return S.recordBusy;
      case 'unsupported':
        return S.recordUnsupported;
      case 'tab-gone':
        return S.recordTabGone(product);
      case 'failed':
        return what === 'record' ? S.recordFailed : S.pictureFailed;
    }
  }

  private clearError(id: string): void {
    const text = this.errorTexts.get(id);
    if (text) {
      text.hidden = true;
      text.replaceChildren();
    }
    this.describe(id, false);
  }

  /** Shows each error at its field and lists them all at the top, in form order. */
  private showErrors(errors: FieldErrors): void {
    for (const id of this.errorTexts.keys()) this.clearError(id);
    const keys = Object.keys(errors).sort((a, b) => rank(a) - rank(b));
    if (keys.length === 0) {
      this.summary.hidden = true;
      this.summary.replaceChildren();
      return;
    }
    const doc = this.doc;
    const links = keys.map((key) => {
      const message = errors[key]!;
      const text = this.errorTexts.get(key);
      if (text) {
        text.replaceChildren(h(doc, 'span', { class: 'vh' }, S.errorPrefix), message);
        text.hidden = false;
      }
      this.describe(key, true);
      const target = this.controls.has(key) || doc.getElementById(key) ? key : 'story';
      const link = h(doc, 'a', { href: `#${target}` }, message);
      link.addEventListener('click', (event) => {
        // Move focus into the field, not just scroll to it.
        event.preventDefault();
        doc.getElementById(target)?.focus();
      });
      return h(doc, 'li', {}, link);
    });
    const title = keys.length === 1 ? S.errorSummaryOne : S.errorSummaryMany(keys.length);
    this.summary.replaceChildren(h(doc, 'h2', { class: 'section-title', id: 'error-summary-title' }, title), h(doc, 'ul', {}, ...links));
    this.summary.setAttribute('role', 'group');
    this.summary.setAttribute('aria-labelledby', 'error-summary-title');
    this.summary.hidden = false;
    this.summary.focus();
  }

  private hideAlert(): void {
    this.alert.hidden = true;
    this.alert.replaceChildren();
  }

  private showAlert(heading: string, ...body: (Node | string)[]): void {
    const doc = this.doc;
    this.alert.replaceChildren(h(doc, 'h2', { class: 'section-title' }, heading), ...body);
    this.alert.hidden = false;
    this.alert.focus();
  }

  private showUploadFailure(tooLarge: boolean): void {
    const doc = this.doc;
    const retry = h(doc, 'button', { type: 'button', class: 'btn btn-primary' }, S.retry);
    const without = h(doc, 'button', { type: 'button', class: 'btn' }, S.sendWithoutRecording);
    retry.addEventListener('click', () => {
      this.hideAlert();
      void this.submit();
    });
    without.addEventListener('click', () => {
      this.hideAlert();
      this.skipRecording = true;
      this.refreshSendList();
      void this.submit();
    });
    this.showAlert(
      S.uploadFailHeading,
      h(doc, 'p', { class: 'prose' }, tooLarge ? S.uploadTooLarge : S.uploadFail),
      h(doc, 'div', { class: 'actions' }, retry, without),
    );
  }

  private showSendFailure(reason: Exclude<SendResult, { ok: true } | { reason: 'invalid' }>['reason'], answers: HelpAnswers): void {
    const doc = this.doc;
    const email = this.rules.email;
    const p = (text: string) => h(doc, 'p', { class: 'prose' }, text);
    switch (reason) {
      case 'too-fast':
        this.showAlert(S.failTooFastHeading, p(S.failTooFast));
        return;
      case 'rate-limited':
        this.showAlert(S.failRateHeading, p(S.failRate(email)));
        return;
      case 'too-large':
        this.showAlert(S.failTooLargeHeading, p(S.failTooLarge(formatSize(this.rules.pictures.maxBytes))));
        return;
      default: {
        const text = answersAsText(answers, this.textLabels());
        const subject = encodeURIComponent('Help request');
        // Some email apps cut off long links, so the prefilled email stays short; "Copy" has it all.
        const short = text.length > 1500 ? `${text.slice(0, 1500)}\n\n[The rest didn't fit. Paste it in here.]` : text;
        const mail = h(doc, 'a', { class: 'btn btn-primary', href: `mailto:${email}?subject=${subject}&body=${encodeURIComponent(short)}` }, S.emailInstead);
        const copy = h(doc, 'button', { type: 'button', class: 'btn' }, S.copyAnswers);
        const copied = h(doc, 'p', { class: 'status', role: 'status' });
        copy.addEventListener('click', () => {
          void this.api.copyText(`To: ${email}\n\n${text}`).then((ok) => {
            copied.textContent = ok ? S.saidCopied : '';
          });
        });
        const first = reason === 'network' || reason === 'timeout' ? S.failNetwork : S.failOurSide;
        this.showAlert(S.failHeading, p(`${first} ${S.failStillHere(email)}`), h(doc, 'div', { class: 'actions' }, mail, copy), copied);
      }
    }
  }

  private textLabels() {
    const { rules } = this;
    const pick = (list: readonly { id: string; label: string }[]) => Object.fromEntries(list.map((c) => [c.id, c.label]));
    return {
      meet: { none: S.meetNone, 'office-hours': `${S.meetOfficeHours} (${rules.officeHours})`, call: S.meetCall },
      builder: pick(rules.builderChoices) as Record<BuilderChoice, string>,
      credit: pick(rules.creditChoices) as Record<CreditChoice, string>,
      symptoms: pick(rules.symptoms),
    };
  }
}

/** `h` with the document already given. */
type Build = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes?: Record<string, string>,
  ...children: (Node | string)[]
) => HTMLElementTagNameMap[K];

function rank(key: string): number {
  const index = FIELD_ORDER.indexOf(key);
  return index === -1 ? FIELD_ORDER.length : index;
}
