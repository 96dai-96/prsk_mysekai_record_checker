import { describe, it, expect } from 'vitest';
import { resolveCharacterMeta, resolveFilterCharacterId } from '../types/record';
import { filterAndSortRecords } from './recordUtils';
import { ALL_RECORDS } from '../data/allRecords';
import {
  extractWikiTagsFromHtml,
  classifyOriginalTypeFromTags,
  inferEventBannerCharacter,
} from '../../scripts/tagClassifier.mjs';
import {
  findUnknownSingers,
  buildUpdateNotifications,
} from '../../scripts/notificationFormatter.mjs';
import { mergeManualTracks } from '../../scripts/manualTracksMerger.mjs';
import { normalizeTrackSingers } from '../../scripts/singerNormalizer.mjs';

describe('tagClassifier (Wikiタグによる書き下ろし種別・バナー判定)', () => {
  it('HTMLの div.tag から重複なくタグを抽出できる', () => {
    const html = `
      <div class="tag">Tag:
        <a href="?cmd=taglist&tag=1">Vivid BAD SQUAD</a> ,
        <a href="?cmd=taglist&tag=2">イベント書き下ろし</a> ,
        <a href="?cmd=taglist&tag=2">イベント書き下ろし</a>
      </div>
    `;
    expect(extractWikiTagsFromHtml(html)).toEqual([
      'Vivid BAD SQUAD',
      'イベント書き下ろし',
    ]);
  });

  it('イベント・周年・高難易度・コラボ等をタグから確定判定できる', () => {
    expect(
      classifyOriginalTypeFromTags([
        'Vivid BAD SQUAD',
        'A4。',
        'イベント書き下ろし',
        '可不',
      ])
    ).toMatchObject({ originalType: 'event', isTentative: false });

    expect(
      classifyOriginalTypeFromTags([
        'VirtualSinger',
        '書き下ろし楽曲',
        'セカイノオト',
        'Leo/needイメージソング',
      ])
    ).toMatchObject({ originalType: 'sekai_no_oto', isTentative: false });

    // 群青讃歌のように劇場版タグも付く周年曲は anniversary を優先
    expect(
      classifyOriginalTypeFromTags([
        'その他',
        '書き下ろし楽曲',
        'アニバーサリーソング',
        '劇場版プロセカ',
      ])
    ).toMatchObject({ originalType: 'anniversary', isTentative: false });

    expect(
      classifyOriginalTypeFromTags(['書き下ろし楽曲', '劇場版プロセカ', 'DECO*27'])
    ).toMatchObject({ originalType: 'movie', isTentative: false });

    expect(
      classifyOriginalTypeFromTags([
        '25時、ナイトコードで。',
        '書き下ろし楽曲',
        '3周年記念ユニットソング',
      ])
    ).toMatchObject({ originalType: 'unit', isTentative: false });

    expect(
      classifyOriginalTypeFromTags(['その他', 'カップヌードルタイアップ'])
    ).toMatchObject({ originalType: 'collab', isTentative: false });

    expect(
      classifyOriginalTypeFromTags([
        'VirtualSinger',
        '書き下ろし楽曲',
        '公式大会課題曲',
      ])
    ).toMatchObject({ originalType: 'anniv_hard', isTentative: false });

    expect(
      classifyOriginalTypeFromTags(['VirtualSinger', 'DECO*27', 'VOCALOID神話入り'])
    ).toMatchObject({ originalType: 'cover', isTentative: false });
  });

  it('確定タグのない「書き下ろし楽曲」タグ付き楽曲は種別を仮推定し isTentative=true を返す', () => {
    expect(
      classifyOriginalTypeFromTags(['VirtualSinger', '書き下ろし楽曲'])
    ).toMatchObject({ originalType: 'anniv_hard', isTentative: true });

    expect(
      classifyOriginalTypeFromTags(['Leo/need', '書き下ろし楽曲'])
    ).toMatchObject({ originalType: 'unit', isTentative: true });

    expect(classifyOriginalTypeFromTags(['書き下ろし楽曲'])).toMatchObject({
      originalType: 'anniversary',
      isTentative: true,
    });
  });

  it('イベント書き下ろし楽曲のセカイver.歌唱者先頭からバナーキャラクターを判定できる', () => {
    expect(
      inferEventBannerCharacter({
        vocalTracks: [
          { type: 'sekai', singers: ['toya', 'rin', 'kohane', 'an', 'akito'] },
          { type: 'virtual_singer', singers: ['rin', 'kaf'] },
        ],
      })
    ).toBe('toya');

    // 先頭にバチャシンが入るケースでも最初のオリジナルキャラを返す
    expect(
      inferEventBannerCharacter({
        vocalTracks: [{ type: 'sekai', singers: ['miku', 'kanade', 'mafuyu'] }],
      })
    ).toBe('kanade');
  });
});

