export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title: string;
  color: number;
  description?: string;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
}

export interface UnknownSingerAlert {
  title: string;
  trackName: string;
  unknownSingers: string[];
}

export interface DiscordWebhookPayload {
  content: string;
  embeds?: DiscordEmbed[];
}

export interface TentativeTagAlert {
  title: string;
  guessedType: string;
  reason: string;
  tags?: string[];
}

export interface UpdateNotificationInput {
  jstDateDash: string;
  totalCount: number;
  addedSongs: Array<Record<string, unknown>>;
  addedVocals: Array<{ title: string; tracks: Array<Record<string, unknown>> }>;
  removedSongs: Array<Record<string, unknown>>;
  otherUpdates: string[];
  tentativeTagAlerts?: TentativeTagAlert[];
  updateBlocked?: boolean;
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

export function findUnknownSingers(params: {
  addedSongs?: Array<Record<string, unknown>>;
  addedVocals?: Array<{ title: string; tracks: Array<Record<string, unknown>> }>;
  charNameMap: Map<string, string>;
}): UnknownSingerAlert[];

export function buildUnknownSingerAlertEmbed(
  unknownSingerAlerts: UnknownSingerAlert[]
): DiscordEmbed;

export function buildTentativeTagAlertEmbed(
  tentativeTagAlerts: TentativeTagAlert[]
): DiscordEmbed;

export function buildUpdateNotifications(input: UpdateNotificationInput): {
  summaryMd: string;
  discordPayload: DiscordWebhookPayload;
  hasAlerts: boolean;
  unknownSingerAlerts: UnknownSingerAlert[];
  tentativeTagAlerts: TentativeTagAlert[];
};
