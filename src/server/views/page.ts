import type { Page } from "../http.ts";
import { MAX_ACCOUNT_NAME } from "../identity/sign-up.ts";
import {
  ACCENTS,
  DEFAULT_THEME,
  THEME_COLORS,
  THEME_KEY,
} from "../../shared/theme.js";

/** Serialize a value for an inline script without letting it close the script element. */
export function inlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");
}

/** Escape text for an HTML text node or attribute value. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** What the browser app knows about the signed-in account. Never carries a credential. */
export interface PageSession {
  signedIn: boolean;
  displayName: string | null;
  /** Keeps the lessons of two accounts on one device apart. It opens nothing. */
  accountId?: string;
}

/**
 * The saved theme, applied before the stylesheets paint anything so a forced light page never
 * flashes dark first. It runs after the theme-color tags so it can retarget them. It mirrors
 * applyTheme in src/client/ui/theme.js, which applies a change while the page is open; anything it
 * cannot read leaves the server's default in place.
 */
export function themeBoot(): string {
  const accents = JSON.stringify(ACCENTS);
  const colors = JSON.stringify(THEME_COLORS);
  return `(()=>{try{const t=JSON.parse(localStorage.getItem(${JSON.stringify(
    THEME_KEY,
  )})||"null")||{},r=document.documentElement;if(${accents}.includes(t.accent))r.dataset.accent=t.accent;if(t.mode==="light"||t.mode==="dark"){r.dataset.theme=t.mode;for(const m of document.querySelectorAll('meta[name="theme-color"]'))m.setAttribute("content",${colors}[t.mode])}}catch{}})()`;
}

/**
 * The HTML document every server-rendered page shares: head, stylesheets, body and scripts. `data` is
 * the code of an inline script that hands values to the modules, which run after the whole page is read.
 */
export function document(
  body: string,
  options: { title?: string; data?: string } = {},
): Page {
  const head = (nonce: string) =>
    [
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
      `<meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)">`,
      `<meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)">`,
      `<script nonce="${nonce}">${themeBoot()}</script>`,
      `<title>${escapeHtml(options.title ?? "learn")}</title>`,
      '<link rel="manifest" href="/manifest.webmanifest">',
      '<link rel="icon" href="/icons/books-192.png" type="image/png">',
      '<link rel="apple-touch-icon" href="/icons/apple-touch-books-180.png">',
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      '<link rel="stylesheet" href="/css/tokens.css">',
      '<link rel="stylesheet" href="/css/reference.css">',
      '<link rel="stylesheet" href="/css/app.css">',
      '<link rel="stylesheet" href="/css/library.css">',
      '<link rel="stylesheet" href="/css/sync.css">',
    ].join("");
  const { data } = options;
  return (nonce) =>
    `<!doctype html><html lang="en" data-accent="${DEFAULT_THEME.accent}"><head>${head(
      nonce,
    )}</head><body>${body}${
      data ? `<script nonce="${nonce}">${data}</script>` : ""
    }</body></html>`;
}

/**
 * The single app shell. The browser app owns shelf, overview and learning surfaces inside it.
 * With a lesson, the shell inlines it so the first paint needs no second request. Without one
 * (the `/shell` document the service worker serves offline) the browser app reads the lesson it
 * already cached in IndexedDB. `origin` is who sent that revision and when, for a lesson of the
 * account's own. The session never carries a credential.
 */
export function page(
  lesson: unknown | null,
  session: PageSession,
  origin: { agent: string | null; createdAt: number } | null = null,
): Page {
  const data = [
    lesson === null ? "" : `window.__LESSON__=${inlineJson(lesson)};`,
    origin === null ? "" : `window.__ORIGIN__=${inlineJson(origin)};`,
    `window.__SESSION__=${inlineJson(session)}`,
  ].join("");
  const body = [
    '<main id="app" aria-live="polite"></main>',
    '<p id="sync-status" class="syncstatus" role="status" aria-live="polite" hidden></p>',
    '<script type="module" src="/js/app.js"></script>',
  ].join("");
  return document(body, { data });
}

/**
 * What a closed site shows a visitor who is not signed in: no lesson and no app, only a passkey
 * sign-in for a device that already registered one, and the recovery code for a learner who lost them
 * all. A new device registers through an invite link.
 */
export function closedPage(): Page {
  const body = [
    '<main id="app" class="page invite"><div class="libhead"><div><h1 class="libtitle">learn</h1></div></div>',
    '<div class="firstpage" id="welcome"><p class="lead">Lessons on anything, written for you by the AI you already use.</p><p>Tell your AI what you want to learn. The lesson comes to your shelf here, as short cards with questions that check what stayed with you.</p>',
    `<form id="sign-up"><label for="sign-up-name">Your name</label><div class="nameline"><input id="sign-up-name" type="text" autocomplete="nickname" enterkeyhint="go" maxlength="${MAX_ACCOUNT_NAME}"><button class="go" type="submit">Create account</button></div><p class="how">You sign in with a passkey on your device, so there is no email and no password.</p></form></div>`,
    '<p id="sign-in-status" class="state" aria-live="polite"></p>',
    '<div class="actions"><button class="go quiet" id="sign-in" type="button">Sign in with a passkey</button></div>',
    // Every part is in the page; closed.js shows the one that is next.
    '<details class="more recover" id="recover"><summary>Lost your passkey?</summary>',
    '<form id="recover-form"><label for="recovery-code">Your recovery code</label><input id="recovery-code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"><button class="go" type="submit">Use code</button></form>',
    '<div class="recoverstep" id="recover-register" hidden><p>The code is right. Now add a passkey on this device.</p><button class="go" type="button">Add a passkey</button></div></details>',
    '<div class="recoverstep" id="recover-done" hidden><h2 id="code-title">You are signed in</h2><p id="code-why">The code you used no longer works. Save this new one somewhere that is not this device. It is not shown again.</p><pre class="prompt-text" id="new-code" tabindex="0" aria-label="New recovery code"></pre><div class="choices"><button class="go" id="copy-code" type="button">Copy</button><button class="go quiet" id="open-shelf" type="button">I saved it</button></div></div></main>',
    '<script type="module" src="/js/closed.js"></script>',
  ].join("");
  return document(body, { title: "learn" });
}
