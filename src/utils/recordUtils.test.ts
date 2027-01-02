import { describe, it, expect } from 'vitest';
import {
  calculateProgress,
  getAnniversaryYear,
  filterAndSortRecords,
  encodeShareData,
  decodeShareData,
  parseShareData,
  extractShareToken,
  checkRecordMatchesCustomCondition,
  type DataSnapshotsConfig,
} from './recordUtils';
import type { RecordItem, FilterOptions, SavedCompareCondition } from '../types/record';
import { getJacketIndexForTrack } from '../types/record';
import { buildNextDataSnapshots } from '../../scripts/snapshotUpdater.mjs';
import {
  generateReadingFromTitle,
  hasUnresolvedReadingChars,
} from '../../scripts/readingGenerator.mjs';
import { buildUpdateNotifications } from '../../scripts/notificationFormatter.mjs';

const mockItems: RecordItem[] = [
  {
    id: 'rec_1',
    title: 'メルト',
    reading: 'めると',
    unit: 'virtual_singer',
    releaseDate: '2020-09-30',
    defaultOrder: 1,
    vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
    characters: ['miku'],
    originalType: 'cover',
  },
  {
    id: 'rec_2',
    title: 'ステラ',
    reading: 'すてら',
    unit: 'leo_need',
    releaseDate: '2020-10-09',
    defaultOrder: 2,
    vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: true },
    characters: ['ichika', 'saki', 'miku'],
    originalType: 'event',
    bannerCharacter: 'saki',
  },
  {
    id: 'rec_3',
    title: 'トンデモワンダーズ',
    reading: 'とんでもわんだーず',
    unit: 'wonderlands_showtime',
    releaseDate: '2021-06-19',
    defaultOrder: 3,
    vocalVersions: { virtualSinger: false, sekai: true, connectLive: true, anotherVocal: true },
    characters: ['tsukasa', 'emu'],
    originalType: 'event',
    bannerCharacter: 'tsukasa',
  },
  {
    id: 'rec_4',
    title: '群青讃歌',
    reading: 'ぐんじょうさんか',
    unit: 'other',
    units: ['leo_need', 'more_more_jump', 'vivid_bad_squad', 'wonderlands_showtime', 'nightcord_at_25', 'other'],
    releaseDate: '2021-09-30',
    defaultOrder: 4,
    vocalVersions: { virtualSinger: true, sekai: true, connectLive: true, anotherVocal: false },
    characters: ['ichika', 'miku'],
    originalType: 'anniversary',
  },
];

const advancedMockItems: RecordItem[] = [
  {
    id: 'adv_1',
    title: '曲1 (一歌&奏が同一トラックで共演)',
    reading: 'きょく1',
    unit: 'leo_need',
    units: ['leo_need', 'nightcord_at_25'],
    releaseDate: '2021-10-01',
    defaultOrder: 1,
    vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: true },
    characters: ['ichika', 'kanade', 'miku'],
    originalType: 'event',
    vocalTracks: [
      { id: 't1_sekai', name: 'セカイver', type: 'sekai', singers: ['ichika', 'kanade', 'miku'] },
      { id: 't1_vs', name: 'バーチャル・シンガーver', type: 'virtual_singer', singers: ['miku'] },
    ],
  },
  {
    id: 'adv_2',
    title: '曲2 (一歌と奏が別バージョンで歌唱・同一トラック共演なし)',
    reading: 'きょく2',
    unit: 'leo_need',
    releaseDate: '2021-11-01',
    defaultOrder: 2,
    vocalVersions: { virtualSinger: false, sekai: true, connectLive: false, anotherVocal: true },
    characters: ['ichika', 'kanade'],
    originalType: 'cover',
    vocalTracks: [
      { id: 't2_sekai', name: 'セカイver(一歌)', type: 'sekai', singers: ['ichika'] },
      { id: 't2_another', name: 'アナザーボーカルver(奏)', type: 'another_vocal', singers: ['kanade'] },
    ],
  },
  {
    id: 'adv_3',
    title: '曲3 (一歌のみ歌唱)',
    reading: 'きょく3',
    unit: 'leo_need',
    releaseDate: '2021-12-01',
    defaultOrder: 3,
    vocalVersions: { virtualSinger: false, sekai: true, connectLive: false, anotherVocal: false },
    characters: ['ichika'],
    originalType: 'event',
    vocalTracks: [
      { id: 't3_sekai', name: 'セカイver', type: 'sekai', singers: ['ichika'] },
    ],
  },
];

