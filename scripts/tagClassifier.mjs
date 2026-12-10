import * as cheerio from 'cheerio';

/**
 * プロセカWiki個別ページHTMLの <div class="tag"> からタグ名一覧を抽出する
 * @param {string} html
 * @returns {string[]}
 */
export function extractWikiTagsFromHtml(html) {
  if (!html) return [];
  const $ = cheerio.load(html);
  const tags = [];
  $('div.tag a').each((_, el) => {
    const text = $(el).text().trim();
    if (text && !tags.includes(text)) {
      tags.push(text);
    }
  });
  return tags;
}

const UNIT_TAGS = new Set([
  'Leo/need',
  'MORE MORE JUMP！',
  'MORE MORE JUMP!',
  'Vivid BAD SQUAD',
  'ワンダーランズ×ショウタイム',
  '25時、ナイトコードで。',
]);

export const ORIGINAL_20_CHARACTER_IDS = new Set([
  'ichika', 'saki', 'honami', 'shiho',
  'minori', 'haruka', 'airi', 'shizuku',
  'kohane', 'an', 'akito', 'toya',
  'tsukasa', 'emu', 'nene', 'rui',
  'kanade', 'mafuyu', 'ena', 'mizuki',
]);

/**
 * Wikiタグ配列から楽曲の書き下ろし種別 (originalType) と確定可否を判定する
 * @param {string[]} tags
 * @returns {{ originalType: string, isTentative: boolean, reason: string, tags: string[] }}
 */
export function classifyOriginalTypeFromTags(tags = []) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return {
      originalType: 'cover',
      isTentative: false,
      reason: 'タグなし（カバー扱い）',
      tags: [],
    };
  }

  const hasTag = (target) => tags.includes(target);

  // 1. イベント書き下ろし（確定）
  if (hasTag('イベント書き下ろし')) {
    return {
      originalType: 'event',
      isTentative: false,
      reason: 'タグ「イベント書き下ろし」により確定',
      tags,
    };
  }

  // 2. セカイノオト（確定）
  if (hasTag('セカイノオト')) {
    return {
      originalType: 'sekai_no_oto',
      isTentative: false,
      reason: 'タグ「セカイノオト」により確定',
      tags,
    };
  }

  // 3. 周年曲・テーマソング（確定：劇場版タグと重複する群青讃歌を先に判定）
  if (hasTag('アニバーサリーソング') || hasTag('プロジェクトセカイテーマソング')) {
    return {
      originalType: 'anniversary',
      isTentative: false,
      reason: '周年・テーマソングタグにより確定',
      tags,
    };
  }

  // 4. 劇場版プロセカ（確定）
  if (hasTag('劇場版プロセカ')) {
    return {
      originalType: 'movie',
      isTentative: false,
      reason: 'タグ「劇場版プロセカ」により確定',
      tags,
    };
  }

  // 5. 3周年記念ユニットソング（確定）
  if (hasTag('3周年記念ユニットソング')) {
    return {
      originalType: 'unit',
      isTentative: false,
      reason: 'タグ「3周年記念ユニットソング」により確定',
      tags,
    };
  }

  // 6. コラボ / タイアップ楽曲（タグで判定可能な場合は確定）
  if (
    tags.some((t) => t.includes('タイアップ') || t.includes('コラボ')) ||
    hasTag('あんさんぶるスターズ！！')
  ) {
    return {
      originalType: 'collab',
      isTentative: false,
      reason: 'コラボ・タイアップ関連タグにより確定',
      tags,
    };
  }

  // 7. 高難易度書下ろし曲（書き下ろし楽曲 + VirtualSinger + 周年キャンペーン/公式大会課題曲で確定）
  if (
    hasTag('書き下ろし楽曲') &&
    hasTag('VirtualSinger') &&
    tags.some((t) => /周年記念楽曲追加キャンペーン|公式大会課題曲/.test(t))
  ) {
    return {
      originalType: 'anniv_hard',
      isTentative: false,
      reason: '高難易度書下ろし関連タグにより確定',
      tags,
    };
  }

  // 8. それ以外の「書き下ろし楽曲」タグが付いた楽曲 -> 種別を仮推定しアラート対象とする
  if (hasTag('書き下ろし楽曲')) {
    if (hasTag('VirtualSinger')) {
      return {
        originalType: 'anniv_hard',
        isTentative: true,
        reason: '「書き下ろし楽曲」+「VirtualSinger」タグから高難易度書下ろしと仮推定（コラボ・REMIX等の可能性あり）',
        tags,
      };
    }
    if (tags.some((t) => UNIT_TAGS.has(t))) {
      return {
        originalType: 'unit',
        isTentative: true,
        reason: '「書き下ろし楽曲」+ ユニットタグからユニットソングと仮推定',
        tags,
      };
    }
    return {
      originalType: 'anniversary',
      isTentative: true,
      reason: '「書き下ろし楽曲」タグのみのため種別を仮推定（要確認）',
      tags,
    };
  }

  return {
    originalType: 'cover',
    isTentative: false,
    reason: '書き下ろし関連タグなし（カバー扱い）',
    tags,
  };
}

/**
 * イベント書き下ろし楽曲のレコードからバナーキャラクターを自動判定する
 * （セカイver.歌唱トラックの先頭にいるオリジナルキャラクター20人をバナーキャラとする）
 * @param {Record<string, any>} record
 * @returns {string | undefined}
 */
export function inferEventBannerCharacter(record) {
  const tracks = Array.isArray(record?.vocalTracks) ? record.vocalTracks : [];
  const sekaiTrack = tracks.find((t) => t.type === 'sekai') || tracks[0];
  const singers = Array.isArray(sekaiTrack?.singers) ? sekaiTrack.singers : [];

  for (const id of singers) {
    if (ORIGINAL_20_CHARACTER_IDS.has(id)) {
      return id;
    }
  }
  return undefined;
}
