import type { RecordItem } from '../types/record';

/**
 * インポート適用モード
 * - merge: 現在の所持状態を維持し、取り込みで所持の曲のみ追加チェック（安全・初期値）
 * - overwrite_matched: シートに一致した曲のみ所持／未所持を反映し、シート未掲載の新曲等は現在の状態を維持
 * - overwrite_all: シート未掲載の曲も含め全曲をリセットして取り込み結果で完全置換
 */
export type CsvImportApplyMode = 'merge' | 'overwrite_matched' | 'overwrite_all';

export interface ParsedCsvRow {
  /** 元のシート・ファイル上の 1 始まり行番号（空行除外前） */
  rowNumber: number;
  cells: string[];
}

export interface DetectedColumnSuggestion {
  hasHeader: boolean;
  titleColIndex: number;
  /** -1 は「所持列なし（記載されている全曲を所持扱い）」を表す */
  ownedColIndex: number;
  columnCount: number;
  headers: string[];
  /** 2列以上あるにもかかわらず所持チェック列を自動検出できなかったか */
  ownedColumnNotFound: boolean;
}

export interface CsvImportOptions {
  hasHeader: boolean;
  titleColIndex: number;
  /** -1 の場合は、曲名が一致したすべての行を「所持」として扱う */
  ownedColIndex: number;
  /** 未一致の元曲名（trim済み） -> 割り当て先 record.id の手動置き換えマップ */
  manualTitleOverrides?: Record<string, string>;
  /** 各行に対応する元シートの 1 始まり行番号配列（省略時は index + 1） */
  rowNumbers?: number[];
}

export interface UnmatchedCsvRow {
  rowNumber: number;
  rawTitle: string;
  rawOwned: string;
}

export interface SkippedCsvRow {
  rowNumber: number;
  rawTitle: string;
  rawOwned: string;
  matchedTitle: string;
}

export interface CsvImportPreview {
  matchedOwned: RecordItem[];
  matchedUnowned: RecordItem[];
  unmatchedRows: UnmatchedCsvRow[];
  /** 曲名は一致したが、所持列の値が判定不能のためスキップされた行 */
  skippedRows: SkippedCsvRow[];
  duplicateCount: number;
  /** 一致した楽曲ごとの所持判定（recordId -> boolean） */
  matchedMap: Record<string, boolean>;
}

export type RecordDiffStatus = 'added' | 'removed' | 'kept_owned' | 'kept_unowned';

export interface CsvImportDiffItem {
  record: RecordItem;
  beforeOwned: boolean;
  afterOwned: boolean;
  status: RecordDiffStatus;
}

const OWNED_TRUE_VALUES = new Set([
  'true',
  '1',
  '○',
  '〇',
  '◯',
  '◎',
  '●',
  '⭕',
  '✅',
  '済',
  '所持',
  '所持済',
  '所持済み',
  'あり',
  '有',
  'yes',
  'y',
  'ok',
  '✓',
  '✔',
  '☑',
  'o',
  'v',
]);

const OWNED_FALSE_VALUES = new Set([
  'false',
  '0',
  '×',
  '✕',
  '✖',
  '❌',
  '未',
  '未所持',
  'なし',
  '無',
  'no',
  'n',
  '',
  '-',
  '―',
  'ー',
  '☐',
]);

const TITLE_HEADER_KEYWORDS = [
  '楽曲名',
  '曲名',
  'タイトル',
  'title',
  'song',
  'name',
  '楽曲',
  'レコードチェッカー',
];

const OWNED_HEADER_KEYWORDS = [
  'チェック',
  '所持',
  'check',
  'owned',
  'status',
  '獲得',
  '入手',
  '空白',
  'フラグ',
  'flag',
  '有無',
  '1 or',
  '枚数',
];

const NON_OWNED_HEADER_KEYWORDS = [
  'ver',
  'セカイ',
  'シンガー',
  'アナザー',
  'アナボ',
  'ユニット',
  'unit',
  'no.',
  'デフォ',
  '配信日',
  '実装',
  '合計',
  '所持数',
  '未所持数',
  'コメント',
  '備考',
  'メモ',
];

/**
 * テキスト先頭行から区切り文字（タブ or カンマ）を自動判別する
 */
