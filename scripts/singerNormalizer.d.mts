export const VIRTUAL_SINGERS: readonly string[];
export const ORIGINAL_20_CHARACTERS: readonly string[];
export const ALL_26_CHARACTERS: readonly string[];
export const UNIT_MEMBERS: Record<string, readonly string[]>;
export const SINGER_REPLACEMENTS: Record<string, readonly string[]>;

export function normalizeTrackSingers(origSingers?: string[]): string[];
