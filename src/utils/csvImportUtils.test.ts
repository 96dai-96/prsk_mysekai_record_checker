import { describe, it, expect } from 'vitest';
import {
  detectDelimiter,
  parseDelimitedText,
  parseDelimitedTextWithRowNumbers,
  normalizeTitleForMatch,
  parseOwnedFlag,
  detectImportColumns,
  evaluateCsvImport,
  buildAppliedOwnedMap,
  buildImportDiffItems,
  hasExtractableSongs,
  findCandidateRecordsForUnmatched,
  searchRecordsByQuery,
  validateImportFileName,
  isBinaryBuffer,
  isValidGoogleSheetUrlInput,
  isXlsxFileName,
  serializeRowsToCsv,
} from './csvImportUtils';
import {
  parseGoogleSheetsUrl,
  extractSheetTabsFromHtml,
} from '../../api/fetch-sheet.js';
import type { RecordItem } from '../types/record';

const sampleRecords: RecordItem[] = [
  {
    id: 'rec_1',
    title: 'Tell Your World',
    reading: 'てるゆあわーるど',
    unit: 'virtual_singer',
    releaseDate: '2020-09-30',
    defaultOrder: 1,
    vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
    characters: ['miku'],
  },
  {
    id: 'rec_2',
    title: 'ヒバナ -Reloaded-',
    reading: 'ひばなりろーでっど',
    unit: 'leo_need',
    releaseDate: '2020-09-30',
    defaultOrder: 2,
    vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: true },
    characters: ['ichika', 'miku'],
  },
  {
    id: 'rec_3',
    title: 'メルト',
    reading: 'めると',
    unit: 'virtual_singer',
    releaseDate: '2020-09-30',
    defaultOrder: 3,
    vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
    characters: ['miku'],
  },
  {
    id: 'rec_4',
    title: '初音ミクの消失',
    reading: 'はつねみくのしょうしつ',
    unit: 'virtual_singer',
    releaseDate: '2020-09-30',
    defaultOrder: 4,
    vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
    characters: ['miku'],
  },
];

