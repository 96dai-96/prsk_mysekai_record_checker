export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  color: number;
  fields: DiscordEmbedField[];
  footer?: { text: string };
}

export interface DiscordWebhookPayload {
  content: string;
  embeds?: DiscordEmbed[];
}

export interface UpdateNotificationInput {
  jstDateDash: string;
  totalCount: number;
  addedSongs: Array<Record<string, unknown>>;
  addedVocals: Array<{ title: string; tracks: Array<Record<string, unknown>> }>;
  removedSongs: Array<Record<string, unknown>>;
  otherUpdates: string[];
  charNameMap: Map<string, string>;
  formatSingers: (singers?: string[]) => string;
}

export function buildAddedSongMarkdownLines(
  song: Record<string, unknown>,
  charNameMap: Map<string, string>,
  formatSingers: (singers?: string[]) => string
): string[];

export function buildAddedSongDiscordEmbed(
  song: Record<string, unknown>,
  charNameMap: Map<string, string>,
  formatSingers: (singers?: string[]) => string
): DiscordEmbed;

export function buildUpdateNotifications(input: UpdateNotificationInput): {
  summaryMd: string;
  discordPayload: DiscordWebhookPayload;
};
