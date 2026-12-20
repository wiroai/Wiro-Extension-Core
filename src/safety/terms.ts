import { foldLetters, lower, normalize } from './normalize.js';

// Finds listed words and phrases in a text, fast enough for a whole page.

/** Thai, Japanese and Chinese: a term counts anywhere, with or without spaces around it. */
const UNSPACED = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/u;
const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
/** Articles and particles that Arabic, Persian and Hebrew write onto the next word. */
const PREFIX = /^(?:[وفبكل]?ال|لل|[وفب](?=\p{L}{3})|[הובלשמ](?=[\u05d0-\u05ea]{3}))/u;
const HANGUL = /[\uac00-\ud7af]/u;
/** Particles Korean writes onto a noun: "나체로" is "나체" and "로". */
const KOREAN_ENDING = /(?:에서는|에게서|으로는|이라도|에서|에게|으로|까지|부터|처럼|보다|이랑|하고|이나|이다|에는|은|는|이|가|을|를|의|에|로|와|과|도|만|랑|나)$/u;

/** A word as written, without an Arabic or Hebrew article, and without a Korean particle. */
function formsOf(word: string): string[] {
  const forms = [word];
  const bare = word.replace(PREFIX, '');
  if (bare !== word && bare.length > 1) forms.push(bare);
  if (HANGUL.test(word)) {
    const stem = word.replace(KOREAN_ENDING, '');
    if (stem !== word && stem.length > 0) forms.push(stem);
  }
  return forms;
}

/** A text cut into words, in the forms the lists are compared with. */
export interface ReadText {
  words: string[];
  /** The words with one space around each, for patterns over several words. */
  line: string;
  /** Everything without spaces and signs, for scripts that do not separate words. */
  tight: string;
}

function cut(text: string): ReadText {
  // "woman's" and "isn't" stay one word; "l'amour" becomes two.
  const words = text.replace(/(?<=\p{L})'(?=(?:s|t|re|ve|ll)(?!\p{L}))/gu, '').match(TOKEN) ?? [];
  return { words, line: ` ${words.join(' ')} `, tight: words.join('') };
}

/** Without accents: "çıplak" and "ciplak" read the same. */
export const readFolded = (text: string): ReadText => cut(normalize(text));
/** With accents, for words that turn into ordinary ones without them. */
export const readExact = (text: string): ReadText => cut(lower(text));

/** `word` or `beginning*`. */
function fits(word: string, wanted: string): boolean {
  return wanted.endsWith('*') ? word.startsWith(wanted.slice(0, -1)) : word === wanted;
}

/**
 * A list of terms, separated by `|`. A term is a word or a phrase; `*` at the
 * end of a word takes every ending.
 */
export class Terms {
  private readonly single = new Set<string>();
  private readonly stems = new Set<string>();
  private longestStem = 0;
  private readonly phrases = new Map<string, string[][]>();
  private readonly openPhrases: string[][] = [];
  private readonly pieces = new Map<string, string[]>();

  constructor(private readonly read: (text: string) => ReadText, ...lists: string[]) {
    for (const source of lists.join('|').split('|')) this.add(source.trim());
  }

  private add(source: string): void {
    if (!source) return;
    // The star is not a letter, so each word is read on its own.
    const words = source.split(/\s+/u).flatMap(part => {
      const read = this.read(part).words;
      const last = read.length - 1;
      return read.map((word, index) => (index === last && part.endsWith('*') ? `${word}*` : word));
    });
    const first = words[0];
    if (!first) return;
    if (UNSPACED.test(source)) {
      const piece = words.join('').replaceAll('*', '');
      const key = piece.charAt(0);
      this.pieces.set(key, [...(this.pieces.get(key) ?? []), piece]);
      return;
    }
    if (words.length === 1) {
      this.addWord(first);
      return;
    }
    if (first.endsWith('*')) this.openPhrases.push(words);
    else this.phrases.set(first, [...(this.phrases.get(first) ?? []), words]);
    // "blow job" is also written "blowjob".
    const joined = words.join('');
    if (joined.length >= 8 && !joined.slice(0, -1).includes('*')) this.addWord(joined);
  }

  private addWord(word: string): void {
    if (!word.endsWith('*')) {
      this.single.add(word);
      return;
    }
    const stem = word.slice(0, -1);
    this.stems.add(stem);
    this.longestStem = Math.max(this.longestStem, stem.length);
  }

  private word(word: string): string | undefined {
    if (this.single.has(word)) return word;
    for (let length = Math.min(word.length, this.longestStem); length > 1; length--) {
      const stem = word.slice(0, length);
      if (this.stems.has(stem)) return `${stem}*`;
    }
    return undefined;
  }

  /** The first listed term in the text. */
  find(text: ReadText): string | undefined {
    const { words, tight } = text;
    for (let at = 0; at < words.length; at++) {
      const forms = formsOf(words[at] as string);
      for (const form of forms) {
        const found = this.word(form);
        if (found) return found;
      }
      for (const form of forms) for (const phrase of this.phrases.get(form) ?? []) if (this.follows(words, at, phrase)) return phrase.join(' ');
      for (const phrase of this.openPhrases) if (forms.some(form => fits(form, phrase[0] as string)) && this.follows(words, at, phrase)) return phrase.join(' ');
    }
    if (this.pieces.size > 0 && UNSPACED.test(tight)) {
      for (let at = 0; at < tight.length; at++) {
        for (const piece of this.pieces.get(tight.charAt(at)) ?? []) if (tight.startsWith(piece, at)) return piece;
      }
    }
    return undefined;
  }

  private follows(words: string[], at: number, phrase: string[]): boolean {
    for (let step = 1; step < phrase.length; step++) {
      const word = words[at + step];
      if (word === undefined || !formsOf(word).some(form => fits(form, phrase[step] as string))) return false;
    }
    return true;
  }
}

/**
 * A pattern over the words of a text (`ReadText.line`). `<name>` stands for one
 * of the groups; a pattern begins and ends at whole words.
 */
export function wordPattern(source: string, groups: Record<string, string> = {}): RegExp {
  // Letters lose their accents as the text does; escapes such as \\S stay.
  const fold = (part: string) => part.replace(/\\.|[^\\]+/gu, piece => (piece.startsWith('\\') ? piece : foldLetters(piece)));
  const filled = fold(source).replace(/<(\w+)>/gu, (_, name: string) => `(?:${fold(groups[name] ?? '')})`);
  return new RegExp(` (?:${filled})(?= )`, 'u');
}