describe('csvImportUtils', () => {
  it('CSVとTSVの区切り文字を自動判別する', () => {
    expect(detectDelimiter('曲名,所持\nメルト,TRUE')).toBe(',');
    expect(detectDelimiter('曲名\t所持\nメルト\tTRUE')).toBe('\t');
  });

  it('BOM付き・クォート内カンマ・エスケープ引用符を含むCSVを正しくパースする', () => {
    const csv = '\uFEFF"楽曲名","メモ","所持"\r\n"Tell, ""Your"" World","備考,あり","TRUE"\r\n"メルト","","FALSE"\r\n\r\n';
    const rows = parseDelimitedText(csv);
    expect(rows).toEqual([
      ['楽曲名', 'メモ', '所持'],
      ['Tell, "Your" World', '備考,あり', 'TRUE'],
      ['メルト', '', 'FALSE'],
    ]);
  });

  it('全角半角・空白・ハイフン等の曲名表記ゆれを正規化できる', () => {
    expect(normalizeTitleForMatch('ヒバナ　―Ｒｅｌｏａｄｅｄ―')).toBe(
      normalizeTitleForMatch('ヒバナ -Reloaded-')
    );
    expect(normalizeTitleForMatch('Ｔｅｌｌ  Ｙｏｕｒ  Ｗｏｒｌｄ')).toBe(
      normalizeTitleForMatch('Tell Your World')
    );
  });

  it('各種の所持／未所持フラグ表記（絵文字・異体字セレクタ・所持枚数2以上含む）を正しく判定する', () => {
    expect(parseOwnedFlag('TRUE')).toBe('owned');
    expect(parseOwnedFlag('○')).toBe('owned');
    expect(parseOwnedFlag('⭕')).toBe('owned');
    expect(parseOwnedFlag('✅')).toBe('owned');
    expect(parseOwnedFlag('✔️')).toBe('owned');
    expect(parseOwnedFlag('1')).toBe('owned');
    expect(parseOwnedFlag('2')).toBe('owned');
    expect(parseOwnedFlag('12')).toBe('owned');
    expect(parseOwnedFlag('済')).toBe('owned');
    expect(parseOwnedFlag('FALSE')).toBe('unowned');
    expect(parseOwnedFlag('×')).toBe('unowned');
    expect(parseOwnedFlag('❌')).toBe('unowned');
    expect(parseOwnedFlag('0')).toBe('unowned');
    expect(parseOwnedFlag('')).toBe('unowned');
    expect(parseOwnedFlag('不明なテキスト')).toBe('unknown');
  });

  it('スプレッドシート形式からヘッダー・曲名列・所持列を自動推定する', () => {
    const tsv = [
      'No.\tチェック\t楽曲名\tユニット',
      '1\tTRUE\tTell Your World\tVS',
      '2\tFALSE\tメルト\tVS',
      '3\tTRUE\tヒバナ -Reloaded-\tL/n',
    ].join('\n');
    const rows = parseDelimitedText(tsv);
    const suggestion = detectImportColumns(rows, sampleRecords);
    expect(suggestion.hasHeader).toBe(true);
    expect(suggestion.titleColIndex).toBe(2);
    expect(suggestion.ownedColIndex).toBe(1);
  });

  it('曲名のみの1列リストはヘッダーなし・所持列なし（全曲所持扱い）と自動推定する', () => {
    const text = 'Tell Your World\nメルト\n初音ミクの消失';
    const rows = parseDelimitedText(text);
    const suggestion = detectImportColumns(rows, sampleRecords);
    expect(suggestion.hasHeader).toBe(false);
    expect(suggestion.titleColIndex).toBe(0);
    expect(suggestion.ownedColIndex).toBe(-1);

    const preview = evaluateCsvImport(rows, suggestion, sampleRecords);
    expect(preview.matchedOwned.map((r) => r.id)).toEqual(['rec_1', 'rec_3', 'rec_4']);
    expect(preview.matchedUnowned).toHaveLength(0);
    expect(preview.unmatchedRows).toHaveLength(0);
  });

  it('表記ゆれ一致・未一致行・重複行（所持優先）を正しく集計する', () => {
    const rows = [
      ['曲名', '所持'],
      ['ヒバナ　―Ｒｅｌｏａｄｅｄ―', '○'],
      ['メルト', '×'],
      ['メルト', '○'], // 重複行：所持優先
      ['存在しない架空曲', '○'],
    ];
    const preview = evaluateCsvImport(
      rows,
      { hasHeader: true, titleColIndex: 0, ownedColIndex: 1 },
      sampleRecords
    );

    expect(preview.matchedOwned.map((r) => r.id).sort()).toEqual(['rec_2', 'rec_3']);
    expect(preview.matchedUnowned).toHaveLength(0);
    expect(preview.duplicateCount).toBe(1);
    expect(preview.unmatchedRows).toHaveLength(1);
    expect(preview.unmatchedRows[0].rawTitle).toBe('存在しない架空曲');
  });

  it('マージ・一致曲のみ上書き・完全置換の3モードが正しく動作する', () => {
    const current = { rec_1: true, rec_4: true };
    const matched = { rec_1: false, rec_2: true, rec_3: false };

    // マージ：既存維持 + 所持のみ追加
    const merged = buildAppliedOwnedMap(current, matched, 'merge');
    expect(merged).toEqual({ rec_1: true, rec_2: true, rec_4: true });

    // 一致曲のみ上書き：rec_1は未所持へ更新、シート未掲載のrec_4は維持
    const overwriteMatched = buildAppliedOwnedMap(current, matched, 'overwrite_matched');
    expect(overwriteMatched).toEqual({ rec_2: true, rec_4: true });

    // 完全置換：シート未掲載のrec_4も含めリセット
    const overwriteAll = buildAppliedOwnedMap(current, matched, 'overwrite_all');
    expect(overwriteAll).toEqual({ rec_2: true });
  });

  it('適用前後の各楽曲チェック状況（追加・解除・維持・未所持）を正しく算出する', () => {
    const before = { rec_1: true, rec_2: true };
    const after = { rec_1: true, rec_3: true };
    const diffs = buildImportDiffItems(sampleRecords, before, after);

    expect(diffs.map((d) => [d.record.id, d.status])).toEqual([
      ['rec_1', 'kept_owned'],
      ['rec_2', 'removed'],
      ['rec_3', 'added'],
      ['rec_4', 'kept_unowned'],
    ]);
  });

  it('GoogleスプレッドシートURLを安全に解析し不正URLを拒否する', () => {
    expect(
      parseGoogleSheetsUrl(
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/edit#gid=987654'
      )
    ).toEqual({
      sheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456',
      gid: '987654',
      exportUrl:
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/export?format=csv&gid=987654',
      isPublished: false,
    });

    // 複数アカウント(/u/0/)および共有テキスト混在にも対応
    expect(
      parseGoogleSheetsUrl(
        'マイセカイ管理シート https://docs.google.com/spreadsheets/u/1/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/edit?usp=sharing'
      )
    ).toEqual({
      sheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456',
      gid: null,
      exportUrl:
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/export?format=csv',
      isPublished: false,
    });

    // ウェブに公開URLにも対応
    expect(
      parseGoogleSheetsUrl(
        'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbCdEfGhIjKlMnOpQrSt/pubhtml?gid=123&single=true'
      )
    ).toEqual({
      sheetId: '2PACX-1vAbCdEfGhIjKlMnOpQrSt',
      gid: '123',
      exportUrl:
        'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbCdEfGhIjKlMnOpQrSt/pub?output=csv&single=true&gid=123',
      isPublished: true,
    });

    // SSRF対策：別ドメイン・HTTP・不正パスは拒否
    expect(parseGoogleSheetsUrl('https://example.com/spreadsheets/d/1234567890')).toBeNull();
    expect(parseGoogleSheetsUrl('http://docs.google.com/spreadsheets/d/1234567890')).toBeNull();
    expect(parseGoogleSheetsUrl('https://docs.google.com/document/d/1234567890')).toBeNull();
  });

  it('htmlview HTMLから複数シートタブ一覧を順番通りに抽出できる', () => {
    const html = `
      items.push({name: "使い方", pageUrl: "...", gid: "49308843", initialSheet: true});
      items.push({name: "レコードチェッカー", pageUrl: "...", gid: "0", initialSheet: false});
    `;
    const tabs = extractSheetTabsFromHtml(html);
    expect(tabs).toEqual([
      { name: '使い方', gid: '49308843' },
      { name: 'レコードチェッカー', gid: '0' },
    ]);
  });

  it('hasExtractableSongsで案内シート(0曲)と本体シート(抽出可能)を正しく判別する', () => {
    const guideCsv = ',\n,使い方\n,左上のファイルからコピーを作成してください';
    const dataCsv = [
      ',,,,',
      ',レコードチェッカー,1　or　空白,ユニット,合計',
      ',Tell Your World,,0,615',
      ',メルト,1,0,242',
    ].join('\n');

    expect(hasExtractableSongs(guideCsv, sampleRecords)).toBe(false);
    expect(hasExtractableSongs(dataCsv, sampleRecords)).toBe(true);
  });

  it('「1 or 空白」所持列と数値ユニット列が隣接するスプレッドシートでも正しく列推定する', () => {
    const csv = [
      ',,,,',
      ',レコードチェッカー,1　or　空白,ユニット,合計',
      ',Tell Your World,,0,615',
      ',メルト,1,0,242',
      ',ヒバナ -Reloaded-,1,1,70',
      ',初音ミクの消失,,2,71',
    ].join('\n');
    const rows = parseDelimitedText(csv);
    const suggestion = detectImportColumns(rows, sampleRecords);
    expect(suggestion.hasHeader).toBe(true);
    expect(suggestion.titleColIndex).toBe(1);
    expect(suggestion.ownedColIndex).toBe(2);

    const preview = evaluateCsvImport(rows, suggestion, sampleRecords);
    expect(preview.matchedOwned.map((r) => r.id).sort()).toEqual(['rec_2', 'rec_3']);
    expect(preview.matchedUnowned.map((r) => r.id).sort()).toEqual(['rec_1', 'rec_4']);
  });

  it('未一致曲に対して部分一致候補を抽出し、手動置き換えでインポート対象へ組み込める', () => {
    const candidates = findCandidateRecordsForUnmatched('ヒバナ', sampleRecords);
    expect(candidates[0]?.id).toBe('rec_2');

    const searched = searchRecordsByQuery('しょうしつ', sampleRecords);
    expect(searched.map((r) => r.id)).toEqual(['rec_4']);

    const rows = [
      ['楽曲名', '所持'],
      ['ヒバナ（表記違い）', 'TRUE'],
      ['メルト', 'FALSE'],
    ];
    const preview = evaluateCsvImport(
      rows,
      {
        hasHeader: true,
        titleColIndex: 0,
        ownedColIndex: 1,
        manualTitleOverrides: { 'ヒバナ（表記違い）': 'rec_2' },
      },
      sampleRecords
    );
    expect(preview.unmatchedRows).toHaveLength(0);
    expect(preview.matchedOwned.map((r) => r.id)).toEqual(['rec_2']);
    expect(preview.matchedUnowned.map((r) => r.id)).toEqual(['rec_3']);
  });

  it('先頭空行があるシートでも元のシート行番号を保持し、判定不能行をskippedRowsに記録する', () => {
    const csv = [
      ',',
      ',',
      '楽曲名,所持',
      'メルト,不明値',
      '未登録曲A,TRUE',
      'Tell Your World,3',
    ].join('\n');
    const parsed = parseDelimitedTextWithRowNumbers(csv, undefined, sampleRecords);
    const rows = parsed.map((r) => r.cells);
    const rowNumbers = parsed.map((r) => r.rowNumber);
    const preview = evaluateCsvImport(
      rows,
      { hasHeader: true, titleColIndex: 0, ownedColIndex: 1, rowNumbers },
      sampleRecords
    );

    expect(preview.skippedRows).toHaveLength(1);
    expect(preview.skippedRows[0]).toMatchObject({
      rowNumber: 4,
      matchedTitle: 'メルト',
      rawOwned: '不明値',
    });
    expect(preview.unmatchedRows[0]).toMatchObject({
      rowNumber: 5,
      rawTitle: '未登録曲A',
    });
    expect(preview.matchedOwned.map((r) => r.id)).toEqual(['rec_1']);
  });

  it('案内シート内の1語偶然一致では抽出可能と誤認せず、2曲以上一致で抽出可能と判定する', () => {
    const accidentalGuideCsv = [
      '使い方',
      '例：メルト に1を入力してください',
      'メルト',
      '他の説明文',
    ].join('\n');
    expect(hasExtractableSongs(accidentalGuideCsv, sampleRecords)).toBe(false);

    // 1行だけのデータなら1曲一致でも抽出可能
    expect(hasExtractableSongs('メルト', sampleRecords)).toBe(true);
  });

  it('単一列貼り付けで曲名に半角カンマが含まれても誤分割しない', () => {
    const recordsWithComma: RecordItem[] = [
      ...sampleRecords,
      {
        id: 'rec_comma',
        title: 'Hello, Worker',
        reading: 'はろーわーかー',
        unit: 'virtual_singer',
        releaseDate: '2021-01-01',
        defaultOrder: 5,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
        characters: ['luka'],
      },
    ];
    const text = ['Tell Your World', 'メルト', 'Hello, Worker', '初音ミクの消失'].join('\n');
    const parsed = parseDelimitedTextWithRowNumbers(text, undefined, recordsWithComma);
    expect(parsed.map((r) => r.cells)).toEqual([
      ['Tell Your World'],
      ['メルト'],
      ['Hello, Worker'],
      ['初音ミクの消失'],
    ]);
  });

  it('短い曲名が長い未一致入力に偶然含まれても候補上位を占有しない', () => {
    const recordsWithShort: RecordItem[] = [
      ...sampleRecords,
      {
        id: 'rec_short',
        title: 'アイ',
        reading: 'あい',
        unit: 'virtual_singer',
        releaseDate: '2021-01-01',
        defaultOrder: 5,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
        characters: ['miku'],
      },
    ];
    const candidates = findCandidateRecordsForUnmatched(
      'ヒバナReloaded（アイのメモ付き）',
      recordsWithShort
    );
    expect(candidates[0]?.id).toBe('rec_2');
  });

  it('BUG-1: 単一列貼り付けで半角カンマ入り曲が50%以上（100%含む）でも誤分割せず、2列CSVは正しく分割する', () => {
    const recordsWithComma: RecordItem[] = [
      ...sampleRecords,
      {
        id: 'rec_comma_1',
        title: 'Hello, Worker',
        reading: 'はろーわーかー',
        unit: 'virtual_singer',
        releaseDate: '2021-01-01',
        defaultOrder: 5,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
        characters: ['luka'],
      },
      {
        id: 'rec_comma_2',
        title: 'Hello,world!',
        reading: 'はろーわーるど',
        unit: 'leo_need',
        releaseDate: '2021-02-01',
        defaultOrder: 6,
        vocalVersions: { virtualSinger: true, sekai: true, connectLive: false, anotherVocal: false },
        characters: ['ichika'],
      },
      {
        id: 'rec_comma_3',
        title: 'Help me, ERINNNNNN!!',
        reading: 'へるぷみーえーりん',
        unit: 'virtual_singer',
        releaseDate: '2024-05-01',
        defaultOrder: 7,
        vocalVersions: { virtualSinger: true, sekai: false, connectLive: false, anotherVocal: false },
        characters: ['miku'],
      },
    ];

    // ちょうど50%（6行中3行がカンマ入り）
    const fiftyPercentText = [
      'Tell Your World',
      'メルト',
      'Hello, Worker',
      'Hello,world!',
      'Help me, ERINNNNNN!!',
      '初音ミクの消失',
    ].join('\n');
    const parsed50 = parseDelimitedTextWithRowNumbers(fiftyPercentText, undefined, recordsWithComma);
    expect(parsed50.map((r) => r.cells)).toEqual([
      ['Tell Your World'],
      ['メルト'],
      ['Hello, Worker'],
      ['Hello,world!'],
      ['Help me, ERINNNNNN!!'],
      ['初音ミクの消失'],
    ]);

    // 100%カンマ入り曲名
    const hundredPercentText = ['Hello, Worker', 'Hello,world!'].join('\n');
    const parsed100 = parseDelimitedTextWithRowNumbers(hundredPercentText, undefined, recordsWithComma);
    expect(parsed100.map((r) => r.cells)).toEqual([['Hello, Worker'], ['Hello,world!']]);

    // 通常の2列CSVは保護されず2列分割される
    const normalCsv = ['楽曲名,所持', 'Tell Your World,TRUE', 'メルト,FALSE'].join('\n');
    const parsedCsv = parseDelimitedTextWithRowNumbers(normalCsv, undefined, recordsWithComma);
    expect(parsedCsv[1]?.cells).toEqual(['Tell Your World', 'TRUE']);
  });

  it('BUG-2: カッコ書き補足が付いた短い曲名（ヒバナ（表記違いテスト））でも部分一致候補に挙がる', () => {
    const candidates = findCandidateRecordsForUnmatched('ヒバナ（表記違いテスト）', sampleRecords);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]?.id).toBe('rec_2');
  });

  it('BUG-3: 大量データに判定不能値（保留中）が数十行混在しても所持列を正しく自動検出する', () => {
    const rows: string[][] = [['No.', '楽曲名', '所持']];
    for (let i = 0; i < 120; i++) {
      rows.push([String(i + 1), 'Tell Your World', 'TRUE']);
    }
    for (let i = 0; i < 35; i++) {
      rows.push([String(121 + i), 'メルト', '保留中']);
    }
    for (let i = 0; i < 55; i++) {
      rows.push([String(156 + i), `未登録曲_${i}`, 'FALSE']);
    }
    const detected = detectImportColumns(rows, sampleRecords);
    expect(detected.titleColIndex).toBe(1);
    expect(detected.ownedColIndex).toBe(2);
    expect(detected.ownedColumnNotFound).toBe(false);
  });

  it('BUG-4: 対応・非対応拡張子（.xlsx許可 / .xls・.pdf拒否）、バイナリデータ、不正URLを事前検証する', () => {
    expect(validateImportFileName('data.csv')).toBeNull();
    expect(validateImportFileName('data.TSV')).toBeNull();
    expect(validateImportFileName('list.txt')).toBeNull();
    expect(validateImportFileName('records.xlsx')).toBeNull();
    expect(isXlsxFileName('records.XLSX')).toBe(true);
    expect(isXlsxFileName('records.csv')).toBe(false);
    expect(validateImportFileName('old_excel.xls')).toContain('旧形式のExcelファイル');
    expect(validateImportFileName('sheet.pdf')).toContain('対応していないファイル形式');

    // serializeRowsToCsv（真偽値・カンマ・改行・null の安全なCSV変換）
    const serialized = serializeRowsToCsv([
      ['楽曲名', '所持', 'メモ'],
      ['Hello, Worker', true, '1行目\n2行目'],
      ['メルト', false, null],
    ]);
    expect(serialized).toBe('楽曲名,所持,メモ\n"Hello, Worker",TRUE,"1行目\n2行目"\nメルト,FALSE,');

    // ZIP (xlsx) マジックバイト検出
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]).buffer;
    expect(isBinaryBuffer(zipBytes)).toBe(true);
    // 通常のUTF-8テキスト
    const csvBytes = new TextEncoder().encode('楽曲名,所持\nメルト,TRUE').buffer;
    expect(isBinaryBuffer(csvBytes)).toBe(false);

    // URL事前検証
    expect(
      isValidGoogleSheetUrlInput('https://docs.google.com/spreadsheets/d/1R4X-fkr3v5hBaPFVxHsOkZe8Z2PDpMRsrFE8KnRNLUU/edit')
    ).toBe(true);
    expect(
      isValidGoogleSheetUrlInput('メモ https://docs.google.com/spreadsheets/u/0/d/1R4X-fkr3v5hBaPFVxHsOkZe8Z2PDpMRsrFE8KnRNLUU/edit')
    ).toBe(true);
    expect(isValidGoogleSheetUrlInput('https://example.com/spreadsheets/d/12345')).toBe(false);
    expect(isValidGoogleSheetUrlInput('http://docs.google.com/spreadsheets/d/12345/edit')).toBe(false);
  });

  it('所持列が判定不能だった行を手動設定（manualOwnedOverrides）で所持・未所持に反映できる', () => {
    const rows = [
      ['楽曲名', '所持'],
      ['Tell Your World', '保留中'],
      ['メルト', '確認待ち'],
      ['初音ミクの消失', '???'],
    ];
    const preview = evaluateCsvImport(
      rows,
      {
        hasHeader: true,
        titleColIndex: 0,
        ownedColIndex: 1,
        manualOwnedOverrides: {
          2: true,  // Tell Your World -> 所持
          3: false, // メルト -> 未所持
        },
      },
      sampleRecords
    );
    expect(preview.matchedOwned.map((r) => r.id)).toEqual(['rec_1']);
    expect(preview.matchedUnowned.map((r) => r.id)).toEqual(['rec_3']);
    expect(preview.skippedRows).toHaveLength(1);
    expect(preview.skippedRows[0]).toMatchObject({
      rowNumber: 4,
      matchedTitle: '初音ミクの消失',
      rawOwned: '???',
    });
  });
});
