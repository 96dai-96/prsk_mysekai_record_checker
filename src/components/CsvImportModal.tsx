import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  FileSpreadsheet,
  Upload,
  X,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  Link2,
  ClipboardPaste,
  Loader2,
  Search,
  Check,
  SlidersHorizontal,
} from 'lucide-react';
import type { RecordItem } from '../types/record';
import { UNIT_METAS } from '../types/record';
import {
  parseDelimitedTextWithRowNumbers,
  detectImportColumns,
  evaluateCsvImport,
  buildAppliedOwnedMap,
  buildImportDiffItems,
  hasExtractableSongs,
  findCandidateRecordsForUnmatched,
  searchRecordsByQuery,
  parseOwnedFlag,
  decodeUploadedFile,
  decodeXlsxFile,
  isXlsxFileName,
  validateImportFileName,
  isValidGoogleSheetUrlInput,
  type CsvImportApplyMode,
} from '../utils/csvImportUtils';
import { useBodyScrollLock } from '../utils/useBodyScrollLock';
import { ImportPagination } from './ImportPagination';

/** 開発用UIカタログ（DevCsvImportGallery）から初期状態を注入するためのプリセット */
export interface CsvImportDevPreset {
  /** 初期表示ステップ（1〜3） */
  initialStep?: 1 | 2 | 3;
  /** Step 1 のテキスト欄初期値、または Step 2/3 生成元のCSVテキスト */
  initialRawText?: string;
  /** Step 1 のURL欄初期値 */
  initialSheetUrl?: string;
  /** Step 1 のエラーメッセージ初期値 */
  initialErrorMsg?: string | null;
  /** 複数シートタブのモック一覧 */
  initialSheetTabs?: { name: string; gid: string }[];
  /** 選択中シートタブの gid */
  initialActiveSheetGid?: string | null;
  /** タブ一覧取得失敗バナー表示フラグ */
  initialTabsFetchFailed?: boolean;
  /** タブ切替時にモックCSVを返すハンドラ（指定時は /api/fetch-sheet へ通信しない） */
  onMockFetchSheetTab?: (gid: string) => { csv: string; gid: string } | null;
  /** Step 3 の初期適用モード */
  initialApplyMode?: CsvImportApplyMode;
  /** 初期状態で未一致一覧を展開するか */
  initialShowUnmatchedList?: boolean;
  /** 初期状態でスキップ一覧を展開するか */
  initialShowSkippedList?: boolean;
  /** 初期状態で誤閉じ防止確認ダイアログを表示するか */
  initialShowCloseConfirm?: boolean;
}

interface CsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: RecordItem[];
  currentOwnedMap: Record<string, boolean>;
  onApplyImport: (nextOwnedMap: Record<string, boolean>, summaryText: string) => void;
  /** 開発用UIカタログからシナリオ状態を直接開くためのオプショナル設定 */
  devPreset?: CsvImportDevPreset;
}

type Step = 1 | 2 | 3;
type DiffFilterTab = 'changed' | 'all' | 'owned' | 'unowned';