describe('notificationFormatter (未知歌唱者・仮推定タグWebhookアラート)', () => {
  const charNameMap = new Map([
    ['rin', '鏡音リン'],
    ['kaf', '可不'],
    ['toya', '青柳冬弥'],
  ]);

  const formatSingers = (singers: string[] = []) =>
    singers.map((id) => charNameMap.get(id) || id).join('・');

  it('リストにない未知の歌唱者と仮推定タグがある場合、それぞれのWebhookアラートEmbedを生成する', () => {
    const addedSongs = [
      {
        id: 'rec_739',
        title: 'PERFECT GREEN。',
        reading: 'ぱーふぇくとぐりーん',
        unit: 'vivid_bad_squad',
        releaseDate: '2026-12-09',
        originalType: 'event',
        bannerCharacter: 'toya',
        characters: ['toya', 'rin', 'kaf', 'chorus：flower'],
        vocalTracks: [
          {
            id: 'rec_739_t1',
            name: 'バーチャル・シンガーver.',
            type: 'virtual_singer',
            singers: ['rin', 'kaf', 'chorus：flower'],
          },
        ],
      },
    ];

    const tentativeTagAlerts = [
      {
        title: 'テスト仮推定曲',
        guessedType: 'unit',
        reason: '「書き下ろし楽曲」+ ユニットタグからユニットソングと仮推定',
        tags: ['Leo/need', '書き下ろし楽曲'],
      },
    ];

    const alerts = findUnknownSingers({
      addedSongs,
      addedVocals: [],
      charNameMap,
    });
    expect(alerts).toEqual([
      {
        title: 'PERFECT GREEN。',
        trackName: 'バーチャル・シンガーver.',
        unknownSingers: ['chorus：flower'],
      },
    ]);

    const { summaryMd, discordPayload, hasAlerts } = buildUpdateNotifications({
      jstDateDash: '2026-12-10',
      totalCount: 739,
      addedSongs,
      addedVocals: [],
      removedSongs: [],
      otherUpdates: [],
      tentativeTagAlerts,
      updateBlocked: true,
      charNameMap,
      formatSingers,
    });

    expect(hasAlerts).toBe(true);
    expect(summaryMd).toContain('サイト更新を保留しました');
    expect(summaryMd).toContain('本番サイト（`main` ブランチ）への自動更新は実行していません');
    expect(summaryMd).toContain('【アラート】リストにない未知の歌唱者を検知しました');
    expect(summaryMd).toContain('【アラート】書き下ろし種別を仮推定した楽曲があります');
    expect(discordPayload.content).toContain('サイト更新を保留しました');
    expect(discordPayload.content).toContain('【アラート】リストにない未知の歌唱者を検知');
    expect(discordPayload.content).toContain('【アラート】書き下ろし種別を仮推定');
    expect(discordPayload.embeds?.[0]?.color).toBe(0xef4444);
    expect(discordPayload.embeds?.[1]?.color).toBe(0xf59e0b);
    expect(discordPayload.embeds?.[1]?.title).toContain('書き下ろし種別を仮推定');
  });

  it('全員が既知キャラクターかつ仮推定がない場合はアラートを生成しない', () => {
    const addedVocals = [
      {
        title: 'サンプル曲',
        tracks: [{ name: 'アナザーボーカルver.', type: 'another_vocal', singers: ['toya'] }],
      },
    ];

    const { summaryMd, discordPayload, hasAlerts } = buildUpdateNotifications({
      jstDateDash: '2026-12-10',
      totalCount: 739,
      addedSongs: [],
      addedVocals,
      removedSongs: [],
      otherUpdates: [],
      tentativeTagAlerts: [],
      charNameMap,
      formatSingers,
    });

    expect(hasAlerts).toBe(false);
    expect(summaryMd).not.toContain('【アラート】');
    expect(summaryMd).not.toContain('サイト更新を保留しました');
    expect(discordPayload.content).not.toContain('【アラート】');
    expect(discordPayload.embeds).toBeUndefined();
  });
});

