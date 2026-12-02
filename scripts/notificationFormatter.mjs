import { hasUnresolvedReadingChars } from './readingGenerator.mjs';

// ユニットID -> 日本語表示名マップ
export const UNIT_DISPLAY_NAMES = {
  virtual_singer: 'バーチャル・シンガー',
  leo_need: 'Leo/need',
  more_more_jump: 'MORE MORE JUMP!',
  vivid_bad_squad: 'Vivid BAD SQUAD',
  wonderlands_showtime: 'ワンダーランズ×ショウタイム',
  nightcord_at_25: '25時、ナイトコードで。',
  other: 'その他',
};

// 楽曲分類ID -> 日本語表示名マップ
export const ORIGINAL_TYPE_DISPLAY_NAMES = {
  cover: 'カバー楽曲',
  event: 'イベント書き下ろし',
  anniversary: '周年書き下ろし',
  collab: 'コラボ楽曲',
  other_original: 'その他書き下ろし',
};

// トラック種別 -> 日本語表示名マップ
export const TRACK_TYPE_DISPLAY_NAMES = {
  sekai: 'セカイ',
  virtual_singer: 'バーチャル・シンガー',
  connect_live: 'コネクトライブ',
  another_vocal: 'アナザーボーカル',
  movie: '劇場版',
  inst: 'Inst.',
  other: 'その他',
};

/**
 * 文字列を指定文字数以内に切り詰める
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
function truncateText(text, maxLength) {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.slice(0, Math.max(0, maxLength - 6)) + '\n...(省略)';
}

/**
 * ユニット情報を日本語表示へ整形する
 * @param {Record<string, any>} song
 * @returns {string}
 */
function formatUnitLabel(song) {
  const unitIds =
    Array.isArray(song.units) && song.units.length > 0
      ? song.units
      : song.unit
      ? [song.unit]
      : [];
  if (unitIds.length === 0) return '不明';
  return unitIds.map((id) => UNIT_DISPLAY_NAMES[id] || id).join(' / ');
}

/**
 * 歌唱バージョンフラグを一覧文字列へ整形する
 * @param {Record<string, any>} vocalVersions
 * @returns {string}
 */
function formatVocalVersionFlags(vocalVersions = {}) {
  const labels = [];
  if (vocalVersions.sekai) labels.push('セカイ');
  if (vocalVersions.virtualSinger) labels.push('バーチャル・シンガー');
  if (vocalVersions.connectLive) labels.push('コネクトライブ');
  if (vocalVersions.anotherVocal) labels.push('アナザーボーカル');
  if (vocalVersions.movie) labels.push('劇場版');
  if (vocalVersions.inst) labels.push('Inst.');
  return labels.length > 0 ? labels.join(' / ') : 'なし';
}

/**
 * 歌唱トラック一覧を行文字列配列へ整形する
 * @param {Array<Record<string, any>>} tracks
 * @param {(singers?: string[]) => string} formatSingers
 * @returns {string[]}
 */
function formatVocalTracksLines(tracks = [], formatSingers) {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return ['なし'];
  }
  return tracks.map((t) => {
    const typeLabel = TRACK_TYPE_DISPLAY_NAMES[t.type] || t.type || 'その他';
    const singersText = formatSingers(t.singers);
    return singersText
      ? `${t.name} [${typeLabel}]: ${singersText}`
      : `${t.name} [${typeLabel}]`;
  });
}

/**
 * ジャケット画像情報を整形する
 * @param {Record<string, any>} song
 * @returns {string}
 */