/** Step 2（未一致・スキップ行）の1ページ表示件数（操作UIがあるため抑えめに設定） */
const STEP2_LIST_PAGE_SIZE = 20;
/** Step 3（各楽曲チェック状況プレビュー）の1ページ表示件数 */
const STEP3_DIFF_PAGE_SIZE = 50;
const GOOGLE_SHEET_URL_REGEX = /https:\/\/docs\.google\.com\/spreadsheets\/[^\s"'<>]+/i;

/** 開発用プリセットから初期ステートを計算する（useEffect 内の同期 setState を避けるため） */
function computeInitialDevState(
  devPreset: CsvImportDevPreset | undefined,
  records: RecordItem[]
) {
  if (!devPreset) {
    return {
      step: 1 as Step,
      rawText: '',
      sheetUrl: '',
      sheetTabs: [] as { name: string; gid: string }[],
      activeSheetGid: null as string | null,
      tabsFetchFailed: false,
      errorMsg: null as string | null,
      showCloseConfirm: false,
      parsedRows: [] as string[][],
      parsedRowNumbers: [] as number[],
      hasHeader: true,
      titleColIndex: 0,
      ownedColIndex: -1,
      ownedColumnNotFound: false,
      showImportSettings: false,
      showUnmatchedList: false,
      showSkippedList: false,
      applyMode: 'merge' as CsvImportApplyMode,
    };
  }

  const targetStep: Step = devPreset.initialStep ?? 1;
  const rawText = devPreset.initialRawText ?? '';
  let parsedRows: string[][] = [];
  let parsedRowNumbers: number[] = [];
  let hasHeader = true;
  let titleColIndex = 0;
  let ownedColIndex = -1;
  let ownedColumnNotFound = false;
  let showImportSettings = false;
  let resolvedStep: Step = targetStep;

  if (targetStep >= 2 && rawText) {
    const parsedWithLineNumbers = parseDelimitedTextWithRowNumbers(rawText, undefined, records);
    if (parsedWithLineNumbers.length > 0) {
      parsedRows = parsedWithLineNumbers.map((r) => r.cells);
      parsedRowNumbers = parsedWithLineNumbers.map((r) => r.rowNumber);
      const suggestion = detectImportColumns(parsedRows, records);
      const initialPreview = evaluateCsvImport(
        parsedRows,
        { ...suggestion, rowNumbers: parsedRowNumbers },
        records
      );
      const initialMatched =
        initialPreview.matchedOwned.length + initialPreview.matchedUnowned.length;
      hasHeader = suggestion.hasHeader;
      titleColIndex = suggestion.titleColIndex;
      ownedColIndex = suggestion.ownedColIndex;
      ownedColumnNotFound = suggestion.ownedColumnNotFound;
      showImportSettings = initialMatched === 0 || suggestion.ownedColumnNotFound;
    } else {
      resolvedStep = 1;
    }
  } else {
    resolvedStep = 1;
  }

  return {
    step: resolvedStep,
    rawText,
    sheetUrl: devPreset.initialSheetUrl ?? '',
    sheetTabs: devPreset.initialSheetTabs ?? [],
    activeSheetGid: devPreset.initialActiveSheetGid ?? null,
    tabsFetchFailed: Boolean(devPreset.initialTabsFetchFailed),
    errorMsg: devPreset.initialErrorMsg ?? null,
    showCloseConfirm: Boolean(devPreset.initialShowCloseConfirm),
    parsedRows,
    parsedRowNumbers,
    hasHeader,
    titleColIndex,
    ownedColIndex,
    ownedColumnNotFound,
    showImportSettings,
    showUnmatchedList: Boolean(devPreset.initialShowUnmatchedList),
    showSkippedList: Boolean(devPreset.initialShowSkippedList),
    applyMode: devPreset.initialApplyMode ?? ('merge' as CsvImportApplyMode),
  };
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  isOpen,
  onClose,
  records,
  currentOwnedMap,
  onApplyImport,
  devPreset,
}) => {
  const initialDev = useMemo(
    () => computeInitialDevState(devPreset, records),
    // 初回マウント時の初期化専用（シナリオ切替時は呼び出し側で key を変更する）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [step, setStep] = useState<Step>(initialDev.step);
  const [rawText, setRawText] = useState(initialDev.rawText);
  const [fileName, setFileName] = useState<string | null>(null);
  const [sheetUrl, setSheetUrl] = useState(initialDev.sheetUrl);
  const [sheetTabs, setSheetTabs] = useState<{ name: string; gid: string }[]>(
    initialDev.sheetTabs
  );
  const [activeSheetGid, setActiveSheetGid] = useState<string | null>(initialDev.activeSheetGid);
  const [localSheetCsvMap, setLocalSheetCsvMap] = useState<Record<string, string>>({});
  const [tabsFetchFailed, setTabsFetchFailed] = useState(initialDev.tabsFetchFailed);
  const [isFetchingSheet, setIsFetchingSheet] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [fetchProgressText, setFetchProgressText] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialDev.errorMsg);
  const [showCloseConfirm, setShowCloseConfirm] = useState(initialDev.showCloseConfirm);

  // パース済み行（元シート行番号付き）と列設定
  const [parsedRows, setParsedRows] = useState<string[][]>(initialDev.parsedRows);
  const [parsedRowNumbers, setParsedRowNumbers] = useState<number[]>(initialDev.parsedRowNumbers);
  const [hasHeader, setHasHeader] = useState(initialDev.hasHeader);
  const [titleColIndex, setTitleColIndex] = useState(initialDev.titleColIndex);
  const [ownedColIndex, setOwnedColIndex] = useState(initialDev.ownedColIndex);
  const [ownedColumnNotFound, setOwnedColumnNotFound] = useState(initialDev.ownedColumnNotFound);
  const [showImportSettings, setShowImportSettings] = useState(initialDev.showImportSettings);
  const [showUnmatchedList, setShowUnmatchedList] = useState(initialDev.showUnmatchedList);
  const [showSkippedList, setShowSkippedList] = useState(initialDev.showSkippedList);
  const [unmatchedPage, setUnmatchedPage] = useState(1);
  const [skippedPage, setSkippedPage] = useState(1);
  const [manualTitleOverrides, setManualTitleOverrides] = useState<Record<string, string>>({});
  const [manualOwnedOverrides, setManualOwnedOverrides] = useState<Record<number, boolean>>({});
  const [editingUnmatchedTitle, setEditingUnmatchedTitle] = useState<string | null>(null);
  const [overrideSearchQuery, setOverrideSearchQuery] = useState('');

  // Step 3: 適用方式（安全のため初期値はマージ） & 各楽曲チェック状況確認ビュー
  const [applyMode, setApplyMode] = useState<CsvImportApplyMode>(initialDev.applyMode);
  const [diffTab, setDiffTab] = useState<DiffFilterTab>('changed');
  const [diffSearch, setDiffSearch] = useState('');
  const [diffPage, setDiffPage] = useState(1);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useBodyScrollLock(isOpen);

  const resetAndClose = useCallback(() => {
    setStep(1);
    setRawText('');
    setFileName(null);
    setSheetUrl('');
    setSheetTabs([]);
    setActiveSheetGid(null);
    setLocalSheetCsvMap({});
    setTabsFetchFailed(false);
    setIsFetchingSheet(false);
    setIsReadingFile(false);
    setFetchProgressText(null);
    setErrorMsg(null);
    setShowCloseConfirm(false);
    setParsedRows([]);
    setParsedRowNumbers([]);
    setOwnedColumnNotFound(false);
    setShowImportSettings(false);
    setShowUnmatchedList(false);
    setShowSkippedList(false);
    setUnmatchedPage(1);
    setSkippedPage(1);
    setManualTitleOverrides({});
    setManualOwnedOverrides({});
    setEditingUnmatchedTitle(null);
    setOverrideSearchQuery('');
    setApplyMode('merge');
    setDiffTab('changed');
    setDiffSearch('');
    setDiffPage(1);
    onClose();
  }, [onClose]);

  // Step 2/3 や手動置き換えがある場合は誤操作防止の確認を挟む
  const requestClose = useCallback(() => {
    if (isFetchingSheet) return;
    const hasProgress =
      step >= 2 || Object.keys(manualTitleOverrides).length > 0;
    if (hasProgress) {
      setShowCloseConfirm(true);
      return;
    }
    resetAndClose();
  }, [isFetchingSheet, step, manualTitleOverrides, resetAndClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showCloseConfirm) {
          setShowCloseConfirm(false);
        } else {
          requestClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, showCloseConfirm, requestClose]);

  // テキスト欄にスプレッドシートURLが誤って貼り付けられた場合の自動検知
  const detectedUrlInTextarea = useMemo(() => {
    const trimmed = rawText.trim();
    if (!trimmed) return null;
    const lineCount = trimmed.split(/\r\n|\n|\r/).length;
    if (lineCount > 3) return null;
    const match = trimmed.match(GOOGLE_SHEET_URL_REGEX);
    return match ? match[0] : null;
  }, [rawText]);

  // パースして Step 2 へ進む共通処理
  const parseAndProceedToStep2 = useCallback(
    (text: string, source: 'url' | 'text' | 'file') => {
      setErrorMsg(null);
      const parsedWithLineNumbers = parseDelimitedTextWithRowNumbers(text, undefined, records);
      if (parsedWithLineNumbers.length === 0) {
        setErrorMsg(
          source === 'url'
            ? 'シート内に取り込めるデータ行が見つかりませんでした。別のシートまたは共有設定をご確認ください。'
            : '取り込めるデータ行が見つかりませんでした。入力内容やファイル形式をご確認ください。'
        );
        return;
      }

      const rows = parsedWithLineNumbers.map((r) => r.cells);
      const rowNumbers = parsedWithLineNumbers.map((r) => r.rowNumber);
      const suggestion = detectImportColumns(rows, records);
      const initialPreview = evaluateCsvImport(
        rows,
        { ...suggestion, rowNumbers },
        records
      );
      const initialMatched =
        initialPreview.matchedOwned.length + initialPreview.matchedUnowned.length;

      setParsedRows(rows);
      setParsedRowNumbers(rowNumbers);
      setHasHeader(suggestion.hasHeader);
      setTitleColIndex(suggestion.titleColIndex);
      setOwnedColIndex(suggestion.ownedColIndex);
      setOwnedColumnNotFound(suggestion.ownedColumnNotFound);
      // 自動抽出失敗（0曲）または所持列未検出（2列以上なのに-1）の場合は設定パネルを自動で開く
      setShowImportSettings(initialMatched === 0 || suggestion.ownedColumnNotFound);
      setShowUnmatchedList(false);
      setShowSkippedList(false);
      setUnmatchedPage(1);
      setSkippedPage(1);
      setManualTitleOverrides({});
      setManualOwnedOverrides({});
      setEditingUnmatchedTitle(null);
      setOverrideSearchQuery('');
      setStep(2);
    },
    [records]
  );

  // Googleスプレッドシート共有URLから直接取得して Step 2 へ遷移（タブ切替にも共用）
  const handleFetchGoogleSheet = async (overrideGid?: string, explicitUrl?: string) => {
    // 開発用モックタブ切替ハンドラがある場合はネットワーク通信せず即時切替する
    if (overrideGid && devPreset?.onMockFetchSheetTab) {
      const mocked = devPreset.onMockFetchSheetTab(overrideGid);
      if (mocked) {
        setActiveSheetGid(mocked.gid);
        setRawText(mocked.csv);
        parseAndProceedToStep2(mocked.csv, 'url');
        return;
      }
    }

    const trimmed = (explicitUrl ?? sheetUrl).trim();
    if (!trimmed) {
      setErrorMsg('Googleスプレッドシートの共有URLを入力してください。');
      return;
    }
    if (!isValidGoogleSheetUrlInput(trimmed)) {
      setErrorMsg(
        'GoogleスプレッドシートのURL形式が正しくありません。「https://docs.google.com/spreadsheets/d/...」のURLを貼り付けてください。'
      );
      return;
    }

    setIsFetchingSheet(true);
    setFetchProgressText(overrideGid ? 'シートを切り替え中...' : 'シートを取得中...');
    setErrorMsg(null);

    const requestSheet = async (gid?: string, skipTabsFetch = false) => {
      const res = await fetch('/api/fetch-sheet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: trimmed,
          ...(gid ? { gid } : {}),
          ...(skipTabsFetch ? { skipTabsFetch: true } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.csv !== 'string') {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'スプレッドシートの取得に失敗しました。URLと共有設定をご確認ください。'
        );
      }
      return data as {
        csv: string;
        gid?: string | null;
        hasExplicitGid?: boolean;
        tabs?: { name: string; gid: string }[];
        tabsFetchFailed?: boolean;
      };
    };

    try {
      // 手動タブ切替時は既にタブ一覧を保持しているため htmlview 再取得をスキップ
      const firstData = await requestSheet(overrideGid, Boolean(overrideGid));
      const allTabs = Array.isArray(firstData.tabs) ? firstData.tabs : [];

      if (!overrideGid) {
        setSheetTabs(allTabs);
        setTabsFetchFailed(Boolean(firstData.tabsFetchFailed));
      }

      let selectedCsv = firstData.csv;
      let selectedGid = typeof firstData.gid === 'string' ? firstData.gid : null;

      // 初回URL取り込み時、取得したシートで抽出できなければ1枚目から順に未確認タブを自動走査
      const shouldScanTabs =
        !overrideGid &&
        allTabs.length > 1 &&
        !hasExtractableSongs(firstData.csv, records);

      if (shouldScanTabs) {
        const MAX_SCAN_TABS = 15;
        const remainingTabs = allTabs
          .filter((tab) => tab.gid !== selectedGid)
          .slice(0, MAX_SCAN_TABS - 1);

        for (let i = 0; i < remainingTabs.length; i++) {
          const tab = remainingTabs[i];
          setFetchProgressText(
            `シートを探索中 (${i + 2}/${Math.min(allTabs.length, MAX_SCAN_TABS)}): ${tab.name}`
          );
          try {
            // 2タブ目以降は skipTabsFetch: true で htmlview の重複取得を防止
            const candidate = await requestSheet(tab.gid, true);
            if (hasExtractableSongs(candidate.csv, records)) {
              selectedCsv = candidate.csv;
              selectedGid = tab.gid;
              break;
            }
          } catch {
            // 個別タブの取得失敗時は次のタブへ進む
          }
        }
      }

      setActiveSheetGid(selectedGid);
      setLocalSheetCsvMap({});
      // URL取得したCSV全文が「戻る」後の下部テキスト欄に残らないようクリア
      setRawText('');
      setFileName(null);
      parseAndProceedToStep2(selectedCsv, 'url');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '通信エラーが発生しました。時間をおいて再度お試しください。'
      );
    } finally {
      setIsFetchingSheet(false);
      setFetchProgressText(null);
    }
  };

  // クリップボードからワンタップ貼り付け
  const handlePasteFromClipboard = async () => {
    setErrorMsg(null);
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      setErrorMsg(
        'お使いのブラウザはワンタップ貼り付けに未対応です。下の入力欄へ直接貼り付けてください。'
      );
      return;
    }
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setErrorMsg(
          'クリップボードにテキストがありませんでした。スプレッドシートでコピーしてからお試しください。'
        );
        return;
      }
      setRawText(clipText);
      setFileName(null);
      setSheetTabs([]);
      setActiveSheetGid(null);
      setLocalSheetCsvMap({});
      setTabsFetchFailed(false);
    } catch {
      setErrorMsg(
        'クリップボードの読み取りが許可されませんでした。下の入力欄を長押しして貼り付けてください。'
      );
    }
  };

  // ファイル読み込み処理（拡張子・バイナリ検証＋.xlsx複数シート対応＋UTF-8 / Shift-JIS 自動判別）
  const handleFileSelected = async (file: File) => {
    setErrorMsg(null);
    const fileNameError = validateImportFileName(file.name);
    if (fileNameError) {
      setErrorMsg(fileNameError);
      return;
    }

    // Excel（.xlsx）ファイルの場合は動的インポートで全シート読み込み＆自動走査
    if (isXlsxFileName(file.name)) {
      setIsReadingFile(true);
      try {
        const { sheets } = await decodeXlsxFile(file);
        const tabs = sheets.map((s, idx) => ({ name: s.name, gid: String(idx) }));
        const csvMap: Record<string, string> = {};
        sheets.forEach((s, idx) => {
          csvMap[String(idx)] = s.csv;
        });

        // 1枚目から順に自動走査し、最初に抽出可能なシートを採用
        let selectedIdx = 0;
        for (let i = 0; i < sheets.length; i++) {
          if (hasExtractableSongs(sheets[i].csv, records)) {
            selectedIdx = i;
            break;
          }
        }

        const selectedGid = String(selectedIdx);
        setSheetTabs(tabs);
        setLocalSheetCsvMap(csvMap);
        setActiveSheetGid(selectedGid);
        setTabsFetchFailed(false);
        setFileName(file.name);
        setRawText('');
        parseAndProceedToStep2(sheets[selectedIdx].csv, 'file');
      } catch (err) {
        setErrorMsg(
          err instanceof Error && err.message
            ? err.message
            : 'Excelファイル（.xlsx）の読み込みに失敗しました。'
        );
      } finally {
        setIsReadingFile(false);
      }
      return;
    }

    setIsReadingFile(true);
    try {
      const decoded = await decodeUploadedFile(file);
      if (!decoded.trim()) {
        setErrorMsg('選択されたファイルの内容が空です。');
        return;
      }
      setRawText(decoded);
      setFileName(file.name);
      setSheetTabs([]);
      setActiveSheetGid(null);
      setLocalSheetCsvMap({});
      setTabsFetchFailed(false);
      // .xlsx と同様にファイル選択直後に Step 2 へ自動遷移
      parseAndProceedToStep2(decoded, 'file');
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'ファイルの読み込みに失敗しました。Excel（.xlsx）または CSV / TSV ファイルを選択してください。'
      );
    } finally {
      setIsReadingFile(false);
    }
  };

  const hasLoadedLocalXlsx =
    activeSheetGid !== null &&
    Object.prototype.hasOwnProperty.call(localSheetCsvMap, activeSheetGid);

  // Step 1 フッターの「次へ」：テキスト・読み込み済み .xlsx・URL の順で Step 2 へ遷移
  const handleStep1Next = () => {
    if (rawText.trim()) {
      parseAndProceedToStep2(rawText, fileName ? 'file' : 'text');
    } else if (hasLoadedLocalXlsx && activeSheetGid !== null) {
      parseAndProceedToStep2(localSheetCsvMap[activeSheetGid], 'file');
    } else if (sheetUrl.trim()) {
      void handleFetchGoogleSheet();
    }
  };

  // 列見出し一覧
  const columnHeaders = useMemo(() => {
    if (parsedRows.length === 0) return [];
    const colCount = parsedRows.reduce((max, row) => Math.max(max, row.length), 0);
    const firstRow = parsedRows[0] || [];
    return Array.from({ length: colCount }, (_, idx) => {
      const raw = (firstRow[idx] || '').trim();
      return hasHeader && raw ? `${raw}（列${idx + 1}）` : `列 ${idx + 1}`;
    });
  }, [parsedRows, hasHeader]);

  // 判定不能だった元の行一覧（手動設定後も同じ位置で 所持 / 未所持 / スキップ を切り替えられるよう保持）
  const rawSkippedRows = useMemo(() => {
    if (parsedRows.length === 0) return [];
    return evaluateCsvImport(
      parsedRows,
      {
        hasHeader,
        titleColIndex,
        ownedColIndex,
        manualTitleOverrides,
        rowNumbers: parsedRowNumbers,
      },
      records
    ).skippedRows;
  }, [
    parsedRows,
    parsedRowNumbers,
    hasHeader,
    titleColIndex,
    ownedColIndex,
    manualTitleOverrides,
    records,
  ]);

  // プレビュー評価結果（手動の曲名置き換え・所持状態設定を反映）
  const preview = useMemo(() => {
    if (parsedRows.length === 0) return null;
    return evaluateCsvImport(
      parsedRows,
      {
        hasHeader,
        titleColIndex,
        ownedColIndex,
        manualTitleOverrides,
        manualOwnedOverrides,
        rowNumbers: parsedRowNumbers,
      },
      records
    );
  }, [
    parsedRows,
    parsedRowNumbers,
    hasHeader,
    titleColIndex,
    ownedColIndex,
    manualTitleOverrides,
    manualOwnedOverrides,
    records,
  ]);

  const handleSetSkippedOwnedOverride = (rowNumber: number, value: boolean | null) => {
    setManualOwnedOverrides((prev) => {
      if (value === null) {
        const next = { ...prev };
        delete next[rowNumber];
        return next;
      }
      return { ...prev, [rowNumber]: value };
    });
  };

  const recordById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records]
  );

  // 未一致曲の置き換えパネル用：部分一致候補＆検索結果
  const editingCandidates = useMemo(() => {
    if (!editingUnmatchedTitle) return [];
    return findCandidateRecordsForUnmatched(editingUnmatchedTitle, records, 5);
  }, [editingUnmatchedTitle, records]);

  const editingSearchResults = useMemo(() => {
    if (!overrideSearchQuery.trim()) return [];
    return searchRecordsByQuery(overrideSearchQuery, records, 15);
  }, [overrideSearchQuery, records]);

  const handleAssignOverride = (rawTitle: string, recordId: string) => {
    setManualTitleOverrides((prev) => ({
      ...prev,
      [rawTitle]: recordId,
    }));
    setEditingUnmatchedTitle(null);
    setOverrideSearchQuery('');
  };

  const handleRemoveOverride = (rawTitle: string) => {
    setManualTitleOverrides((prev) => {
      const next = { ...prev };
      delete next[rawTitle];
      return next;
    });
  };

  // サンプル表示用の先頭5行
  const sampleRows = useMemo(() => {
    const startIdx = hasHeader ? 1 : 0;
    return parsedRows.slice(startIdx, startIdx + 5);
  }, [parsedRows, hasHeader]);

  const currentOwnedCount = useMemo(
    () => Object.values(currentOwnedMap).filter(Boolean).length,
    [currentOwnedMap]
  );

  // シートに含まれない曲数＆そのうち現在所持している曲数（完全置換時の警告用）
  const missingFromSheetStats = useMemo(() => {
    if (!preview) return { totalMissing: 0, ownedMissing: 0 };
    let totalMissing = 0;
    let ownedMissing = 0;
    for (const rec of records) {
      if (!(rec.id in preview.matchedMap)) {
        totalMissing++;
        if (currentOwnedMap[rec.id]) ownedMissing++;
      }
    }
    return { totalMissing, ownedMissing };
  }, [preview, records, currentOwnedMap]);

  // 適用後の想定所持マップと曲数・各曲の差分一覧
  const appliedResult = useMemo(() => {
    if (!preview) return null;
    const nextMap = buildAppliedOwnedMap(currentOwnedMap, preview.matchedMap, applyMode);
    const nextOwnedCount = Object.values(nextMap).filter(Boolean).length;
    const diffItems = buildImportDiffItems(records, currentOwnedMap, nextMap);

    let addedCount = 0;
    let removedCount = 0;
    for (const item of diffItems) {
      if (item.status === 'added') addedCount++;
      else if (item.status === 'removed') removedCount++;
    }

    return { nextMap, nextOwnedCount, diffItems, addedCount, removedCount };
  }, [preview, currentOwnedMap, applyMode, records]);

  // Step 3 の確認一覧（タブ＋検索絞り込み）
  const filteredDiffItems = useMemo(() => {
    if (!appliedResult) return [];
    const q = diffSearch.trim().toLowerCase();

    return appliedResult.diffItems.filter((item) => {
      if (diffTab === 'changed' && item.status !== 'added' && item.status !== 'removed') {
        return false;
      }
      if (diffTab === 'owned' && !item.afterOwned) {
        return false;
      }
      if (diffTab === 'unowned' && item.afterOwned) {
        return false;
      }

      if (q) {
        const titleMatch = item.record.title.toLowerCase().includes(q);
        const readingMatch = item.record.reading.toLowerCase().includes(q);
        if (!titleMatch && !readingMatch) return false;
      }

      return true;
    });
  }, [appliedResult, diffTab, diffSearch]);

  const handleConfirmApply = () => {
    if (!preview || !appliedResult) return;
    const modeLabel =
      applyMode === 'merge'
        ? '追加のみ'
        : applyMode === 'overwrite_matched'
        ? '一致曲のみ上書き'
        : '完全置換';
    const summaryText = `取り込み（${modeLabel}）を適用しました（所持: ${currentOwnedCount}曲 → ${appliedResult.nextOwnedCount}曲）`;
    onApplyImport(appliedResult.nextMap, summaryText);
    resetAndClose();
  };

  if (!isOpen) return null;

  const totalMatched = preview
    ? preview.matchedOwned.length + preview.matchedUnowned.length
    : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs"
      onClick={requestClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden relative"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-import-modal-title"
      >
        {/* 固定ヘッダー */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600 shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="csv-import-modal-title"
                className="font-bold text-[13px] sm:text-base leading-tight text-slate-800"
              >
                スプレッドシート・CSVから一括取り込み
              </h3>
              <p className="text-xs text-slate-500">
                ステップ {step} / 3：
                {step === 1
                  ? 'データ入力'
                  : step === 2
                  ? '読み取り結果の確認'
                  : '反映方法の選択と適用'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer shrink-0"
            aria-label="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ステップインジケーター */}
        <div className="px-5 pt-3 pb-2 bg-white border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2 text-xs font-bold">
            {[
              { num: 1, label: '1. データ入力' },
              { num: 2, label: '2. 読み取り結果' },
              { num: 3, label: '3. 反映して適用' },
            ].map((s) => (
              <div
                key={s.num}
                className={`flex-1 text-center py-1.5 rounded-lg border transition-colors ${
                  step === s.num
                    ? 'bg-[#33ccbb]/10 border-[#33ccbb]/40 text-[#0d9488]'
                    : step > s.num
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-50 border-slate-200 text-slate-400'
                }`}
              >
                {s.label}
              </div>
            ))}
          </div>
        </div>

        {/* スクロール可能なボディ */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4 overscroll-contain">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* ==================== Step 1 ==================== */}
          {step === 1 && (
            <>
              {/* 方法1：GoogleスプレッドシートURLから直接取り込み（スマホ推奨） */}
              <div className="p-4 rounded-2xl bg-emerald-50/60 border border-emerald-200/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-emerald-900">
                    <Link2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>GoogleスプレッドシートのURLから取り込む</span>
                  </div>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                    スマホおすすめ
                  </span>
                </div>
                <p className="text-xs text-emerald-800/90 leading-relaxed">
                  ダウンロード不要です。スプレッドシートの共有設定を<strong>「リンクを知っている全員（閲覧者）」</strong>にしてURLを貼り付けてください（※取り込み完了後に「制限付き」へ戻せます）。
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    value={sheetUrl}
                    onChange={(e) => {
                      setSheetUrl(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="flex-1 min-h-[40px] rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                  />
                  <button
                    type="button"
                    onClick={() => void handleFetchGoogleSheet()}
                    disabled={isFetchingSheet || !sheetUrl.trim()}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                  >
                    {isFetchingSheet ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{fetchProgressText || '取得中...'}</span>
                      </>
                    ) : (
                      <>
                        <span>URLから取り込む</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-400">
                <div className="h-px bg-slate-200 flex-1" />
                <span>またはファイル・コピー貼り付け</span>
                <div className="h-px bg-slate-200 flex-1" />
              </div>

              {/* 方法2：テキスト直接貼り付け（ワンタップ貼付ボタン付き） */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label
                    htmlFor="csv-raw-textarea"
                    className="block text-xs font-bold text-slate-700"
                  >
                    スプレッドシートからコピーしたテキストを貼り付け
                  </label>
                  <button
                    type="button"
                    onClick={() => void handlePasteFromClipboard()}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[#0d9488]" />
                    <span>クリップボードから貼り付け</span>
                  </button>
                </div>
                <textarea
                  id="csv-raw-textarea"
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    if (fileName) setFileName(null);
                    setSheetTabs([]);
                    setActiveSheetGid(null);
                    setLocalSheetCsvMap({});
                    setTabsFetchFailed(false);
                    setErrorMsg(null);
                  }}
                  rows={4}
                  placeholder={'例:\n楽曲名,所持\nTell Your World,TRUE\nメルト,○\n初音ミクの消失,FALSE'}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40 focus:border-[#33ccbb]"
                />

                {/* テキスト欄にスプレッドシートURLが貼られた場合のワンタップ救済バナー */}
                {detectedUrlInTextarea && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span className="text-xs font-bold text-emerald-900">
                      GoogleスプレッドシートのURLが貼り付けられています
                    </span>
                    <button
                      type="button"
                      disabled={isFetchingSheet}
                      onClick={() => {
                        setSheetUrl(detectedUrlInTextarea);
                        setRawText('');
                        void handleFetchGoogleSheet(undefined, detectedUrlInTextarea);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>このURLから直接取り込む</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 方法3：ファイルドラッグ＆ドロップ */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) {
                    void handleFileSelected(file);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-4 min-h-[56px] flex items-center justify-center text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-[#33ccbb] bg-[#33ccbb]/5'
                    : 'border-slate-300 hover:border-[#33ccbb] hover:bg-slate-50/80'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/tab-separated-values,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      void handleFileSelected(file);
                    }
                    e.target.value = '';
                  }}
                />
                <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-700">
                  {isReadingFile ? (
                    <>
                      <Loader2 className="w-4 h-4 text-[#0d9488] animate-spin shrink-0" />
                      <span>ファイルを読み込み中...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>
                        {fileName
                          ? `選択中: ${fileName}`
                          : 'Excel（.xlsx）・CSVファイルを選択・ドロップ'}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* 正確なプライバシー表記 */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-slate-500 text-xs flex items-start gap-2 leading-relaxed">
                <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  ファイル・貼り付けは端末内だけで処理されます。URLから取り込む場合も取得のため一時的に通信しますが、データは一切保存されません。
                </span>
              </div>
            </>
          )}

          {/* ==================== Step 2 ==================== */}
          {step === 2 && preview && (
            <>
              {/* リアルタイム照合結果サマリー */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl p-2.5 sm:p-3 bg-emerald-50 border border-emerald-200/80 text-center">
                  <div className="text-[11px] sm:text-xs font-bold text-emerald-700 whitespace-nowrap">
                    一致（所持）
                  </div>
                  <div className="text-lg sm:text-xl font-extrabold text-emerald-800 mt-0.5 tabular-nums">
                    {preview.matchedOwned.length}
                    <span className="text-xs font-semibold ml-0.5">曲</span>
                  </div>
                </div>
                <div className="rounded-2xl p-2.5 sm:p-3 bg-slate-50 border border-slate-200 text-center">
                  <div className="text-[11px] sm:text-xs font-bold text-slate-600 whitespace-nowrap">
                    一致（未所持）
                  </div>
                  <div className="text-lg sm:text-xl font-extrabold text-slate-800 mt-0.5 tabular-nums">
                    {preview.matchedUnowned.length}
                    <span className="text-xs font-semibold ml-0.5">曲</span>
                  </div>
                </div>
                <div className="rounded-2xl p-2.5 sm:p-3 bg-amber-50 border border-amber-200/80 text-center">
                  <div className="text-[11px] sm:text-xs font-bold text-amber-700 whitespace-nowrap">
                    未一致
                  </div>
                  <div className="text-lg sm:text-xl font-extrabold text-amber-800 mt-0.5 tabular-nums">
                    {preview.unmatchedRows.length}
                    <span className="text-xs font-semibold ml-0.5">行</span>
                  </div>
                </div>
              </div>

              {/* 補足メトリクス（重複行・判定不能スキップ行・シート未掲載曲） */}
              {(preview.duplicateCount > 0 ||
                preview.skippedRows.length > 0 ||
                missingFromSheetStats.totalMissing > 0) && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 px-1">
                  {missingFromSheetStats.totalMissing > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200">
                      シート未掲載: <strong>{missingFromSheetStats.totalMissing}曲</strong>
                    </span>
                  )}
                  {preview.duplicateCount > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 border border-sky-200">
                      重複行: <strong>{preview.duplicateCount}行</strong>（所持優先で統合）
                    </span>
                  )}
                  {preview.skippedRows.length > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                      読み飛ばした行: <strong>{preview.skippedRows.length}行</strong>
                    </span>
                  )}
                </div>
              )}

              {/* タブ一覧取得失敗時の案内 */}
              {tabsFetchFailed && (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-start gap-2 leading-relaxed">
                  <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <span>
                    複数シートの自動検出ができなかったため、先頭シートを読み込みました。別シートを取り込みたい場合は、ブラウザで目的のシートを開いた状態のURLをコピーして貼り付けてください。
                  </span>
                </div>
              )}

              {/* 所持列未検出時の警告（2列以上なのに -1 にフォールバックした場合） */}
              {ownedColumnNotFound && ownedColIndex < 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>所持チェック列を自動検出できませんでした。</strong>
                    現在は「チェック欄なし（全曲を所持にする）」設定になっています。チェック欄があるシートの場合は、下の設定から「所持チェックが入っている列」を選択してください。
                  </span>
                </div>
              )}

              {/* シートタブ選択 & 列の指定（1つの開閉ボタンに集約） */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowImportSettings((v) => !v)}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-100/80 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <SlidersHorizontal className="w-4 h-4 text-[#0d9488] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-700">
                        読み込み設定を変更（{sheetTabs.length > 1 ? 'シート・' : ''}列の指定）
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {sheetTabs.length > 1 && (
                          <span>
                            シート:{' '}
                            {sheetTabs.find((t) => t.gid === activeSheetGid)?.name ??
                              sheetTabs[0]?.name}
                            {' / '}
                          </span>
                        )}
                        曲名: {columnHeaders[titleColIndex] ?? `列 ${titleColIndex + 1}`} / 所持:{' '}
                        {ownedColIndex < 0
                          ? '全曲所持にする'
                          : (columnHeaders[ownedColIndex] ?? `列 ${ownedColIndex + 1}`)}
                      </div>
                    </div>
                  </div>
                  {showImportSettings ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {showImportSettings && (
                  <div className="p-4 pt-3 border-t border-slate-200/80 bg-white space-y-3.5">
                    {sheetTabs.length > 1 && (
                      <div className="bg-emerald-50/70 rounded-xl p-3 border border-emerald-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                          <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>読み込むシート</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label="読み込むシート"
                            value={activeSheetGid ?? sheetTabs[0]?.gid ?? ''}
                            disabled={isFetchingSheet}
                            onChange={(e) => {
                              const nextGid = e.target.value;
                              if (!nextGid) return;
                              if (Object.prototype.hasOwnProperty.call(localSheetCsvMap, nextGid)) {
                                setActiveSheetGid(nextGid);
                                parseAndProceedToStep2(localSheetCsvMap[nextGid], 'file');
                              } else {
                                void handleFetchGoogleSheet(nextGid);
                              }
                            }}
                            className="min-h-[38px] rounded-xl border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                          >
                            {sheetTabs.map((tab) => (
                              <option key={tab.gid} value={tab.gid}>
                                {tab.name}
                              </option>
                            ))}
                          </select>
                          {isFetchingSheet && (
                            <Loader2 className="w-4 h-4 text-emerald-600 animate-spin shrink-0" />
                          )}
                        </div>
                      </div>
                    )}

                    <div className="space-y-3">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-xs font-bold text-slate-700">列の指定</span>
                        <label className="inline-flex items-center gap-2 min-h-[36px] text-xs text-slate-600 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={hasHeader}
                            onChange={(e) => {
                              setHasHeader(e.target.checked);
                              setManualOwnedOverrides({});
                              setUnmatchedPage(1);
                              setSkippedPage(1);
                            }}
                            className="w-4 h-4 rounded border-slate-300 text-[#0d9488] focus:ring-[#33ccbb]"
                          />
                          <span>1行目を見出し（項目名）として除外する</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="csv-title-col"
                            className="block text-xs font-bold text-slate-600 mb-1"
                          >
                            曲名が入っている列
                          </label>
                          <select
                            id="csv-title-col"
                            value={titleColIndex}
                            onChange={(e) => {
                              setTitleColIndex(Number(e.target.value));
                              // 曲名列を変更したら古い手動置き換え・手動チェック設定・ページ番号をリセット
                              setManualTitleOverrides({});
                              setManualOwnedOverrides({});
                              setUnmatchedPage(1);
                              setSkippedPage(1);
                              setEditingUnmatchedTitle(null);
                              setOverrideSearchQuery('');
                            }}
                            className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                          >
                            {columnHeaders.map((label, idx) => (
                              <option key={idx} value={idx}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="csv-owned-col"
                            className="block text-xs font-bold text-slate-600 mb-1"
                          >
                            所持チェックが入っている列
                          </label>
                          <select
                            id="csv-owned-col"
                            value={ownedColIndex}
                            onChange={(e) => {
                              setOwnedColIndex(Number(e.target.value));
                              setManualOwnedOverrides({});
                              setSkippedPage(1);
                            }}
                            className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                          >
                            <option value={-1}>
                              チェック欄なし（全曲を所持にする）
                            </option>
                            {columnHeaders.map((label, idx) => (
                              <option key={idx} value={idx}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* データ先頭プレビュー表（9列目以降の選択列も含めて横スクロール表示） */}
              {(() => {
                const baseIndices = columnHeaders.slice(0, 20).map((_, idx) => idx);
                const extraIndices = [titleColIndex, ownedColIndex].filter(
                  (idx) => idx >= 20 && idx < columnHeaders.length
                );
                const previewColIndices = Array.from(new Set([...baseIndices, ...extraIndices])).sort(
                  (a, b) => a - b
                );
                return (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-500">
                      読み込みデータ先頭プレビュー（最大5行）
                    </div>
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-100 text-slate-600">
                            {previewColIndices.map((idx) => (
                              <th
                                key={idx}
                                className={`px-2.5 py-2 border-b border-slate-200 whitespace-nowrap font-bold ${
                                  idx === titleColIndex
                                    ? 'bg-[#33ccbb]/15 text-[#0d9488]'
                                    : idx === ownedColIndex
                                    ? 'bg-emerald-100/80 text-emerald-800'
                                    : ''
                                }`}
                              >
                                {columnHeaders[idx]}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sampleRows.map((row, rIdx) => (
                            <tr key={rIdx} className="border-b last:border-b-0 border-slate-100">
                              {previewColIndices.map((cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`px-2.5 py-2 whitespace-nowrap max-w-[180px] truncate ${
                                    cIdx === titleColIndex
                                      ? 'bg-[#33ccbb]/5 font-semibold text-slate-800'
                                      : cIdx === ownedColIndex
                                      ? 'bg-emerald-50/50 font-medium text-emerald-700'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  {row[cIdx] ?? ''}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* 判定不能でスキップされた行の折りたたみ一覧（手動で 所持 / 未所持 / スキップ を選択可能） */}
              {rawSkippedRows.length > 0 && (() => {
                const allSkippedResolved = preview.skippedRows.length === 0;
                return (
                  <div
                    className={`rounded-xl border overflow-hidden ${
                      allSkippedResolved
                        ? 'border-emerald-200 bg-emerald-50/40'
                        : 'border-amber-200 bg-amber-50/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setShowSkippedList((v) => !v)}
                      className={`w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold transition-colors cursor-pointer ${
                        allSkippedResolved
                          ? 'text-emerald-800 hover:bg-emerald-100/50'
                          : 'text-amber-800 hover:bg-amber-100/50'
                      }`}
                    >
                      <span className="text-left">
                        {allSkippedResolved
                          ? `所持・未所持を判別できなかった行（全${rawSkippedRows.length}行 設定済み）`
                          : `所持・未所持を判別できなかった行を確認・設定（残りスキップ ${preview.skippedRows.length}行 / 全${rawSkippedRows.length}行）`}
                      </span>
                      {showSkippedList ? (
                        <ChevronUp className="w-4 h-4 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 shrink-0" />
                      )}
                    </button>
                  {showSkippedList && (() => {
                    const totalSkipped = rawSkippedRows.length;
                    const totalSkippedPages = Math.max(
                      1,
                      Math.ceil(totalSkipped / STEP2_LIST_PAGE_SIZE)
                    );
                    const safeSkippedPage = Math.min(skippedPage, totalSkippedPages);
                    const startIdx = (safeSkippedPage - 1) * STEP2_LIST_PAGE_SIZE;
                    const pagedSkipped = rawSkippedRows.slice(
                      startIdx,
                      startIdx + STEP2_LIST_PAGE_SIZE
                    );
                    const endNum = Math.min(startIdx + STEP2_LIST_PAGE_SIZE, totalSkipped);
                    return (
                      <div className="px-3 pb-3 space-y-2 text-xs text-amber-900 border-t border-amber-200/70 pt-2.5">
                        {pagedSkipped.map((s) => {
                          const overrideVal = manualOwnedOverrides[s.rowNumber];
                          const currentMode: 'skip' | 'owned' | 'unowned' =
                            overrideVal === true
                              ? 'owned'
                              : overrideVal === false
                              ? 'unowned'
                              : 'skip';
                          return (
                            <div
                              key={`${s.rowNumber}-${s.rawTitle}`}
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
                                  値: {s.rawOwned}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg text-[11px] font-bold">
                                <button
                                  type="button"
                                  onClick={() => handleSetSkippedOwnedOverride(s.rowNumber, null)}
                                  className={`min-h-[34px] py-1 px-2 rounded-md transition-colors cursor-pointer ${
                                    currentMode === 'skip'
                                      ? 'bg-amber-500 text-white shadow-xs'
                                      : 'text-slate-600 hover:bg-white/70'
                                  }`}
                                >
                                  スキップ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSetSkippedOwnedOverride(s.rowNumber, true)}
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
                                  onClick={() => handleSetSkippedOwnedOverride(s.rowNumber, false)}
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
                          onPageChange={(nextPage) => setSkippedPage(nextPage)}
                        />
                      </div>
                    );
                  })()}
                  </div>
                );
              })()}

              {/* 手動で置き換え済みの楽曲一覧 */}
              {Object.keys(manualTitleOverrides).length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                  <div className="text-xs font-bold text-emerald-800">
                    手動で置き換えた楽曲（{Object.keys(manualTitleOverrides).length}件・取り込み対象）
                  </div>
                  <div className="space-y-1.5">
                    {Object.entries(manualTitleOverrides).map(([rawTitle, recId]) => {
                      const targetRec = recordById.get(recId);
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
                            onClick={() => handleRemoveOverride(rawTitle)}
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

              {/* 未一致行の折りたたみ詳細（楽曲名の置き換えに対応） */}
              {preview.unmatchedRows.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowUnmatchedList((v) => !v)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-amber-800 hover:bg-amber-100/50 transition-colors cursor-pointer"
                  >
                    <span>
                      未一致の行を確認・楽曲を置き換える（{preview.unmatchedRows.length}行）
                    </span>
                    {showUnmatchedList ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  {showUnmatchedList && (() => {
                    const totalUnmatched = preview.unmatchedRows.length;
                    const totalUnmatchedPages = Math.max(
                      1,
                      Math.ceil(totalUnmatched / STEP2_LIST_PAGE_SIZE)
                    );
                    const safeUnmatchedPage = Math.min(unmatchedPage, totalUnmatchedPages);
                    const startIdx = (safeUnmatchedPage - 1) * STEP2_LIST_PAGE_SIZE;
                    const pagedUnmatched = preview.unmatchedRows.slice(
                      startIdx,
                      startIdx + STEP2_LIST_PAGE_SIZE
                    );
                    const endNum = Math.min(startIdx + STEP2_LIST_PAGE_SIZE, totalUnmatched);
                    return (
                      <div className="px-3 pb-3 space-y-2 text-xs text-amber-900 border-t border-amber-200/70 pt-2.5">
                        {pagedUnmatched.map((u) => {
                        const isEditing = editingUnmatchedTitle === u.rawTitle;
                        const flag = ownedColIndex < 0 ? 'owned' : parseOwnedFlag(u.rawOwned);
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
                                {flag === 'owned' && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold shrink-0">
                                    所持
                                  </span>
                                )}
                                {flag === 'unowned' && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 text-[11px] font-bold shrink-0">
                                    未所持
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                aria-label={isEditing ? '置き換え検索を閉じる' : undefined}
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingUnmatchedTitle(null);
                                    setOverrideSearchQuery('');
                                  } else {
                                    setEditingUnmatchedTitle(u.rawTitle);
                                    setOverrideSearchQuery('');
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
                                  {editingCandidates.length > 0 ? (
                                    <div className="flex flex-wrap gap-2">
                                      {editingCandidates.map((cand) => (
                                        <button
                                          key={cand.id}
                                          type="button"
                                          onClick={() => handleAssignOverride(u.rawTitle, cand.id)}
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
                                      value={overrideSearchQuery}
                                      onChange={(e) => setOverrideSearchQuery(e.target.value)}
                                      placeholder="曲名・よみがなで検索して置き換え先を選択..."
                                      className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                                    />
                                  </div>
                                  {overrideSearchQuery.trim() && (
                                    <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                                      {editingSearchResults.length > 0 ? (
                                        editingSearchResults.map((rec) => (
                                          <button
                                            key={rec.id}
                                            type="button"
                                            onClick={() =>
                                              handleAssignOverride(u.rawTitle, rec.id)
                                            }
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
                            setUnmatchedPage(nextPage);
                            setEditingUnmatchedTitle(null);
                            setOverrideSearchQuery('');
                          }}
                        />
                      </div>
                    );
                  })()}
                </div>
              )}

              {totalMatched === 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    一致する楽曲が0曲です。上の「読み込み設定を変更」からシート・曲名列・見出し行の設定を見直してください。
                  </span>
                </div>
              )}
            </>
          )}

          {/* ==================== Step 3 ==================== */}
          {step === 3 && preview && appliedResult && (
            <>
              {/* 反映方法の選択（3択・安全のため初期値はマージ） */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-700">
                  反映方法を選択してください
                </div>

                {/* 1. マージ（初期値・安全） */}
                <label
                  className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                    applyMode === 'merge'
                      ? 'border-[#33ccbb] bg-[#33ccbb]/5'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="csv-apply-mode"
                      checked={applyMode === 'merge'}
                      onChange={() => setApplyMode('merge')}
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

                {/* 2. 一致曲のみ上書き */}
                <label
                  className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                    applyMode === 'overwrite_matched'
                      ? 'border-[#33ccbb] bg-[#33ccbb]/5'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="csv-apply-mode"
                      checked={applyMode === 'overwrite_matched'}
                      onChange={() => setApplyMode('overwrite_matched')}
                      className="mt-0.5 w-4 h-4 text-[#0d9488] focus:ring-[#33ccbb]"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800">
                        一致曲のみ上書き（シート未掲載の新曲等は維持）
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        シートに載っている曲だけ所持／未所持を上書き反映し、シートに無い曲（最新曲など）は現在の状態を維持します。
                      </p>
                    </div>
                  </div>
                </label>

                {/* 3. 完全置換 */}
                <label
                  className={`block p-3 rounded-2xl border-2 cursor-pointer transition-all ${
                    applyMode === 'overwrite_all'
                      ? 'border-rose-400 bg-rose-50/40'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="csv-apply-mode"
                      checked={applyMode === 'overwrite_all'}
                      onChange={() => setApplyMode('overwrite_all')}
                      className="mt-0.5 w-4 h-4 text-rose-600 focus:ring-rose-400"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800">
                        完全置換（全曲をリセットして置き換え）
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        シートに載っていない曲も含め全曲を一度未所持に戻し、取り込みデータで所持の曲のみチェックします。
                      </p>
                    </div>
                  </div>
                </label>
              </div>

              {/* 完全置換時にシート未掲載の所持曲が解除される場合の明示警告 */}
              {applyMode === 'overwrite_all' && missingFromSheetStats.ownedMissing > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>
                    <strong>注意：</strong>シートに載っていない楽曲のうち、現在所持チェックが入っている{' '}
                    <strong>{missingFromSheetStats.ownedMissing}曲</strong>{' '}
                    が未所持（解除）になります。残したい場合は「一致曲のみ上書き」または「追加のみ」をお選びください。
                  </span>
                </div>
              )}

              {/* 反映前後のサマリー */}
              <div className="rounded-2xl p-3.5 bg-slate-50 border border-slate-200 flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  <div className="text-center">
                    <div className="text-[11px] text-slate-500">現在</div>
                    <div className="text-base font-extrabold text-slate-700">
                      {currentOwnedCount}曲
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400" />
                  <div className="text-center">
                    <div className="text-[11px] text-[#0d9488] font-bold">適用後</div>
                    <div className="text-base font-extrabold text-[#0d9488]">
                      {appliedResult.nextOwnedCount}曲
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                    +{appliedResult.addedCount} 新規所持
                  </span>
                  {appliedResult.removedCount > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">
                      -{appliedResult.removedCount} 解除
                    </span>
                  )}
                </div>
              </div>

              {/* 各楽曲のチェック状況確認一覧 */}
              <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="p-3 bg-slate-50/80 border-b border-slate-200/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-bold text-slate-700">
                      各楽曲のチェック状況プレビュー
                    </div>
                    <div className="text-xs text-slate-500">
                      該当 {filteredDiffItems.length} 曲
                    </div>
                  </div>

                  {/* タブ切り替え（左から：変更・全曲・所持・未所持） */}
                  <div className="grid grid-cols-4 gap-1 bg-slate-200/70 p-1 rounded-xl text-[11px] sm:text-xs font-bold">
                    {[
                      {
                        id: 'changed' as const,
                        label: '変更',
                        count: appliedResult.addedCount + appliedResult.removedCount,
                      },
                      {
                        id: 'all' as const,
                        label: '全曲',
                        count: records.length,
                      },
                      {
                        id: 'owned' as const,
                        label: '所持',
                        count: appliedResult.nextOwnedCount,
                      },
                      {
                        id: 'unowned' as const,
                        label: '未所持',
                        count: records.length - appliedResult.nextOwnedCount,
                      },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setDiffTab(t.id);
                          setDiffPage(1);
                        }}
                        className={`min-h-[38px] py-1 px-1 rounded-lg transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center sm:gap-0.5 leading-tight ${
                          diffTab === t.id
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

                  {/* 曲名検索 */}
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={diffSearch}
                      onChange={(e) => {
                        setDiffSearch(e.target.value);
                        setDiffPage(1);
                      }}
                      placeholder="曲名・よみがなで確認したい曲を検索..."
                      className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#33ccbb]/40"
                    />
                  </div>
                </div>

                {/* 楽曲チェック状況リスト（50曲/ページ・任意ページジャンプ対応） */}
                {(() => {
                  const totalDiff = filteredDiffItems.length;
                  const totalDiffPages = Math.max(1, Math.ceil(totalDiff / STEP3_DIFF_PAGE_SIZE));
                  const safeDiffPage = Math.min(diffPage, totalDiffPages);
                  const diffStartIdx = (safeDiffPage - 1) * STEP3_DIFF_PAGE_SIZE;
                  const pagedDiffItems = filteredDiffItems.slice(
                    diffStartIdx,
                    diffStartIdx + STEP3_DIFF_PAGE_SIZE
                  );
                  const diffEndNum = Math.min(diffStartIdx + STEP3_DIFF_PAGE_SIZE, totalDiff);
                  return (
                    <>
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                        {totalDiff === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-400">
                            {diffTab === 'changed' && !diffSearch
                              ? '現在の所持状態から変更される楽曲はありません。'
                              : '該当する楽曲がありません。'}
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
                            onPageChange={(nextPage) => setDiffPage(nextPage)}
                          />
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <p className="text-xs text-slate-500 text-center">
                適用後30秒間は、別タブへ移動した後でも画面下の「元に戻す」から直前の状態へ復元できます。
              </p>
            </>
          )}
        </div>

        {/* 固定フッター */}
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          {step === 1 ? (
            <button
              type="button"
              onClick={requestClose}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer"
            >
              キャンセル
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>戻る</span>
            </button>
          )}

          {step === 1 && (
            <button
              type="button"
              onClick={handleStep1Next}
              disabled={
                (!rawText.trim() && !sheetUrl.trim() && !hasLoadedLocalXlsx) ||
                isFetchingSheet ||
                isReadingFile
              }
              className="min-h-[40px] px-4 sm:px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-[#33ccbb] hover:bg-[#2cb3a5] disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <span>次へ（読み取り結果）</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {step === 2 && (
            <button
              type="button"
              onClick={() => {
                setDiffTab('changed');
                setDiffSearch('');
                setDiffPage(1);
                setStep(3);
              }}
              disabled={totalMatched === 0}
              className="min-h-[40px] px-4 sm:px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-[#33ccbb] hover:bg-[#2cb3a5] disabled:bg-slate-300 disabled:cursor-not-allowed flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
            >
              <span className="sm:hidden">次へ（確認へ）</span>
              <span className="hidden sm:inline">次へ（楽曲チェック状況を確認）</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              onClick={handleConfirmApply}
              className="min-h-[40px] px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>取り込みを適用する</span>
            </button>
          )}
        </div>

        {/* 誤閉じ防止の確認オーバーレイ */}
        {showCloseConfirm && (
          <div
            className="absolute inset-0 z-10 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowCloseConfirm(false)}
          >
            <div
              className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-sm w-full p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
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
                  onClick={() => setShowCloseConfirm(false)}
                  className="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  作業を続ける
                </button>
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 cursor-pointer"
                >
                  破棄して閉じる
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