const defaultFilter: FilterOptions = {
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
  characters: [],
  vocalVersions: { virtualSinger: false, sekai: false, connectLive: false, anotherVocal: false },
  searchQuery: '',
};

describe('calculateProgress', () => {
  it('未所持のときは0%を返す', () => {
    const res = calculateProgress(mockItems, {});
    expect(res.total).toBe(4);
    expect(res.owned).toBe(0);
    expect(res.percentageString).toBe('0.0');
  });

  it('一部所持のときに正しい達成率を計算する', () => {
    const res = calculateProgress(mockItems, { rec_1: true, rec_2: true });
    expect(res.total).toBe(4);
    expect(res.owned).toBe(2);
    expect(res.percentageString).toBe('50.0');
  });

  it('全曲所持のときは100.0%を返す', () => {
    const res = calculateProgress(mockItems, {
      rec_1: true,
      rec_2: true,
      rec_3: true,
      rec_4: true,
    });
    expect(res.total).toBe(4);
    expect(res.owned).toBe(4);
    expect(res.percentageString).toBe('100.0');
  });
});

describe('getAnniversaryYear', () => {
  it('サービス開始日 (2020-09-30) は1年目', () => {
    expect(getAnniversaryYear('2020-09-30')).toBe(1);
  });

  it('1周年直前 (2021-09-29) は1年目', () => {
    expect(getAnniversaryYear('2021-09-29')).toBe(1);
  });

  it('1周年当日 (2021-09-30) は2年目', () => {
    expect(getAnniversaryYear('2021-09-30')).toBe(2);
  });

  it('3周年以降 (2023-10-01) は4年目', () => {
    expect(getAnniversaryYear('2023-10-01')).toBe(4);
  });
});

