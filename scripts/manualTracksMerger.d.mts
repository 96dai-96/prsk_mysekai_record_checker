export interface TrackEntry {
  id: string;
  name: string;
  type: string;
  singers: string[];
}

export interface ManualTrackInput {
  name: string;
  type: string;
  singers: string[];
}

export interface ManualTrackMismatch {
  title: string;
  type: string;
  manualSingers: string[];
  wikiSingers: string[];
}

export function mergeManualTracks(params: {
  songNo: number | string;
  title: string;
  wikiTracks?: TrackEntry[];
  manualTracks?: ManualTrackInput[];
}): {
  tracks: TrackEntry[];
  keptCount: number;
  syncedCount: number;
  mismatches: ManualTrackMismatch[];
};
