/**
 * "Show us where it hurts", inside the toolbar popup.
 *
 * A short form: what went wrong, a recording or a picture of the tab, an email
 * and Send. The web form's choices about telling the team, credit, urgency and
 * updates are under "More choices", already set to that form's defaults. Its
 * symptom list and meeting choices stay on the web form: here, the requester's
 * own words do that job.
 *
 * The popup closes whenever the requester clicks the page (to record it, for
 * one), so an unsent request is kept as a draft (`draft.ts`) and picked up
 * again when the popup opens. The recording stays in the offscreen document's
 * memory until the request is sent or deleted. Nothing leaves the device
 * before the requester presses Send request.
 *
 * This module builds and runs the form. It takes everything that touches the
 * extension or the network as `HelpPanelApi`, so it can be tested on its own.
 */
import { muxWebm, type EncodedFrame, type WebmTrack } from '@/capture/webm';
import { frameBytes, trimFrames, type TrimResult } from '@/capture/trim';
import type { HelpResult, PictureResult, RecordStatus, StopReason } from '@/lib/messages';
import { HELP_STRINGS as S } from '@/lib/strings';
import { h, svgIcon } from '@/overlay/finding-item';
import type { HelpRules, RecordingRules } from '@/rules/help';
import type { SendResult, UploadResult, UploadTicket } from './client';
import { isUntouched, newDraft, type DraftAnswers, type HelpDraft } from './draft';
import {
  cleanAnswers,
  fieldForServerError,
  validateAnswers,
  type BuilderChoice,
  type CreditChoice,
  type FieldErrors,
  type HelpAnswers,
} from './form';
import { dataUrlToBlob, formatSize, formatTime, spokenTime } from './pictures';
import { answersAsText, helpFormData, type Picture } from './submission';

export interface CollectedRecording {
  readonly frames: EncodedFrame[];
  readonly track: WebmTrack;
  readonly durationMs: number;
  /** Why the recording stopped, the first time it is handed over; then null. */
  readonly stopped: StopReason | null;
}

/** Everything the panel does outside itself. */
export interface HelpPanelApi {
  startRecording(): Promise<HelpResult>;
  stopRecording(): Promise<void>;
  /** Whether a tab is being recorded, and which. Null if the browser cannot record. */
  recordStatus(): Promise<RecordStatus | null>;
  /** A copy of the finished recording, from the offscreen document, which keeps holding it. */
  collectRecording(): Promise<CollectedRecording | null>;
  /** The requester deleted the recording, or sent it: the recorder lets go of it. */
  dropRecording(): void;
  takePicture(): Promise<PictureResult>;
  requestUpload(recording: { type: string; size: number; seconds: number }): Promise<UploadTicket>;
  upload(ticket: Extract<UploadTicket, { ok: true }>, blob: Blob, onProgress: (fraction: number) => void): Promise<UploadResult>;
  send(data: FormData): Promise<SendResult>;
  copyText(text: string): Promise<boolean>;
  /** The keyboard shortcut that stops a recording, like "Alt+Shift+S", or "" if none is set. */
  stopShortcut(): Promise<string>;
  /**
   * Keeps the draft while the popup is closed, or forgets it (null). Pictures
   * are written only when `withPictures` is true. False if it could not be kept.
   */
  saveDraft(draft: HelpDraft | null, withPictures: boolean): Promise<boolean>;
  /** Closes the popup, so the requester can use the page while it is recorded. */
  close(): void;
  /** Back to the findings. */
  back(): void;
}

export interface HelpPanelOptions {
  readonly doc: Document;
  /** The panel is built inside this element. */
  readonly root: HTMLElement;
  readonly product: string;
  readonly rules: HelpRules;
  readonly recordingRules: RecordingRules;
  /** The tab the popup is for, and its address without query or fragment. */
  readonly source: { readonly tabId: number | null; readonly address: string };
  /** The start of the "device, browser and tools" answer. */
  readonly setup: string;
  /** True where the browser can record a tab. */
  readonly canRecord: boolean;
  /** The unsent request kept for this tab, if any. */
  readonly draft: HelpDraft | null;
  readonly api: HelpPanelApi;
}

interface HeldPicture extends Picture {
  readonly url: string;
  readonly dataUrl: string;
}

type RecordState = 'idle' | 'starting' | 'recording' | 'collecting' | 'ready';