describe('filterAndSortRecords', () => {
  it('所持ステータスで絞り込める', () => {
    const ownedMap = { rec_1: true };
    const res = filterAndSortRecords(
      mockItems,
      ownedMap,
      'releaseDate',
      'desc',
      { ...defaultFilter, ownership: 'owned' }
    );
    expect(res.length).toBe(1);
    expect(res[0].id).toBe('rec_1');
  });

  it('歌唱キャラクターで絞り込める', () => {
    const res = filterAndSortRecords(
      mockItems,
      {},
      'releaseDate',
      'asc',
      { ...defaultFilter, characters: ['tsukasa'] }
    );
    expect(res.length).toBe(1);
    expect(res[0].id).toBe('rec_3');
  });

  it('ユニットで絞り込める（複数ユニットを持つ楽曲もヒットする）', () => {
    const res = filterAndSortRecords(
      mockItems,
      {},
      'releaseDate',
      'asc',
      { ...defaultFilter, units: ['leo_need'] }
    );
    // rec_2 (ステラ / unit: leo_need) と rec_4 (群青讃歌 / unitsに leo_need を含む)
    expect(res.length).toBe(2);
    expect(res.map((r) => r.id)).toEqual(['rec_2', 'rec_4']);
  });

  it('歌唱ver（Inst. ver.）で正しく絞り込める', () => {
    const instItem: RecordItem = {
      id: 'rec_inst',
      title: 'エンドマークに希望と涙を添えて',
      reading: 'えんどまーくにきぼうとなみだをそえて',
      unit: 'other',
      releaseDate: '2022-01-08',
      defaultOrder: 153,
      vocalVersions: { virtualSinger: false, sekai: false, connectLive: false, anotherVocal: false, inst: true },
      vocalTracks: [{ id: 'rec_inst_t1', name: 'Inst. ver.', type: 'inst', singers: [] }],
      characters: [],
      originalType: 'collab',
    };
    const res = filterAndSortRecords(
      [...mockItems, instItem],
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        vocalVersions: {
          virtualSinger: false,
          sekai: false,
          connectLive: false,
          anotherVocal: false,
          inst: true,
        },
      }
    );
    expect(res.length).toBe(1);
    expect(res[0].id).toBe('rec_inst');
  });

  it('五十音順で昇順・降順に正しくソートできる', () => {
    // 昇順: ぐんじょうさんか(rec_4) -> すてら(rec_2) -> とんでもわんだーず(rec_3) -> めると(rec_1)
    const ascRes = filterAndSortRecords(
      mockItems,
      {},
      'reading',
      'asc',
      defaultFilter
    );
    expect(ascRes[0].id).toBe('rec_4');
    expect(ascRes[ascRes.length - 1].id).toBe('rec_1');

    // 降順: めると(rec_1) -> とんでもわんだーず(rec_3) ... -> ぐんじょうさんか(rec_4)
    const descRes = filterAndSortRecords(
      mockItems,
      {},
      'reading',
      'desc',
      defaultFilter
    );
    expect(descRes[0].id).toBe('rec_1');
    expect(descRes[descRes.length - 1].id).toBe('rec_4');
  });

  it('曲名および読み仮名で部分一致検索できる', () => {
    const res = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, searchQuery: 'ステラ' }
    );
    expect(res.length).toBe(1);
    expect(res[0].title).toBe('ステラ');

    const readingRes = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, searchQuery: 'とんでも' }
    );
    expect(readingRes.length).toBe(1);
    expect(readingRes[0].title).toBe('トンデモワンダーズ');
  });

  it('defaultSort（デフォルト順コード）で昇順・降順ソートできる', () => {
    const itemsWithSortCode: RecordItem[] = [
      { ...mockItems[0], defaultSort: 10003 }, // メルト
      { ...mockItems[1], defaultSort: 11001 }, // ステラ
      { ...mockItems[2], defaultSort: 14001 }, // トンデモ
      { ...mockItems[3], defaultSort: 29001 }, // 群青讃歌
    ];

    const ascRes = filterAndSortRecords(
      itemsWithSortCode,
      {},
      'defaultSort',
      'asc',
      defaultFilter
    );
    expect(ascRes[0].title).toBe('メルト');
    expect(ascRes[3].title).toBe('群青讃歌');

    const descRes = filterAndSortRecords(
      itemsWithSortCode,
      {},
      'defaultSort',
      'desc',
      defaultFilter
    );
    expect(descRes[0].title).toBe('群青讃歌');
    expect(descRes[3].title).toBe('メルト');
  });

  it('書き下ろし種別で絞り込みができる', () => {
    const res = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, originalTypes: ['event'] }
    );
    expect(res.length).toBe(2);
    expect(res.map((r) => r.title)).toEqual(['ステラ', 'トンデモワンダーズ']);

    const annivRes = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, originalTypes: ['anniversary'] }
    );
    expect(annivRes.length).toBe(1);
    expect(annivRes[0].title).toBe('群青讃歌');
  });

  it('バナーキャラクターで絞り込みができる', () => {
    const sakiRes = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, bannerCharacters: ['saki'] }
    );
    expect(sakiRes.length).toBe(1);
    expect(sakiRes[0].title).toBe('ステラ');

    const multiRes = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, bannerCharacters: ['saki', 'tsukasa'] }
    );
    expect(multiRes.length).toBe(2);
  });

  it('実装年（1年目〜6年目等）で正しく絞り込める', () => {
    // mockItems: rec_1 (2020-09-30, 1年目), rec_2 (2020-10-09, 1年目), rec_3 (2021-06-19, 1年目), rec_4 (2021-09-30, 2年目)
    const year1Res = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, releaseYears: [1] }
    );
    expect(year1Res.length).toBe(3);
    expect(year1Res.map((r) => r.id)).toEqual(['rec_1', 'rec_2', 'rec_3']);

    const year2Res = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      { ...defaultFilter, releaseYears: [2] }
    );
    expect(year2Res.length).toBe(1);
    expect(year2Res[0].id).toBe('rec_4');
  });

  it('条件グループ同士は常にAND（すべて満たす）で判定される', () => {
    // ユニットが leo_need かつ 箱イベ書下ろし (rec_2のみ)
    const andRes = filterAndSortRecords(
      mockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        units: ['leo_need'],
        originalTypes: ['event'],
      }
    );
    expect(andRes.length).toBe(1);
    expect(andRes[0].id).toBe('rec_2');
  });

  it('対象ユニット枠内のOR/AND判定が正しく機能する', () => {
    // OR: leo_need または nightcord_at_25 を含む楽曲
    const orRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        units: ['leo_need', 'nightcord_at_25'],
        unitMatchType: 'or',
      }
    );
    expect(orRes.length).toBe(3); // adv_1, adv_2, adv_3

    // AND: leo_need と nightcord_at_25 の両方に所属している楽曲 (adv_1のみ)
    const andRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        units: ['leo_need', 'nightcord_at_25'],
        unitMatchType: 'and',
      }
    );
    expect(andRes.length).toBe(1);
    expect(andRes[0].id).toBe('adv_1');
  });

  it('歌唱バージョン枠内のOR/AND判定が正しく機能する', () => {
    // OR: virtualSinger または anotherVocal を持つ曲
    const orRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: true },
        vocalMatchType: 'or',
      }
    );
    expect(orRes.map((r) => r.id)).toEqual(['adv_1', 'adv_2']);

    // AND: virtualSinger と anotherVocal の両方を持つ曲 (adv_1のみ)
    const andRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: true },
        vocalMatchType: 'and',
      }
    );
    expect(andRes.map((r) => r.id)).toEqual(['adv_1']);
  });

  it('歌唱キャラクター枠内のOR / AND_ALL / AND_SAME_TRACK判定が正しく機能する', () => {
    // OR: 一歌または奏が歌唱（3曲ともヒット）
    const orRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        characters: ['ichika', 'kanade'],
        characterMatchType: 'or',
      }
    );
    expect(orRes.map((r) => r.id)).toEqual(['adv_1', 'adv_2', 'adv_3']);

    // AND_ALL (曲全体で全員): 一歌と奏の両方が曲に歌唱参加している（adv_1 と adv_2）
    const andAllRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        characters: ['ichika', 'kanade'],
        characterMatchType: 'and_all',
      }
    );
    expect(andAllRes.map((r) => r.id)).toEqual(['adv_1', 'adv_2']);

    // AND_SAME_TRACK (同一Verで全員歌唱): 少なくとも1つの歌唱トラック内で一歌と奏が共演している（adv_1のみ）
    const andSameTrackRes = filterAndSortRecords(
      advancedMockItems,
      {},
      'defaultOrder',
      'asc',
      {
        ...defaultFilter,
        characters: ['ichika', 'kanade'],
        characterMatchType: 'and_same_track',
      }
    );
    expect(andSameTrackRes.map((r) => r.id)).toEqual(['adv_1']);
  });
});

