import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fork } from 'child_process';
import { buildNextDataSnapshots } from './snapshotUpdater.mjs';
import { buildUpdateNotifications, findUnknownSingers } from './notificationFormatter.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALL_RECORDS_PATH = path.join(__dirname, '..', 'src', 'data', 'allRecords.ts');
const IMPORTED_RECORDS_PATH = path.join(__dirname, '..', 'src', 'data', 'allImportedRecords.json');
const CSV_PATH = path.join(__dirname, '..', 'records_spreadsheet.csv');
const TSV_PATH = path.join(__dirname, '..', 'records_spreadsheet.tsv');
const JACKET_MAP_PATH = path.join(__dirname, 'jacket_url_map.json');
const CHANGELOG_PATH = path.join(__dirname, '..', 'src', 'data', 'dataChangelog.json');
const SNAPSHOTS_PATH = path.join(__dirname, '..', 'src', 'data', 'dataSnapshots.json');
const SUMMARY_MD_PATH = path.join(__dirname, '.update_summary.md');
const DISCORD_PAYLOAD_PATH = path.join(__dirname, '.discord_summary.json');
const GITHUB_OUTPUT_PATH = process.env.GITHUB_OUTPUT;

const ROLLBACK_TARGET_PATHS = [
  ALL_RECORDS_PATH,
  IMPORTED_RECORDS_PATH,
  CSV_PATH,
  TSV_PATH,
  JACKET_MAP_PATH,
];

/**
 * src/types/record.ts からキャラクターIDと表示名のマップを読み込む
 */
function loadCharacterNameMap() {
  const map = new Map();
  const recordTsPath = path.join(__dirname, '..', 'src', 'types', 'record.ts');
  if (!fs.existsSync(recordTsPath)) return map;
  const content = fs.readFileSync(recordTsPath, 'utf8');
  const matches = content.matchAll(/\{\s*id:\s*'([^']+)',\s*name:\s*'([^']+)'/g);
  for (const m of matches) {
    map.set(m[1], m[2]);
  }
  return map;
}

/**
 * allRecords.ts ファイルからレコード配列をパースして取得する
 */
function parseAllRecords(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const content = fs.readFileSync(filePath, 'utf8');
  const jsonStr = content
    .replace(/^[\s\S]*?export const ALL_RECORDS: RecordItem\[\] =\s*/, '')
    .replace(/;\s*$/, '');
  return JSON.parse(jsonStr);
}

/**
 * 日本時間 (JST) の日付文字列を取得する (例: 2026.11.14)
 */
function getJstDateString(separator = '.') {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jst.getUTCDate()).padStart(2, '0');
  return `${y}${separator}${m}${separator}${d}`;
}

/**
 * 別プロセスでスクリプトを実行する
 */
