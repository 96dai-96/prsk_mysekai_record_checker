import path from 'path';
import { fileURLToPath } from 'url';
import kuromoji from 'kuromoji';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const KUROMOJI_DICT_PATH = path.join(__dirname, '..', 'node_modules', 'kuromoji', 'dict');

/**
 * 楽曲タイトルによく登場する英単語・音楽用語の読み置換テーブル
 * （大文字・小文字を区別せず、単語境界または記号境界で置換する）
 */
const ENGLISH_TERM_READINGS = [
  ['instrumental', 'いんすとるめんたる'],
  ['acoustic', 'あこーすてぃっく'],
  ['reloaded', 'りろーでっど'],
  ['arrange', 'あれんじ'],
  ['version', 'ばーじょん'],
  ['remix', 'りみっくす'],
  ['feat.', 'ふぃーちゃりんぐ'],
  ['feat', 'ふぃーちゃりんぐ'],
  ['ft.', 'ふぃーちゃりんぐ'],
  ['ver.', 'ばーじょん'],
  ['inst.', 'いんすと'],
  ['edit', 'えでぃっと'],
  ['live', 'らいぶ'],
  ['mix', 'みっくす'],
];

/**
 * 全角英数字を半角へ正規化する
 * @param {string} text
 * @returns {string}
 */
function toHalfWidthAlnum(text) {
  return text.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
}

/**
 * カタカナ（ヴ含む）をひらがなへ正規化する
 * @param {string} text
 * @returns {string}
 */
export function toHiraganaReading(text) {
  if (!text) return '';
  return text
    .trim()
    .replace(/ヴ/g, 'ゔ')
    .replace(/[\u30a1-\u30f6]/g, (match) => {
      const chr = match.charCodeAt(0) - 0x60;
      return String.fromCharCode(chr);
    });
}

/**
 * 読み仮名に未変換の漢字や英字が残っているか判定する
 * @param {string} reading
 * @returns {boolean}
 */
export function hasUnresolvedReadingChars(reading) {
  if (!reading) return true;
  return /[一-龥々〆ヵヶA-Za-z]/.test(reading);
}

/**
 * タイトルの前処理（全角英数→半角化、頻出英語・音楽用語のひらがな化）
 * @param {string} title
 * @returns {string}
 */
function preprocessTitleForReading(title) {
  let result = toHalfWidthAlnum(title.trim());

  // 頻出の音楽用語・英単語をひらがなへ置換（英字の前後が英字でない場合のみ一致）
  for (const [term, reading] of ENGLISH_TERM_READINGS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, 'gi');
    result = result.replace(regex, reading);
  }

  return result;
}

/**
 * 五十音ソート・検索向けに不要な装飾記号や空白を除去する
 * @param {string} reading
 * @returns {string}
 */
function cleanupReadingSymbols(reading) {
  return reading
    .replace(/[\s\u3000]+/g, '')
    .replace(/[（）()「」『』【】[\]〈〉《》・･★☆♪♫♭♯♧♣♠♤♥♡♦♢！？!?.,、。:：;；~〜\-‐‑–—_/／\\|｜"'"'""`´^＋+*＊@#＄$%％&＆=＝<>＜＞]/g, '');
}

let cachedTokenizerPromise = null;

/**
 * kuromoji トークナイザをシングルトンで構築・取得する
 * @returns {Promise<import('kuromoji').Tokenizer<import('kuromoji').IpadicFeatures>>}
 */
export function getKuromojiTokenizer() {
  if (!cachedTokenizerPromise) {
    cachedTokenizerPromise = new Promise((resolve, reject) => {
      kuromoji.builder({ dicPath: KUROMOJI_DICT_PATH }).build((err, tokenizer) => {
        if (err) {
          cachedTokenizerPromise = null;
          reject(err);
        } else {
          resolve(tokenizer);
        }
      });
    });
  }
  return cachedTokenizerPromise;
}

/**
 * kuromoji を用いて漢字を含む曲名からひらがな読み仮名を自動推定する
 * @param {string} title 楽曲タイトル
 * @param {import('kuromoji').Tokenizer<import('kuromoji').IpadicFeatures>} [tokenizer] 任意の事前構築済みトークナイザ
 * @returns {Promise<string>}
 */
export async function generateReadingFromTitle(title, tokenizer) {
  if (!title || !title.trim()) return '';

  const preprocessed = preprocessTitleForReading(title);
  const tk = tokenizer || (await getKuromojiTokenizer());
  const tokens = tk.tokenize(preprocessed);

  const rawKatakana = tokens
    .map((token) => {
      if (token.reading && token.reading !== '*') {
        return token.reading;
      }
      return token.surface_form;
    })
    .join('');

  const hiragana = toHiraganaReading(rawKatakana);
  const cleaned = cleanupReadingSymbols(hiragana);

  // 記号のみのタイトルなどで空になってしまった場合はひらがな化のみの結果へフォールバック
  return cleaned || toHiraganaReading(title);
}