/** Error summary order: the order of the questions in the panel. */
const FIELD_ORDER = ['story', 'pictures', 'email', 'where', 'setup', 'name', 'creditName', 'creditLink'];
/** Questions under "More choices": an error there opens it. */
const MORE_FIELDS = new Set(['where', 'setup', 'name', 'creditName', 'creditLink']);
const BACK_ICON = 'M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z';

/** `h` with the document already given. */
type Build = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes?: Record<string, string>,
  ...children: (Node | string)[]
) => HTMLElementTagNameMap[K];

export class HelpPanel {
  private readonly doc: Document;
  private readonly rules: HelpRules;
  private readonly api: HelpPanelApi;
  private readonly x: Build;
  /** The draft as it was before the requester did anything: nothing to keep while it matches. */
  private readonly fresh: HelpDraft;
  private draft: HelpDraft;
  private readonly heading: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly more: HTMLDetailsElement;
  private readonly summary: HTMLElement;
  private readonly alert: HTMLElement;
  private readonly announcer: HTMLElement;
  private readonly controls = new Map<string, HTMLInputElement | HTMLTextAreaElement>();
  private readonly errorTexts = new Map<string, HTMLElement>();
  private readonly hints = new Map<string, string>();

  // Recording.
  private recordState: RecordState = 'idle';
  /** Another tab is being recorded: this one cannot be, for now. */
  private elsewhere = false;
  private recording: CollectedRecording | null = null;
  private trimmed: TrimResult | null = null;
  private previewUrl: string | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** The id the upload gave the recording; reset when the trim changes. */
  private uploadedRecording: string | null = null;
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
  /** Shown while there is a recording or a picture: what the blur leaves visible. */
  private readonly personalHint: HTMLElement;

  // Sending.
  private sending = false;
  private sent = false;
  private readonly sendButton: HTMLButtonElement;
  private readonly sendStatus: HTMLElement;
  private readonly sendSummary: HTMLElement;
  private readonly discardRow: HTMLElement;
  private readonly discardButton: HTMLButtonElement;

  /** True once the request is sent and closed, or deleted: the popup makes a new panel next time. */
  finished = false;

  constructor(private readonly options: HelpPanelOptions) {
    const { doc, rules, api } = options;
    this.doc = doc;
    this.rules = rules;
    this.api = api;
    const x: Build = (tag, attributes = {}, ...children) => h(doc, tag, attributes, ...children);
    this.x = x;
    this.fresh = newDraft(options.source.address, options.setup);
    this.draft = options.draft ?? newDraft(options.source.address, options.setup);

    this.announcer = x('p', { class: 'vh', 'aria-live': 'polite' });
    this.summary = x('div', { class: 'error-summary', tabindex: '-1', hidden: '' });
    this.alert = x('div', { class: 'alert', tabindex: '-1', role: 'alert', hidden: '' });

    // ── Recording and pictures ──
    this.recordStart = x('button', { type: 'button', class: 'btn', id: 'record-start' }, recordDot(doc), S.recordStart);
    this.recordStop = x('button', { type: 'button', class: 'btn btn-primary', id: 'record-stop', hidden: '' }, S.recordStop);
    this.takePictureButton = x('button', { type: 'button', class: 'btn', id: 'picture-take' }, S.takePicture);
    this.recordStatus = x('p', { class: 'status', id: 'record-status', role: 'status', tabindex: '-1' });
    this.previewTitle = x('h3', { class: 'subtitle', id: 'preview-title', tabindex: '-1' }, S.previewLabel);
    this.video = x('video', { id: 'preview-video', controls: '', preload: 'metadata', 'aria-labelledby': 'preview-title' });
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
      x('div', { class: 'actions' }, deleteButton),
    );
    this.pictureList = x('ul', { class: 'picture-list', id: 'picture-list' });
    this.pictureStatus = x('p', { class: 'status', role: 'status', id: 'pictures-status' });
    this.personalHint = x('p', { class: 'hint personal', id: 'personal-hint', hidden: '' }, S.checkPersonal);

    // ── Send ──
    this.sendButton = x('button', { type: 'submit', class: 'btn btn-primary btn-large', id: 'send', 'aria-describedby': 'send-summary' }, S.send);
    this.sendStatus = x('p', { class: 'status', role: 'status', id: 'send-status' });
    this.sendSummary = x('p', { class: 'hint', id: 'send-summary' });
    this.discardButton = x('button', { type: 'button', class: 'btn btn-quiet', id: 'discard', hidden: '' }, S.discard);
    this.discardRow = x('div', { class: 'confirm', id: 'discard-confirm', hidden: '' });

