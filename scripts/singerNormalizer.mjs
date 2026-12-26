// バーチャル・シンガー6人
export const VIRTUAL_SINGERS = ['miku', 'rin', 'len', 'luka', 'meiko', 'kaito'];

// オリジナルキャラクター20人
export const ORIGINAL_20_CHARACTERS = [
  'ichika', 'saki', 'honami', 'shiho',
  'minori', 'haruka', 'airi', 'shizuku',
  'kohane', 'an', 'akito', 'toya',
  'tsukasa', 'emu', 'nene', 'rui',
  'kanade', 'mafuyu', 'ena', 'mizuki',
];

// 26人全員（VIRTUAL SINGERを先頭に配置）
export const ALL_26_CHARACTERS = [...VIRTUAL_SINGERS, ...ORIGINAL_20_CHARACTERS];

// ユニット全メンバーID展開マップ
export const UNIT_MEMBERS = {
  'virtual_singer': VIRTUAL_SINGERS,
  'バーチャル・シンガー': VIRTUAL_SINGERS,
  'VIRTUAL SINGER': VIRTUAL_SINGERS,
  'VirtualSinger': VIRTUAL_SINGERS,
  'leo_need': ['ichika', 'saki', 'honami', 'shiho'],
  'Leo/need': ['ichika', 'saki', 'honami', 'shiho'],
  'Leo／need': ['ichika', 'saki', 'honami', 'shiho'],
  'more_more_jump': ['minori', 'haruka', 'airi', 'shizuku'],
  'MORE MORE JUMP！': ['minori', 'haruka', 'airi', 'shizuku'],
  'MORE MORE JUMP!': ['minori', 'haruka', 'airi', 'shizuku'],
  'vivid_bad_squad': ['kohane', 'an', 'akito', 'toya'],
  'Vivid BAD SQUAD': ['kohane', 'an', 'akito', 'toya'],
  'wonderlands_showtime': ['tsukasa', 'emu', 'nene', 'rui'],
  'ワンダーランズ×ショウタイム': ['tsukasa', 'emu', 'nene', 'rui'],
  'nightcord_at_25': ['kanade', 'mafuyu', 'ena', 'mizuki'],
  '25時、ナイトコードで。': ['kanade', 'mafuyu', 'ena', 'mizuki'],
};

// コラボ・特殊シンガーの正規化マップ
export const SINGER_REPLACEMENTS = {
  'ネネロボ': ['nenerobo'],
  'ミクダヨー': ['mikudayo'],
  'ALKALOID': ['alkaloid'],
  'Crazy:B': ['crazy_b'],
  'DI:Verse (東雲 彰人': ['akito'],
  '漣 ジュン': ['jun'],
  '瀬名 泉': ['izumi'],
  '守沢 千秋': ['chiaki'],
  '逆先 夏目)': ['natsume'],
  '逆先 夏目': ['natsume'],
  'ALL ORIGINAL ユニット': ORIGINAL_20_CHARACTERS,
  'ALLユニット': ALL_26_CHARACTERS,
  '「All Music MIKUdemy」一同': ALL_26_CHARACTERS,
};

/**
 * Wikiから抽出した歌唱者リストをキャラクターID配列へ正規化する
 * （読点分割された「25時」「ナイトコードで。」の再結合およびユニット名展開を含む）
 * @param {string[]} [origSingers]
 * @returns {string[]}
 */
export function normalizeTrackSingers(origSingers = []) {
  const rawSingers = [];
  for (let i = 0; i < origSingers.length; i++) {
    if (origSingers[i] === '25時' && origSingers[i + 1] === 'ナイトコードで。') {
      rawSingers.push('25時、ナイトコードで。');
      i++;
    } else {
      rawSingers.push(origSingers[i]);
    }
  }

  const normalizedSingers = [];
  rawSingers.forEach((s) => {
    if (UNIT_MEMBERS[s]) {
      normalizedSingers.push(...UNIT_MEMBERS[s]);
    } else if (SINGER_REPLACEMENTS[s]) {
      normalizedSingers.push(...SINGER_REPLACEMENTS[s]);
    } else {
      normalizedSingers.push(s);
    }
  });

  return Array.from(new Set(normalizedSingers));
}
