/**
 * An unsent help request, kept while the toolbar popup is closed.
 *
 * The popup closes whenever the requester clicks the page, to record it for
 * instance. So the request's words, choices and pictures, and how the
 * recording is trimmed, are kept here between openings, one draft per tab, in
 * `chrome.storage.session`: memory only, never written to disk, out of reach
 * of content scripts, and gone when the browser closes. A draft is also
 * deleted when its tab closes, when the request is sent and the requester
 * presses Done, and when the requester deletes it. The recording itself stays
 * in the offscreen document's memory (see `src/help/control.ts`).
 *
 * This module has the draft itself; `session-drafts.ts` keeps it.
 */
import { NS } from '@/lib/ns';
import type { BuilderChoice, CreditChoice } from './form';

/** The answers the popup asks for. The web form's other questions are left at their defaults. */
export interface DraftAnswers {
  story: string;
  email: string;
  where: string;
  setup: string;
  name: string;
  urgent: boolean;
  follow: boolean;
  builder: BuilderChoice;
  credit: CreditChoice;
  creditName: string;
  creditLink: string;
}

export interface DraftPicture {
  /** A JPEG of the page, as a data URL. */
  readonly dataUrl: string;
  readonly name: string;
}

/** What the requester is shown after sending, until Done. */
export interface SentReceipt {
  readonly caseNumber: string;
  readonly autoReply: string;
  readonly email: string;
}

export interface HelpDraft {
  readonly version: 1;
  /** The popup showed the form when it last closed: it opens on the form again. */
  open: boolean;
  answers: DraftAnswers;
  pictures: DraftPicture[];
  /** True from the start of a recording until it is sent or deleted. The recorder holds it. */
  recording: boolean;
  /** The seconds of the recording to send, once it has been checked. */
  trim: { start: number; end: number } | null;
  /** The requester chose to send without the recording after its upload failed. */
  skipRecording: boolean;
  /** `Date.now()` when Send was pressed, while the request is on its way. */
  sendingSince: number | null;
  sent: SentReceipt | null;
}

/** Where drafts are kept. Tests use a map; the extension uses session storage. */
export interface DraftStore {
  load(tabId: number): Promise<HelpDraft | null>;
  /**
   * Keeps the draft. Its pictures are big and change seldom, so they are kept
   * apart, and written only when `withPictures` is true. Resolves to false if
   * the browser would not keep it (its memory for this is full).
   */
  save(tabId: number, draft: HelpDraft, withPictures: boolean): Promise<boolean>;
  remove(tabId: number): Promise<void>;
}

/** Storage keys of a tab's draft: its answers and choices, and its pictures. */
export function draftKeys(tabId: number): { draft: string; pictures: string } {
  return { draft: `${NS}:help:${tabId}`, pictures: `${NS}:help-pictures:${tabId}` };
}

/** A new draft for a page: its address and the browser filled in, the web form's defaults chosen. */
export function newDraft(where: string, setup: string): HelpDraft {
  return {
    version: 1,
    open: true,
    answers: {
      story: '',
      email: '',
      where,
      setup,
      name: '',
      urgent: false,
      // The web form's defaults.
      follow: true,
      builder: 'private',
      credit: 'none',
      creditName: '',
      creditLink: '',
    },
    pictures: [],
    recording: false,
    trim: null,
    skipRecording: false,
    sendingSince: null,
    sent: null,
  };
}

/** True when nothing in the draft came from the requester: no need to keep it. */
export function isUntouched(draft: HelpDraft, fresh: HelpDraft): boolean {
  const a = draft.answers;
  const b = fresh.answers;
  return (
    !draft.recording &&
    draft.pictures.length === 0 &&
    draft.sent === null &&
    draft.sendingSince === null &&
    (Object.keys(a) as (keyof DraftAnswers)[]).every((key) =>
      typeof a[key] === 'string' ? (a[key] as string).trim() === (b[key] as string).trim() : a[key] === b[key],
    )
  );
}

const BUILDERS: readonly string[] = ['private', 'contact', 'none'];
const CREDITS: readonly string[] = ['none', 'handle', 'full'];

/** Stored values, checked: the draft and its pictures. Anything that is not a draft of this version is ignored. */
export function parseDraft(value: unknown, storedPictures: unknown = []): HelpDraft | null {
  if (typeof value !== 'object' || value === null) return null;
  const draft = value as Record<string, unknown>;
  if (draft.version !== 1) return null;
  const answers = draft.answers as Record<string, unknown> | null | undefined;
  if (typeof answers !== 'object' || answers === null) return null;
  const text = (key: string) => (typeof answers[key] === 'string' ? (answers[key] as string) : '');
  const pictures = Array.isArray(storedPictures)
    ? storedPictures.filter(
        (p): p is DraftPicture =>
          typeof p === 'object' &&
          p !== null &&
          typeof (p as DraftPicture).dataUrl === 'string' &&
          (p as DraftPicture).dataUrl.startsWith('data:image/') &&
          typeof (p as DraftPicture).name === 'string',
      )
    : [];
  const trim = draft.trim as { start?: unknown; end?: unknown } | null | undefined;
  const sent = draft.sent as Record<string, unknown> | null | undefined;
  return {
    version: 1,
    open: draft.open === true,
    answers: {
      story: text('story'),
      email: text('email'),
      where: text('where'),
      setup: text('setup'),
      name: text('name'),
      urgent: answers.urgent === true,
      follow: answers.follow !== false,
      builder: (BUILDERS.includes(text('builder')) ? text('builder') : 'private') as BuilderChoice,
      credit: (CREDITS.includes(text('credit')) ? text('credit') : 'none') as CreditChoice,
      creditName: text('creditName'),
      creditLink: text('creditLink'),
    },
    pictures: pictures.map((p) => ({ dataUrl: p.dataUrl, name: p.name })),
    recording: draft.recording === true,
    trim:
      trim && typeof trim.start === 'number' && typeof trim.end === 'number' && trim.end > trim.start
        ? { start: trim.start, end: trim.end }
        : null,
    skipRecording: draft.skipRecording === true,
    sendingSince: typeof draft.sendingSince === 'number' ? draft.sendingSince : null,
    sent:
      sent && typeof sent.caseNumber === 'string'
        ? {
            caseNumber: sent.caseNumber,
            autoReply: typeof sent.autoReply === 'string' ? sent.autoReply : '',
            email: typeof sent.email === 'string' ? sent.email : '',
          }
        : null,
  };
}

/** The draft as it is stored: everything but its pictures. */
export function withoutPictures(draft: HelpDraft): Omit<HelpDraft, 'pictures'> {
  const { pictures: _pictures, ...rest } = draft;
  return rest;
}

/** Drafts in memory, stored the way session storage keeps them, for tests. */
export function memoryDrafts(): DraftStore & { readonly entries: Map<string, unknown> } {
  const entries = new Map<string, unknown>();
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  return {
    entries,
    async load(tabId) {
      const keys = draftKeys(tabId);
      return parseDraft(copy(entries.get(keys.draft) ?? null), copy(entries.get(keys.pictures) ?? []));
    },
    async save(tabId, draft, withPictures) {
      const keys = draftKeys(tabId);
      entries.set(keys.draft, copy(withoutPictures(draft)));
      if (withPictures) entries.set(keys.pictures, copy(draft.pictures));
      return true;
    },
    async remove(tabId) {
      const keys = draftKeys(tabId);
      entries.delete(keys.draft);
      entries.delete(keys.pictures);
    },
  };
}