    this.more = x('details', { class: 'group more', id: 'more' });
    this.form = x('form', { novalidate: '', id: 'help-form', 'aria-labelledby': 'help-title' });
    this.form.append(
      this.summary,
      this.alert,
      this.field('story', S.storyLabel, S.storyHint, this.textArea('story', 5, { 'aria-required': 'true' })),
      this.showGroup(),
      this.field('email', S.emailLabel, S.emailHint, this.textInput('email', { type: 'email', autocomplete: 'email', spellcheck: 'false' })),
      // Next to the email, never folded away: it is ticked to begin with, as on the web form.
      this.choice('checkbox', 'follow', 'follow', 'yes', S.followLabel, S.followHint),
      this.moreGroup(),
      // The privacy note decided for the web form, above Send; folded, to keep the form short.
      x('details', { class: 'privacy', id: 'privacy' }, x('summary', {}, S.privacySummary), x('p', { class: 'prose' }, rules.privacyNote)),
      this.sendSummary,
      x('div', { class: 'actions send-actions' }, this.sendButton),
      this.sendStatus,
      x('div', { class: 'discard' }, this.discardButton, this.discardRow),
    );

    const back = x('button', { type: 'button', class: 'btn btn-icon btn-quiet', id: 'help-back', 'aria-label': S.backLabel, title: S.backLabel });
    back.append(svgIcon(doc, BACK_ICON, 20));
    back.addEventListener('click', () => this.goBack());
    this.heading = x('h2', { class: 'view-title', id: 'help-title', tabindex: '-1' }, S.title);
    options.root.replaceChildren(
      x('div', { class: 'view-head' }, back, this.heading),
      x('p', { class: 'hint intro', id: 'help-intro' }, S.intro(rules.practice)),
      this.form,
      this.announcer,
    );

