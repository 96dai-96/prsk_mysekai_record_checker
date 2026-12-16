/**
 * Googleスプレッドシートの共有URLからCSVデータを取得して返す Vercel Serverless Function。
 * SSRF対策として docs.google.com/spreadsheets/d/{sheetId} 形式のみ許可し、
 * 取得データはサーバーへ保存せずそのままクライアントへ中継します。
 */

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5MB 上限
const FETCH_TIMEOUT_MS = 12000;

/**
 * リクエストボディを安全にオブジェクトへパースする
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
function parseRequestBody(body) {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? body : {};
}

/**
 * GoogleスプレッドシートURLから CSV エクスポート用URL情報を安全に抽出する
 * - 通常URL: https://docs.google.com/spreadsheets/d/{sheetId}/edit#gid={gid}
 * - 複数アカウントURL: https://docs.google.com/spreadsheets/u/0/d/{sheetId}/edit#gid={gid}
 * - ウェブ公開URL: https://docs.google.com/spreadsheets/d/e/{pubId}/pubhtml?gid={gid}
 * - 文字列中にURLが含まれる場合も自動抽出する
 * @param {string} rawInput
 * @returns {{ sheetId: string; gid: string | null; exportUrl: string; isPublished: boolean } | null}
 */
export function parseGoogleSheetsUrl(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 共有テキスト全体が貼り付けられた場合でも https://docs.google.com/spreadsheets/... を抽出
  const urlMatch = trimmed.match(/https:\/\/docs\.google\.com\/spreadsheets\/[^\s"'<>]+/i);
  const candidateUrl = urlMatch ? urlMatch[0] : trimmed;

  let parsed;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    return null;
  }

  // gid はクエリパラメータまたはハッシュ（#gid=12345）から抽出
  let gid = parsed.searchParams.get('gid');
  if (!gid && parsed.hash) {
    const hashMatch = parsed.hash.match(/gid=(\d+)/);
    if (hashMatch) {
      gid = hashMatch[1];
    }
  }
  if (gid && !/^\d+$/.test(gid)) {
    gid = null;
  }

  // 1. ウェブに公開URL (/spreadsheets/(u/N/)?d/e/{pubId}/...)
  const pubMatch = parsed.pathname.match(
    /^\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9_-]{10,160})(?:\/|$)/
  );
  if (pubMatch) {
    const pubId = pubMatch[1];
    const exportUrl = `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=csv${
      gid ? `&single=true&gid=${gid}` : ''
    }`;
    return { sheetId: pubId, gid, exportUrl, isPublished: true };
  }

  // 2. 通常の共有URL (/spreadsheets/(u/N/)?d/{sheetId}/...)
  const match = parsed.pathname.match(
    /^\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/
  );
  if (!match) return null;

  const sheetId = match[1];
  if (sheetId === 'e') return null;

  const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${
    gid ? `&gid=${gid}` : ''
  }`;
  return { sheetId, gid, exportUrl, isPublished: false };
}

/**
 * Googleスプレッドシートの htmlview HTML から全シートタブ名と gid の一覧を抽出する
 * @param {string} html
 * @returns {Array<{ name: string; gid: string }>}
 */
export function extractSheetTabsFromHtml(html) {
  if (typeof html !== 'string' || !html) return [];
  const tabs = [];
  const seen = new Set();
  const matches = html.matchAll(/items\.push\(\{name:\s*"([^"]+)"[^}]*?gid:\s*"(\d+)"/g);
  for (const m of matches) {
    const name = m[1];
    const gid = m[2];
    if (!seen.has(gid)) {
      seen.add(gid);
      tabs.push({ name, gid });
    }
  }
  return tabs;
}

/**
 * API ハンドラ
 * @param {import('http').IncomingMessage & { method?: string, body?: unknown }} req
 * @param {import('http').ServerResponse & { status?: (code: number) => any, json?: (data: unknown) => void }} res
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: '許可されていないメソッドです。' });
  }

  const body = parseRequestBody(req.body);
  const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
  const requestedGid =
    typeof body.gid === 'string' && /^\d+$/.test(body.gid.trim()) ? body.gid.trim() : null;
  const skipTabsFetch = Boolean(body.skipTabsFetch);

  const sheetInfo = parseGoogleSheetsUrl(rawUrl);
  if (!sheetInfo) {
    return res.status(400).json({
      error:
        'GoogleスプレッドシートのURL形式が正しくありません。「https://docs.google.com/spreadsheets/d/...」のURLを貼り付けてください。',
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let tabs = [];
    let tabsFetchFailed = false;
    let activeGid = requestedGid || sheetInfo.gid;
    let activeTabName = null;

    // 通常共有URLの初回リクエスト時のみ htmlview から全シートタブ一覧を取得する
    if (!sheetInfo.isPublished && !skipTabsFetch) {
      try {
        const htmlRes = await fetch(
          `https://docs.google.com/spreadsheets/d/${sheetInfo.sheetId}/htmlview`,
          {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml,*/*',
            },
          }
        );
        if (htmlRes.ok) {
          const finalHtmlUrl = htmlRes.url || '';
          if (
            !finalHtmlUrl.includes('accounts.google.com') &&
            !finalHtmlUrl.includes('ServiceLogin')
          ) {
            const html = await htmlRes.text();
            tabs = extractSheetTabsFromHtml(html);
            if (tabs.length === 0) {
              tabsFetchFailed = true;
            }
          }
        } else {
          tabsFetchFailed = true;
        }
      } catch {
        // タブ一覧の取得に失敗しても通常の export URL 取得を継続する
        tabsFetchFailed = true;
      }
    }

    const hasExplicitGid = Boolean(requestedGid || sheetInfo.gid);

    if (!activeGid && tabs.length > 0) {
      // gid 未指定時は1枚目のタブから返す（抽出可能なシートの走査はクライアント側で1枚目から順に実施）
      activeGid = tabs[0].gid;
      activeTabName = tabs[0].name;
    } else if (activeGid && tabs.length > 0) {
      const matchedTab = tabs.find((t) => t.gid === activeGid);
      if (matchedTab) {
        activeTabName = matchedTab.name;
      }
    }

    const exportUrl = sheetInfo.isPublished
      ? `https://docs.google.com/spreadsheets/d/e/${sheetInfo.sheetId}/pub?output=csv${
          activeGid ? `&single=true&gid=${activeGid}` : ''
        }`
      : `https://docs.google.com/spreadsheets/d/${sheetInfo.sheetId}/export?format=csv${
          activeGid ? `&gid=${activeGid}` : ''
        }`;

    const response = await fetch(exportUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'MysekaiRecordChecker/1.0',
        Accept: 'text/csv,text/plain,*/*',
      },
    });

    if (response.status === 401 || response.status === 403) {
      return res.status(403).json({
        error:
          'スプレッドシートにアクセスできません。共有設定を「リンクを知っている全員（閲覧者）」に変更してから再度お試しください。',
      });
    }

    if (response.status === 404) {
      return res.status(404).json({
        error: '指定されたスプレッドシートが見つかりませんでした。URLをご確認ください。',
      });
    }

    if (!response.ok) {
      return res.status(502).json({
        error: 'スプレッドシートの読み込みに失敗しました。時間をおいて再度お試しください。',
      });
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const finalUrl = response.url || '';

    // 非公開シートは Google ログインページ (HTML) へリダイレクトされるため検知して案内する
    if (
      contentType.includes('text/html') ||
      finalUrl.includes('accounts.google.com') ||
      finalUrl.includes('ServiceLogin')
    ) {
      return res.status(403).json({
        error:
          'スプレッドシートが非公開になっています。共有設定を「リンクを知っている全員（閲覧者）」に変更してからお試しください。',
      });
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_CSV_BYTES) {
      return res.status(413).json({
        error: 'スプレッドシートのサイズが大きすぎます（上限5MB）。',
      });
    }

    const csvText = new TextDecoder('utf-8').decode(buffer);
    if (!csvText.trim()) {
      return res.status(422).json({
        error: 'スプレッドシートの内容が空でした。データが入っているシートのURLかご確認ください。',
      });
    }

    return res.status(200).json({
      ok: true,
      csv: csvText,
      sheetId: sheetInfo.sheetId,
      gid: activeGid,
      activeTabName,
      hasExplicitGid,
      tabs,
      tabsFetchFailed,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return res.status(504).json({
        error: 'スプレッドシートの読み込みがタイムアウトしました。時間をおいて再度お試しください。',
      });
    }
    console.error('Googleスプレッドシート取得エラー:', err);
    return res.status(502).json({
      error: 'スプレッドシートの取得中に通信エラーが発生しました。',
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
