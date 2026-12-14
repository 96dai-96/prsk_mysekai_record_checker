import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ParsedGoogleSheetsUrl {
  sheetId: string;
  gid: string | null;
  exportUrl: string;
  isPublished: boolean;
}

export interface SheetTabInfo {
  name: string;
  gid: string;
}

export function parseGoogleSheetsUrl(rawUrl: string): ParsedGoogleSheetsUrl | null;
export function extractSheetTabsFromHtml(html: string): SheetTabInfo[];

export type ApiRequest = IncomingMessage & {
  method?: string;
  body?: unknown;
};

export type ApiResponse = ServerResponse & {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
};

export default function handler(req: ApiRequest, res: ApiResponse): Promise<unknown>;
