import React, { useState, useEffect, useRef } from 'react';
import { Undo2 } from 'lucide-react';
import { Analytics } from '@vercel/analytics/react';
import { Header, type TabType } from './components/Header';
import { ListView } from './components/ListView';
import { ComparisonView } from './components/ComparisonView';
import { MenuView } from './components/MenuView';
import { ShareRestoreModal } from './components/ShareRestoreModal';
import { ALL_RECORDS } from './data/allRecords';
import { parseShareData, type ParsedShareData } from './utils/recordUtils';
import type { DisplaySettings, FilterOptions, SortSettings } from './types/record';

const STORAGE_KEY = 'mysekai_owned_record_ids_v1';
const UNDO_BACKUP_STORAGE_KEY = 'mysekai_undo_backup_v1';
const DISPLAY_SETTINGS_STORAGE_KEY = 'mysekai_display_settings_v1';
const SORT_SETTINGS_STORAGE_KEY = 'mysekai_sort_settings_v1';
const UNDO_TIMEOUT_MS = 30000;

const DEFAULT_SORT_SETTINGS: SortSettings = {
  sortType: 'defaultSort',
  sortDirection: 'asc',
};

const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  showJacket: true,
  showReleaseDate: true,
  showReleaseOrder: true,
  showVocalBadges: true,
  showCharacters: true,
  compactMode: false,
};

const DEFAULT_FILTER_OPTIONS: FilterOptions = {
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
  unitMatchType: 'or',
  characters: [],
  characterMatchType: 'or',
  vocalVersions: {
    virtualSinger: false,
    sekai: false,
    connectLive: false,
    anotherVocal: false,
    inst: false,
  },
  vocalMatchType: 'or',
  searchQuery: '',
  originalTypes: [],
  bannerCharacters: [],
  releaseYears: [],
};

// 開発環境のみ ?dev-ui=csv-import でUI確認カタログを動的ロード（本番ビルドではツリーシェイキングされる）
const DevCsvImportGallery = import.meta.env.DEV
  ? React.lazy(() => import('./components/DevCsvImportGallery'))
  : null;

