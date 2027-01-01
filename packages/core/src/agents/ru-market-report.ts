export interface RussianMarketReportFacts {
  readonly timestamp: string;
  readonly data: ReadonlyArray<{
    readonly source?: string;
    readonly status?: string;
    readonly items?: ReadonlyArray<unknown>;
  }>;
  readonly previousTimestamp?: string;
  readonly changes?: ReadonlyArray<{
    readonly genre: string;
    readonly previous: number;
    readonly current: number;
    readonly delta: number;
    readonly percent: number | null;
    readonly url: string;
  }>;
}

type NumberToken = { readonly start: number; readonly end: number; readonly value: number };

const NUMBER_PATTERN = /\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const MARKER_PATTERN = /^[ \t]*(?:(?:#{1,6}[ \t]+)|(?:[-*+][ \t]+))?(?:\*\*|__)?\d{1,3}[.)](?:\*\*|__)?[ \t]+/gm;
const DATE_TIME_PATTERN = /\b(?:\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})|\d{1,2}:\d{2}(?::\d{2})?)\b/g;
const SALE_UNIT = String.raw`(?:руб(?:л[а-яё]*|(?![а-яё]))|₽|экземпляр[а-яё]*|продаж[а-яё]*|скачал[а-яё]*|скачива[а-яё]*|просмотр[а-яё]*|читател[а-яё]*|выручк[а-яё]*|спрос(?:а|е|у|ом|ы|ов)?(?![а-яё])|тираж[а-яё]*)`;
const UNIT_AFTER_NUMBER = new RegExp(String.raw`^\s*(?:тыс\.?|млн\.?|млрд\.?)?\s*${SALE_UNIT}`, "iu");
const UNIT_BEFORE_NUMBER = new RegExp(String.raw`(?:^|[^а-яё])${SALE_UNIT}(?:[ \t]+[а-яё]+){0,2}[ \t]+$`, "iu");
const PERCENT_AFTER_NUMBER = /^\s*(?:%|процент[а-яё]*)/iu;

function normalizeSpaces(value: string): string {
  return value.replace(/[\u00a0\u202f]/g, " ");
}

function readNumberTokens(text: string): NumberToken[] {
  const normalized = normalizeSpaces(text);
  return [...normalized.matchAll(NUMBER_PATTERN)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    value: Number(match[0].replace(/ /g, "").replace(",", ".")),
  })).filter((token) => Number.isFinite(token.value));
}

function addTextNumbers(value: string, out: Set<number>): void {
  for (const token of readNumberTokens(value)) out.add(token.value);
}

function collectFactNumbers(value: unknown, out: Set<number>, keyHint = ""): void {
  if (typeof value === "number") {
    if (Number.isFinite(value)) out.add(Math.abs(value));
    return;
  }
  if (typeof value === "string") {
    if (!/url|link|href/i.test(keyHint)) addTextNumbers(value, out);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectFactNumbers(entry, out, keyHint);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (!/url|link|href/i.test(key)) collectFactNumbers(entry, out, key);
    }
  }
}

function collectFactUrls(data: unknown, out: Set<string>): void {
  if (Array.isArray(data)) {
    for (const entry of data) collectFactUrls(entry, out);
    return;
  }
  if (!data || typeof data !== "object") return;
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (/url|link|href/i.test(key)) {
      if (typeof value === "string" && value.trim()) out.add(value);
    } else {
      collectFactUrls(value, out);
    }
  }
}

function addTimestampNumbers(value: string | undefined, out: Set<number>): void {
  if (!value) return;
  for (const part of value.match(/\d+/g) ?? []) out.add(Number(part));
  const year = value.match(/\b(\d{4})\b/);
  if (year) out.add(Number(year[1]) % 100);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return;
  for (const [y, m, d] of [
    [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()],
    [date.getFullYear(), date.getMonth() + 1, date.getDate()],
  ]) {
    out.add(y);
    out.add(y % 100);
    out.add(m);
    out.add(d);
  }
}

function normalizeReport(report: string): { readonly text: string; readonly dateNumbers: number[] } {
  let text = normalizeSpaces(report);
  text = text.replace(URL_PATTERN, (match) => " ".repeat(match.length));
  text = text.replace(MARKER_PATTERN, (match) => " ".repeat(match.length));
  const dateNumbers: number[] = [];
  text = text.replace(DATE_TIME_PATTERN, (match) => {
    for (const part of match.match(/\d+/g) ?? []) dateNumbers.push(Number(part));
    return " ".repeat(match.length);
  });
  return { text, dateNumbers };
}

/** Fail closed when an AI report cites URLs or numbers outside the captured public sources. */
export function validateRussianMarketReport(report: unknown, facts: RussianMarketReportFacts): string {
  if (typeof report !== "string" || !report.trim()) throw new Error("ИИ вернул пустой отчёт");
  if (report.length > 20_000) throw new Error("ИИ вернул слишком длинный отчёт");

  const sourceUrls = new Set<string>();
  collectFactUrls(facts.data, sourceUrls);
  collectFactUrls(facts.changes, sourceUrls);
  for (const raw of report.match(URL_PATTERN) ?? []) {
    let url: URL;
    try { url = new URL(raw.replace(/[.,;:!?)}\]]+$/, "")); }
    catch { throw new Error("ИИ вернул некорректную ссылку"); }
    if (!sourceUrls.has(url.href)) throw new Error("ИИ указал ссылку, отсутствующую в исходных данных");
  }

  const allowed = new Set<number>();
  collectFactNumbers(facts.data, allowed);
  collectFactNumbers(facts.changes, allowed);
  addTimestampNumbers(facts.timestamp, allowed);
  addTimestampNumbers(facts.previousTimestamp, allowed);
  const allowedPercents = new Set<number>();
  for (const change of facts.changes ?? []) {
    if (typeof change.percent === "number" && Number.isFinite(change.percent)) allowedPercents.add(Math.abs(change.percent));
  }

  const { text, dateNumbers } = normalizeReport(report);
  const tokens = readNumberTokens(text);
  if ([...dateNumbers, ...tokens.map((token) => token.value)].some((value) => !allowed.has(value))) {
    throw new Error("ИИ указал неподтверждённые количественные показатели");
  }
  // shortcut: unit adjacency is syntactic (number + unit, or unit + up to two
  // space-separated words + number); punctuation, negation and long-range
  // negated mentions are not parsed.
  for (const token of tokens) {
    const isPercent = PERCENT_AFTER_NUMBER.test(text.slice(token.end));
    if (isPercent && !allowedPercents.has(Math.abs(token.value))) {
      throw new Error("ИИ указал неподтверждённые количественные показатели");
    }
    if (UNIT_AFTER_NUMBER.test(text.slice(token.end))
      || UNIT_BEFORE_NUMBER.test(text.slice(0, token.start))) {
      throw new Error("ИИ указал неподтверждённые количественные показатели спроса или продаж");
    }
  }
  return report.trim();
}