function runScript(scriptRelativePath, args = []) {
  return new Promise((resolve, reject) => {
    const fullPath = path.join(__dirname, scriptRelativePath);
    const proc = fork(fullPath, args, { stdio: 'inherit' });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${scriptRelativePath} が終了コード ${code} で失敗しました`));
    });
    proc.on('error', reject);
  });
}

/**
 * GitHub Actions の output に値を書き込む
 */
function setGithubOutput(key, value) {
  if (!GITHUB_OUTPUT_PATH) return;
  fs.appendFileSync(GITHUB_OUTPUT_PATH, `${key}=${value}\n`, 'utf8');
}

/**
 * 更新後データの厳格バリデーション
 */
function validateRecords(oldRecords, newRecords) {
  if (!Array.isArray(newRecords) || newRecords.length === 0) {
    throw new Error('更新後の楽曲データが空です。スクレイピングが失敗した可能性があります。');
  }
  if (oldRecords.length > 0 && newRecords.length < oldRecords.length * 0.95) {
    throw new Error(
      `楽曲数が大幅に減少しました（更新前: ${oldRecords.length}件 → 更新後: ${newRecords.length}件）。誤データ防止のため中断します。`
    );
  }
  for (const r of newRecords) {
    if (!r.id || !r.title || !r.unit || !r.releaseDate) {
      throw new Error(`必須項目が欠落している楽曲データがあります: ${JSON.stringify(r)}`);
    }
    if (!Array.isArray(r.vocalTracks)) {
      throw new Error(`vocalTracks が配列ではありません: ${r.title}`);
    }
  }
}

/**
 * 更新対象ファイルのバックアップを作成・復元する
 */
function captureRollbackBackups() {
  const backups = new Map();
  for (const filePath of ROLLBACK_TARGET_PATHS) {
    if (fs.existsSync(filePath)) {
      backups.set(filePath, fs.readFileSync(filePath, 'utf8'));
    }
  }
  return backups;
}

function restoreRollbackBackups(backups) {
  for (const [filePath, content] of backups.entries()) {
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

async function main() {
  console.log('=== 自動データ更新パイプライン開始 ===');

  // 1. 更新前スナップショット取得
  const rollbackBackups = captureRollbackBackups();
  const oldRecords = parseAllRecords(ALL_RECORDS_PATH);
  const oldMap = new Map(oldRecords.map((r) => [r.title, r]));
  console.log(`更新前の楽曲数: ${oldRecords.length}件`);

  // 2. データ一括更新の実行 ＋ ジャケット画像のローカルアセット同期
  const isRefresh = process.argv.includes('--refresh');
  try {
    await runScript('update_all_data.mjs', isRefresh ? ['--refresh'] : []);
    await runScript('sync_jackets.mjs');
  } catch (err) {
    // 失敗時は更新前データへロールバックする
    restoreRollbackBackups(rollbackBackups);
    throw err;
  }

  // 3. 更新後データの厳格バリデーション
  const newRecords = parseAllRecords(ALL_RECORDS_PATH);
  console.log(`更新後の楽曲数: ${newRecords.length}件`);
  try {
    validateRecords(oldRecords, newRecords);
  } catch (err) {
    // バリデーション失敗時は元のファイルに戻して終了
    restoreRollbackBackups(rollbackBackups);
    throw err;
  }

  // 4. 差分の抽出
  const newMap = new Map(newRecords.map((r) => [r.title, r]));
  const addedSongs = [];
  const removedSongs = [];
  const addedVocals = [];
  const otherUpdates = [];

  for (const newRec of newRecords) {
    const oldRec = oldMap.get(newRec.title);
    if (!oldRec) {
      addedSongs.push(newRec);
      continue;
    }

    // 既存曲の歌唱ver追加チェック
    const oldTrackKeys = new Set(
      (oldRec.vocalTracks || []).map((t) => `${t.name}::${(t.singers || []).join(',')}`)
    );
    const newlyAddedTracks = (newRec.vocalTracks || []).filter(
      (t) => !oldTrackKeys.has(`${t.name}::${(t.singers || []).join(',')}`)
    );

    if (newlyAddedTracks.length > 0) {
      addedVocals.push({
        title: newRec.title,
        tracks: newlyAddedTracks,
      });
    } else if (JSON.stringify(oldRec) !== JSON.stringify(newRec)) {
      otherUpdates.push(newRec.title);
    }
  }

  for (const oldRec of oldRecords) {
    if (!newMap.has(oldRec.title)) {
      removedSongs.push(oldRec);
    }
  }

  const hasAnyDiff =
    addedSongs.length > 0 ||
    removedSongs.length > 0 ||
    addedVocals.length > 0 ||
    otherUpdates.length > 0;

  if (!hasAnyDiff) {
    console.log('✔ データの変更はありませんでした。');
    setGithubOutput('has_changes', 'false');
    setGithubOutput('has_alerts', 'false');
    return;
  }

  console.log(
    `変更を検知しました: 新規楽曲 ${addedSongs.length}件, 歌唱ver追加 ${addedVocals.length}件, 削除 ${removedSongs.length}件, その他修正 ${otherUpdates.length}件`
  );

  // 4.5. アラート検知（未知の歌唱者 / 書き下ろし種別の仮推定）
  const charNameMap = loadCharacterNameMap();
  const formatSingers = (singers = []) =>
    singers.map((id) => charNameMap.get(id) || id).join('・');

  const jstDateDot = getJstDateString('.');
  const jstDateDash = getJstDateString('-');

  let tentativeTagAlerts = [];
  const warningsPath = path.join(__dirname, '.tag_classification_warnings.json');
  if (fs.existsSync(warningsPath)) {
    try {
      const allWarnings = JSON.parse(fs.readFileSync(warningsPath, 'utf8'));
      const addedTitleSet = new Set(addedSongs.map((s) => s.title));
      tentativeTagAlerts = allWarnings.filter((w) => addedTitleSet.has(w.title));
    } catch {
      // ignore
    }
  }

  const unknownSingerAlerts = findUnknownSingers({ addedSongs, addedVocals, charNameMap });
  const hasAlerts = unknownSingerAlerts.length > 0 || tentativeTagAlerts.length > 0;

  if (hasAlerts) {
    console.warn(
      `🚨 アラートを検知したためサイト更新を保留します（未知歌唱者: ${unknownSingerAlerts.length}件, 仮推定タグ: ${tentativeTagAlerts.length}件）`
    );

    const { summaryMd, discordPayload } = buildUpdateNotifications({
      jstDateDash,
      totalCount: newRecords.length,
      addedSongs,
      addedVocals,
      removedSongs,
      otherUpdates,
      tentativeTagAlerts,
      updateBlocked: true,
      charNameMap,
      formatSingers,
    });

    fs.writeFileSync(SUMMARY_MD_PATH, summaryMd, 'utf8');
    fs.writeFileSync(DISCORD_PAYLOAD_PATH, JSON.stringify(discordPayload), 'utf8');

    // 本番データファイルを更新前の状態へ戻し、誤反映を防止する
    restoreRollbackBackups(rollbackBackups);

    setGithubOutput('has_changes', 'true');
    setGithubOutput('has_alerts', 'true');
    setGithubOutput('jst_date', jstDateDash);
    setGithubOutput('added_count', String(addedSongs.length));
    setGithubOutput('vocal_count', String(addedVocals.length));
    console.log('=== 自動データ更新パイプライン完了（アラート検知により更新保留） ===');
    return;
  }

  // 5. 更新履歴 (src/data/dataChangelog.json) への自動追記
  const changelogItems = [];

  // 5-1. 新曲追加フォーマット
  if (addedSongs.length > 0) {
    const songEntries = addedSongs.map((s) => `「${s.title}」`);
    changelogItems.push({
      category: 'new_song',
      label: '新曲追加',
      text: `${songEntries.join('')} を追加しました`,
      ...(songEntries.length >= 2 ? { entries: songEntries } : {}),
    });
  }

  // 5-2. 歌唱ver.追加の分類（アナザーボーカル / コネクトライブ / その他）
  const anotherVocalParts = [];
  const connectLiveParts = [];
  const otherVocalParts = [];

  for (const v of addedVocals) {
    const avTracks = v.tracks.filter((t) => t.type === 'another_vocal');
    const clTracks = v.tracks.filter((t) => t.type === 'connect_live');
    const otherTracks = v.tracks.filter(
      (t) => t.type !== 'another_vocal' && t.type !== 'connect_live'
    );

    if (avTracks.length > 0) {
      const singerLabels = Array.from(
        new Set(avTracks.map((t) => formatSingers(t.singers)).filter(Boolean))
      ).join(' / ');
      anotherVocalParts.push(
        singerLabels ? `「${v.title}」（${singerLabels}）` : `「${v.title}」`
      );
    }

    if (clTracks.length > 0) {
      const singerLabels = Array.from(
        new Set(clTracks.map((t) => formatSingers(t.singers)).filter(Boolean))
      ).join(' / ');
      connectLiveParts.push(
        singerLabels ? `「${v.title}」（${singerLabels}）` : `「${v.title}」`
      );
    }

    if (otherTracks.length > 0) {
      const trackNames = Array.from(new Set(otherTracks.map((t) => t.name))).join(' / ');
      otherVocalParts.push(`「${v.title}」（${trackNames}）`);
    }
  }

  if (anotherVocalParts.length > 0) {
    changelogItems.push({
      category: 'another_vocal',
      label: 'アナザーボーカル追加',
      text: `${anotherVocalParts.join('、')} を追加しました`,
      ...(anotherVocalParts.length >= 2 ? { entries: anotherVocalParts } : {}),
    });
  }

  if (connectLiveParts.length > 0) {
    changelogItems.push({
      category: 'connect_live',
      label: 'コネクトライブver.追加',
      text: `${connectLiveParts.join('、')} を追加しました`,
      ...(connectLiveParts.length >= 2 ? { entries: connectLiveParts } : {}),
    });
  }

  if (otherVocalParts.length > 0) {
    changelogItems.push({
      category: 'other_vocal',
      label: '歌唱ver.追加',
      text: `${otherVocalParts.join('、')} を追加しました`,
      ...(otherVocalParts.length >= 2 ? { entries: otherVocalParts } : {}),
    });
  }

  if (changelogItems.length > 0) {
    let changelog = [];
    if (fs.existsSync(CHANGELOG_PATH)) {
      changelog = JSON.parse(fs.readFileSync(CHANGELOG_PATH, 'utf8'));
    }
    const existingEntry = changelog.find((e) => e.date === jstDateDot);
    if (existingEntry) {
      for (const item of changelogItems) {
        const isDuplicate = existingEntry.items.some((existing) =>
          typeof existing === 'string'
            ? existing === item.text
            : existing.category === item.category && existing.text === item.text
        );
        if (!isDuplicate) {
          existingEntry.items.push(item);
        }
      }
    } else {
      changelog.unshift({
        date: jstDateDot,
        items: changelogItems,
      });
    }
    fs.writeFileSync(CHANGELOG_PATH, JSON.stringify(changelog, null, 2) + '\n', 'utf8');
    console.log(`✔ 更新履歴 (${CHANGELOG_PATH}) に ${jstDateDot} の項目を追記しました。`);
  }

  // 5.5. データ世代ラベル (src/data/dataSnapshots.json) の自動更新
  {
    let snapshots = { currentRevision: 0, revisions: {} };
    if (fs.existsSync(SNAPSHOTS_PATH)) {
      snapshots = JSON.parse(fs.readFileSync(SNAPSHOTS_PATH, 'utf8'));
    }

    const nextSnapshots = buildNextDataSnapshots(snapshots, oldRecords, newRecords, {
      jstDateDot,
      jstDateDash,
    });
    const nextLabel = nextSnapshots.revisions[String(nextSnapshots.currentRevision)].label;

    fs.writeFileSync(SNAPSHOTS_PATH, JSON.stringify(nextSnapshots, null, 2) + '\n', 'utf8');
    console.log(`✔ データ世代ラベル (${SNAPSHOTS_PATH}) を ${nextLabel} に更新しました。`);
  }

  // 6. 開発者通知用サマリー（GitHub Issue / Discord Webhook）の生成
  const { summaryMd, discordPayload } = buildUpdateNotifications({
    jstDateDash,
    totalCount: newRecords.length,
    addedSongs,
    addedVocals,
    removedSongs,
    otherUpdates,
    tentativeTagAlerts,
    updateBlocked: false,
    charNameMap,
    formatSingers,
  });

  fs.writeFileSync(SUMMARY_MD_PATH, summaryMd, 'utf8');
  fs.writeFileSync(DISCORD_PAYLOAD_PATH, JSON.stringify(discordPayload), 'utf8');

  setGithubOutput('has_changes', 'true');
  setGithubOutput('has_alerts', 'false');
  setGithubOutput('jst_date', jstDateDash);
  setGithubOutput('added_count', String(addedSongs.length));
  setGithubOutput('vocal_count', String(addedVocals.length));
  console.log('=== 自動データ更新パイプライン完了 ===');
}

main().catch((err) => {
  console.error('❌ 自動更新パイプラインでエラーが発生しました:', err.message);
  process.exit(1);
});