    this.fill(this.draft.answers);
    this.wire(deleteButton);
    this.discardButton.hidden = isUntouched(this.draft, this.fresh);
    this.refreshFollowUps();
    this.refreshRecordControls();
    this.refreshSendSummary();
  }

  /** Picks up what the draft held: the recording, the pictures, a send that was cut off, a receipt. */
  async start(): Promise<void> {
    const draft = this.draft;
    if (draft.sent) {
      this.showSent(draft.sent.caseNumber, draft.sent.autoReply, draft.sent.email);
      return;
    }
    for (const picture of draft.pictures) {
      const blob = dataUrlToBlob(picture.dataUrl);
      if (blob) this.pictures.push({ blob, name: picture.name, dataUrl: picture.dataUrl, url: URL.createObjectURL(blob) });
    }
    this.renderPictures();
    if (draft.sendingSince !== null) {
      draft.sendingSince = null;
      this.showAlert(S.failHeading, this.x('p', { class: 'prose' }, S.interrupted));
      await this.persist();
    }
    const status = this.options.canRecord ? await this.api.recordStatus() : null;
    const tabId = this.options.source.tabId;
    if (status?.recording && status.tabId === tabId) {
      this.recordState = 'recording';
      this.recordStatus.textContent = S.recordGoing(status.shortcut);
      if (!draft.recording) {
        draft.recording = true;
        await this.persist();
      }
    } else if (draft.recording) {
      await this.collect();
    } else if (status?.recording) {
      this.elsewhere = true;
      this.recordStatus.textContent = S.recordElsewhere;
    }
    this.refreshRecordControls();
    this.refreshSendSummary();
  }

  /** Moves focus to the panel's heading, when the popup switches to it. */
  focus(): void {
    this.heading.focus();
  }

  /** The popup shows the form: it opens on the form again next time, if there is something to keep. */
  shown(): void {
    this.draft.open = true;
    void this.persist();
  }

  /** True when the requester has started a request here: something to continue. */
  get started(): boolean {
    return !this.finished && !isUntouched(this.draft, this.fresh);
  }

  // ── Building the form ──────────────────────────────────────────────────

  private showGroup(): HTMLElement {
    const { x } = this;
    const minutes = Math.round(this.options.recordingRules.maxSeconds / 60);
    const buttons = this.options.canRecord ? [this.recordStart, this.recordStop, this.takePictureButton] : [this.takePictureButton];
    return x(
      'fieldset',
      { class: 'group show', id: 'show', 'aria-describedby': 'show-hint' },
      x('legend', { class: 'legend' }, S.showLegend),
      x('p', { class: 'hint', id: 'show-hint' }, S.showHint(minutes)),
      this.errorText('pictures'),
      x('div', { class: 'actions' }, ...buttons),
      this.recordStatus,
      this.preview,
      this.pictureStatus,
      this.pictureList,
      this.personalHint,
    );
  }

  private moreGroup(): HTMLElement {
    const { x, rules } = this;
    const builders = rules.builderChoices.map((choice) =>
      this.choice(
        'radio',
        'builder',
        `builder-${choice.id}`,
        choice.id,
        choice.id === 'private' ? `${choice.label}${S.recommended}` : choice.label,
        choice.id === 'contact' ? S.needsEmail : undefined,
      ),
    );
    const credits = rules.creditChoices.map((choice) => this.choice('radio', 'credit', `credit-${choice.id}`, choice.id, choice.label));
    this.more.append(
      x('summary', {}, S.moreSummary),
      x(
        'div',
        { class: 'more-body' },
        this.field('where', S.whereLabel, S.whereHint, this.textInput('where', { autocomplete: 'off', spellcheck: 'false' })),
        this.field('setup', S.setupLabel, S.setupHint, this.textArea('setup', 2)),
        this.field('name', S.nameLabel, S.nameHint, this.textInput('name', { autocomplete: 'name' })),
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
          this.field('creditName', S.creditNameHandle, undefined, this.textInput('creditName', { autocomplete: 'off', 'aria-required': 'true' })),
          this.field(
            'creditLink',
            S.creditLinkLabel,
            S.creditLinkHint,
            this.textInput('creditLink', { type: 'url', inputmode: 'url', autocomplete: 'url', spellcheck: 'false' }),
          ),
        ),
        this.choice('checkbox', 'urgent', 'urgent', 'yes', S.urgentLabel, S.urgentDanger),
      ),
    );
    return this.more;
  }

  /** A label, an optional hint, a place for an error, then the control. */
  private field(id: string, label: string, hint: string | undefined, control: HTMLInputElement | HTMLTextAreaElement): HTMLElement {
    const { x } = this;
    this.controls.set(id, control);
    if (hint) this.hints.set(id, `${id}-hint`);
    this.describe(id);
    return x(
      'div',
      { class: 'field', id: `${id}-field` },
      x('label', { for: id, class: 'label', id: `${id}-label` }, label),
      ...(hint ? [x('p', { class: 'hint', id: `${id}-hint` }, hint)] : []),
      this.errorText(id),
      control,
    );
  }

  private errorText(id: string): HTMLElement {
    const text = this.x('p', { class: 'error', id: `${id}-error`, hidden: '' });
    this.errorTexts.set(id, text);
    return text;
  }

  private textInput(id: string, attributes: Record<string, string> = {}): HTMLInputElement {
    return this.x('input', { type: 'text', id, name: id, class: 'input', ...attributes });
  }

  private textArea(id: string, rows: number, attributes: Record<string, string> = {}): HTMLTextAreaElement {
    return this.x('textarea', { id, name: id, rows: String(rows), class: 'input', ...attributes });
  }

  private choice(type: 'radio' | 'checkbox', name: string, id: string, value: string, label: string, hint?: string): HTMLElement {
    const { x } = this;
    const input = x('input', { type, name, id, value, ...(hint ? { 'aria-describedby': `${id}-hint` } : {}) });
    return x(
      'div',
      { class: 'check' },
      input,
      x('label', { for: id }, x('span', { class: 'name' }, label), ...(hint ? [x('span', { class: 'desc', id: `${id}-hint` }, hint)] : [])),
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

  /** Puts the draft's answers into the form. */
  private fill(answers: DraftAnswers): void {
    for (const key of ['story', 'email', 'where', 'setup', 'name', 'creditName', 'creditLink'] as const) {
      const control = this.controls.get(key);
      if (control) control.value = answers[key];
    }
    this.setChecked('urgent', answers.urgent);
    this.setChecked('follow', answers.follow);
    this.setChecked(`builder-${answers.builder}`, true);
    this.setChecked(`credit-${answers.credit}`, true);
  }

  private setChecked(id: string, checked: boolean): void {
    const input = this.form.querySelector<HTMLInputElement>(`#${id}`);
    if (input) input.checked = checked;
  }

  // ── Behavior ───────────────────────────────────────────────────────────

  private wire(deleteButton: HTMLButtonElement): void {
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submit();
    });
    this.form.addEventListener('change', () => {
      this.refreshFollowUps();
      this.changed();
    });
    this.form.addEventListener('input', () => this.changed());
    this.recordStart.addEventListener('click', () => void this.startRecording());
    this.recordStop.addEventListener('click', () => void this.api.stopRecording());
    deleteButton.addEventListener('click', () => this.deleteRecording(true));
    this.trimStart.addEventListener('input', () => this.onTrim('start'));
    this.trimEnd.addEventListener('input', () => this.onTrim('end'));
    this.takePictureButton.addEventListener('click', () => void this.takePicture());
    this.discardButton.addEventListener('click', () => this.askDiscard());
  }

  /** The requester typed or chose something: keep it, and say what will be sent. */
  private changed(): void {
    this.draft.answers = this.readDraftAnswers();
    this.refreshSendSummary();
    void this.persist();
  }

  /**
   * Keeps the request for when the popup opens again: the popup closes as soon
   * as the requester clicks the page. A request with nothing in it is not kept.
   */
  private async persist(withPictures = false): Promise<void> {
    if (this.finished) return;
    this.draft.pictures = this.pictures.map((picture) => ({ dataUrl: picture.dataUrl, name: picture.name }));
    const keep = !isUntouched(this.draft, this.fresh);
    // Nothing to delete yet: no button for it.
    if (this.discardRow.hidden) this.discardButton.hidden = !keep;
    const kept = await this.api.saveDraft(keep ? this.draft : null, withPictures).catch(() => false);
    if (!kept && keep && withPictures) this.pictureStatus.textContent = S.picturesNotKept;
  }

  private goBack(): void {
    this.draft.open = false;
    void this.persist();
    this.api.back();
  }

  /** Shows the follow-up questions that apply to the current choices. */
  private refreshFollowUps(): void {
    const credit = this.radio<CreditChoice>('credit');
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

  private readDraftAnswers(): DraftAnswers {
    return {
      story: this.text('story'),
      email: this.text('email'),
      where: this.text('where'),
      setup: this.text('setup'),
      name: this.text('name'),
      urgent: this.checkbox('urgent'),
      follow: this.checkbox('follow'),
      builder: this.radio<BuilderChoice>('builder') || 'private',
      credit: this.radio<CreditChoice>('credit') || 'none',
      creditName: this.text('creditName'),
      creditLink: this.text('creditLink'),
    };
  }

  /** What the requester entered, as typed, with the web form's other questions left at their defaults. */
  private readAnswers(): HelpAnswers {
    return { ...this.readDraftAnswers(), symptoms: [], meet: 'none', callPlatform: '', meetNeeds: '' };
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
    this.recordStart.disabled = noSource || this.elsewhere || state === 'starting' || state === 'collecting' || this.sending;
    this.recordStop.hidden = state !== 'recording';
    this.takePictureButton.disabled = noSource || this.elsewhere || state === 'starting' || state === 'recording' || this.sending;
  }

  private async startRecording(): Promise<void> {
    if (this.recordState === 'starting' || this.recordState === 'recording') return;
    const had = this.recording !== null;
    this.recordState = 'starting';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordStarting;
    // Kept before it starts: if the popup closes meanwhile, it knows to pick the recording up.
    this.draft.recording = true;
    await this.persist();
    const result = await this.api.startRecording();
    if (!result.ok) {
      this.recordState = had ? 'ready' : 'idle';
      if (!had) {
        this.draft.recording = false;
        void this.persist();
      }
      this.refreshRecordControls();
      this.recordStatus.textContent = this.failureText(result.reason, 'record');
      return;
    }
    // A new recording replaces the one being checked.
    this.clearRecording();
    this.draft.trim = null;
    this.draft.skipRecording = false;
    await this.persist();
    this.recordState = 'recording';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordGoing(await this.api.stopShortcut());
    // The requester shows the problem on the page; the popup comes back when the recording stops.
    this.api.close();
  }

  /** The background worker says the recording of this tab ended. */
  async recordingStopped(): Promise<void> {
    if (this.recordState !== 'recording' && this.recordState !== 'starting') return;
    await this.collect();
  }

  private stoppedText(reason: StopReason): string {
    const minutes = Math.round(this.options.recordingRules.maxSeconds / 60);
    return reason === 'time' ? S.recordStopped.time(minutes) : S.recordStopped[reason];
  }

  /** Another tab started or stopped recording. */
  otherTabRecording(recording: boolean): void {
    if (this.elsewhere === recording) return;
    this.elsewhere = recording;
    if (this.recordState === 'idle') this.recordStatus.textContent = recording ? S.recordElsewhere : '';
    this.refreshRecordControls();
  }

  /**
   * Gets a copy of the finished recording from the recorder, which keeps it
   * until the request is sent or deleted, and shows it for checking.
   */
  private async collect(): Promise<void> {
    this.recordState = 'collecting';
    this.refreshRecordControls();
    this.recordStatus.textContent = S.recordCollecting;
    const recording = await this.api.collectRecording();
    if (!recording || recording.frames.length === 0) {
      this.recordState = 'idle';
      this.draft.recording = false;
      void this.persist();
      this.refreshRecordControls();
      this.recordStatus.textContent = S.recordLost;
      return;
    }
    this.recording = recording;
    this.recordState = 'ready';
    const seconds = Math.max(1, Math.ceil(recording.durationMs / 1000));
    for (const range of [this.trimStart, this.trimEnd]) range.max = String(seconds);
    const kept = this.draft.trim;
    const start = kept ? Math.min(Math.max(0, kept.start), seconds - 1) : 0;
    const end = kept ? Math.min(Math.max(start + 1, kept.end), seconds) : seconds;
    this.trimStart.value = String(start);
    this.trimEnd.value = String(end);
    this.preview.hidden = false;
    this.refreshRecordControls();
    this.updateTrim(true);
    if (recording.stopped) {
      // It just ended: say why, and go to it.
      const stopped = this.stoppedText(recording.stopped);
      this.recordStatus.textContent = stopped;
      this.previewTitle.focus();
      this.say(`${stopped} ${S.saidRecordingReady}`);
    } else {
      this.recordStatus.textContent = '';
    }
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
    const startSeconds = Number(this.trimStart.value);
    const endSeconds = Number(this.trimEnd.value);
    const start = startSeconds * 1000;
    const end = Math.min(endSeconds * 1000, this.recording.durationMs);
    this.trimmed = trimFrames(this.recording.frames, start, end);
    this.uploadedRecording = null;
    this.trimStartValue.textContent = formatTime(start);
    this.trimEndValue.textContent = formatTime(end);
    this.trimStart.setAttribute('aria-valuetext', spokenTime(start));
    this.trimEnd.setAttribute('aria-valuetext', spokenTime(end));
    const length = formatTime(this.trimmed.durationMs);
    this.trimSummary.textContent = `${S.trimSummary(formatTime(this.trimmed.startMs), formatTime(this.trimmed.startMs + this.trimmed.durationMs), length)} ${S.recordingSize(formatSize(frameBytes(this.trimmed.frames)))}`;
    this.draft.trim = { start: startSeconds, end: endSeconds };
    void this.persist();
    this.refreshSendSummary();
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

  /** Forgets the panel's copy of the recording. */
  private clearRecording(): void {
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
  }

  private deleteRecording(byRequester: boolean): void {
    const had = this.recording !== null;
    this.clearRecording();
    this.draft.recording = false;
    this.draft.trim = null;
    this.draft.skipRecording = false;
    this.api.dropRecording();
    void this.persist();
    this.refreshRecordControls();
    this.refreshSendSummary();
    if (byRequester && had) {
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
    const name = `page-${this.pictures.length + 1}.jpg`;
    this.pictures.push({ blob, name, dataUrl: result.dataUrl, url: URL.createObjectURL(blob) });
    this.renderPictures();
    this.refreshSendSummary();
    this.clearError('pictures');
    this.pictureStatus.textContent = S.saidPictureAdded(this.pictures.length);
    await this.persist(true);
  }

  private removePicture(index: number): void {
    const [removed] = this.pictures.splice(index, 1);
    if (removed) URL.revokeObjectURL(removed.url);
    this.renderPictures();
    this.refreshSendSummary();
    this.pictureStatus.textContent = S.saidPictureRemoved(index + 1, this.pictures.length);
    void this.persist(true);
    // Focus goes to the next picture's button, or back to the picture button.
    const next = this.pictureList.querySelectorAll<HTMLButtonElement>('button')[Math.min(index, this.pictures.length - 1)];
    (next ?? this.takePictureButton).focus();
  }

  private renderPictures(): void {
    const { x } = this;
    this.pictureList.replaceChildren(
      ...this.pictures.map((picture, index) => {
        const n = index + 1;
        const remove = x('button', { type: 'button', class: 'btn', 'aria-label': S.removePicture(n) }, 'Remove');
        remove.addEventListener('click', () => this.removePicture(index));
        return x(
          'li',
          {},
          x('img', { src: picture.url, alt: S.pictureOfPage(n) }),
          x('span', { class: 'hint' }, formatSize(picture.blob.size)),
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

  // ── Send ───────────────────────────────────────────────────────────────

  private refreshSendSummary(): void {
    this.personalHint.hidden = this.recording === null && this.pictures.length === 0;
    const parts = S.sendParts;
    const answers = cleanAnswers(this.readAnswers());
    const list: string[] = [];
    if (answers.story) list.push(parts.story);
    if (answers.where) list.push(parts.where);
    if (answers.setup) list.push(parts.setup);
    if (this.trimmed && this.trimmed.frames.length > 0 && !this.draft.skipRecording) {
      list.push(parts.recording(formatTime(this.trimmed.durationMs)));
    }
    if (this.pictures.length > 0) list.push(parts.pictures(this.pictures.length));
    if (answers.name) list.push(parts.name);
    if (answers.email) list.push(parts.email);
    // What happens with the default choices is said here, since they are folded away.
    const builder = list.length > 0 ? `${S.sendSummary(list)} ${S.sendBuilder[answers.builder]}` : S.sendBuilder[answers.builder];
    this.sendSummary.textContent = builder;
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
      // If the popup closes from here on, the request may arrive without the requester seeing it did.
      this.draft.sendingSince = Date.now();
      await this.persist();
      const result = await this.api.send(data);
      this.draft.sendingSince = null;
      if (result.ok) {
        await this.finish(result.caseNumber, result.autoReply, answers.email);
        return;
      }
      void this.persist();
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
    if (this.draft.skipRecording) return null;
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
    // aria-disabled, not disabled: a disabled button drops the keyboard focus.
    // submit() ignores presses while sending.
    if (sending) this.sendButton.setAttribute('aria-disabled', 'true');
    else this.sendButton.removeAttribute('aria-disabled');
    this.sendButton.textContent = sending ? S.sending : S.send;
    this.sendStatus.textContent = sending ? S.keepOpen : '';
    this.refreshRecordControls();
  }

  private async finish(caseNumber: string, autoReply: string, email: string): Promise<void> {
    this.sent = true;
    this.api.dropRecording();
    this.clearRecording();
    for (const picture of this.pictures) URL.revokeObjectURL(picture.url);
    this.pictures = [];
    // Until Done, the receipt is all that is kept: the request itself is gone from this device.
    this.draft = { ...newDraft('', ''), sent: { caseNumber, autoReply, email } };
    await this.api.saveDraft(this.draft, true).catch(() => false);
    this.showSent(caseNumber, autoReply, email);
  }

  private showSent(caseNumber: string, autoReply: string, email: string): void {
    const { x } = this;
    this.sent = true;
    const heading = x('h3', { class: 'subtitle', id: 'sent-title', tabindex: '-1' }, S.sentHeading);
    const reply =
      autoReply === 'sent'
        ? S.replySent(email)
        : autoReply === 'failed' || autoReply === 'limit'
          ? S.replyFailed
          : S.replyNone(this.rules.officeHours);
    const done = x('button', { type: 'button', class: 'btn btn-primary', id: 'sent-done' }, S.done);
    done.addEventListener('click', () => {
      this.finished = true;
      void this.api.saveDraft(null, true).catch(() => false);
      this.api.back();
    });
    const section = x(
      'section',
      { class: 'sent', 'aria-labelledby': 'sent-title' },
      heading,
      x('p', { class: 'prose' }, `${S.sentCase} `, x('strong', { class: 'case' }, caseNumber), '.'),
      x('p', { class: 'prose' }, reply),
      x('p', { class: 'prose' }, S.sentPerson),
      x('div', { class: 'actions' }, done),
    );
    this.form.replaceWith(section);
    heading.focus();
  }

  // ── Deleting the request ───────────────────────────────────────────────

  private askDiscard(): void {
    const { x } = this;
    const yes = x('button', { type: 'button', class: 'btn btn-danger', id: 'discard-yes' }, S.discardYes);
    const no = x('button', { type: 'button', class: 'btn', id: 'discard-no' }, S.discardNo);
    yes.addEventListener('click', () => void this.discard());
    no.addEventListener('click', () => {
      this.discardRow.hidden = true;
      this.discardRow.replaceChildren();
      this.discardButton.hidden = false;
      this.discardButton.focus();
    });
    this.discardRow.replaceChildren(x('p', { class: 'prose', id: 'discard-question' }, S.discardQuestion), x('div', { class: 'actions' }, yes, no));
    this.discardRow.setAttribute('role', 'group');
    this.discardRow.setAttribute('aria-labelledby', 'discard-question');
    this.discardButton.hidden = true;
    this.discardRow.hidden = false;
    no.focus();
  }

  private async discard(): Promise<void> {
    if (this.recordState === 'recording' || this.recordState === 'starting') await this.api.stopRecording();
    this.clearRecording();
    this.api.dropRecording();
    for (const picture of this.pictures) URL.revokeObjectURL(picture.url);
    this.pictures = [];
    this.finished = true;
    await this.api.saveDraft(null, true).catch(() => false);
    this.api.back();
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
        return S.recordTabGone;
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
    const { doc, x } = this;
    if (keys.some((key) => MORE_FIELDS.has(key))) this.more.open = true;
    const links = keys.map((key) => {
      const message = errors[key]!;
      const text = this.errorTexts.get(key);
      if (text) {
        text.replaceChildren(x('span', { class: 'vh' }, S.errorPrefix), message);
        text.hidden = false;
      }
      this.describe(key, true);
      const target = key === 'pictures' ? 'picture-take' : this.controls.has(key) ? key : 'story';
      const link = x('a', { href: `#${target}` }, message);
      link.addEventListener('click', (event) => {
        // Move focus into the field, not just scroll to it.
        event.preventDefault();
        doc.getElementById(target)?.focus();
      });
      return x('li', {}, link);
    });
    const title = keys.length === 1 ? S.errorSummaryOne : S.errorSummaryMany(keys.length);
    this.summary.replaceChildren(x('h3', { class: 'subtitle', id: 'error-summary-title' }, title), x('ul', {}, ...links));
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
    this.alert.replaceChildren(this.x('h3', { class: 'subtitle' }, heading), ...body);
    this.alert.hidden = false;
    this.alert.focus();
  }

  private showUploadFailure(tooLarge: boolean): void {
    const { x } = this;
    const retry = x('button', { type: 'button', class: 'btn btn-primary' }, S.retry);
    const without = x('button', { type: 'button', class: 'btn' }, S.sendWithoutRecording);
    retry.addEventListener('click', () => {
      this.hideAlert();
      void this.submit();
    });
    without.addEventListener('click', () => {
      this.hideAlert();
      this.draft.skipRecording = true;
      void this.persist();
      this.refreshSendSummary();
      void this.submit();
    });
    this.showAlert(
      S.uploadFailHeading,
      x('p', { class: 'prose' }, tooLarge ? S.uploadTooLarge : S.uploadFail),
      x('div', { class: 'actions' }, retry, without),
    );
  }

  private showSendFailure(reason: Exclude<SendResult, { ok: true } | { reason: 'invalid' }>['reason'], answers: HelpAnswers): void {
    const { x } = this;
    const email = this.rules.email;
    const p = (text: string) => x('p', { class: 'prose' }, text);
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
        const mail = x('a', { class: 'btn btn-primary', href: `mailto:${email}?subject=${subject}&body=${encodeURIComponent(short)}` }, S.emailInstead);
        const copy = x('button', { type: 'button', class: 'btn' }, S.copyAnswers);
        const copied = x('p', { class: 'status', role: 'status' });
        copy.addEventListener('click', () => {
          void this.api.copyText(`To: ${email}\n\n${text}`).then((ok) => {
            copied.textContent = ok ? S.saidCopied : '';
          });
        });
        const first = reason === 'network' || reason === 'timeout' ? S.failNetwork : S.failOurSide;
        this.showAlert(S.failHeading, p(`${first} ${S.failStillHere(email)}`), x('div', { class: 'actions' }, mail, copy), copied);
      }
    }
  }

  private textLabels() {
    const { rules } = this;
    const pick = (list: readonly { id: string; label: string }[]) => Object.fromEntries(list.map((c) => [c.id, c.label]));
    return {
      meet: { none: 'No need', 'office-hours': 'At office hours', call: 'By video or phone call' },
      builder: pick(rules.builderChoices) as Record<BuilderChoice, string>,
      credit: pick(rules.creditChoices) as Record<CreditChoice, string>,
      symptoms: pick(rules.symptoms),
    };
  }
}

/** The red dot on "Record this tab". */
function recordDot(doc: Document): HTMLElement {
  return h(doc, 'span', { class: 'rec-dot', 'aria-hidden': 'true' });
}

function rank(key: string): number {
  const index = FIELD_ORDER.indexOf(key);
  return index === -1 ? FIELD_ORDER.length : index;
}
