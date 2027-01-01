/**
 * Whole-class T-score table (t-score-calculator). Pure functions, no DOM access: the widget, the worked
 * example on the page and tests/class-t-score.test.mjs all use this file.
 */
import { countBelowAndEqual, describeData, percentileRankMidpoint, tScoreFrom } from './educationStats.ts';

export interface ScoreEntry { name: string; score: number }
export interface SkippedLine { line: number; text: string }

/** Number in a cell, tolerating full-width digits and a trailing 分. NaN for blanks and text. */
function cellNumber(cell: string): number {
  const text = cell.normalize('NFKC').trim().replace(/\s*分$/, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
}

/**
 * One student per line. The score is the LAST cell; everything before it is the name.
 * - Tab or comma separated lines (copied from Excel / CSV): a blank last cell is a missing score, so the line is
 *   skipped instead of reading the seat number as the score.
 * - Space separated lines: the last word is the score.
 * - A single line holding only numbers ("52 58 61" or "52,58,61") is read as a list of scores.
 */
export function parseClassScores(text: string): { entries: ScoreEntry[]; skipped: SkippedLine[] } {
  const entries: ScoreEntry[] = [];
  const skipped: SkippedLine[] = [];
  const lines = text.split(/\r\n|\r|\n/).map((raw, index) => ({ raw, line: index + 1 })).filter(({ raw }) => raw.trim() !== '');

  if (lines.length === 1) {
    const scores = lines[0].raw.split(/[\s,，、;；]+/).filter(Boolean).map(cellNumber);
    if (scores.length > 1 && scores.every(Number.isFinite)) return { entries: scores.map((score) => ({ name: '', score })), skipped };
  }

  for (const { raw, line } of lines) {
    const delimiter = raw.includes('\t') ? '\t' : /[,，;；]/.test(raw) ? /[,，;；]/ : /\s+/;
    const cells = (typeof delimiter === 'string' || delimiter.source !== '\\s+' ? raw : raw.trim()).split(delimiter).map((cell) => cell.trim());
    const score = cellNumber(cells[cells.length - 1]);
    if (Number.isFinite(score)) entries.push({ name: cells.slice(0, -1).filter(Boolean).join(' '), score });
    else skipped.push({ line, text: raw.trim() });
  }
  return { entries, skipped };
}

export type SdKind = 'population' | 'sample';

export interface ClassRow extends ScoreEntry {
  z: number;
  t: number;
  /** Shared (competition) rank: two people tied for 2nd are both 2 and the next person is 4th. */
  rank: number;
  /** Percentile rank inside this class by the midpoint method; no normality assumption. */
  pr: number;
}

export interface ClassTable { n: number; mean: number; sd: number; rows: ClassRow[] }

/** Null when there are fewer than two scores or every score is the same (SD = 0). Rows keep the input order. */
export function classTScores(entries: ScoreEntry[], kind: SdKind = 'population'): ClassTable | null {
  const scores = entries.map(({ score }) => score);
  const stats = scores.length >= 2 ? describeData(scores) : null;
  if (!stats || stats.min === stats.max) return null;
  const sd = kind === 'sample' ? stats.sdSample : stats.sdPopulation;
  const rows: ClassRow[] = [];
  for (const entry of entries) {
    const converted = tScoreFrom({ score: entry.score, mean: stats.mean, sd });
    const { below, equal, total } = countBelowAndEqual(scores, entry.score);
    const pr = percentileRankMidpoint(below, equal, total);
    if (!converted || pr === null) return null;
    rows.push({ ...entry, z: converted.z, t: converted.t, rank: total - below - equal + 1, pr });
  }
  return { n: stats.n, mean: stats.mean, sd, rows };
}

/** Text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function spreadsheetText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