function formatJacketInfo(song) {
  const parts = [];
  if (song.jacketUrl) {
    parts.push(`メイン: \`${song.jacketUrl}\``);
  }
  if (song.jacketUrlVs && song.jacketUrlVs !== song.jacketUrl) {
    parts.push(`VS: \`${song.jacketUrlVs}\``);
  }
  if (song.jacketUrlSekai && song.jacketUrlSekai !== song.jacketUrl) {
    parts.push(`セカイ: \`${song.jacketUrlSekai}\``);
  }
  if (Array.isArray(song.jackets) && song.jackets.length > 0) {
    parts.push(`複数ジャケット: ${song.jackets.map((j) => `${j.label}(\`${j.url}\`)`).join(', ')}`);
  }
  return parts.length > 0 ? parts.join('\n') : '未設定';
}

/**
 * 新規追加楽曲1件のMarkdown詳細ブロックを生成する（GitHub Issue用）
 * @param {Record<string, any>} song
 * @param {Map<string, string>} charNameMap
 * @param {(singers?: string[]) => string} formatSingers
 * @returns {string[]}
 */
export function buildAddedSongMarkdownLines(song, charNameMap, formatSingers) {
  const readingWarn = hasUnresolvedReadingChars(song.reading) ? ' ⚠️（未変換文字あり・要確認）' : '';
  const unitLabel = formatUnitLabel(song);
  const originalTypeLabel =
    ORIGINAL_TYPE_DISPLAY_NAMES[song.originalType] || song.originalType || '未設定';
  const bannerLabel = song.bannerCharacter
    ? charNameMap.get(song.bannerCharacter) || song.bannerCharacter
    : 'なし';
  const charactersLabel = formatSingers(song.characters) || 'なし';
  const trackLines = formatVocalTracksLines(song.vocalTracks, formatSingers);

  const lines = [
    `#### 🎵 ${song.title} (\`${song.id}\`)`,
    `- **よみがな**: \`${song.reading || ''}\`${readingWarn}`,
    `- **ユニット**: ${unitLabel}`,
    `- **配信日**: ${song.releaseDate || '不明'}`,
    `- **並び順**: 実装順 \`#${song.defaultOrder ?? '-'}\` / デフォルト順 \`${song.defaultSort ?? '-'}\``,
    `- **分類 / バナー**: ${originalTypeLabel} / バナー: ${bannerLabel}`,
    `- **歌唱バージョン**: ${formatVocalVersionFlags(song.vocalVersions)}`,
    `- **歌唱キャラクター**: ${charactersLabel}`,
    `- **歌唱トラック (${(song.vocalTracks || []).length}件)**:`,
    ...trackLines.map((line) => `  - ${line}`),
    `- **ジャケット**: ${formatJacketInfo(song).replace(/\n/g, ' / ')}`,
    '',
  ];
  return lines;
}

/**
 * 新規追加楽曲1件の Discord Embed オブジェクトを生成する
 * @param {Record<string, any>} song
 * @param {Map<string, string>} charNameMap
 * @param {(singers?: string[]) => string} formatSingers
 * @returns {Record<string, any>}
 */
export function buildAddedSongDiscordEmbed(song, charNameMap, formatSingers) {
  const needsReadingCheck = hasUnresolvedReadingChars(song.reading);
  const readingValue = needsReadingCheck
    ? `\`${song.reading || '(空)'}\` ⚠️ 要確認`
    : `\`${song.reading}\``;

  const originalTypeLabel =
    ORIGINAL_TYPE_DISPLAY_NAMES[song.originalType] || song.originalType || '未設定';
  const bannerLabel = song.bannerCharacter
    ? charNameMap.get(song.bannerCharacter) || song.bannerCharacter
    : 'なし';
  const charactersLabel = formatSingers(song.characters) || 'なし';
  const trackLines = formatVocalTracksLines(song.vocalTracks, formatSingers);

  return {
    title: `✨ 新曲追加: ${song.title}`,
    color: needsReadingCheck ? 0xf59e0b : 0x10b981,
    fields: [
      {
        name: 'ID / 並び順',
        value: `\`${song.id}\` / 実装順 #${song.defaultOrder ?? '-'} / デフォ順 ${song.defaultSort ?? '-'}`,
        inline: true,
      },
      {
        name: '配信日',
        value: song.releaseDate || '不明',
        inline: true,
      },
      {
        name: 'よみがな',
        value: truncateText(readingValue, 1024),
        inline: true,
      },
      {
        name: 'ユニット',
        value: truncateText(formatUnitLabel(song), 1024),
        inline: true,
      },
      {
        name: '分類 / バナー',
        value: `${originalTypeLabel} / バナー: ${bannerLabel}`,
        inline: true,
      },
      {
        name: '歌唱バージョン',
        value: truncateText(formatVocalVersionFlags(song.vocalVersions), 1024),
        inline: true,
      },
      {
        name: '歌唱キャラクター',
        value: truncateText(charactersLabel, 1024),
        inline: false,
      },
      {
        name: `歌唱トラック (${(song.vocalTracks || []).length}件)`,
        value: truncateText(trackLines.map((l) => `• ${l}`).join('\n'), 1024),
        inline: false,
      },
      {
        name: 'ジャケット画像',
        value: truncateText(formatJacketInfo(song), 1024),
        inline: false,
      },
    ],
    footer: {
      text: 'プロセカ マイセカイ レコードチェッカー 自動更新',
    },
  };
}