describe('chorus:flower のUI統一と絞り込み対応', () => {
  it('resolveCharacterMeta は chorus：flower の表記を維持しつつ色とユニットを flower と統一する', () => {
    const flowerMeta = resolveCharacterMeta('flower');
    const chorusFlowerMeta = resolveCharacterMeta('chorus：flower');
    expect(flowerMeta).toBeDefined();
    expect(chorusFlowerMeta).toEqual({
      ...flowerMeta,
      id: 'chorus：flower',
      name: 'chorus：flower',
    });
    expect(resolveFilterCharacterId('chorus：flower')).toBe('flower');
    expect(resolveFilterCharacterId('chorus:flower')).toBe('flower');
  });

  it('flower の絞り込みで chorus：flower を含む PERFECT GREEN。 がヒットする', () => {
    const filtered = filterAndSortRecords(ALL_RECORDS, {}, 'defaultOrder', 'asc', {
      ownership: 'all',
      units: [
        'virtual_singer',
        'leo_need',
        'more_more_jump',
        'vivid_bad_squad',
        'wonderlands_showtime',
        'nightcord_at_25',
        'other',
      ],
      characters: ['flower'],
      vocalVersions: {
        virtualSinger: false,
        sekai: false,
        connectLive: false,
        anotherVocal: false,
        inst: false,
      },
      searchQuery: '',
    });
    expect(filtered.some((r) => r.title === 'PERFECT GREEN。')).toBe(true);
  });
});

describe('manualTracksMerger (手動トラック保持・Wiki反映時上書き整合性チェック)', () => {
  it('Wikiに未掲載のトラックは保持して追加される', () => {
    const res = mergeManualTracks({
      songNo: 296,
      title: '深海少女',
      wikiTracks: [
        { id: 'rec_296_t1', name: 'セカイver.', type: 'sekai', singers: ['haruka'] },
      ],
      manualTracks: [
        { name: 'コネクトライブver.', type: 'connect_live', singers: ['shizuku', 'kanade'] },
      ],
    });
    expect(res.keptCount).toBe(1);
    expect(res.syncedCount).toBe(0);
    expect(res.mismatches).toHaveLength(0);
    expect(res.tracks).toHaveLength(2);
    expect(res.tracks[1]).toEqual({
      id: 'rec_296_t2',
      name: 'コネクトライブver.',
      type: 'connect_live',
      singers: ['shizuku', 'kanade'],
    });
  });

  it('Wikiに同種別・同メンバーで掲載された場合は重複追加せず同期済みとなる', () => {
    const res = mergeManualTracks({
      songNo: 296,
      title: '深海少女',
      wikiTracks: [
        {
          id: 'rec_296_t2',
          name: 'コネクトライブver.',
          type: 'connect_live',
          singers: ['kanade', 'shizuku'],
        },
      ],
      manualTracks: [
        { name: 'コネクトライブver.', type: 'connect_live', singers: ['shizuku', 'kanade'] },
      ],
    });
    expect(res.keptCount).toBe(0);
    expect(res.syncedCount).toBe(1);
    expect(res.mismatches).toHaveLength(0);
    expect(res.tracks).toHaveLength(1);
  });

  it('Wikiに同種別だが異なるメンバーで掲載された場合はWiki側を優先し不整合を検知する', () => {
    const res = mergeManualTracks({
      songNo: 296,
      title: '深海少女',
      wikiTracks: [
        {
          id: 'rec_296_t2',
          name: 'コネクトライブver.',
          type: 'connect_live',
          singers: ['shizuku', 'kanade', 'miku'],
        },
      ],
      manualTracks: [
        { name: 'コネクトライブver.', type: 'connect_live', singers: ['shizuku', 'kanade'] },
      ],
    });
    expect(res.keptCount).toBe(0);
    expect(res.mismatches).toHaveLength(1);
    expect(res.tracks).toHaveLength(1);
    expect(res.tracks[0].singers).toEqual(['shizuku', 'kanade', 'miku']);
  });
});

