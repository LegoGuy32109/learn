// Response and request helpers shared by every route group.

export const MAX_LESSON_BYTES = 1_000_000;

export function json(
  value: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  const merged = {
    "content-type": "application/json; charset=utf-8",
    ...headers,
  };
  return new Response(JSON.stringify(value), { status, headers: merged });
}

/** A page before it is sent. Its own inline scripts carry the nonce, and no other inline script runs. */
export type Page = (nonce: string) => string;

/**
 * What a page may load and run: this site's own files and the scripts that carry the nonce. Everything
 * the policy does not name is refused, so text that an agent wrote cannot run or load anything, even
 * if a check before it fails. Styles may be inline, because the progress bars set their own width.
 */
export function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "connect-src 'self'",
    "media-src blob:",
    "manifest-src 'self'",
    "worker-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function html(
  page: Page,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const nonce = crypto.randomUUID();
  return new Response(page(nonce), {
    status,
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": contentSecurityPolicy(nonce),
    },
  });
}

/**
 * RFC 9457 problem details for transport, authentication, authorization and route errors. `extra`
 * holds the members a caller acts on, such as a stable `code`.
 */
export function problem(
  status: number,
  title: string,
  detail: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Response {
  const body = { type: "about:blank", title, status, detail, ...extra };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/problem+json; charset=utf-8",
      "cache-control": "private, no-store",
      ...headers,
    },
  });
}

/** A state-changing request from another site is refused even before the cookie is consulted. */
export function crossSite(request: Request): Response | null {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return problem(
      403,
      "Cross-site request",
      "This request must come from the site itself.",
    );
  }
  return null;
}

function tooLarge(): Response {
  return problem(
    413,
    "Request too large",
    `Lesson source is limited to ${MAX_LESSON_BYTES} bytes.`,
  );
}

/** Parse one JSON body within the size limit, or return the problem response to send instead. */
export async function jsonBody(request: Request): Promise<unknown | Response> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_LESSON_BYTES) return tooLarge();
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_LESSON_BYTES) {
    return tooLarge();
  }
  try {
    return JSON.parse(text);
  } catch {
    return problem(
      400,
      "Invalid JSON",
      "The request body must contain one JSON lesson document.",
    );
  }
}

/** A time as an agent writes it: ISO 8601, or milliseconds. */
export function time(text: string): number | null {
  const value = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
