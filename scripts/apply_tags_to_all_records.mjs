import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractWikiTagsFromHtml,
  classifyOriginalTypeFromTags,
  inferEventBannerCharacter,
} from './tagClassifier.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const allRecordsPath = path.join(__dirname, '..', 'src', 'data', 'allRecords.ts');
const content = fs.readFileSync(allRecordsPath, 'utf8');
const jsonStr = content.replace(/^[\s\S]*?export const ALL_RECORDS: RecordItem\[\] =\s*/, '').replace(/;\s*$/, '');
const records = JSON.parse(jsonStr);

// song_tags_map.json を読み込み
const mapPath = path.join(__dirname, 'song_tags_map.json');
let tagsMap = {};
if (fs.existsSync(mapPath)) {
  tagsMap = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
}

// allImportedRecords.json から detailUrl マップを構築（WikiキャッシュHTML参照用）
const importedPath = path.join(__dirname, '..', 'src', 'data', 'allImportedRecords.json');
const detailUrlMap = new Map();
if (fs.existsSync(importedPath)) {
  const importedList = JSON.parse(fs.readFileSync(importedPath, 'utf8'));
  for (const item of importedList) {
    if (item?.title && item?.detailUrl) {
      detailUrlMap.set(item.title, item.detailUrl);
    }
  }
}

const cacheDir = path.join(__dirname, 'cache');

/**
 * キャッシュ済みWiki個別ページHTMLからタグを読み取る
 */
function loadWikiTagsForTitle(title) {
  const detailUrl = detailUrlMap.get(title);
  if (!detailUrl) return [];
  const safeName = encodeURIComponent(detailUrl.replace('https://pjsekai.com/', '').replace('?', ''));
  const cachePath = path.join(cacheDir, `${safeName}.html`);
  if (!fs.existsSync(cachePath)) return [];
  const html = fs.readFileSync(cachePath, 'utf8');
  return extractWikiTagsFromHtml(html);
}

let autoClassifiedCount = 0;
let autoBannerCount = 0;
const tentativeWarnings = [];

// 全楽曲に originalType と bannerCharacter を付与
records.forEach((r) => {
  if (tagsMap[r.title]) {
    // 手動辞書に登録済みの曲は辞書設定を優先（world_link や例外曲の上書き保護）
    const meta = tagsMap[r.title];
    r.originalType = meta.originalType || 'cover';
    if (meta.bannerCharacter) {
      r.bannerCharacter = meta.bannerCharacter;
    } else {
      delete r.bannerCharacter;
    }
  } else {
    // 辞書に未登録の新曲は Wiki 個別ページのタグから自動判定
    const wikiTags = loadWikiTagsForTitle(r.title);
    const result = classifyOriginalTypeFromTags(wikiTags);
    r.originalType = result.originalType;
    autoClassifiedCount++;

    if (result.originalType === 'event') {
      const inferredBanner = inferEventBannerCharacter(r);
      if (inferredBanner) {
        r.bannerCharacter = inferredBanner;
        autoBannerCount++;
      } else {
        delete r.bannerCharacter;
      }
    } else {
      delete r.bannerCharacter;
    }

    if (result.isTentative) {
      tentativeWarnings.push({
        title: r.title,
        guessedType: result.originalType,
        reason: result.reason,
        tags: result.tags,
      });
    }
  }
});

const warningsPath = path.join(__dirname, '.tag_classification_warnings.json');
fs.writeFileSync(warningsPath, JSON.stringify(tentativeWarnings, null, 2), 'utf8');

const newContent = `// 自動生成ファイル (pjsekai.com より全${records.length}曲インポート・公式pronunciation読み仮名適用済み・シンガーID正規化済み・書き下ろし分類およびバナーキャラ付与済み)
import type { RecordItem } from '../types/record';

export const ALL_RECORDS: RecordItem[] = ${JSON.stringify(records, null, 2)};
`;

fs.writeFileSync(allRecordsPath, newContent, 'utf8');
console.log(
  `allRecords.ts updated successfully with originalType and bannerCharacter for all ${records.length} songs! (auto-classified: ${autoClassifiedCount}, auto-banner: ${autoBannerCount}, tentative: ${tentativeWarnings.length})`
);
