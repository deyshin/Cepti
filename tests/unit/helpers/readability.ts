/**
 * Flesch–Kincaid grade level, with the usual syllable heuristic.
 * Good enough to keep explanation text plain; not a linguistics tool.
 */

export function sentenceCount(text: string): number {
  const endings = text.match(/[.!?]+["”’')\]]*(?=\s|$)/g);
  return Math.max(1, endings?.length ?? 0);
}

export function words(text: string): string[] {
  return text.match(/[A-Za-z0-9][A-Za-z0-9'’.-]*/g) ?? [];
}

export function syllables(word: string): number {
  // Hostnames and numbers are read as a few short chunks.
  if (/[0-9.]/.test(word) && !/^[A-Za-z]+\.?$/.test(word)) {
    return Math.max(1, word.split(/[.\-]/).filter(Boolean).length);
  }
  const letters = word.toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length === 0) return 1;
  if (letters.length <= 3) return 1;
  const trimmed = letters.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

export function fleschKincaidGrade(text: string): number {
  const list = words(text);
  if (list.length === 0) return 0;
  const syllableTotal = list.reduce((sum, word) => sum + syllables(word), 0);
  return 0.39 * (list.length / sentenceCount(text)) + 11.8 * (syllableTotal / list.length) - 15.59;
}
