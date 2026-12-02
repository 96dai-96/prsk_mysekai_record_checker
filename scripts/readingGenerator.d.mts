export function toHiraganaReading(text: string): string;
export function hasUnresolvedReadingChars(reading: string): boolean;
export function getKuromojiTokenizer(): Promise<unknown>;
export function generateReadingFromTitle(title: string, tokenizer?: unknown): Promise<string>;