/**
 * GitHub Issue 用 Markdown サマリーおよび Discord Webhook ペイロードを一括生成する
 * @param {object} params
 * @param {string} params.jstDateDash
 * @param {number} params.totalCount
 * @param {Array<Record<string, any>>} params.addedSongs
 * @param {Array<{ title: string, tracks: Array<Record<string, any>> }>} params.addedVocals
 * @param {Array<Record<string, any>>} params.removedSongs
 * @param {string[]} params.otherUpdates
 * @param {Map<string, string>} params.charNameMap
 * @param {(singers?: string[]) => string} params.formatSingers
 * @returns {{ summaryMd: string, discordPayload: { content: string, embeds?: Array<Record<string, any>> } }}
 */
export function buildUpdateNotifications({
  jstDateDash,
  totalCount,
  addedSongs,
  addedVocals,
  removedSongs,
  otherUpdates,
  charNameMap,
  formatSingers,
}) {
  const headerLines = [
    `## 🎵 データ自動更新レポート (${jstDateDash} JST)`,
    '',
    `プロセカWikiの最新データを取り込み、本番用データ（\`allRecords.ts\`）を更新しました。（現在総数: **${totalCount}曲**）`,
    '',
  ];

  // GitHub Issue 用 Markdown（全情報を含む）
  const mdLines = [...headerLines];

  if (addedSongs.length > 0) {
    mdLines.push(`### ✨ 新規追加された楽曲 (${addedSongs.length}曲)`);
    mdLines.push('');
    for (const s of addedSongs) {
      mdLines.push(...buildAddedSongMarkdownLines(s, charNameMap, formatSingers));
    }
    mdLines.push(
      '> ⚠️ **開発者確認事項**: 新規追加された楽曲は初期状態では「カバー楽曲」として登録されています。書き下ろし楽曲（箱イベ・バナーキャラ等）の場合は `scripts/song_tags_map.json` にタグ情報を、読み仮名の補正が必要な場合は `scripts/song_readings_map.json` に読み情報を追記してください。'
    );
    mdLines.push('');
  }

  // Discord content 用（新曲詳細は Embed 側に出すため、content は概要＋その他差分に絞って2000文字超過を防ぐ）
  const discordContentLines = [...headerLines];

  if (addedSongs.length > 0) {
    discordContentLines.push(
      `### ✨ 新規追加された楽曲 (${addedSongs.length}曲)`
    );
    for (const s of addedSongs) {
      const warn = hasUnresolvedReadingChars(s.reading) ? ' ⚠️よみがな要確認' : '';
      discordContentLines.push(`- **${s.title}** (\`${s.id}\` / ${s.releaseDate})${warn}`);
    }
    if (addedSongs.length > 10) {
      discordContentLines.push(`※Embed上限のため、詳細カードは先頭10曲を表示しています。`);
    }
    discordContentLines.push('');
  }

  if (addedVocals.length > 0) {
    const vocalSection = [`### 🎤 歌唱ver.が追加された楽曲 (${addedVocals.length}曲)`];
    for (const v of addedVocals) {
      const trackDesc = v.tracks
        .map((t) => {
          const s = formatSingers(t.singers);
          return s ? `${t.name}(${s})` : t.name;
        })
        .join(', ');
      vocalSection.push(`- **${v.title}**: ${trackDesc}`);
    }
    vocalSection.push('');
    mdLines.push(...vocalSection);
    discordContentLines.push(...vocalSection);
  }

  if (removedSongs.length > 0) {
    const removedSection = [`### 🗑 Wiki一覧から削除・除外された楽曲 (${removedSongs.length}曲)`];
    for (const s of removedSongs) {
      removedSection.push(`- ${s.title}`);
    }
    removedSection.push('');
    mdLines.push(...removedSection);
    discordContentLines.push(...removedSection);
  }

  if (otherUpdates.length > 0) {
    const otherSection = [
      `### 📝 その他情報の更新 (${otherUpdates.length}曲)`,
      otherUpdates.slice(0, 15).map((t) => `- ${t}`).join('\n') +
        (otherUpdates.length > 15 ? `\n- 他 ${otherUpdates.length - 15}曲` : ''),
      '',
    ];
    mdLines.push(...otherSection);
    discordContentLines.push(...otherSection);
  }

  const summaryMd = mdLines.join('\n');
  const discordContent = truncateText(discordContentLines.join('\n'), 1900);

  // Discord Webhook の embeds は最大10件・合計6000文字制限
  const embeds = [];
  let totalEmbedChars = 0;
  for (const s of addedSongs.slice(0, 10)) {
    const embed = buildAddedSongDiscordEmbed(s, charNameMap, formatSingers);
    const embedChars = JSON.stringify(embed).length;
    if (totalEmbedChars + embedChars > 5500) break;
    embeds.push(embed);
    totalEmbedChars += embedChars;
  }

  const discordPayload =
    embeds.length > 0 ? { content: discordContent, embeds } : { content: discordContent };

  return { summaryMd, discordPayload };
}