describe('encodeShareData / decodeShareData / parseShareData', () => {
  it('所持状態を新形式（b2_: データラベル・CRC-16チェックサム付き）で可逆的にエンコード・デコードできる', () => {
    const original = { rec_1: true, rec_3: true, rec_731: true };
    const encoded = encodeShareData(original, 733);
    expect(typeof encoded).toBe('string');
    expect(encoded.startsWith('b2_')).toBe(true);

    const parsed = parseShareData(encoded);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe('b2');
    expect(parsed.isLegacy).toBe(false);
    expect(parsed.isChecksumValid).toBe(true);
    expect(parsed.dataRevision).toBeGreaterThanOrEqual(1);
    expect(parsed.ownedCount).toBe(3);

    const decoded = decodeShareData(encoded);
    expect(decoded.rec_1).toBe(true);
    expect(decoded.rec_3).toBe(true);
    expect(decoded.rec_731).toBe(true);
    expect(decoded.rec_2).toBeUndefined();
  });

  it('0曲所持（すべて未所持）の状態もチェックサム検証付きの有効データとして復元判定できる', () => {
    const encoded = encodeShareData({}, 733);
    expect(encoded.startsWith('b2_')).toBe(true);

    const parsed = parseShareData(encoded);
    expect(parsed.ok).toBe(true);
    expect(parsed.format).toBe('b2');
    expect(parsed.isChecksumValid).toBe(true);
    expect(parsed.ownedCount).toBe(0);
    expect(parsed.ownedMap).toEqual({});
  });

  it('コードの末尾欠損や改ざん（チェックサム不一致）を確実に検知してエラーにする', () => {
    const encoded = encodeShareData({ rec_1: true, rec_10: true }, 20);

    // 末尾1文字欠損
    const truncated = encoded.slice(0, -1);
    const parsedTruncated = parseShareData(truncated);
    expect(parsedTruncated.ok).toBe(false);
    expect(parsedTruncated.isChecksumValid).toBe(false);
    expect(parsedTruncated.ownedMap).toEqual({});

    // データ部の1文字書き換え（パディング余りビットではなく実バイトが変化する位置）
    const targetIdx = 6;
    const origChar = encoded[targetIdx];
    const tampered =
      encoded.slice(0, targetIdx) +
      (origChar === 'A' ? 'B' : 'A') +
      encoded.slice(targetIdx + 1);
    const parsedTampered = parseShareData(tampered);
    expect(parsedTampered.ok).toBe(false);
    expect(parsedTampered.isChecksumValid).toBe(false);
  });

  it('データ構成が変わっても過去リビジョンのラベル・スナップショットから正しく復元できる', () => {
    const v1Records: RecordItem[] = [
      { ...mockItems[0], id: 'rec_1' },
      { ...mockItems[1], id: 'rec_2' },
      { ...mockItems[2], id: 'rec_3' },
    ];
    // v2 で rec_2 が削除・並び順変更され、rec_3 が rec_3_new に改名された想定
    const v2Records: RecordItem[] = [
      { ...mockItems[2], id: 'rec_3_new' },
      { ...mockItems[0], id: 'rec_1' },
    ];
    const snapshotsV1: DataSnapshotsConfig = {
      currentRevision: 1,
      revisions: {
        '1': { label: '2026.11.14-r1', updatedAt: '2026-11-14', recordCount: 3 },
      },
    };
    const snapshotsV2: DataSnapshotsConfig = {
      currentRevision: 2,
      revisions: {
        '1': {
          label: '2026.11.14-r1',
          updatedAt: '2026-11-14',
          recordCount: 3,
          ids: ['rec_1', 'rec_2', 'rec_3'],
          idAliases: { rec_3: 'rec_3_new' },
        },
        '2': { label: '2026.11.15-r2', updatedAt: '2026-11-15', recordCount: 2 },
      },
    };

    // v1 時点で rec_1 と rec_3 を所持したコードを発行
    const v1Code = encodeShareData(
      { rec_1: true, rec_3: true },
      { records: v1Records, snapshots: snapshotsV1 }
    );

    // v2 構成のアプリで v1Code をデコードしても、正しく rec_1 と rec_3_new に復元される
    const parsedInV2 = parseShareData(v1Code, {
      records: v2Records,
      snapshots: snapshotsV2,
    });
    expect(parsedInV2.ok).toBe(true);
    expect(parsedInV2.dataRevision).toBe(1);
    expect(parsedInV2.dataLabel).toBe('2026.11.14-r1');
    expect(parsedInV2.ownedMap).toEqual({ rec_1: true, rec_3_new: true });
  });

  it('旧形式（b1_ BitSet / JSON Base64）は後方互換で読み込め、isLegacy=true として警告対象になる', () => {
    // 旧 b1_ 形式 (rec_1, rec_3 のみビットON -> byte0 = 0b00000101 = 5 -> Base64URL "BQ")
    const parsedB1 = parseShareData('b1_BQ');
    expect(parsedB1.ok).toBe(true);
    expect(parsedB1.format).toBe('b1');
    expect(parsedB1.isLegacy).toBe(true);
    expect(parsedB1.isChecksumValid).toBe(false);
    expect(parsedB1.ownedMap).toEqual({ rec_1: true, rec_3: true });

    // 旧 JSON Base64 形式
    const oldJson = JSON.stringify(['rec_2', 'rec_4']);
    const oldBase64 = btoa(encodeURIComponent(oldJson));
    const parsedJson = parseShareData(oldBase64);
    expect(parsedJson.ok).toBe(true);
    expect(parsedJson.format).toBe('legacy_json');
    expect(parsedJson.isLegacy).toBe(true);
    expect(parsedJson.ownedMap).toEqual({ rec_2: true, rec_4: true });
  });

  it('URL全体から共有トークンを抽出できる', () => {
    expect(extractShareToken('https://example.com/?share=b2_ABC123')).toBe('b2_ABC123');
    expect(extractShareToken('b2_ABC123')).toBe('b2_ABC123');
  });

  it('不正な共有文字列が与えられた場合はエラー結果を安全に返す', () => {
    const decoded = decodeShareData('invalid_base64_string_%%%');
    expect(decoded).toEqual({});
    const decodedB1 = decodeShareData('b1_!!!not_valid_b64!!!');
    expect(decodedB1).toEqual({});
    const parsedB2 = parseShareData('b2_!!!not_valid_b64!!!');
    expect(parsedB2.ok).toBe(false);
  });

  it('buildNextDataSnapshots による複数回の楽曲削除・ID振り直しでも過去コードから正確に復元でき、削除曲は別曲に化けない', () => {
    const r1Records: RecordItem[] = [
      { ...mockItems[0], id: 'rec_1', title: '曲A' },
      { ...mockItems[1], id: 'rec_2', title: '曲B' },
      { ...mockItems[2], id: 'rec_3', title: '曲C' },
    ];
    let snapshots: DataSnapshotsConfig = {
      currentRevision: 1,
      revisions: {
        '1': { label: '2026.11.14-r1', updatedAt: '2026-11-14', recordCount: 3 },
      },
    };

    // r1時点で 曲B(rec_2) と 曲C(rec_3) を所持したコードを発行
    const r1Code = encodeShareData(
      { rec_2: true, rec_3: true },
      { records: r1Records, snapshots }
    );

    // r2: 曲B を削除し、連番を詰め直し（曲C が rec_2 になる）
    const r2Records: RecordItem[] = [
      { ...mockItems[0], id: 'rec_1', title: '曲A' },
      { ...mockItems[2], id: 'rec_2', title: '曲C' },
    ];
    snapshots = buildNextDataSnapshots(snapshots, r1Records, r2Records, {
      jstDateDot: '2026.11.15',
      jstDateDash: '2026-11-15',
    });

    // r2時点で 曲C(rec_2) のみ所持したコードを発行
    const r2Code = encodeShareData({ rec_2: true }, { records: r2Records, snapshots });

    // r3: さらに 曲A を削除し、連番を詰め直し（曲C が rec_1 になる）
    const r3Records: RecordItem[] = [{ ...mockItems[2], id: 'rec_1', title: '曲C' }];
    snapshots = buildNextDataSnapshots(snapshots, r2Records, r3Records, {
      jstDateDot: '2026.11.16',
      jstDateDash: '2026-11-16',
    });

    // r1コード（曲Bと曲C）を r3 で復元 → 削除された曲Bは除外され、曲C(rec_1) だけがONになる
    const parsedFromR1 = parseShareData(r1Code, { records: r3Records, snapshots });
    expect(parsedFromR1.ok).toBe(true);
    expect(parsedFromR1.ownedMap).toEqual({ rec_1: true });
    expect(parsedFromR1.unmappedCount).toBe(1);

    // r2コード（曲C）を r3 で復元 → 曲C(rec_1) がONになる
    const parsedFromR2 = parseShareData(r2Code, { records: r3Records, snapshots });
    expect(parsedFromR2.ok).toBe(true);
    expect(parsedFromR2.ownedMap).toEqual({ rec_1: true });
    expect(parsedFromR2.unmappedCount).toBe(0);
  });

  describe('getJacketIndexForTrack の連動テスト', () => {
    const fragileRecord: RecordItem = {
      id: 'rec_15',
      title: 'フラジール',
      reading: 'ふらじーる',
      unit: 'vivid_bad_squad',
      releaseDate: '2020-10-01',
      defaultOrder: 15,
      jacketUrlVs: 'https://example.com/vs.jpg',
      jacketUrlSekai: 'https://example.com/collab.jpg',
      vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: true },
      characters: ['akito', 'toya'],
      vocalTracks: [
        { id: 't1', name: 'セカイver', type: 'sekai', singers: ['akito', 'toya'] },
        { id: 't2', name: 'バーチャル・シンガーver', type: 'virtual_singer', singers: ['gumi'] },
        { id: 't3', name: 'アナザーボーカルver', type: 'another_vocal', singers: ['akito'] },
        { id: 't4', name: 'あんさんぶるスターズ！！コラボver.', type: 'other', singers: ['akito', 'toya', 'alkaloid'] },
      ],
    };

    const nomadRecord: RecordItem = {
      id: 'rec_173',
      title: 'ノマド',
      reading: 'のまど',
      unit: 'nightcord_at_25',
      releaseDate: '2022-03-28',
      defaultOrder: 173,
      jackets: [
        { url: 'https://example.com/vs.jpg', label: 'バチャシン' },
        { url: 'https://example.com/sekai.jpg', label: 'セカイ' },
        { url: 'https://example.com/miku.jpg', label: 'アナボ(ミク)' },
      ],
      vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: true },
      characters: ['ena', 'miku'],
      vocalTracks: [
        { id: 'n1', name: 'セカイver', type: 'sekai', singers: ['ena', 'rin'] },
        { id: 'n2', name: 'バーチャル・シンガーver', type: 'virtual_singer', singers: ['flower'] },
        { id: 'n3', name: 'アナザーボーカルver', type: 'another_vocal', singers: ['miku'] },
        { id: 'n4', name: 'アナザーボーカルver', type: 'another_vocal', singers: ['ena'] },
      ],
    };

    it('セカイ・バチャシンを持つ楽曲（フラジール）はセカイverもVSverも通常アナボもインデックス0に対応する', () => {
      // セカイver -> 0 (セカイ・バチャシン)
      expect(getJacketIndexForTrack(fragileRecord, 't1')).toBe(0);
      // VSver -> 0 (セカイ・バチャシン)
      expect(getJacketIndexForTrack(fragileRecord, 't2')).toBe(0);
      // 通常アナボ -> 0 (セカイ・バチャシン)
      expect(getJacketIndexForTrack(fragileRecord, 't3')).toBe(0);
      // コラボver -> 1 (コラボ)
      expect(getJacketIndexForTrack(fragileRecord, 't4')).toBe(1);
    });

    it('ノマドの初音ミクアナボはアナボ(ミク)ジャケット（インデックス2）に対応する', () => {
      // セカイver -> 1 (セカイ)
      expect(getJacketIndexForTrack(nomadRecord, 'n1')).toBe(1);
      // VSver -> 0 (バチャシン)
      expect(getJacketIndexForTrack(nomadRecord, 'n2')).toBe(0);
      // 初音ミクアナボ -> 2 (アナボ(ミク))
      expect(getJacketIndexForTrack(nomadRecord, 'n3')).toBe(2);
      // その他アナボ(絵名) -> 1 (セカイ)
      expect(getJacketIndexForTrack(nomadRecord, 'n4')).toBe(1);
    });
  });

  describe('checkRecordMatchesCustomCondition', () => {
    const instSong: RecordItem = {
      id: 'rec_inst',
      title: 'エンドマークに希望と涙を添えて',
      reading: 'えんどまーくにきぼうとなみだをそえて',
      unit: 'other',
      releaseDate: '2022-01-08',
      defaultOrder: 153,
      vocalVersions: { virtualSinger: false, sekai: false, connectLive: false, anotherVocal: false, inst: true },
      vocalTracks: [{ id: 'rec_inst_t1', name: 'Inst. ver.', type: 'inst', singers: [] }],
      characters: [],
      originalType: 'collab',
    };

    it('Inst. ver. のカスタム比較条件で正しくマッチする', () => {
      const cond: SavedCompareCondition = {
        id: 'c1',
        title: 'Inst曲',
        filter: { ...defaultFilter },
        createdAt: 0,
        conditionVocalTypes: ['inst'],
      };
      expect(checkRecordMatchesCustomCondition(instSong, cond)).toBe(true);
      expect(checkRecordMatchesCustomCondition(mockItems[0], cond)).toBe(false);
    });

    it('イベントバナーキャラクターのカスタム比較条件で正しくマッチする', () => {
      const cond: SavedCompareCondition = {
        id: 'c2',
        title: '咲希バナー',
        filter: { ...defaultFilter },
        createdAt: 0,
        conditionBannerCharacters: ['saki'],
      };
      // rec_2 (ステラ / bannerCharacter: saki)
      expect(checkRecordMatchesCustomCondition(mockItems[1], cond)).toBe(true);
      // rec_3 (トンデモワンダーズ / bannerCharacter: tsukasa)
      expect(checkRecordMatchesCustomCondition(mockItems[2], cond)).toBe(false);
    });
  });

  describe('readingGenerator（自動よみがな生成）', () => {
    it('漢字・カタカナ・英語音楽用語を含む曲名からひらがなよみがなを自動生成する', async () => {
      expect(await generateReadingFromTitle('再会')).toBe('さいかい');
      expect(await generateReadingFromTitle('夜に駆ける')).toBe('よるにかける');
      expect(await generateReadingFromTitle('星を探して♭♭')).toBe('ほしをさがして');
      expect(await generateReadingFromTitle('レグルス（REMIX）')).toBe('れぐるすりみっくす');
      expect(await generateReadingFromTitle('ヒバナ -Reloaded-')).toBe('ひばなりろーでっど');
      expect(await generateReadingFromTitle('ジグソーパズル')).toBe('じぐそーぱずる');
      expect(await generateReadingFromTitle('クローバー♧クラブ')).toBe('くろーばーくらぶ');
    });

    it('未変換の漢字や英字が残っているかを正しく判定する', () => {
      expect(hasUnresolvedReadingChars('さいかい')).toBe(false);
      expect(hasUnresolvedReadingChars('じぐそーぱずる')).toBe(false);
      expect(hasUnresolvedReadingChars('再会')).toBe(true);
      expect(hasUnresolvedReadingChars('Tell Your World')).toBe(true);
    });
  });

  describe('notificationFormatter（自動更新Discord/Issue通知）', () => {
    it('新規追加楽曲の全情報をDiscord EmbedとMarkdownサマリーに含める', () => {
      const charNameMap = new Map<string, string>([
        ['miku', '初音ミク'],
        ['ichika', '星乃一歌'],
        ['saki', '天馬咲希'],
      ]);
      const formatSingers = (singers: string[] = []) =>
        singers.map((id) => charNameMap.get(id) || id).join('・');

      const newSong = {
        id: 'rec_738',
        title: 'テスト新曲',
        reading: 'てすとしんきょく',
        unit: 'leo_need',
        releaseDate: '2026-12-02',
        defaultOrder: 738,
        defaultSort: 11051,
        jacketUrl: '/assets/jackets/test.jpg',
        jacketUrlVs: '/assets/jackets/test.jpg',
        jacketUrlSekai: '/assets/jackets/test_sekai.jpg',
        vocalVersions: {
          sekai: true,
          virtualSinger: true,
          connectLive: false,
          anotherVocal: false,
          movie: false,
          inst: false,
        },
        characters: ['ichika', 'saki', 'miku'],
        vocalTracks: [
          { id: 'rec_738_t1', name: 'セカイver.', type: 'sekai', singers: ['ichika', 'saki'] },
          { id: 'rec_738_t2', name: 'バーチャル・シンガーver.', type: 'virtual_singer', singers: ['miku'] },
        ],
        originalType: 'event',
        bannerCharacter: 'ichika',
      };

      const { summaryMd, discordPayload } = buildUpdateNotifications({
        jstDateDash: '2026-12-02',
        totalCount: 738,
        addedSongs: [newSong],
        addedVocals: [],
        removedSongs: [],
        otherUpdates: [],
        charNameMap,
        formatSingers,
      });

      // Markdownサマリーに全情報が含まれること
      expect(summaryMd).toContain('テスト新曲');
      expect(summaryMd).toContain('rec_738');
      expect(summaryMd).toContain('てすとしんきょく');
      expect(summaryMd).toContain('Leo/need');
      expect(summaryMd).toContain('イベント書き下ろし');
      expect(summaryMd).toContain('星乃一歌・天馬咲希');
      expect(summaryMd).toContain('/assets/jackets/test_sekai.jpg');

      // Discord Webhook ペイロードにEmbedカードが含まれ、全フィールドが揃っていること
      expect(discordPayload.embeds).toHaveLength(1);
      const embed = discordPayload.embeds![0];
      expect(embed.title).toContain('テスト新曲');
      expect(embed.color).toBe(0x10b981);
      const fieldText = JSON.stringify(embed.fields);
      expect(fieldText).toContain('rec_738');
      expect(fieldText).toContain('2026-12-02');
      expect(fieldText).toContain('てすとしんきょく');
      expect(fieldText).toContain('Leo/need');
      expect(fieldText).toContain('セカイver.');
      expect(fieldText).toContain('星乃一歌・天馬咲希');
      expect(fieldText).toContain('/assets/jackets/test.jpg');
    });

    it('よみがなに未変換文字が残っている場合は警告色と要確認マークを付与する', () => {
      const { discordPayload } = buildUpdateNotifications({
        jstDateDash: '2026-12-02',
        totalCount: 738,
        addedSongs: [
          {
            id: 'rec_739',
            title: 'Unknown Song',
            reading: 'Unknown Song',
            unit: 'other',
            releaseDate: '2026-12-02',
            defaultOrder: 739,
            defaultSort: 99999,
            jacketUrl: '',
            vocalVersions: {},
            characters: [],
            vocalTracks: [],
            originalType: 'cover',
          },
        ],
        addedVocals: [],
        removedSongs: [],
        otherUpdates: [],
        charNameMap: new Map(),
        formatSingers: () => '',
      });

      expect(discordPayload.content).toContain('⚠️よみがな要確認');
      expect(discordPayload.embeds![0].color).toBe(0xf59e0b);
      expect(JSON.stringify(discordPayload.embeds![0].fields)).toContain('⚠️ 要確認');
    });
  });
});
