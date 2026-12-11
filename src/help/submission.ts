/**
 * The help request as the intake API takes it: multipart form data, "In your
 * own words" mode, with the page, symptoms and setup as the story's details.
 * Field names follow the web form at a11ypract.org/request-help.
 *
 * Not sent: the web form's hidden `website` and `started` fields (they catch
 * bots on the web form; the API does not ask an extension for them).
 */
import type { HelpAnswers } from './form';

export interface Picture {
  readonly blob: Blob;
  /** A plain name; the API renames files anyway. */
  readonly name: string;
}

export interface SubmissionExtras {
  readonly channel: string;
  readonly pictures: readonly Picture[];
  /** The id the upload step gave the recording, if one was sent. */
  readonly recording: string | null;
}

export function helpFormData(answers: HelpAnswers, extras: SubmissionExtras): FormData {
  const data = new FormData();
  data.set('mode', 'story');
  data.set('story', answers.story);
  data.set('p1-where', answers.where);
  for (const id of answers.symptoms) data.append('p1-symptoms', id);
  data.set('p1-setup', answers.setup);
  if (answers.urgent) data.set('urgent', 'yes');
  data.set('meet', answers.meet);
  if (answers.callPlatform) data.set('callPlatform', answers.callPlatform);
  if (answers.meetNeeds) data.set('meetNeeds', answers.meetNeeds);
  if (answers.name) data.set('name', answers.name);
  if (answers.email) data.set('email', answers.email);
  if (answers.follow) data.set('follow', 'yes');
  data.set('builder', answers.builder);
  data.set('credit', answers.credit);
  if (answers.creditName) data.set('creditName', answers.creditName);
  if (answers.creditLink) data.set('creditLink', answers.creditLink);
  data.set('channel', extras.channel);
  for (const picture of extras.pictures) data.append('files', picture.blob, picture.name);
  if (extras.recording) data.set('recording', extras.recording);
  return data;
}

export interface TextLabels {
  readonly meet: Record<HelpAnswers['meet'], string>;
  readonly builder: Record<HelpAnswers['builder'], string>;
  readonly credit: Record<HelpAnswers['credit'], string>;
  readonly symptoms: Record<string, string>;
}

/**
 * The answers as plain text, for when sending fails and the requester emails
 * the request instead. Only what they wrote and chose; nothing else.
 */
export function answersAsText(answers: HelpAnswers, labels: TextLabels): string {
  const lines: string[] = ['What happened:', answers.story, ''];
  if (answers.where) lines.push(`Where: ${answers.where}`);
  if (answers.symptoms.length > 0) {
    lines.push(`Sounds like: ${answers.symptoms.map((id) => labels.symptoms[id] ?? id).join('; ')}`);
  }
  if (answers.setup) lines.push(`Device, browser and tools: ${answers.setup}`);
  if (answers.urgent) lines.push('Urgent: it blocks health care, money, housing, benefits or safety');
  lines.push(`Meet: ${labels.meet[answers.meet]}`);
  if (answers.callPlatform) lines.push(`Call: ${answers.callPlatform}`);
  if (answers.meetNeeds) lines.push(`Helps us meet: ${answers.meetNeeds}`);
  if (answers.name) lines.push(`Name: ${answers.name}`);
  if (answers.email) lines.push(`Email: ${answers.email}`);
  if (answers.follow) lines.push('Email me updates about the conditions my report helps document: yes');
  lines.push(`Tell the team: ${labels.builder[answers.builder]}`);
  lines.push(`Credit: ${labels.credit[answers.credit]}${answers.creditName ? `: ${answers.creditName}` : ''}`);
  if (answers.creditLink) lines.push(`Credit link: ${answers.creditLink}`);
  return lines.join('\n');
}