describe('singerNormalizer (バーチャル・シンガー等のユニット名展開)', () => {
  it('バーチャル・シンガーと25時、ナイトコードで。の表記を10人のキャラクターIDへ正規化できる', () => {
    expect(
      normalizeTrackSingers(['バーチャル・シンガー', '25時', 'ナイトコードで。'])
    ).toEqual([
      'miku',
      'rin',
      'len',
      'luka',
      'meiko',
      'kaito',
      'kanade',
      'mafuyu',
      'ena',
      'mizuki',
    ]);
  });

  it('VIRTUAL SINGER / VirtualSinger / virtual_singer も重複なく6人へ展開する', () => {
    expect(
      normalizeTrackSingers(['VIRTUAL SINGER', 'VirtualSinger', 'virtual_singer', 'miku'])
    ).toEqual(['miku', 'rin', 'len', 'luka', 'meiko', 'kaito']);
  });

  it('ALL_RECORDS の Blessing と 群青讃歌 のコネクトライブver.が正しく10人展開されている', () => {
    const expectedConnectLiveSingers = [
      'miku',
      'rin',
      'len',
      'luka',
      'meiko',
      'kaito',
      'kanade',
      'mafuyu',
      'ena',
      'mizuki',
    ];

    for (const title of ['Blessing', '群青讃歌']) {
      const record = ALL_RECORDS.find((r) => r.title === title);
      expect(record).toBeDefined();
      expect(record?.characters).not.toContain('バーチャル・シンガー');

      const connectLiveTrack = record?.vocalTracks?.find((t) => t.type === 'connect_live');
      expect(connectLiveTrack?.singers).toEqual(expectedConnectLiveSingers);
    }
  });
});

describe('楽曲データ整合性（よみがな・デフォルト順）', () => {
  it('BOSS と クローバー♧クラブ -C♧C- のよみがなが正しく設定されている', () => {
    const boss = ALL_RECORDS.find((r) => r.title === 'BOSS');
    const clover = ALL_RECORDS.find((r) => r.title === 'クローバー♧クラブ -C♧C-');
    expect(boss?.reading).toBe('ぼす');
    expect(clover?.reading).toBe('くろーばーくらぶしーしー');
  });

  it('ALL_RECORDS の全楽曲で defaultSort が有効な5桁整数かつ重複がない', () => {
    const validPrefixes = new Set([10, 11, 12, 13, 14, 15, 19, 20, 21, 22, 23, 24, 25, 29, 39]);
    const invalid: string[] = [];
    const seen = new Map<number, string>();
    const duplicates: string[] = [];

    for (const r of ALL_RECORDS) {
      const ds = r.defaultSort;
      if (typeof ds !== 'number' || !Number.isInteger(ds) || ds < 10001 || ds > 39999) {
        invalid.push(`${r.id}:${r.title}(${String(ds)})`);
        continue;
      }
      const prefix = Math.floor(ds / 1000);
      if (!validPrefixes.has(prefix)) {
        invalid.push(`${r.id}:${r.title}(prefix=${prefix},ds=${ds})`);
      }
      const existing = seen.get(ds);
      if (existing) {
        duplicates.push(`${ds}: ${existing} / ${r.title}`);
      } else {
        seen.set(ds, r.title);
      }
    }

    expect(invalid).toEqual([]);
    expect(duplicates).toEqual([]);
  });
});
