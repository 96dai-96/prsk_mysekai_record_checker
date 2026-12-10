export interface TagClassificationResult {
  originalType: string;
  isTentative: boolean;
  reason: string;
  tags: string[];
}

export function extractWikiTagsFromHtml(html: string): string[];
export function classifyOriginalTypeFromTags(tags?: string[]): TagClassificationResult;
export function inferEventBannerCharacter(record: Record<string, unknown>): string | undefined;
