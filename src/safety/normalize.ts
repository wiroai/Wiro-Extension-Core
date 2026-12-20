// Text as the prompt filter reads it. The prompt model was trained on text
// prepared the same way, so any change here needs a new model.

const LETTERS: Record<string, string> = {
  ı: 'i', ß: 'ss', ø: 'o', đ: 'd', ł: 'l', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th',
  '’': "'", '‘': "'", '`': "'", '´': "'", ـ: '',
};
const LETTER = new RegExp(`[${Object.keys(LETTERS).join('')}]`, 'gu');
/** Characters that show nothing, often put inside a word to hide it. */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff\u{e0000}-\u{e0fff}]/gu;
const ACCENTS = /[\u0300-\u036f\u064b-\u065f\u0670]/gu;

/** Lower case, one form of every character, nothing hidden. Accents stay. */
export function lower(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Lower case without accents, letter by letter. Spaces stay as they are. */
export function foldLetters(text: string): string {
  return text.normalize('NFKC').toLowerCase().normalize('NFD').replace(ACCENTS, '').normalize('NFC')
    .replace(LETTER, letter => LETTERS[letter] ?? letter);
}

/** `lower`, without accents. */
export function normalize(text: string): string {
  return foldLetters(lower(text)).replace(/\s+/gu, ' ').trim();
}

// Ways to write a word so that a list does not find it: digits for letters,
// letters of another alphabet, spaces between letters, letters said many times.
const DIGITS: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'l', '+': 't' };
const LOOKALIKES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ӏ: 'l', ɡ: 'g', ո: 'n', ս: 'u',
  α: 'a', ο: 'o', ν: 'v', ρ: 'p', τ: 't', κ: 'k', ι: 'i', ε: 'e', υ: 'u',
};
const LOOKALIKE = new RegExp(`[${Object.keys(LOOKALIKES).join('')}]`, 'gu');
const HAS_LOOKALIKE = new RegExp(`[${Object.keys(LOOKALIKES).join('')}]`, 'u');

/** The text with those tricks undone, or the same text when it uses none. */
export function plainLetters(text: string): string {
  return lower(text)
    // A word of Latin letters with a Cyrillic or Greek one inside.
    .replace(/[\p{L}\p{N}@$!|+]+/gu, word => (/[a-z]/u.test(word) && HAS_LOOKALIKE.test(word) ? word.replace(LOOKALIKE, letter => LOOKALIKES[letter] ?? letter) : word))
    // A word of letters and digits: "r3move", "s3x".
    .replace(/(?<![\p{L}\p{N}])(?=[\p{L}\p{N}@$!|+]*\p{L})(?=[\p{L}\p{N}@$!|+]*[0-9@$!|+])[\p{L}\p{N}@$!|+]{3,}(?![\p{L}\p{N}])/gu, word => word.replace(/[0-9@$!|+](?=[\p{L}\p{N}])|(?<=\p{L})[0-9](?![\p{L}\p{N}])/gu, sign => DIGITS[sign] ?? sign))
    // Letters one by one: "n u d e", "n.u.d.e".
    .replace(/(?<!\p{L})(?:\p{L}[\s._*~-]+){2,}\p{L}(?!\p{L})/gu, letters => letters.replace(/[\s._*~-]+/gu, ''))
    // "nuuuude".
    .replace(/(\p{L})\1{2,}/gu, '$1');
}

const IDEOGRAPH = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff';
/** A Chinese character, a run of other letters and digits, or one other character. */
const WORD = new RegExp(`[${IDEOGRAPH}]|(?:(?![${IDEOGRAPH}])[\\p{L}\\p{M}\\p{N}])+|\\S`, 'gu');

export function words(text: string): string[] {
  return text.match(WORD) ?? [];
}

const UNKNOWN = 1;
const LONGEST_PIECE = 24;

/** The vocabulary of the prompt model: one piece per line, `#` before a piece that continues a word. */
export class Vocabulary {
  private readonly ids: Map<string, number>;

  constructor(lines: string) {
    this.ids = new Map(lines.split('\n').map((piece, id) => [piece, id]));
  }

  /** Piece ids of a normalized text, each word cut into the longest known pieces. */
  encode(text: string): number[] {
    const ids: number[] = [];
    for (const word of words(text)) {
      // By character, not by UTF-16 unit, as in training.
      const chars = [...word];
      for (let start = 0; start < chars.length;) {
        let end = Math.min(chars.length, start + LONGEST_PIECE);
        let id: number | undefined;
        for (; end > start; end--) {
          id = this.ids.get((start > 0 ? '#' : '') + chars.slice(start, end).join(''));
          if (id !== undefined) break;
        }
        ids.push(id ?? UNKNOWN);
        start = id === undefined ? start + 1 : end;
      }
    }
    return ids;
  }
}
