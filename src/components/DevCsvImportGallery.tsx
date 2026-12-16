import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  Info,
  LayoutGrid,
  Link2,
  Loader2,
  Monitor,
  Play,
  Search,
  Smartphone,
  Undo2,
} from 'lucide-react';
import { ALL_RECORDS } from '../data/allRecords';
import { UNIT_METAS } from '../types/record';
import {
  buildAppliedOwnedMap,
  buildImportDiffItems,
  findCandidateRecordsForUnmatched,
  searchRecordsByQuery,
} from '../utils/csvImportUtils';
import { CsvImportModal, type CsvImportDevPreset } from './CsvImportModal';
import { ImportPagination } from './ImportPagination';

type GalleryMode = 'catalog' | 'modal';
type PreviewWidth = 'desktop' | 'mobile';
type DiffFilterTab = 'changed' | 'all' | 'owned' | 'unowned';

interface ModalScenario {
  id: string;
  badge: string;
  badgeTone: 'rose' | 'amber' | 'emerald' | 'sky' | 'slate';
  title: string;
  description: string;
  /** モーダル起動時に使用する模擬の現在所持マップ（未指定時はデフォルト） */
  ownedMap?: Record<string, boolean>;
  preset?: CsvImportDevPreset;
  /** true の場合はモーダルではなく Undo トーストバーを画面下部に表示 */
  isUndoToast?: boolean;
}

const STEP2_LIST_PAGE_SIZE = 20;
const STEP3_DIFF_PAGE_SIZE = 50;
const UNDO_TIMEOUT_MS = 30000;

/**
 * 大量データシナリオ用の CSV テキストを生成する
 * - 一致（所持）: 120曲（Step 3 の 100件上限表示を検証可能）
 * - 未一致: 55行（Step 2 の 50件上限表示＋部分一致候補を検証可能）
 * - スキップ: 35行（Step 2 の 30件上限表示を検証可能）
 */
function buildBulkCsvText(): string {
  const lines: string[] = ['楽曲名,所持'];
  // 120曲の一致（所持）行
  const matchedRecords = ALL_RECORDS.slice(0, 120);
  for (const rec of matchedRecords) {
    lines.push(`"${rec.title.replace(/"/g, '""')}",TRUE`);
  }
  // 35行の判定不能スキップ行（実在楽曲だが所持列の値が判別不能）
  const skippedTargets = ALL_RECORDS.slice(120, 155);
  skippedTargets.forEach((rec, idx) => {
    const weirdValues = ['保留', '確認中', '???', '検討', '△'];
    const rawOwned = weirdValues[idx % weirdValues.length];
    lines.push(`"${rec.title.replace(/"/g, '""')}",${rawOwned}`);
  });
  // 55行の未一致行（先頭数行は実在楽曲に近い表記ゆれにして部分一致候補が出るようにする）
  const typoSeeds = [
    'Tell Your World (Remix表記ゆれ)',
    'メルト（原曲版）',
    '初音ミクの消失 -Long-',
    '千本桜 (LIVE)',
    'ワールドイズマイン【旧】',
  ];
  for (let i = 0; i < 55; i++) {
    const title = i < typoSeeds.length ? typoSeeds[i] : `未登録サンプル楽曲_${String(i + 1).padStart(2, '0')}`;
    lines.push(`"${title}",${i % 3 === 0 ? 'FALSE' : 'TRUE'}`);
  }
  return lines.join('\n');
}

/**
 * 特殊CSV・横長10列シナリオ用の CSV テキストを生成する
 * - カンマ含む曲名、ダブルクォート、セル内改行、10列の横長データ
 */
function buildSpecialWideCsvText(): string {
  const rec0 = ALL_RECORDS[0]?.title ?? 'Tell Your World';
  const rec1 = ALL_RECORDS[1]?.title ?? 'ネクストネスト';
  const rec2 = ALL_RECORDS[2]?.title ?? 'メルト';
  const rec3 = ALL_RECORDS[3]?.title ?? 'ワールドイズマイン';
  const rec4 = ALL_RECORDS[4]?.title ?? 'ロキ';

  return [
    'No.,ユニット,楽曲名,所持,配信日,セカイver,VS ver,アナボ,難易度メモ,自由コメント',
    `1,VS,"${rec0}",TRUE,2020-09-30,×,○,なし,MASTER 26,"クォート""入り""の備考"`,
    `2,VS,"${rec1}",○,2020-09-30,×,○,なし,MASTER 28,"セル内\n改行ありメモ"`,
    `3,VS,"${rec2}",済,2020-09-30,×,○,あり,MASTER 28,"カンマ,を含む,コメント"`,
    `4,VS,"${rec3}",FALSE,2020-09-30,×,○,なし,MASTER 28,未所持サンプル`,
    `5,L/n,"${rec4}",TRUE,2020-09-30,○,○,あり,MASTER 28,横長10列目テキスト確認用`,
    '6,その他,"Hello, Sample, Comma Song",TRUE,2021-01-01,○,×,なし,EXPERT 24,未一致・カンマ複数',
  ].join('\n');
}

/**
 * A1相当（複数シート3タブ）の各タブ用ダミーCSVを生成する
 */
function buildMultiTabCsvMap(): Record<string, string> {
  const sampleRecs = ALL_RECORDS.slice(0, 12);
  const mainLines = ['楽曲名,所持'];
  sampleRecs.forEach((rec, idx) => {
    mainLines.push(`"${rec.title.replace(/"/g, '""')}",${idx < 8 ? 'TRUE' : 'FALSE'}`);
  });
  mainLines.push('"メルト（表記ゆれ）",TRUE');

  const memoRecs = ALL_RECORDS.slice(20, 26);
  const memoLines = ['タイトル,メモ'];
  memoRecs.forEach((rec, idx) => {
    memoLines.push(`"${rec.title.replace(/"/g, '""')}",周回候補${idx + 1}`);
  });

  return {
    '0': '案内,説明\n使い方,2枚目の「マイセカイ管理」タブを開いて管理してください\n更新日,2026-12-14',
    '1001': mainLines.join('\n'),
    '2002': memoLines.join('\n'),
  };
}

/**
 * 所持チェック列未検出（2列以上）シナリオ用 CSV
 */
function buildNoOwnedColCsvText(): string {
  const lines = ['楽曲名,メモ,ユニット備考'];
  for (const rec of ALL_RECORDS.slice(0, 8)) {
    lines.push(`"${rec.title.replace(/"/g, '""')}",お気に入り,確認済み`);
  }
  return lines.join('\n');
}

/**
 * 一致0曲エラーシナリオ用 CSV
 */
function buildZeroMatchCsvText(): string {
  return [
    '項目名,ステータス',
    'テストデータA,TRUE',
    '存在しない曲名B,FALSE',
    'サンプル行C,TRUE',
    'ダミー項目D,○',
  ].join('\n');
}

/**
 * Step 3 完全置換警告シナリオ用の現在所持マップとCSV
 */
function buildOverwriteAllFixture(): { ownedMap: Record<string, boolean>; csv: string } {
  const ownedMap: Record<string, boolean> = {};
  // 先頭15曲を現在所持済みとする（そのうち10曲はシート未掲載にして警告を出す）
  for (const rec of ALL_RECORDS.slice(0, 15)) {
    ownedMap[rec.id] = true;
  }
  const lines = ['楽曲名,所持'];
  // シートには 0..4 のみ掲載（5..14 の10曲はシート未掲載の所持曲となる）
  for (const rec of ALL_RECORDS.slice(0, 5)) {
    lines.push(`"${rec.title.replace(/"/g, '""')}",TRUE`);
  }
  for (const rec of ALL_RECORDS.slice(15, 22)) {
    lines.push(`"${rec.title.replace(/"/g, '""')}",TRUE`);
  }
  return { ownedMap, csv: lines.join('\n') };
}

