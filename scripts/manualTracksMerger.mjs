/**
 * 2つの歌唱者配列が集合として一致するか判定する
 * @param {string[]} a
 * @param {string[]} b
 * @returns {boolean}
 */
function hasSameSingerSet(a = [], b = []) {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return false;
  for (const x of setA) {
    if (!setB.has(x)) return false;
  }
  return true;
}

/**
 * Wiki由来のトラック一覧に手動補完トラック（song_manual_tracks_map.json）をマージする
 * - Wikiに同じtypeのトラックが未掲載の間は手動トラックを保持・追加する
 * - Wikiに同じtypeのトラックが掲載された場合はWiki側を優先（上書き）し、歌唱者不一致時は整合性チェック結果を返す
 * @param {object} params
 * @param {number|string} params.songNo
 * @param {string} params.title
 * @param {Array<{ id: string, name: string, type: string, singers: string[] }>} params.wikiTracks
 * @param {Array<{ name: string, type: string, singers: string[] }>} [params.manualTracks]
 * @returns {{
 *   tracks: Array<{ id: string, name: string, type: string, singers: string[] }>,
 *   keptCount: number,
 *   syncedCount: number,
 *   mismatches: Array<{ title: string, type: string, manualSingers: string[], wikiSingers: string[] }>
 * }}
 */
export function mergeManualTracks({ songNo, title, wikiTracks = [], manualTracks = [] }) {
  const tracks = [...wikiTracks];
  let keptCount = 0;
  let syncedCount = 0;
  const mismatches = [];

  for (const mTrack of manualTracks) {
    const sameTypeWikiTracks = tracks.filter((t) => t.type === mTrack.type);

    if (sameTypeWikiTracks.length === 0) {
      // Wikiにまだ載っていない -> 手動トラックを保持・追加
      tracks.push({
        id: `rec_${songNo}_t${tracks.length + 1}`,
        name: mTrack.name,
        type: mTrack.type,
        singers: Array.from(new Set(mTrack.singers || [])),
      });
      keptCount++;
      continue;
    }

    // Wikiに同じtypeが載った -> Wiki側を優先（上書き）し、整合性チェックを行う
    const exactMatch = sameTypeWikiTracks.some((wt) =>
      hasSameSingerSet(wt.singers, mTrack.singers)
    );
    if (exactMatch) {
      syncedCount++;
    } else {
      mismatches.push({
        title,
        type: mTrack.type,
        manualSingers: mTrack.singers || [],
        wikiSingers: sameTypeWikiTracks.flatMap((wt) => wt.singers || []),
      });
    }
  }

  return { tracks, keptCount, syncedCount, mismatches };
}
