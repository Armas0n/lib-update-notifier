import type { IncomingHttpHeaders } from "node:http";

/** The request and response helpers used by our Vercel Node handlers. */
export interface ApiRequest {
  method?: string;
  headers: IncomingHttpHeaders;
  query: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface ApiResponse {
  setHeader(name: string, value: string): unknown;
  status(code: number): ApiResponse;
  end(body?: string): unknown;
  json(body: unknown): unknown;
}

export function setApiHeaders(res: ApiResponse): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
}