const BADGE_CLASSES: Record<ModalScenario['badgeTone'], string> = {
  rose: 'bg-rose-100 text-rose-700 border-rose-200',
  amber: 'bg-amber-100 text-amber-800 border-amber-200',
  emerald: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  sky: 'bg-sky-100 text-sky-700 border-sky-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

interface CatalogCardProps {
  index: number;
  badge: string;
  badgeTone: ModalScenario['badgeTone'];
  title: string;
  description: string;
  onOpenModal?: () => void;
  actionLabel?: string;
  children: React.ReactNode;
}

const CatalogCard: React.FC<CatalogCardProps> = ({
  index,
  badge,
  badgeTone,
  title,
  description,
  onOpenModal,
  actionLabel = '実物モーダルで開く',
  children,
}) => (
  <section className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
    <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-3 flex-wrap">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-slate-800 text-white text-xs font-bold shrink-0">
            {index}
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${BADGE_CLASSES[badgeTone]}`}
          >
            {badge}
          </span>
          <h2 className="text-sm font-bold text-slate-800">{title}</h2>
        </div>
        <p className="text-xs text-slate-500">{description}</p>
      </div>
      {onOpenModal && (
        <button
          type="button"
          onClick={onOpenModal}
          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#33ccbb]/15 hover:bg-[#33ccbb]/25 text-[#0d9488] text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
    <div className="p-4 bg-white">{children}</div>
  </section>
);

export const DevCsvImportGallery: React.FC = () => {
  const [galleryMode, setGalleryMode] = useState<GalleryMode>('catalog');
  const [previewWidth, setPreviewWidth] = useState<PreviewWidth>('desktop');

  // 実物モーダル再現用の状態（localStorage には保存しない）
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [mockOwnedMap, setMockOwnedMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    if (ALL_RECORDS[0]) initial[ALL_RECORDS[0].id] = true;
    return initial;
  });

  // 実物Undoトースト再現用の状態
  const [undoToast, setUndoToast] = useState<{
    message: string;
    backup: Record<string, boolean>;
    remainingSec: number;
  } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const triggerUndoToast = (message: string, backup: Record<string, boolean>) => {
    if (undoTimerRef.current) clearInterval(undoTimerRef.current);
    setUndoToast({ message, backup, remainingSec: Math.round(UNDO_TIMEOUT_MS / 1000) });
    undoTimerRef.current = setInterval(() => {
      setUndoToast((prev) => {
        if (!prev || prev.remainingSec <= 1) {
          if (undoTimerRef.current) clearInterval(undoTimerRef.current);
          return null;
        }
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearInterval(undoTimerRef.current);
    };
  }, []);

  // 一覧モード用：項目10（大量データ：未一致50件/ページ＋部分一致候補＆検索置き換え、スキップ30件/ページ）のインタラクティブ状態
  const [catalogShowUnmatched, setCatalogShowUnmatched] = useState(true);
  const [catalogShowSkipped, setCatalogShowSkipped] = useState(true);
  const [catalogUnmatchedPage, setCatalogUnmatchedPage] = useState(1);
  const [catalogSkippedPage, setCatalogSkippedPage] = useState(1);
  const [catalogEditingTitle, setCatalogEditingTitle] = useState<string | null>(
    'Tell Your World (Remix表記ゆれ)'
  );
  const [catalogOverrideSearch, setCatalogOverrideSearch] = useState('');
  const [catalogOverrides, setCatalogOverrides] = useState<Record<string, string>>(() => ({
    'ヒバナ（表記違いテスト）': ALL_RECORDS[1]?.id ?? 'rec_2',
  }));
  const [catalogSkippedOverrides, setCatalogSkippedOverrides] = useState<Record<number, boolean>>(
    {}
  );
  const [catalogApplyMode, setCatalogApplyMode] = useState<
    'merge' | 'overwrite_matched' | 'overwrite_all'
  >('merge');

  // 一覧モード用：項目12（Step 3 大量データ変更プレビュー ページネーション）のインタラクティブ状態
  const [catalogDiffTab, setCatalogDiffTab] = useState<DiffFilterTab>('changed');
  const [catalogDiffSearch, setCatalogDiffSearch] = useState('');
  const [catalogDiffPage, setCatalogDiffPage] = useState(1);

  // 固定フィクスチャの生成
  const multiTabCsvMap = useMemo(() => buildMultiTabCsvMap(), []);
  const bulkCsvText = useMemo(() => buildBulkCsvText(), []);
  const specialWideCsvText = useMemo(() => buildSpecialWideCsvText(), []);
  const noOwnedColCsvText = useMemo(() => buildNoOwnedColCsvText(), []);
  const zeroMatchCsvText = useMemo(() => buildZeroMatchCsvText(), []);
  const overwriteAllFixture = useMemo(() => buildOverwriteAllFixture(), []);

  // 項目10 用のダミー未一致55件・スキップ35件
  const catalogUnmatchedRows = useMemo(() => {
    const typoSeeds = [
      'Tell Your World (Remix表記ゆれ)',
      'メルト（原曲版）',
      '初音ミクの消失 -Long-',
      '千本桜 (LIVE)',
      'ワールドイズマイン【旧】',
    ];
    return Array.from({ length: 55 }, (_, idx) => ({
      rowNumber: 157 + idx,
      rawTitle:
        idx < typoSeeds.length
          ? typoSeeds[idx]
          : `未登録サンプル楽曲_${String(idx + 1).padStart(2, '0')}`,
      flag: idx % 3 === 0 ? ('unowned' as const) : ('owned' as const),
    }));
  }, []);

  const catalogSkippedRows = useMemo(() => {
    const weirdValues = ['保留', '確認中', '???', '検討', '△'];
    return ALL_RECORDS.slice(120, 175).map((rec, idx) => ({
      rowNumber: 122 + idx,
      matchedTitle: rec.title,
      rawOwned: weirdValues[idx % weirdValues.length],
    }));
  }, []);

  const catalogEditingCandidates = useMemo(() => {
    if (!catalogEditingTitle) return [];
    return findCandidateRecordsForUnmatched(catalogEditingTitle, ALL_RECORDS, 5);
  }, [catalogEditingTitle]);

  const catalogEditingSearchResults = useMemo(() => {
    if (!catalogOverrideSearch.trim()) return [];
    return searchRecordsByQuery(catalogOverrideSearch, ALL_RECORDS, 15);
  }, [catalogOverrideSearch]);

  // 項目12 用の大量差分（120曲新規所持）
  const catalogBulkDiff = useMemo(() => {
    const beforeMap: Record<string, boolean> = {};
    const matchedMap: Record<string, boolean> = {};
    for (const rec of ALL_RECORDS.slice(0, 120)) {
      matchedMap[rec.id] = true;
    }
    const nextMap = buildAppliedOwnedMap(beforeMap, matchedMap, 'merge');
    const diffItems = buildImportDiffItems(ALL_RECORDS, beforeMap, nextMap);
    const nextOwnedCount = Object.values(nextMap).filter(Boolean).length;
    let addedCount = 0;
    let removedCount = 0;
    for (const item of diffItems) {
      if (item.status === 'added') addedCount++;
      else if (item.status === 'removed') removedCount++;
    }
    return { diffItems, nextOwnedCount, addedCount, removedCount };
  }, []);

  const filteredCatalogDiffItems = useMemo(() => {
    const q = catalogDiffSearch.trim().toLowerCase();
    return catalogBulkDiff.diffItems.filter((item) => {
      if (catalogDiffTab === 'changed' && item.status !== 'added' && item.status !== 'removed') {
        return false;
      }
      if (catalogDiffTab === 'owned' && !item.afterOwned) return false;
      if (catalogDiffTab === 'unowned' && item.afterOwned) return false;
      if (q) {
        const titleMatch = item.record.title.toLowerCase().includes(q);
        const readingMatch = item.record.reading.toLowerCase().includes(q);
        if (!titleMatch && !readingMatch) return false;
      }
      return true;
    });
  }, [catalogBulkDiff, catalogDiffTab, catalogDiffSearch]);

  // 実物モーダル再現シナリオ一覧
  const scenarios = useMemo<ModalScenario[]>(
    () => [
      {
        id: 'multi-tab-a1',
        badge: 'A1相当・Step 2',
        badgeTone: 'emerald',
        title: '複数シート3タブ（案内 / マイセカイ管理 / メモ）',
        description:
          'Step 2 の「読み込み設定を変更」から3つのシートタブを通信なしで切り替え、列自動推定や表記ゆれ置き換えを操作できます。',
        preset: {
          initialStep: 2,
          initialSheetUrl: 'https://docs.google.com/spreadsheets/d/dev-mock-sheet-a1/edit#gid=1001',
          initialRawText: multiTabCsvMap['1001'],
          initialSheetTabs: [
            { name: '案内', gid: '0' },
            { name: 'マイセカイ管理', gid: '1001' },
            { name: 'メモ', gid: '2002' },
          ],
          initialActiveSheetGid: '1001',
          onMockFetchSheetTab: (gid) => {
            const csv = multiTabCsvMap[gid];
            return csv ? { csv, gid } : null;
          },
        },
      },
      {
        id: 'bulk-step2',
        badge: 'B 大量データ・Step 2',
        badgeTone: 'amber',
        title: '大量データ（120曲 / 未一致55行 / スキップ35行）',
        description:
          '未一致50件上限（「他 5 行...」）・スキップ30件上限（「他 5 行...」）および部分一致候補からの手動置き換えを実物モーダルで操作できます。',
        ownedMap: {},
        preset: {
          initialStep: 2,
          initialRawText: bulkCsvText,
          initialShowUnmatchedList: true,
          initialShowSkippedList: true,
        },
      },
      {
        id: 'bulk-step3',
        badge: 'B 大量データ・Step 3',
        badgeTone: 'sky',
        title: '大量データ変更プレビュー（100件上限・さらに表示）',
        description:
          'Step 3 の「変更 / 全曲 / 所持 / 未所持」タブと100件上限表示（「さらに表示する（残り 20 曲）」）を実物モーダルで確認できます。',
        ownedMap: {},
        preset: {
          initialStep: 3,
          initialRawText: bulkCsvText,
          initialApplyMode: 'merge',
        },
      },
      {
        id: 'special-wide-c',
        badge: 'C 特殊CSV・Step 2',
        badgeTone: 'sky',
        title: '特殊CSV・横長10列（カンマ・改行・クォート入り）',
        description:
          'RFC4180 のクォート・セル内改行・カンマ含む曲名と、横長10列（先頭プレビュー最大8列・横スクロール）を確認できます。',
        preset: {
          initialStep: 2,
          initialRawText: specialWideCsvText,
        },
      },
      {
        id: 'no-owned-col',
        badge: 'Step 2 警告',
        badgeTone: 'amber',
        title: '所持チェック列未検出（2列以上）',
        description:
          '2列以上あるのに所持列が自動検出できなかった場合の黄色警告バナーと、設定パネル自動展開を確認できます。',
        preset: {
          initialStep: 2,
          initialRawText: noOwnedColCsvText,
        },
      },
      {
        id: 'zero-match',
        badge: 'Step 2 エラー',
        badgeTone: 'rose',
        title: '一致0曲エラー',
        description:
          '曲名が1曲も一致しないときの赤いエラーバナー、設定パネル自動展開、「次へ」ボタン無効化を確認できます。',
        preset: {
          initialStep: 2,
          initialRawText: zeroMatchCsvText,
        },
      },
      {
        id: 'url-in-textarea',
        badge: 'Step 1 救済',
        badgeTone: 'emerald',
        title: 'テキスト欄へのGoogleスプレッドシートURL誤貼付検知',
        description:
          'テキストエリアにスプレッドシートURLが貼り付けられたときの緑色の救済バナーを確認できます。',
        preset: {
          initialStep: 1,
          initialRawText:
            'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0',
        },
      },
      {
        id: 'err-empty-file',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: '空ファイルエラー',
        description: '中身が空のファイルを選択した際のエラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialErrorMsg: '選択されたファイルの内容が空です。',
        },
      },
      {
        id: 'err-unsupported-file',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: '非対応ファイル形式エラー（.pdf / バイナリ偽装等）',
        description:
          '.xlsx / .csv / .tsv / .txt 以外のファイルやバイナリ偽装ファイルを選択した際のエラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialErrorMsg:
            '対応していないファイル形式です。Excel（.xlsx）または CSV / テキストファイルを選んでください。',
        },
      },
      {
        id: 'err-xls',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: '旧形式 Excel（.xls）専用エラー',
        description:
          '旧形式のExcelファイル（.xls）を選択した際の専用案内エラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialErrorMsg:
            '旧形式のExcelファイル（.xls）には対応していません。.xlsx または .csv で保存し直してからお試しください。',
        },
      },
      {
        id: 'err-corrupt-xlsx',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: '破損・パスワード保護 Excel（.xlsx）エラー',
        description:
          '破損している、またはパスワード保護された .xlsx ファイルを選択した際のエラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialErrorMsg:
            'Excelファイル（.xlsx）を読み込めませんでした。ファイルが破損しているか、パスワード保護されていないかご確認ください。',
        },
      },
      {
        id: 'err-empty-xlsx',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: '空の Excel（.xlsx）エラー',
        description: 'すべてのシートが空の .xlsx ファイルを選択した際のエラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialErrorMsg: '選択されたExcelファイルの内容が空です。',
        },
      },
      {
        id: 'err-url-format',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: 'GoogleスプレッドシートURL形式エラー',
        description: 'スプレッドシート以外の不正なURLを入力した際のエラーバナーを表示します。',
        preset: {
          initialStep: 1,
          initialSheetUrl: 'https://example.com/not-a-spreadsheet',
          initialErrorMsg:
            'GoogleスプレッドシートのURL形式が正しくありません。「https://docs.google.com/spreadsheets/d/...」のURLを貼り付けてください。',
        },
      },
      {
        id: 'err-private-a2',
        badge: 'Step 1 エラー (A2)',
        badgeTone: 'rose',
        title: '非公開シートエラー（A2）',
        description: '共有設定が「制限付き」のシートURLを取り込もうとした際のエラーを表示します。',
        preset: {
          initialStep: 1,
          initialSheetUrl: 'https://docs.google.com/spreadsheets/d/private-sheet-a2/edit',
          initialErrorMsg:
            'スプレッドシートが非公開になっています。共有設定を「リンクを知っている全員（閲覧者）」に変更してからお試しください。',
        },
      },
      {
        id: 'err-empty-sheet-a3',
        badge: 'Step 1 エラー (A3)',
        badgeTone: 'rose',
        title: '空シートエラー（A3）',
        description: '内容が空のスプレッドシートURLを取り込んだ際のエラーを表示します。',
        preset: {
          initialStep: 1,
          initialSheetUrl: 'https://docs.google.com/spreadsheets/d/empty-sheet-a3/edit',
          initialErrorMsg:
            'スプレッドシートの内容が空でした。データが入っているシートのURLかご確認ください。',
        },
      },
      {
        id: 'err-not-found',
        badge: 'Step 1 エラー',
        badgeTone: 'rose',
        title: 'シートが見つからないエラー（404）',
        description: '削除済みまたは存在しないシートIDのURLを指定した際のエラーを表示します。',
        preset: {
          initialStep: 1,
          initialSheetUrl: 'https://docs.google.com/spreadsheets/d/deleted-sheet-404/edit',
          initialErrorMsg:
            '指定されたスプレッドシートが見つかりませんでした。URLをご確認ください。',
        },
      },
      {
        id: 'dup-and-tabs-failed',
        badge: 'Step 2 重複・案内',
        badgeTone: 'sky',
        title: '重複行バッジ＋複数シート取得失敗バナー',
        description:
          '同じ曲が複数行（所持＋未所持）にある場合の重複行バッジと、複数シートの自動検出に失敗した場合の青い案内バナーを実物モーダルで確認できます。',
        preset: {
          initialStep: 2,
          initialSheetUrl: 'https://docs.google.com/spreadsheets/d/tabs-failed-sample/edit',
          initialTabsFetchFailed: true,
          initialRawText: [
            '楽曲名,所持',
            `${ALL_RECORDS[0]?.title ?? 'Tell Your World'},FALSE`,
            `${ALL_RECORDS[0]?.title ?? 'Tell Your World'},TRUE`,
            `${ALL_RECORDS[1]?.title ?? 'メルト'},TRUE`,
            `${ALL_RECORDS[2]?.title ?? '初音ミクの消失'},保留中`,
          ].join('\n'),
        },
      },
      {
        id: 'step3-overwrite-all',
        badge: 'Step 3 警告',
        badgeTone: 'rose',
        title: 'すべて入れ替え時のシート外所持曲解除警告',
        description:
          '現在所持している10曲がシートにない状態で「すべて入れ替え」を選んだときの赤い注意バナーを確認できます。',
        ownedMap: overwriteAllFixture.ownedMap,
        preset: {
          initialStep: 3,
          initialRawText: overwriteAllFixture.csv,
          initialApplyMode: 'overwrite_all',
        },
      },
      {
        id: 'close-confirm',
        badge: 'ダイアログ',
        badgeTone: 'amber',
        title: '誤閉じ防止確認ダイアログ',
        description:
          'Step 2 以降でモーダルを閉じようとしたときに表示される確認オーバーレイを直接開きます。',
        preset: {
          initialStep: 2,
          initialRawText: multiTabCsvMap['1001'],
          initialShowCloseConfirm: true,
        },
      },
      {
        id: 'undo-toast',
        badge: '適用後トースト',
        badgeTone: 'slate',
        title: '適用後の30秒Undoトーストバー',
        description:
          '画面下部に固定表示される30秒間の「元に戻す」スナックバーを表示し、カウントダウンと動作を確認できます。',
        isUndoToast: true,
      },
    ],
    [
      multiTabCsvMap,
      bulkCsvText,
      specialWideCsvText,
      noOwnedColCsvText,
      zeroMatchCsvText,
      overwriteAllFixture,
    ]
  );

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.id === activeScenarioId) ?? null,
    [scenarios, activeScenarioId]
  );

  const openScenario = (scenarioId: string) => {
    const target = scenarios.find((s) => s.id === scenarioId);
    if (!target) return;
    if (target.isUndoToast) {
      triggerUndoToast(
        '取り込み（追加のみ）を適用しました（所持: 15曲 → 135曲）',
        mockOwnedMap
      );
      return;
    }
    if (target.ownedMap) {
      setMockOwnedMap(target.ownedMap);
    }
    setActiveScenarioId(scenarioId);
  };

  const handleApplyMockImport = (nextOwnedMap: Record<string, boolean>, summaryText: string) => {
    const prevSnapshot = { ...mockOwnedMap };
    setMockOwnedMap(nextOwnedMap);
    triggerUndoToast(summaryText, prevSnapshot);
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 font-sans antialiased pb-24">
      {/* 固定ヘッダー */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
        <div className="max-w-5xl mx-auto px-4 py-3 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200/70 shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-extrabold tracking-wide">
                    DEV ONLY
                  </span>
                  <h1 className="text-sm sm:text-base font-extrabold text-slate-800 truncate">
                    開発用：CSVインポートUI確認カタログ
                  </h1>
                </div>
                <p className="text-xs text-slate-500">
                  エラー・警告・大量データ上限・確認ダイアログ・Undoバーを一覧＆実物モーダルで確認
                </p>
              </div>
            </div>

            <a
              href="/"
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>通常アプリへ戻る</span>
            </a>
          </div>

          {/* モード切替 & プレビュー幅切替コントロール */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {/* 表示モード切替 */}
            <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setGalleryMode('catalog')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  galleryMode === 'catalog'
                    ? 'bg-white text-[#0d9488] shadow-xs'
                    : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>一覧モード（全22状態）</span>
              </button>
              <button
                type="button"
                onClick={() => setGalleryMode('modal')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  galleryMode === 'modal'
                    ? 'bg-white text-[#0d9488] shadow-xs'
                    : 'text-slate-600 hover:text-slate-800'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>実物モーダル再現モード（{scenarios.length}シナリオ）</span>
              </button>
            </div>

            {/* プレビュー幅切替 */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setPreviewWidth('desktop')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  previewWidth === 'desktop'
                    ? 'bg-white text-slate-800 shadow-xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>PC幅 (100%)</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewWidth('mobile')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  previewWidth === 'mobile'
                    ? 'bg-white text-slate-800 shadow-xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>モバイル幅 (390px)</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* メインエリア */}
      <main className="px-4 py-6">
        <div
          className={`mx-auto transition-all duration-200 ${
            previewWidth === 'mobile'
              ? 'w-[390px] max-w-full rounded-3xl border-4 border-slate-800 bg-slate-50 p-3 shadow-xl'
              : 'max-w-4xl'
          }`}
        >
          {previewWidth === 'mobile' && (
            <div className="text-center text-[11px] font-bold text-slate-500 pb-2 mb-2 border-b border-slate-200">
              モバイル幅プレビュー（390px）
            </div>
          )}

          {/* ==================== 一覧モード ==================== */}
          {galleryMode === 'catalog' && (
            <div className="space-y-5">
              {/* 1. 空ファイルエラー */}
              <CatalogCard
                index={1}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="空ファイルエラー"
                description="0バイトや空白のみのファイルを選択・ドロップしたときに表示されるエラーバナー。"
                onOpenModal={() => openScenario('err-empty-file')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>選択されたファイルの内容が空です。</span>
                </div>
              </CatalogCard>

              {/* 2. 非対応ファイル形式エラー */}
              <CatalogCard
                index={2}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="非対応ファイル形式エラー（.pdf / バイナリ偽装等）"
                description="PDFや拡張子を偽装したバイナリファイルが指定された場合のエラーバナー。"
                onOpenModal={() => openScenario('err-unsupported-file')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    対応していないファイル形式です。Excel（.xlsx）または CSV / テキストファイルを選んでください。
                  </span>
                </div>
              </CatalogCard>

              {/* 2-b. 旧形式 Excel（.xls）専用エラー */}
              <CatalogCard
                index={3}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="旧形式 Excel（.xls）専用エラー"
                description="Excel 97-2003 形式（.xls）が選択された場合の専用エラーバナー。"
                onOpenModal={() => openScenario('err-xls')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    旧形式のExcelファイル（.xls）には対応していません。.xlsx または .csv で保存し直してからお試しください。
                  </span>
                </div>
              </CatalogCard>

              {/* 2-c. 破損・パスワード保護 Excel（.xlsx）エラー */}
              <CatalogCard
                index={4}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="破損・パスワード保護 Excel（.xlsx）エラー"
                description="壊れた .xlsx や暗号化（パスワード付き）の .xlsx を選択した場合のエラーバナー。"
                onOpenModal={() => openScenario('err-corrupt-xlsx')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Excelファイル（.xlsx）を読み込めませんでした。ファイルが破損しているか、パスワード保護されていないかご確認ください。
                  </span>
                </div>
              </CatalogCard>

              {/* 2-d. 空の Excel（.xlsx）エラー */}
              <CatalogCard
                index={5}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="空の Excel（.xlsx）エラー"
                description="中身が空の .xlsx ファイルを選択した場合のエラーバナー。"
                onOpenModal={() => openScenario('err-empty-xlsx')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>選択されたExcelファイルの内容が空です。</span>
                </div>
              </CatalogCard>

              {/* 2-e. ファイル読み込み中ローディング表示 */}
              <CatalogCard
                index={6}
                badge="Step 1 読み込み中"
                badgeTone="sky"
                title="ファイル読み込み中スピナー（ドロップ枠内）"
                description="Excel（.xlsx）やCSVファイルを選択した直後にファイルドロップ枠内に表示されるローディング状態。"
                onOpenModal={() => openScenario('multi-tab')}
              >
                <div className="border-2 border-dashed border-slate-300 rounded-2xl p-4 min-h-[56px] flex items-center justify-center text-center bg-slate-50/50">
                  <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-700">
                    <Loader2 className="w-4 h-4 text-[#0d9488] animate-spin shrink-0" />
                    <span>ファイルを読み込み中...</span>
                  </div>
                </div>
              </CatalogCard>

              {/* 7. URLシート探索中ローディング表示 */}
              <CatalogCard
                index={7}
                badge="Step 1 読み込み中"
                badgeTone="sky"
                title="Googleスプレッドシート探索中スピナー"
                description="複数シートを持つスプレッドシートURLを取り込む際、1枚目から順に楽曲シートを探しているときのボタン表示。"
                onOpenModal={() => openScenario('multi-tab')}
              >
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1 min-h-[40px] rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-500 flex items-center truncate">
                    https://docs.google.com/spreadsheets/d/1R4X-fkr3v5hBaPFVxHsOkZe8Z2PDpMRsrFE8KnRNLUU/edit
                  </div>
                  <div className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-300 text-white font-bold text-xs flex items-center justify-center gap-1.5 shrink-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>シートを探索中 (2/3): 集計_0曲</span>
                  </div>
                </div>
              </CatalogCard>

              {/* 8. GoogleスプレッドシートURL形式エラー */}
              <CatalogCard
                index={8}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="GoogleスプレッドシートURL形式エラー"
                description="docs.google.com/spreadsheets 以外のURLや不正な文字列で取得を実行したときのエラー。"
                onOpenModal={() => openScenario('err-url-format')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    GoogleスプレッドシートのURL形式が正しくありません。「https://docs.google.com/spreadsheets/d/...」のURLを貼り付けてください。
                  </span>
                </div>
              </CatalogCard>

              {/* 9. 非公開シートエラー（A2） */}
              <CatalogCard
                index={9}
                badge="Step 1 エラー (A2)"
                badgeTone="rose"
                title="非公開シートエラー（A2）"
                description="共有設定が「制限付き」になっており Google ログイン画面へリダイレクトされた場合のエラー。"
                onOpenModal={() => openScenario('err-private-a2')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    スプレッドシートが非公開になっています。共有設定を「リンクを知っている全員（閲覧者）」に変更してからお試しください。
                  </span>
                </div>
              </CatalogCard>

              {/* 10. 空シートエラー（A3） */}
              <CatalogCard
                index={10}
                badge="Step 1 エラー (A3)"
                badgeTone="rose"
                title="空シートエラー（A3）"
                description="取得したシートのCSVが空だった場合のエラー。"
                onOpenModal={() => openScenario('err-empty-sheet-a3')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    スプレッドシートの内容が空でした。データが入っているシートのURLかご確認ください。
                  </span>
                </div>
              </CatalogCard>

              {/* 11. シートが見つからないエラー */}
              <CatalogCard
                index={11}
                badge="Step 1 エラー"
                badgeTone="rose"
                title="シートが見つからないエラー（404）"
                description="存在しないシートIDや削除済みのスプレッドシートURLを指定したときのエラー。"
                onOpenModal={() => openScenario('err-not-found')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    指定されたスプレッドシートが見つかりませんでした。URLをご確認ください。
                  </span>
                </div>
              </CatalogCard>

              {/* 12. テキスト欄へのURL誤貼付検知バナー */}
              <CatalogCard
                index={12}
                badge="Step 1 救済バナー"
                badgeTone="emerald"
                title="テキスト欄へのURL誤貼付検知バナー"
                description="CSV貼り付け欄に Google スプレッドシートのURLが貼られた際、ワンタップでURL取り込みへ誘導するバナー。"
                onOpenModal={() => openScenario('url-in-textarea')}
              >
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900">
                    GoogleスプレッドシートのURLが貼り付けられています
                  </span>
                  <button
                    type="button"
                    onClick={() => openScenario('url-in-textarea')}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>このURLから直接取り込む</span>
                  </button>
                </div>
              </CatalogCard>

              {/* 13. Step 2 サマリーカード＆補足バッジ（重複行・シートにない曲・判別できない行） */}
              <CatalogCard
                index={13}
                badge="Step 2 サマリー・補足"
                badgeTone="sky"
                title="集計サマリー＆補足バッジ（同じ曲が重複・シートにない曲・判別できない行）"
                description="Step 2 上部の3枚サマリーカードと、シートにない曲・同じ曲が重複・判別できない行の補足バッジ表示。"
                onOpenModal={() => openScenario('dup-and-tabs-failed')}
              >
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-2xl p-2.5 sm:p-3 bg-emerald-50 border border-emerald-200/80 text-center">
                      <div className="text-[11px] sm:text-xs font-bold text-emerald-700 whitespace-nowrap">
                        所持
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold text-emerald-800 mt-0.5 tabular-nums">
                        120<span className="text-xs font-semibold ml-0.5">曲</span>
                      </div>
                    </div>
                    <div className="rounded-2xl p-2.5 sm:p-3 bg-slate-50 border border-slate-200 text-center">
                      <div className="text-[11px] sm:text-xs font-bold text-slate-600 whitespace-nowrap">
                        未所持
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold text-slate-800 mt-0.5 tabular-nums">
                        45<span className="text-xs font-semibold ml-0.5">曲</span>
                      </div>
                    </div>
                    <div className="rounded-2xl p-2.5 sm:p-3 bg-amber-50 border border-amber-200/80 text-center">
                      <div className="text-[11px] sm:text-xs font-bold text-amber-700 whitespace-nowrap">
                        見つからない行
                      </div>
                      <div className="text-lg sm:text-xl font-extrabold text-amber-800 mt-0.5 tabular-nums">
                        2<span className="text-xs font-semibold ml-0.5">行</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 px-1">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200">
                      シートにない曲: <strong>570曲</strong>
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200">
                      同じ曲が重複: <strong>1行</strong>（1つでも所持なら所持扱い）
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                      判別できない行: <strong>3行</strong>
                    </span>
                  </div>
                </div>
              </CatalogCard>

              {/* 14. 複数シート自動検出失敗時の案内バナー */}
              <CatalogCard
                index={14}
                badge="Step 2 案内"
                badgeTone="sky"
                title="複数シートの自動検出に失敗した場合の案内バナー"
                description="Googleスプレッドシートの本文取得には成功したものの、シート一覧だけ取得できなかった場合に表示される案内。"
                onOpenModal={() => openScenario('dup-and-tabs-failed')}
              >
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-start gap-2 leading-relaxed">
                  <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    複数シートの自動検出ができなかったため、先頭シートを読み込みました。別シートを取り込みたい場合は、ブラウザで目的のシートを開いた状態のURLをコピーして貼り付けてください。
                  </span>
                </div>
              </CatalogCard>

              {/* 15. 所持チェック列未検出警告バナー */}
              <CatalogCard
                index={15}
                badge="Step 2 警告"
                badgeTone="amber"
                title="所持チェック列未検出警告バナー（2列以上）"
                description="2列以上あるシートで所持チェック列が自動判別できず、「全曲所持にする」へフォールバックした場合の警告。"
                onOpenModal={() => openScenario('no-owned-col')}
              >
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>所持チェック列を自動検出できませんでした。</strong>
                    現在は「チェック欄なし（全曲を所持にする）」設定になっています。チェック欄があるシートの場合は、下の設定から「所持チェックが入っている列」を選択してください。
                  </span>
                </div>
              </CatalogCard>

              {/* 16. 一致0曲エラー */}
              <CatalogCard
                index={16}
                badge="Step 2 エラー"
                badgeTone="rose"
                title="一致0曲エラー"
                description="読み込んだシートから1曲も楽曲マスターと一致しなかった場合のエラー表示。"
                onOpenModal={() => openScenario('zero-match')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    一致する楽曲が0曲です。上の「読み込み設定を変更」からシート・曲名列・見出し行の設定を見直してください。
                  </span>
                </div>
              </CatalogCard>

              {/* 17. Step 2 大量データ：見つからない行・判別できない行・手動置き換え済み一覧 */}
              <CatalogCard
                index={17}
                badge="Step 2 ページ切替・手動設定"
                badgeTone="amber"
                title="見つからない行・判別できない行（20件/ページ）＋任意ページ選択＋手動設定"
                description="11_大量データ相当（見つからない行55件・判別できない行55件）。20件/ページのページ切り替え、候補置き換え、判別できない行の3択（全設定済み時の緑表示含む）を実際に操作できます。"
                onOpenModal={() => openScenario('bulk-step2')}
              >
                <div className="space-y-3">
                  {/* スキップ一覧（20件/ページ＋3択手動選択＋全設定済み色切替） */}
                  {(() => {
                    const resolvedCount = Object.keys(catalogSkippedOverrides).length;
                    const remainingSkipped = Math.max(0, catalogSkippedRows.length - resolvedCount);
                    const allResolved = catalogSkippedRows.length > 0 && remainingSkipped === 0;
                    return (
                      <div
                        className={`rounded-xl border overflow-hidden ${
                          allResolved
                            ? 'border-emerald-200 bg-emerald-50/40'
                            : 'border-amber-200 bg-amber-50/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-black/5">
                          <button
                            type="button"
                            onClick={() => setCatalogShowSkipped((v) => !v)}
                            className={`flex-1 min-h-[36px] flex items-center justify-between gap-2 text-xs font-bold text-left cursor-pointer ${
                              allResolved ? 'text-emerald-800' : 'text-amber-800'
                            }`}
                          >
                            <span>
                              {allResolved
                                ? `所持・未所持を判別できなかった行（全${catalogSkippedRows.length}行 設定済み）`
                                : `所持・未所持を判別できなかった行を確認・設定（未設定 ${remainingSkipped}行 / 全${catalogSkippedRows.length}行）`}
                            </span>
                            {catalogShowSkipped ? (
                              <ChevronUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 shrink-0" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (allResolved) {
                                setCatalogSkippedOverrides({});
                              } else {
                                const allOwned: Record<number, boolean> = {};
                                catalogSkippedRows.forEach((s) => {
                                  allOwned[s.rowNumber] = true;
                                });
                                setCatalogSkippedOverrides(allOwned);
                              }
                            }}
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            {allResolved ? 'すべて「変更しない」に戻す' : 'すべて「所持」にする'}
                          </button>
                        </div>
                    {catalogShowSkipped && (() => {
                      const totalSkipped = catalogSkippedRows.length;
                      const totalSkippedPages = Math.max(
                        1,
                        Math.ceil(totalSkipped / STEP2_LIST_PAGE_SIZE)
                      );
                      const safeSkippedPage = Math.min(catalogSkippedPage, totalSkippedPages);
                      const startIdx = (safeSkippedPage - 1) * STEP2_LIST_PAGE_SIZE;
                      const pagedSkipped = catalogSkippedRows.slice(
                        startIdx,
                        startIdx + STEP2_LIST_PAGE_SIZE
                      );
                      const endNum = Math.min(startIdx + STEP2_LIST_PAGE_SIZE, totalSkipped);
                      return (
                        <div className="px-3 pb-3 space-y-2 text-xs text-amber-900 border-t border-amber-200/70 pt-2.5 max-h-80 overflow-y-auto">
                          {pagedSkipped.map((s) => {
                            const overrideVal = catalogSkippedOverrides[s.rowNumber];
                            const currentMode: 'skip' | 'owned' | 'unowned' =
                              overrideVal === true
                                ? 'owned'
                                : overrideVal === false
                                ? 'unowned'
                                : 'skip';
                            return (
                              <div
                                key={`${s.rowNumber}-${s.matchedTitle}`}
                                className="bg-white px-2.5 py-2 rounded-xl border border-amber-200/70 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0 flex items-center gap-1.5">
                                    <span className="font-mono text-amber-600 shrink-0">
                                      {s.rowNumber}行目:
                                    </span>
                                    <span className="truncate font-semibold text-slate-800">
                                      {s.matchedTitle}
                                    </span>
                                  </div>
                                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-mono text-[11px] shrink-0">
                                    記入: {s.rawOwned}
                                  </span>
                                </div>
                                <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg text-[11px] font-bold">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCatalogSkippedOverrides((prev) => {
                                        const next = { ...prev };
                                        delete next[s.rowNumber];
                                        return next;
                                      })
                                    }
                                    className={`min-h-[34px] py-1 px-2 rounded-md transition-colors cursor-pointer ${
                                      currentMode === 'skip'
                                        ? 'bg-amber-500 text-white shadow-xs'
                                        : 'text-slate-600 hover:bg-white/70'
                                    }`}
                                  >
                                    変更しない
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCatalogSkippedOverrides((prev) => ({
                                        ...prev,
                                        [s.rowNumber]: true,
                                      }))
                                    }
                                    className={`min-h-[34px] py-1 px-2 rounded-md transition-colors cursor-pointer ${
                                      currentMode === 'owned'
                                        ? 'bg-emerald-600 text-white shadow-xs'
                                        : 'text-slate-600 hover:bg-white/70'
                                    }`}
                                  >
                                    所持にする
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCatalogSkippedOverrides((prev) => ({
                                        ...prev,
                                        [s.rowNumber]: false,
                                      }))
                                    }
                                    className={`min-h-[34px] py-1 px-2 rounded-md transition-colors cursor-pointer ${
                                      currentMode === 'unowned'
                                        ? 'bg-slate-700 text-white shadow-xs'
                                        : 'text-slate-600 hover:bg-white/70'
                                    }`}
                                  >
                                    未所持にする
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                          <ImportPagination
                            currentPage={safeSkippedPage}
                            totalPages={totalSkippedPages}
                            startItem={startIdx + 1}
                            endItem={endNum}
                            unitLabel="行"
                            tone="amber"
                            onPageChange={(nextPage) => setCatalogSkippedPage(nextPage)}
                          />
                        </div>
                      );
                    })()}
                      </div>
                    );
                  })()}

                  {/* 手動で置き換え済みの楽曲一覧（本番と同一UI） */}
                  {Object.keys(catalogOverrides).length > 0 && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                      <div className="text-xs font-bold text-emerald-800">
                        手動で置き換えた楽曲（{Object.keys(catalogOverrides).length}件・取り込み対象）
                      </div>
                      <div className="space-y-1.5">
                        {Object.entries(catalogOverrides).map(([rawTitle, recId]) => {
                          const targetRec = ALL_RECORDS.find((r) => r.id === recId);
                          return (
                            <div
                              key={rawTitle}
                              className="flex items-center justify-between gap-2 bg-white px-3 py-1.5 rounded-lg border border-emerald-200/80 text-xs"
                            >
                              <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                                <span className="text-slate-500 truncate max-w-[160px]">
                                  {rawTitle}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span className="font-bold text-emerald-800 truncate">
                                  {targetRec?.title ?? recId}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setCatalogOverrides((prev) => {
                                    const next = { ...prev };
                                    delete next[rawTitle];
                                    return next;
                                  })
                                }
                                className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0 cursor-pointer"
                              >
                                解除
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 未一致50件上限＋部分一致候補＆検索置き換えUI */}
                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setCatalogShowUnmatched((v) => !v)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-amber-800 hover:bg-amber-100/50 transition-colors cursor-pointer"
                    >
                      <span>
                        曲名が見つからなかった行を確認・置き換え（{catalogUnmatchedRows.length}行）
                      </span>
                      {catalogShowUnmatched ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                    {catalogShowUnmatched && (() => {
                      const totalUnmatched = catalogUnmatchedRows.length;
                      const totalUnmatchedPages = Math.max(
                        1,
                        Math.ceil(totalUnmatched / STEP2_LIST_PAGE_SIZE)
                      );
                      const safeUnmatchedPage = Math.min(catalogUnmatchedPage, totalUnmatchedPages);
                      const startIdx = (safeUnmatchedPage - 1) * STEP2_LIST_PAGE_SIZE;
                      const pagedUnmatched = catalogUnmatchedRows.slice(
                        startIdx,
                        startIdx + STEP2_LIST_PAGE_SIZE
                      );
                      const endNum = Math.min(startIdx + STEP2_LIST_PAGE_SIZE, totalUnmatched);
                      return (
                        <div className="px-3 pb-3 space-y-2 text-xs text-amber-900 border-t border-amber-200/70 pt-2.5 max-h-96 overflow-y-auto">
                          {pagedUnmatched.map((u) => {
                          const isEditing = catalogEditingTitle === u.rawTitle;
                          const assignedId = catalogOverrides[u.rawTitle];
                          return (
                            <div
                              key={`${u.rowNumber}-${u.rawTitle}`}
                              className="rounded-xl bg-white border border-amber-200/80 overflow-hidden"
                            >
                              <div className="px-3 py-2 flex items-center justify-between gap-2">
                                <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-amber-600 shrink-0">
                                    {u.rowNumber}行目:
                                  </span>
                                  <span className="font-semibold text-slate-800 truncate">
                                    {u.rawTitle}
                                  </span>
                                  {u.flag === 'owned' ? (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold shrink-0">
                                      所持
                                    </span>
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 text-[11px] font-bold shrink-0">
                                      未所持
                                    </span>
                                  )}
                                  {assignedId && (
                                    <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[11px] font-bold shrink-0">
                                      割当済
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditing) {
                                      setCatalogEditingTitle(null);
                                      setCatalogOverrideSearch('');
                                    } else {
                                      setCatalogEditingTitle(u.rawTitle);
                                      setCatalogOverrideSearch('');
                                    }
                                  }}
                                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 transition-colors cursor-pointer ${
                                    isEditing
                                      ? 'bg-slate-200 text-slate-700'
                                      : 'bg-[#33ccbb]/15 text-[#0d9488] hover:bg-[#33ccbb]/25'
                                  }`}
                                >
                                  {isEditing ? '閉じる' : '曲を置き換える'}
                                </button>
                              </div>

                              {isEditing && (
                                <div className="px-3 py-3 bg-slate-50 border-t border-slate-200/80 space-y-3">
                                  <div className="space-y-1.5">
                                    <div className="text-xs font-bold text-slate-600">
                                      部分一致の候補曲（タップで置き換え）
                                    </div>
                                    {catalogEditingCandidates.length > 0 ? (
                                      <div className="flex flex-wrap gap-2">
                                        {catalogEditingCandidates.map((cand) => (
                                          <button
                                            key={cand.id}
                                            type="button"
                                            onClick={() => {
                                              setCatalogOverrides((prev) => ({
                                                ...prev,
                                                [u.rawTitle]: cand.id,
                                              }));
                                              setCatalogEditingTitle(null);
                                            }}
                                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white hover:bg-[#33ccbb]/10 border border-slate-200 hover:border-[#33ccbb] text-xs font-semibold text-slate-700 flex items-center gap-1 transition-colors cursor-pointer"
                                          >
                                            <span>{cand.title}</span>
                                            <span className="text-[11px] text-slate-400">
                                              ({UNIT_METAS[cand.unit]?.shortName ?? ''})
                                            </span>
                                          </button>
                                        ))}
                                      </div>
                                    ) : (
                                      <p className="text-xs text-slate-400">
                                        部分一致する候補が見つかりませんでした。下の検索ボックスから探してください。
                                      </p>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="relative">
                                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                      <input
                                        type="text"
                                        value={catalogOverrideSearch}
                                        onChange={(e) => setCatalogOverrideSearch(e.target.value)}
                                        placeholder="曲名・よみがなで検索して置き換え先を選択..."
                                        className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                                      />
                                    </div>
                                    {catalogOverrideSearch.trim() && (
                                      <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                                        {catalogEditingSearchResults.length > 0 ? (
                                          catalogEditingSearchResults.map((rec) => (
                                            <button
                                              key={rec.id}
                                              type="button"
                                              onClick={() => {
                                                setCatalogOverrides((prev) => ({
                                                  ...prev,
                                                  [u.rawTitle]: rec.id,
                                                }));
                                                setCatalogEditingTitle(null);
                                                setCatalogOverrideSearch('');
                                              }}
                                              className="w-full min-h-[40px] px-3 py-2 text-left hover:bg-[#33ccbb]/10 flex items-center justify-between gap-2 transition-colors cursor-pointer text-xs"
                                            >
                                              <span className="font-semibold text-slate-800 truncate">
                                                {rec.title}
                                              </span>
                                              <span className="text-[11px] text-slate-400 shrink-0">
                                                {UNIT_METAS[rec.unit]?.shortName ?? ''}
                                              </span>
                                            </button>
                                          ))
                                        ) : (
                                          <div className="p-3 text-center text-xs text-slate-400">
                                            該当する楽曲が見つかりませんでした
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                        <ImportPagination
                          currentPage={safeUnmatchedPage}
                          totalPages={totalUnmatchedPages}
                          startItem={startIdx + 1}
                          endItem={endNum}
                          unitLabel="行"
                          tone="amber"
                          onPageChange={(nextPage) => {
                            setCatalogUnmatchedPage(nextPage);
                            setCatalogEditingTitle(null);
                            setCatalogOverrideSearch('');
                          }}
                        />
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </CatalogCard>

              {/* 18. Step 3 反映方法の選択（3択ラジオカード） */}
              <CatalogCard
                index={18}
                badge="Step 3 反映方法"
                badgeTone="emerald"
                title="反映方法の選択（3択ラジオカード）"
                description="Step 3 で選ぶ3つの反映方式（初期値は「追加のみ」）。タップで選択状態を切り替えられます。"
                onOpenModal={() => openScenario('step3-overwrite-all')}
              >
                <div className="space-y-2">
                  <label
                    className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                      catalogApplyMode === 'merge'
                        ? 'border-[#33ccbb] bg-[#33ccbb]/5'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="catalog-apply-mode"
                        checked={catalogApplyMode === 'merge'}
                        onChange={() => setCatalogApplyMode('merge')}
                        className="mt-0.5 w-4 h-4 text-[#0d9488] focus:ring-[#33ccbb]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                          <span>追加のみ（今のチェックを残して追加）</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">
                            安全・おすすめ
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          現在の所持チェックはすべて残し、取り込みデータで「所持」の曲だけを追加チェックします。
                        </p>
                      </div>
                    </div>
                  </label>

                  <label
                    className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                      catalogApplyMode === 'overwrite_matched'
                        ? 'border-[#33ccbb] bg-[#33ccbb]/5'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="catalog-apply-mode"
                        checked={catalogApplyMode === 'overwrite_matched'}
                        onChange={() => setCatalogApplyMode('overwrite_matched')}
                        className="mt-0.5 w-4 h-4 text-[#0d9488] focus:ring-[#33ccbb]"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800">
                          一致曲のみ上書き（シートにない新曲等は維持）
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          シートに載っている曲だけ所持／未所持を上書き反映し、シートに無い曲（最新曲など）は現在の状態を維持します。
                        </p>
                      </div>
                    </div>
                  </label>

                  <label
                    className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                      catalogApplyMode === 'overwrite_all'
                        ? 'border-rose-400 bg-rose-50/40'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="catalog-apply-mode"
                        checked={catalogApplyMode === 'overwrite_all'}
                        onChange={() => setCatalogApplyMode('overwrite_all')}
                        className="mt-0.5 w-4 h-4 text-rose-600 focus:ring-rose-400"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800">
                          すべて入れ替え（今のチェックをリセットして反映）
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          シートに載っていない曲も含め全曲を一度未所持に戻し、取り込みデータで所持の曲のみチェックします。
                        </p>
                      </div>
                    </div>
                  </label>
                </div>
              </CatalogCard>

              {/* 19. Step 3 警告：すべて入れ替え時のシート外所持曲解除 */}
              <CatalogCard
                index={19}
                badge="Step 3 警告"
                badgeTone="rose"
                title="すべて入れ替え時のシート外所持曲解除（赤い注意バナー）"
                description="「すべて入れ替え」選択時、シートに載っていない現在所持済みの曲が解除される場合に表示される注意バナー。"
                onOpenModal={() => openScenario('step3-overwrite-all')}
              >
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>注意：</strong>シートに載っていない楽曲のうち、現在所持チェックが入っている{' '}
                    <strong>10曲</strong>{' '}
                    が未所持（解除）になります。残したい場合は「一致曲のみ上書き」または「追加のみ」をお選びください。
                  </span>
                </div>
              </CatalogCard>

              {/* 20. Step 3 大量データ：変更プレビュー 50曲/ページ */}
              <CatalogCard
                index={20}
                badge="Step 3 大量データ上限"
                badgeTone="sky"
                title="変更プレビューのページ切り替え（変更 → 全曲 → 所持 → 未所持 タブ）"
                description="120曲の新規所持差分を生成し、50曲/ページのページ切り替え（任意ページ選択対応）とタブ切替・検索を確認できます。"
                onOpenModal={() => openScenario('bulk-step3')}
              >
                <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                  <div className="p-3 bg-slate-50/80 border-b border-slate-200/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="text-xs font-bold text-slate-700">
                        各楽曲のチェック状況プレビュー
                      </div>
                      <div className="text-xs text-slate-500">
                        該当 {filteredCatalogDiffItems.length} 曲
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1 bg-slate-200/70 p-1 rounded-xl text-[11px] sm:text-xs font-bold">
                      {[
                        {
                          id: 'changed' as const,
                          label: '変更',
                          count: catalogBulkDiff.addedCount + catalogBulkDiff.removedCount,
                        },
                        {
                          id: 'all' as const,
                          label: '全曲',
                          count: ALL_RECORDS.length,
                        },
                        {
                          id: 'owned' as const,
                          label: '所持',
                          count: catalogBulkDiff.nextOwnedCount,
                        },
                        {
                          id: 'unowned' as const,
                          label: '未所持',
                          count: ALL_RECORDS.length - catalogBulkDiff.nextOwnedCount,
                        },
                      ].map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setCatalogDiffTab(t.id);
                            setCatalogDiffPage(1);
                          }}
                          className={`min-h-[38px] py-1 px-1 rounded-lg transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center sm:gap-0.5 leading-tight ${
                            catalogDiffTab === t.id
                              ? 'bg-white text-[#0d9488] shadow-xs'
                              : 'text-slate-600 hover:text-slate-800'
                          }`}
                        >
                          <span className="whitespace-nowrap">{t.label}</span>
                          <span className="tabular-nums text-[10px] sm:text-xs opacity-90">
                            ({t.count})
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={catalogDiffSearch}
                        onChange={(e) => {
                          setCatalogDiffSearch(e.target.value);
                          setCatalogDiffPage(1);
                        }}
                        placeholder="曲名・よみがなで確認したい曲を検索..."
                        className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                      />
                    </div>
                  </div>

                  {(() => {
                    const totalDiff = filteredCatalogDiffItems.length;
                    const totalDiffPages = Math.max(
                      1,
                      Math.ceil(totalDiff / STEP3_DIFF_PAGE_SIZE)
                    );
                    const safeDiffPage = Math.min(catalogDiffPage, totalDiffPages);
                    const diffStartIdx = (safeDiffPage - 1) * STEP3_DIFF_PAGE_SIZE;
                    const pagedDiffItems = filteredCatalogDiffItems.slice(
                      diffStartIdx,
                      diffStartIdx + STEP3_DIFF_PAGE_SIZE
                    );
                    const diffEndNum = Math.min(diffStartIdx + STEP3_DIFF_PAGE_SIZE, totalDiff);
                    return (
                      <>
                        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                          {totalDiff === 0 ? (
                            <div className="p-6 text-center text-xs text-slate-400">
                              該当する楽曲がありません。
                            </div>
                          ) : (
                            pagedDiffItems.map((item) => {
                              const unitShort = UNIT_METAS[item.record.unit]?.shortName ?? '';
                              return (
                                <div
                                  key={item.record.id}
                                  className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                                    item.status === 'added'
                                      ? 'bg-emerald-50/40'
                                      : item.status === 'removed'
                                      ? 'bg-rose-50/40'
                                      : ''
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-4 h-4 rounded-md flex items-center justify-center shrink-0 border ${
                                        item.afterOwned
                                          ? 'bg-[#33ccbb] border-[#33ccbb] text-white'
                                          : 'bg-white border-slate-300 text-transparent'
                                      }`}
                                      aria-hidden="true"
                                    >
                                      <Check className="w-3 h-3 stroke-[3]" />
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-semibold text-slate-800 truncate">
                                        {item.record.title}
                                      </div>
                                      <div className="text-[11px] text-slate-400">{unitShort}</div>
                                    </div>
                                  </div>

                                  <div className="shrink-0">
                                    {item.status === 'added' && (
                                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
                                        未所持 → 所持
                                      </span>
                                    )}
                                    {item.status === 'removed' && (
                                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200">
                                        所持 → 未所持
                                      </span>
                                    )}
                                    {item.status === 'kept_owned' && (
                                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200/70">
                                        所持（維持）
                                      </span>
                                    )}
                                    {item.status === 'kept_unowned' && (
                                      <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                                        未所持
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                        {totalDiffPages > 1 && (
                          <div className="px-3 pb-2.5 bg-slate-50/80 border-t border-slate-200/80">
                            <ImportPagination
                              currentPage={safeDiffPage}
                              totalPages={totalDiffPages}
                              startItem={diffStartIdx + 1}
                              endItem={diffEndNum}
                              unitLabel="曲"
                              tone="slate"
                              onPageChange={(nextPage) => setCatalogDiffPage(nextPage)}
                            />
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </CatalogCard>

              {/* 21. 誤閉じ防止確認ダイアログ */}
              <CatalogCard
                index={21}
                badge="確認ダイアログ"
                badgeTone="amber"
                title="誤閉じ防止確認ダイアログ（「取り込み画面を閉じますか？」）"
                description="Step 2/3 または手動置き換え済みの状態で背景クリック・✕ボタン・Escを押した際の確認オーバーレイ。"
                onOpenModal={() => openScenario('close-confirm')}
              >
                <div className="rounded-2xl bg-slate-900/45 p-4 flex items-center justify-center">
                  <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-sm w-full p-5 space-y-4">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <h4 className="font-bold text-sm text-slate-800">
                          取り込み画面を閉じますか？
                        </h4>
                        <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                          読み込み済みのデータや手動で置き換えた楽曲の設定は破棄されます（現在の所持チェックは変更されません）。
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openScenario('close-confirm')}
                        className="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                      >
                        作業を続ける
                      </button>
                      <button
                        type="button"
                        onClick={() => openScenario('close-confirm')}
                        className="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
                      >
                        破棄して閉じる
                      </button>
                    </div>
                  </div>
                </div>
              </CatalogCard>

              {/* 22. 適用後の30秒Undoトーストバー */}
              <CatalogCard
                index={22}
                badge="適用後トースト"
                badgeTone="slate"
                title="適用後の30秒Undoトーストバー"
                description="取り込み適用後に画面下部へ30秒間固定表示されるスナックバー。右上のボタンで画面下部の固定表示も確認できます。"
                onOpenModal={() => openScenario('undo-toast')}
                actionLabel="画面下部に実物を表示"
              >
                <div className="flex justify-center py-2">
                  <div className="bg-slate-900/95 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-xs border border-slate-700/60 max-w-xl w-full">
                    <span className="flex-1 leading-snug break-words">
                      取り込み（追加のみ）を適用しました（所持: 15曲 → 135曲）
                      <span className="text-slate-300 ml-1 whitespace-nowrap tabular-nums">
                        （残り30秒）
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => openScenario('undo-toast')}
                      className="min-h-[36px] px-3.5 py-1.5 bg-[#33ccbb] hover:bg-[#2cb3a5] text-slate-900 font-bold rounded-xl flex items-center gap-1.5 transition-colors shrink-0 shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>元に戻す</span>
                    </button>
                    <button
                      type="button"
                      aria-label="閉じる"
                      className="min-w-[32px] min-h-[32px] text-slate-400 hover:text-white flex items-center justify-center rounded-lg cursor-pointer shrink-0"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              </CatalogCard>
            </div>
          )}

          {/* ==================== 実物モーダル再現モード ==================== */}
          {galleryMode === 'modal' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200 text-xs text-slate-600 leading-relaxed">
                各シナリオのボタンを押すと、本物の <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-800">CsvImportModal</code>（または画面下部のUndoトーストバー）をダミーデータ付きで即座に開きます。適用操作を行っても本番用の <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-800">localStorage</code> は変更されません。
              </div>

              <div
                className={`grid gap-3 ${
                  previewWidth === 'mobile' ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {scenarios.map((scenario) => (
                  <div
                    key={scenario.id}
                    className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-col justify-between gap-3 shadow-xs hover:border-[#33ccbb]/70 transition-colors"
                  >
                    <div className="space-y-1.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-bold ${BADGE_CLASSES[scenario.badgeTone]}`}
                      >
                        {scenario.badge}
                      </span>
                      <h2 className="text-sm font-bold text-slate-800">{scenario.title}</h2>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {scenario.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openScenario(scenario.id)}
                      className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer active:scale-98"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>
                        {scenario.isUndoToast ? 'Undoトーストを表示' : '本物のモーダルで開く'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 本物の CsvImportModal（シナリオ選択時に key を変えてクリーンにマウント） */}
      {activeScenario && !activeScenario.isUndoToast && (
        <CsvImportModal
          key={activeScenario.id}
          isOpen
          onClose={() => setActiveScenarioId(null)}
          records={ALL_RECORDS}
          currentOwnedMap={mockOwnedMap}
          onApplyImport={handleApplyMockImport}
          devPreset={activeScenario.preset}
        />
      )}

      {/* 本物と同一の 30秒 Undo スナックバー */}
      {undoToast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-in slide-in-from-bottom-5 duration-200 w-[92vw] max-w-xl">
          <div className="bg-slate-900/95 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-xs border border-slate-700/60">
            <span className="flex-1 leading-snug break-words">
              {undoToast.message}
              <span className="text-slate-300 ml-1 whitespace-nowrap tabular-nums">
                （残り{undoToast.remainingSec}秒）
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setMockOwnedMap(undoToast.backup);
                setUndoToast(null);
                if (undoTimerRef.current) clearInterval(undoTimerRef.current);
              }}
              className="min-h-[36px] px-3.5 py-1.5 bg-[#33ccbb] hover:bg-[#2cb3a5] text-slate-900 font-bold rounded-xl flex items-center gap-1.5 transition-colors shrink-0 shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>元に戻す</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUndoToast(null);
                if (undoTimerRef.current) clearInterval(undoTimerRef.current);
              }}
              aria-label="閉じる"
              className="min-w-[32px] min-h-[32px] text-slate-400 hover:text-white flex items-center justify-center rounded-lg cursor-pointer shrink-0"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default DevCsvImportGallery;