const MainApp: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<TabType>('list');

  // リスト画面の絞り込み状態（比較画面からのダイレクト遷移連携用）
  const [filterOptions, setFilterOptions] = useState<FilterOptions>(DEFAULT_FILTER_OPTIONS);

  // 比較画面等から特定の絞り込み条件でリスト画面へ遷移する（直前の検索や絞り込みをリセットして指定条件のみ適用）
  const handleNavigateToListWithFilter = (newFilter: Partial<FilterOptions>) => {
    setFilterOptions({
      ...DEFAULT_FILTER_OPTIONS,
      ...newFilter,
      vocalVersions: {
        ...DEFAULT_FILTER_OPTIONS.vocalVersions,
        ...(newFilter.vocalVersions || {}),
      },
    });
    setCurrentTab('list');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // 表示設定（localStorageに保存・永続化）
  const [displaySettings, setDisplaySettings] = useState<DisplaySettings>(() => {
    try {
      const saved = localStorage.getItem(DISPLAY_SETTINGS_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_DISPLAY_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_DISPLAY_SETTINGS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(DISPLAY_SETTINGS_STORAGE_KEY, JSON.stringify(displaySettings));
    } catch {
      // ignore
    }
  }, [displaySettings]);

  // 並び替え設定（localStorageに保存・永続化してリロードやタブ遷移時も維持）
  const [sortSettings, setSortSettings] = useState<SortSettings>(() => {
    try {
      const saved = localStorage.getItem(SORT_SETTINGS_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_SORT_SETTINGS, ...JSON.parse(saved) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_SORT_SETTINGS;
  });

  useEffect(() => {
    try {
      localStorage.setItem(SORT_SETTINGS_STORAGE_KEY, JSON.stringify(sortSettings));
    } catch {
      // ignore
    }
  }, [sortSettings]);

  // 所持状態管理（localStorage からのみ復元し、URL共有パラメータは確認モーダル経由で適用）
  const [ownedRecordIds, setOwnedRecordIds] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch {
      // ignore
    }

    // 初期プリセット（Ready Steady のみ所持状態に）
    return {
      rec_24: true, // Ready Steady
    };
  });

  // 共有URL (?share=...) からの復元確認待ちデータ
  const [pendingUrlShare, setPendingUrlShare] = useState<ParsedShareData | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const shareData = params.get('share');
      if (shareData) {
        return parseShareData(shareData, { records: ALL_RECORDS });
      }
    } catch {
      // ignore
    }
    return null;
  });

  // URLから ?share パラメータを安全に取り除く
  const clearShareUrlParam = () => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('share')) {
        url.searchParams.delete('share');
        const nextSearch = url.searchParams.toString();
        const cleanUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    } catch {
      // ignore
    }
  };

  // 共有URL復元モーダルの承認
  const handleConfirmUrlShare = () => {
    if (pendingUrlShare && pendingUrlShare.ok) {
      saveUndoBackup(ownedRecordIds, '共有URLから進捗を復元しました');
      setOwnedRecordIds(pendingUrlShare.ownedMap);
    }
    setPendingUrlShare(null);
    clearShareUrlParam();
  };

  // 共有URL復元モーダルのキャンセル
  const handleCancelUrlShare = () => {
    setPendingUrlShare(null);
    clearShareUrlParam();
  };

  // localStorage への自動永続化
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ownedRecordIds));
    } catch {
      // ignore
    }
  }, [ownedRecordIds]);

  // 単一レコードの所持チェック切り替え
  const handleToggleOwned = (id: string) => {
    setOwnedRecordIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  // Undo（元に戻す）状態：タブ移動しても維持され、30秒間復元可能＋localStorageに1世代退避
  const [undoState, setUndoState] = useState<{
    backup: Record<string, boolean>;
    message: string;
    remainingSec: number;
  } | null>(null);
  const undoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearUndoTimer = () => {
    if (undoIntervalRef.current) {
      clearInterval(undoIntervalRef.current);
      undoIntervalRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (undoIntervalRef.current) clearInterval(undoIntervalRef.current);
    };
  }, []);

  const saveUndoBackup = (prevOwned: Record<string, boolean>, message: string) => {
    const snapshot = { ...prevOwned };
    const totalSec = Math.round(UNDO_TIMEOUT_MS / 1000);
    setUndoState({ backup: snapshot, message, remainingSec: totalSec });
    try {
      localStorage.setItem(
        UNDO_BACKUP_STORAGE_KEY,
        JSON.stringify({ backup: snapshot, message, savedAt: Date.now() })
      );
    } catch {
      // ignore
    }
    clearUndoTimer();
    undoIntervalRef.current = setInterval(() => {
      setUndoState((prev) => {
        if (!prev || prev.remainingSec <= 1) {
          clearUndoTimer();
          return null;
        }
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
  };

  const handleUndo = () => {
    if (!undoState) return;
    setOwnedRecordIds(undoState.backup);
    setUndoState(null);
    clearUndoTimer();
  };

  // 一括所持 / 一括解除
  const handleBatchCheckAll = (owned: boolean) => {
    saveUndoBackup(
      ownedRecordIds,
      owned ? '全曲を所持済みにしました' : 'すべてのチェックを解除しました'
    );
    const updated: Record<string, boolean> = {};
    ALL_RECORDS.forEach((r) => {
      updated[r.id] = owned;
    });
    setOwnedRecordIds(updated);
  };

  // インポート適用（直前バックアップ＋Undoスナックバー表示）
  const handleImportData = (data: Record<string, boolean>, undoMessage?: string) => {
    if (undoMessage) {
      saveUndoBackup(ownedRecordIds, undoMessage);
    }
    setOwnedRecordIds(data);
  };

  const ownedTotalCount = Object.values(ownedRecordIds).filter(Boolean).length;

  return (
    <div className="min-h-screen bg-transparent text-slate-800 flex flex-col font-sans antialiased selection:bg-[#33ccbb]/20 selection:text-[#0d9488]">
      {/* 固定ヘッダー & ナビゲーションタブ */}
      <Header
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        ownedCount={ownedTotalCount}
        totalCount={ALL_RECORDS.length}
      />

      {/* メインコンテンツエリア */}
      <main className="flex-1 pb-16">
        {currentTab === 'list' && (
          <ListView
            records={ALL_RECORDS}
            ownedRecordIds={ownedRecordIds}
            onToggleOwned={handleToggleOwned}
            displaySettings={displaySettings}
            onDisplaySettingsChange={setDisplaySettings}
            filterOptions={filterOptions}
            onFilterOptionsChange={setFilterOptions}
            sortSettings={sortSettings}
            onSortSettingsChange={setSortSettings}
          />
        )}

        {currentTab === 'comparison' && (
          <ComparisonView
            records={ALL_RECORDS}
            ownedRecordIds={ownedRecordIds}
            onNavigateToList={handleNavigateToListWithFilter}
          />
        )}

        {currentTab === 'menu' && (
          <MenuView
            records={ALL_RECORDS}
            ownedRecordIds={ownedRecordIds}
            onBatchCheckAll={handleBatchCheckAll}
            onImportData={handleImportData}
            displaySettings={displaySettings}
            onDisplaySettingsChange={setDisplaySettings}
          />
        )}
      </main>

      {/* フッター（免責事項・非公式ファンサイト明記） */}
      <footer className="py-8 px-4 border-t border-slate-200/60 bg-white/60 text-center text-xs text-slate-400">
        <div className="max-w-xl mx-auto space-y-2 leading-relaxed text-slate-400 text-xs">
          <p className="font-medium text-slate-400">このサイトは非公式のファンサイトです。</p>
          <p className="text-slate-400">予告なくサイト内容の追加・変更・削除等を行う場合があります。</p>
          <p className="text-slate-400">
            当サイトの利用によって生じた何らかのトラブルや不利益に対し、作成者は一切の責任を負いかねます。自己責任にてご利用いただきますよう、あらかじめご了承ください。
          </p>
          <div className="pt-3 mt-3 border-t border-slate-200/60 space-y-1 text-[11px] text-slate-400">
            <p>
              当サイトで扱っているゲーム関連の画像・楽曲情報等の著作権は、各権利者に帰属します。
            </p>
            <p className="font-medium text-slate-500">
              © SEGA / © Colorful Palette Inc. / © Crypton Future Media, INC. www.piapro.net All rights reserved.
            </p>
          </div>
        </div>
      </footer>
      {/* 共有URLからの復元確認モーダル */}
      <ShareRestoreModal
        parsed={pendingUrlShare}
        currentOwnedCount={ownedTotalCount}
        totalCount={ALL_RECORDS.length}
        source="url"
        onConfirm={handleConfirmUrlShare}
        onCancel={handleCancelUrlShare}
      />

      {/* アプリ共通 Undo (元に戻す) スナックバー（タブ移動しても30秒間維持） */}
      {undoState && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-in slide-in-from-bottom-5 duration-200 w-[92vw] max-w-xl">
          <div className="bg-slate-900/95 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-xs border border-slate-700/60">
            <span className="flex-1 leading-snug break-words">
              {undoState.message}
              <span className="text-slate-300 ml-1 whitespace-nowrap tabular-nums">
                （残り{undoState.remainingSec}秒）
              </span>
            </span>
            <button
              type="button"
              onClick={handleUndo}
              className="min-h-[36px] px-3.5 py-1.5 bg-[#33ccbb] hover:bg-[#2cb3a5] text-slate-900 font-bold rounded-xl flex items-center gap-1.5 transition-colors shrink-0 shadow-xs cursor-pointer active:scale-95 whitespace-nowrap"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>元に戻す</span>
            </button>
            <button
              type="button"
              onClick={() => {
                clearUndoTimer();
                setUndoState(null);
              }}
              aria-label="閉じる"
              className="min-w-[32px] min-h-[32px] text-slate-400 hover:text-white flex items-center justify-center rounded-lg cursor-pointer shrink-0"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Vercel Web Analytics 計測コンポーネント */}
      <Analytics />
    </div>
  );
};

export const App: React.FC = () => {
  if (
    import.meta.env.DEV &&
    DevCsvImportGallery &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('dev-ui') === 'csv-import'
  ) {
    return (
      <React.Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-xs font-medium">
            開発用UIカタログを読み込み中...
          </div>
        }
      >
        <DevCsvImportGallery />
      </React.Suspense>
    );
  }

  return <MainApp />;
};

export default App;