export function detectDelimiter(text: string): '\t' | ',' {
  const sampleLines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .filter((line) => line.trim().length > 0)
    .slice(0, 10);

  let tabCount = 0;
  let commaCount = 0;
  for (const line of sampleLines) {
    tabCount += (line.match(/\t/g) || []).length;
    commaCount += (line.match(/,/g) || []).length;
  }

  return tabCount > 0 && tabCount >= commaCount ? '\t' : ',';
}

/**
 * RFC4180 準拠で CSV / TSV テキストをパースし、元のシート行番号（1始まり）付きで返す
 */
export function parseDelimitedTextWithRowNumbers(
  text: string,
  delimiter?: '\t' | ',',
  records?: RecordItem[]
): ParsedCsvRow[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  if (!cleaned.trim()) return [];

  // 単一列の曲名リスト貼り付け時に、曲名内の半角カンマ（例: "Hello, Worker"）が誤分割されないよう保護
  if (!delimiter && records && records.length > 0 && !cleaned.includes('\t') && !cleaned.includes('"')) {
    const rawLines = cleaned.split(/\r\n|\n|\r/);
    const nonEmptyLines = rawLines
      .map((line, idx) => ({ rowNumber: idx + 1, text: line }))
      .filter((item) => item.text.trim().length > 0);

    const commaLines = nonEmptyLines.filter((item) => item.text.includes(',')).length;
    const isMixedCommaSingleColumn =
      nonEmptyLines.length > 0 && commaLines > 0 && commaLines < nonEmptyLines.length * 0.5;

    if (isMixedCommaSingleColumn) {
      const lookup = buildRecordLookup(records);
      let wholeLineMatches = 0;
      let splitFirstColMatches = 0;
      for (const item of nonEmptyLines.slice(0, 100)) {
        if (findMatchingRecord(item.text, lookup)) wholeLineMatches++;
        const firstPart = item.text.split(',')[0] || '';
        if (findMatchingRecord(firstPart, lookup)) splitFirstColMatches++;
      }
      if (wholeLineMatches > 0 && wholeLineMatches >= splitFirstColMatches) {
        return nonEmptyLines.map((item) => ({
          rowNumber: item.rowNumber,
          cells: [item.text],
        }));
      }
    }
  }

  const sep = delimiter ?? detectDelimiter(cleaned);
  const rows: ParsedCsvRow[] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let currentRowStartLine = 1;
  let currentLine = 1;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        if (ch === '\r' && next === '\n') {
          currentField += '\r\n';
          currentLine++;
          i++;
        } else if (ch === '\n' || ch === '\r') {
          currentField += ch;
          currentLine++;
        } else {
          currentField += ch;
        }
      }
      continue;
    }

    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
    } else if (ch === sep) {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField);
      rows.push({ rowNumber: currentRowStartLine, cells: currentRow });
      currentRow = [];
      currentField = '';
      currentLine++;
      currentRowStartLine = currentLine;
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      rows.push({ rowNumber: currentRowStartLine, cells: currentRow });
      currentRow = [];
      currentField = '';
      currentLine++;
      currentRowStartLine = currentLine;
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField);
  rows.push({ rowNumber: currentRowStartLine, cells: currentRow });

  // 全セルが空の行を除外（行番号は元のシート行番号を維持）
  return rows.filter((row) => row.cells.some((cell) => cell.trim().length > 0));
}

/**
 * RFC4180 準拠で CSV / TSV テキストを 2 次元配列へパースする
 */
export function parseDelimitedText(text: string, delimiter?: '\t' | ','): string[][] {
  return parseDelimitedTextWithRowNumbers(text, delimiter).map((r) => r.cells);
}

/**
 * 表記ゆれを吸収して曲名マッチング用の正規化キーを生成する
 */
export function normalizeTitleForMatch(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[〜～~]/g, '~')
    .replace(/[‐‑–—―ー−]/g, '-')
    .replace(/[’‘'´`]/g, "'")
    .replace(/[”“"]/g, '"')
    .replace(/[・･]/g, '')
    .trim();
}

/**
 * セル値から所持／未所持フラグを判定する
 * - Unicode 異体字セレクタ（\uFE0E / \uFE0F）を除去して絵文字（⭕ / ✅ / ✔️ 等）に対応
 * - 1以上の正の整数（所持枚数管理シートの 2, 3 等）も所持扱いとする
 */
export function parseOwnedFlag(value: string): 'owned' | 'unowned' | 'unknown' {
  const normalized = value
    .replace(/[\uFE0E\uFE0F]/g, '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();

  if (OWNED_TRUE_VALUES.has(normalized)) return 'owned';
  if (OWNED_FALSE_VALUES.has(normalized)) return 'unowned';

  // 所持枚数管理シート（2, 3, 10 などの正の整数）も所持とみなす
  if (/^[1-9]\d*$/.test(normalized)) {
    return 'owned';
  }

  return 'unknown';
}

/**
 * 楽曲マスターから高速検索用インデックス（完全一致 + 正規化一致）を構築する
 */
function buildRecordLookup(records: RecordItem[]): {
  exactMap: Map<string, RecordItem>;
  normalizedMap: Map<string, RecordItem>;
} {
  const exactMap = new Map<string, RecordItem>();
  const normalizedMap = new Map<string, RecordItem>();

  for (const rec of records) {
    const exactKey = rec.title.trim().toLowerCase();
    if (!exactMap.has(exactKey)) {
      exactMap.set(exactKey, rec);
    }
    const normKey = normalizeTitleForMatch(rec.title);
    if (normKey && !normalizedMap.has(normKey)) {
      normalizedMap.set(normKey, rec);
    }
  }

  return { exactMap, normalizedMap };
}

/**
 * 単一の曲名文字列を楽曲マスターと照合する
 */
function findMatchingRecord(
  rawTitle: string,
  lookup: { exactMap: Map<string, RecordItem>; normalizedMap: Map<string, RecordItem> }
): RecordItem | undefined {
  const trimmed = rawTitle.trim();
  if (!trimmed) return undefined;

  const exact = lookup.exactMap.get(trimmed.toLowerCase());
  if (exact) return exact;

  const normalized = normalizeTitleForMatch(trimmed);
  if (!normalized) return undefined;
  return lookup.normalizedMap.get(normalized);
}

/**
 * パース済み行データから「ヘッダー有無」「曲名列」「所持フラグ列」を自動推定する
 */
export function detectImportColumns(
  rows: string[][],
  records: RecordItem[]
): DetectedColumnSuggestion {
  if (rows.length === 0) {
    return {
      hasHeader: true,
      titleColIndex: 0,
      ownedColIndex: -1,
      columnCount: 0,
      headers: [],
      ownedColumnNotFound: false,
    };
  }

  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const firstRow = rows[0] || [];
  const lookup = buildRecordLookup(records);

  // 先頭行がヘッダーかどうかを判定
  const firstRowMatchesSong = firstRow.some((cell) => Boolean(findMatchingRecord(cell, lookup)));
  const firstRowHasHeaderKeyword = firstRow.some((cell) => {
    const lower = cell.normalize('NFKC').trim().toLowerCase();
    return (
      TITLE_HEADER_KEYWORDS.some((kw) => lower.includes(kw)) ||
      OWNED_HEADER_KEYWORDS.some((kw) => lower.includes(kw))
    );
  });
  const hasHeader = firstRowHasHeaderKeyword || (!firstRowMatchesSong && rows.length > 1);

  const sampleStart = hasHeader ? 1 : 0;
  const sampleRows = rows.slice(sampleStart, sampleStart + 150);

  // 1. 曲名列を実データの一致数で推定
  let bestTitleCol = 0;
  let bestTitleMatches = -1;
  for (let col = 0; col < columnCount; col++) {
    let matches = 0;
    for (const row of sampleRows) {
      if (findMatchingRecord(row[col] || '', lookup)) {
        matches++;
      }
    }
    const headerLower = (firstRow[col] || '').normalize('NFKC').trim().toLowerCase();
    const headerBonus =
      hasHeader && TITLE_HEADER_KEYWORDS.some((kw) => headerLower.includes(kw)) ? 2 : 0;
    const score = matches + headerBonus;
    if (score > bestTitleMatches) {
      bestTitleMatches = score;
      bestTitleCol = col;
    }
  }

  // 2. 所持フラグ列をヘッダー名＋ブール値純度で推定
  let bestOwnedCol = -1;
  let bestOwnedScore = 0;

  if (columnCount >= 2) {
    // 曲名が一致する行に絞って評価（右側の集計表やメモ行のノイズを除外）
    const matchedSongRows = sampleRows.filter((row) =>
      Boolean(findMatchingRecord(row[bestTitleCol] || '', lookup))
    );
    const evalRows = matchedSongRows.length > 0 ? matchedSongRows : sampleRows;

    for (let col = 0; col < columnCount; col++) {
      if (col === bestTitleCol) continue;

      let trueCount = 0;
      let falseCount = 0;
      let unknownCount = 0;
      let nonEmptyCount = 0;
      let uniqueIntegers = new Set<string>();

      for (const row of evalRows) {
        const raw = (row[col] || '').trim();
        if (raw.length > 0) nonEmptyCount++;
        if (/^\d+$/.test(raw)) uniqueIntegers.add(raw);
        const flag = parseOwnedFlag(raw);
        if (flag === 'owned') trueCount++;
        else if (flag === 'unowned') falseCount++;
        else unknownCount++;
      }

      const headerLower = (firstRow[col] || '').normalize('NFKC').trim().toLowerCase();
      const hasOwnedHeader =
        hasHeader && OWNED_HEADER_KEYWORDS.some((kw) => headerLower.includes(kw));

      // 歌唱ver列・ユニット番号列・連番列・メモ列などを誤認しないよう除外
      const isExcludedHeader =
        hasHeader &&
        (NON_OWNED_HEADER_KEYWORDS.some((kw) => headerLower.includes(kw)) ||
          headerLower === 'no');

      if (isExcludedHeader && !hasOwnedHeader) continue;

      // 1, 2, 3, 4... のような連番列（ユニーク整数値が10種類以上）は所持列とみなさない
      const looksLikeSequenceCol =
        !hasOwnedHeader && uniqueIntegers.size >= 10 && falseCount === 0;
      if (looksLikeSequenceCol) continue;

      const totalRecognized = trueCount + falseCount;
      const recognitionRatio = evalRows.length > 0 ? totalRecognized / evalRows.length : 0;

      let score = 0;
      if (hasOwnedHeader) score += 100;
      if (nonEmptyCount > 0 && recognitionRatio >= 0.7 && trueCount > 0) {
        score += Math.round(recognitionRatio * 50) + (falseCount > 0 ? 15 : 0);
        if (unknownCount === 0) score += 20;
      }
      score -= unknownCount * 5;

      if (score > bestOwnedScore) {
        bestOwnedScore = score;
        bestOwnedCol = col;
      }
    }
  }

  const headers = Array.from({ length: columnCount }, (_, idx) => {
    const raw = (firstRow[idx] || '').trim();
    if (hasHeader && raw) return raw;
    return `列 ${idx + 1}`;
  });

  return {
    hasHeader,
    titleColIndex: bestTitleCol,
    ownedColIndex: bestOwnedCol,
    columnCount,
    headers,
    ownedColumnNotFound: columnCount >= 2 && bestOwnedCol === -1,
  };
}

/**
 * 指定した列設定で全行を照合し、インポートプレビュー結果を生成する
 */
export function evaluateCsvImport(
  rows: string[][],
  options: CsvImportOptions,
  records: RecordItem[]
): CsvImportPreview {
  const lookup = buildRecordLookup(records);
  const recordById = new Map(records.map((r) => [r.id, r]));
  const overrides = options.manualTitleOverrides || {};
  const rowNumbers = options.rowNumbers;
  const startIdx = options.hasHeader ? 1 : 0;

  const matchedMap: Record<string, boolean> = {};
  const matchedRecordById = new Map<string, RecordItem>();
  const unmatchedRows: UnmatchedCsvRow[] = [];
  const skippedRows: SkippedCsvRow[] = [];
  let duplicateCount = 0;

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    const sheetRowNumber = rowNumbers?.[i] ?? i + 1;
    const rawTitle = (row[options.titleColIndex] || '').trim();
    if (!rawTitle) continue;

    const rawOwned = options.ownedColIndex >= 0 ? (row[options.ownedColIndex] || '').trim() : '';
    const overrideId = overrides[rawTitle];
    const record =
      (overrideId ? recordById.get(overrideId) : undefined) ??
      findMatchingRecord(rawTitle, lookup);

    if (!record) {
      unmatchedRows.push({
        rowNumber: sheetRowNumber,
        rawTitle,
        rawOwned,
      });
      continue;
    }

    let isOwned: boolean;
    if (options.ownedColIndex < 0) {
      // 所持列なしモード：記載された曲はすべて所持扱い
      isOwned = true;
    } else {
      const flag = parseOwnedFlag(rawOwned);
      if (flag === 'unknown') {
        skippedRows.push({
          rowNumber: sheetRowNumber,
          rawTitle,
          rawOwned,
          matchedTitle: record.title,
        });
        continue;
      }
      isOwned = flag === 'owned';
    }

    if (matchedRecordById.has(record.id)) {
      duplicateCount++;
      // 重複行がある場合は所持(true)を優先
      matchedMap[record.id] = Boolean(matchedMap[record.id] || isOwned);
    } else {
      matchedRecordById.set(record.id, record);
      matchedMap[record.id] = isOwned;
    }
  }

  const matchedOwned: RecordItem[] = [];
  const matchedUnowned: RecordItem[] = [];

  for (const [id, rec] of matchedRecordById.entries()) {
    if (matchedMap[id]) {
      matchedOwned.push(rec);
    } else {
      matchedUnowned.push(rec);
    }
  }

  return {
    matchedOwned,
    matchedUnowned,
    unmatchedRows,
    skippedRows,
    duplicateCount,
    matchedMap,
  };
}

/**
 * 現在の所持マップに対してインポート結果を適用した新しい所持マップを返す
 */
export function buildAppliedOwnedMap(
  currentOwnedMap: Record<string, boolean>,
  matchedMap: Record<string, boolean>,
  mode: CsvImportApplyMode
): Record<string, boolean> {
  if (mode === 'overwrite_all') {
    // 完全置換：シート未掲載の曲も含めて全曲をリセットし、シートで所持の曲のみチェック
    const next: Record<string, boolean> = {};
    for (const [id, owned] of Object.entries(matchedMap)) {
      if (owned) {
        next[id] = true;
      }
    }
    return next;
  }

  if (mode === 'overwrite_matched') {
    // 一致曲のみ上書き：シートに存在する曲だけ所持/未所持を反映し、未掲載曲（新曲等）は現在状態を維持
    const next: Record<string, boolean> = { ...currentOwnedMap };
    for (const [id, owned] of Object.entries(matchedMap)) {
      if (owned) {
        next[id] = true;
      } else {
        delete next[id];
      }
    }
    return next;
  }

  // merge モード：現在の所持状態を維持しつつ、インポートで所持(true)になった曲を追加チェック
  const next: Record<string, boolean> = { ...currentOwnedMap };
  for (const [id, owned] of Object.entries(matchedMap)) {
    if (owned) {
      next[id] = true;
    }
  }
  return next;
}

/**
 * 適用前後の各楽曲のチェック状況と変化ステータスを一覧で返す
 */
export function buildImportDiffItems(
  records: RecordItem[],
  currentOwnedMap: Record<string, boolean>,
  nextOwnedMap: Record<string, boolean>
): CsvImportDiffItem[] {
  return records.map((record) => {
    const beforeOwned = Boolean(currentOwnedMap[record.id]);
    const afterOwned = Boolean(nextOwnedMap[record.id]);
    let status: RecordDiffStatus;
    if (!beforeOwned && afterOwned) {
      status = 'added';
    } else if (beforeOwned && !afterOwned) {
      status = 'removed';
    } else if (afterOwned) {
      status = 'kept_owned';
    } else {
      status = 'kept_unowned';
    }
    return {
      record,
      beforeOwned,
      afterOwned,
      status,
    };
  });
}

/**
 * 文字列の2-gram集合を作成する（表記ゆれ・部分一致候補スコアリング用）
 */
function toBigrams(str: string): Set<string> {
  const set = new Set<string>();
  if (str.length < 2) {
    if (str.length === 1) set.add(str);
    return set;
  }
  for (let i = 0; i < str.length - 1; i++) {
    set.add(str.slice(i, i + 2));
  }
  return set;
}

/**
 * 未一致の曲名に対して部分一致・類似度ベースで候補曲を抽出する
 */
export function findCandidateRecordsForUnmatched(
  rawTitle: string,
  records: RecordItem[],
  limit = 5
): RecordItem[] {
  const normInput = normalizeTitleForMatch(rawTitle);
  if (!normInput) return [];

  const inputTokens = rawTitle
    .normalize('NFKC')
    .toLowerCase()
    .split(/[\s\u3000・･\-‐‑–—―/／()（）「」『』【】!?！？.,、。]+/)
    .map((t) => normalizeTitleForMatch(t))
    .filter((t) => t.length >= 2);

  const inputBigrams = toBigrams(normInput);
  const scored: { record: RecordItem; score: number }[] = [];

  for (const record of records) {
    const normTitle = normalizeTitleForMatch(record.title);
    const normReading = normalizeTitleForMatch(record.reading);
    if (!normTitle) continue;

    let score = 0;

    // 1. 双方向の部分一致（長さ比率で重み付けし、極端に短い曲名の偶然一致を抑制）
    const maxLen = Math.max(normTitle.length, normInput.length);
    const minLen = Math.min(normTitle.length, normInput.length);
    const lengthRatio = maxLen > 0 ? minLen / maxLen : 0;

    if (normTitle.includes(normInput)) {
      score += Math.round(60 + 40 * lengthRatio);
    } else if (normInput.includes(normTitle)) {
      // 入力の中に極端に短い曲名（1〜2文字等）が偶然含まれるケースを大幅減点
      if (normTitle.length >= 3 || lengthRatio >= 0.5) {
        score += Math.round(100 * lengthRatio);
      } else {
        score += Math.round(25 * lengthRatio);
      }
    } else if (normReading && (normReading.includes(normInput) || normInput.includes(normReading))) {
      score += Math.round(75 * lengthRatio);
    }

    // 2. 分割トークンによる部分一致
    for (const token of inputTokens) {
      if (normTitle.includes(token)) {
        score += 20 + Math.min(15, token.length * 2);
      } else if (normReading && normReading.includes(token)) {
        score += 14;
      }
    }

    // 3. 2-gram の重なり（Dice係数）による曖昧類似度
    if (inputBigrams.size > 0) {
      const titleBigrams = toBigrams(normTitle);
      let overlap = 0;
      for (const bg of inputBigrams) {
        if (titleBigrams.has(bg)) overlap++;
      }
      const dice = (2 * overlap) / (inputBigrams.size + titleBigrams.size);
      if (dice >= 0.35) {
        score += Math.round(dice * 50);
      }
    }

    if (score >= 28) {
      scored.push({ record, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.record.defaultOrder - b.record.defaultOrder);
  return scored.slice(0, limit).map((s) => s.record);
}

/**
 * 検索ボックスのクエリ（曲名・よみがな）で楽曲マスターを部分一致検索する
 */
export function searchRecordsByQuery(
  query: string,
  records: RecordItem[],
  limit = 15
): RecordItem[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const lower = trimmed.toLowerCase();
  const norm = normalizeTitleForMatch(trimmed);
  const results: RecordItem[] = [];

  for (const record of records) {
    const titleLower = record.title.toLowerCase();
    const readingLower = record.reading.toLowerCase();
    const titleNorm = normalizeTitleForMatch(record.title);

    if (
      titleLower.includes(lower) ||
      readingLower.includes(lower) ||
      (norm && titleNorm.includes(norm))
    ) {
      results.push(record);
      if (results.length >= limit) break;
    }
  }

  return results;
}

/**
 * CSV/TSVテキストから自動列推定で楽曲データを抽出可能か判定する
 * - 案内タブ等での偶然の1語一致を避けるため、データ行が2行以上ある場合は2曲以上の一致を要求する
 */
export function hasExtractableSongs(csvText: string, records: RecordItem[]): boolean {
  const parsed = parseDelimitedTextWithRowNumbers(csvText, undefined, records);
  if (parsed.length === 0) return false;
  const rows = parsed.map((r) => r.cells);
  const suggestion = detectImportColumns(rows, records);
  const preview = evaluateCsvImport(rows, suggestion, records);
  const matchedCount = preview.matchedOwned.length + preview.matchedUnowned.length;
  const dataRowCount = suggestion.hasHeader ? Math.max(0, rows.length - 1) : rows.length;
  const requiredThreshold = dataRowCount >= 2 ? 2 : 1;
  return matchedCount >= requiredThreshold;
}

/**
 * アップロードされた CSV / TSV ファイルを UTF-8（失敗時は Shift-JIS）でデコードする
 */
export async function decodeUploadedFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('shift_jis').decode(buffer);
  }
}
