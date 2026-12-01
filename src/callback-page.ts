import { readFileSync } from "node:fs";
import { join } from "node:path";

let logoDataUrl: string | undefined;
const logo = (): string => (logoDataUrl ??= `data:image/png;base64,${readFileSync(join(__dirname, "logo-128.png")).toString("base64")}`);

export interface CallbackPage {
  ok: boolean;
  name: string;
  host: string;
  error?: string | null;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);

const CHECK = '<path d="M7 12.5l3.2 3.2L17 9" />';
const CROSS = '<path d="M8 8l8 8M16 8l-8 8" />';

function failureText(error: string | null | undefined): string {
  if (error === "access_denied") return "Access was declined, so Claude is not connected.";
  if (error === "stale" || !error) return "This sign-in page is out of date. Use the newest sign-in link from Claude.";
  if (error === "token_exchange_failed") return "The installation did not accept the sign-in.";
  if (error === "missing_code") return "The installation sent the browser back without a sign-in code.";
  return `The installation answered <code>${escapeHtml(error)}</code>.`;
}

export function callbackPage({ ok, name, host, error }: CallbackPage): string {
  const title = ok ? "You're signed in" : "Sign-in didn't complete";
  const body = ok
    ? `Claude is now connected to <strong>${escapeHtml(name)}</strong>. You can close this tab and go back to Claude.`
    : `${failureText(error)} Go back to Claude and try again.`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Agentic QA</title>
<link rel="icon" href="${logo()}">
<style>
  :root {
    --bg: #f6f4ff;
    --card: #ffffff;
    --text: #1d1b2e;
    --muted: #5d5a73;
    --border: #e6e1fb;
    --brand: #7b57ff;
    --ok: #13a77f;
    --ok-soft: #dff8ef;
    --fail: #d14343;
    --fail-soft: #fde8e8;
    --code: #f1eefe;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #13111f;
      --card: #1d1a2e;
      --text: #f3f1fb;
      --muted: #aaa6c2;
      --border: #2e2a47;
      --ok: #5ee0b8;
      --ok-soft: #12352c;
      --fail: #f28b8b;
      --fail-soft: #3d1c1f;
      --code: #2a2640;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 24px 16px;
    background: radial-gradient(circle at 50% 0%, color-mix(in srgb, var(--brand) 14%, var(--bg)), var(--bg) 60%);
    color: var(--text);
    font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  }
  main {
    width: 100%;
    max-width: 420px;
    padding: 36px 32px 28px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 18px;
    box-shadow: 0 18px 48px -24px rgba(60, 40, 140, 0.35);
    text-align: center;
  }
  .logo { width: 56px; height: 56px; border-radius: 50%; }
  .badge {
    width: 44px;
    height: 44px;
    margin: -20px auto 0;
    position: relative;
    left: 22px;
    border-radius: 50%;
    border: 3px solid var(--card);
    display: grid;
    place-items: center;
    background: ${ok ? "var(--ok-soft)" : "var(--fail-soft)"};
    color: ${ok ? "var(--ok)" : "var(--fail)"};
  }
  .badge svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  h1 { margin: 18px 0 8px; font-size: 22px; line-height: 1.3; font-weight: 650; }
  p { margin: 0; color: var(--muted); }
  strong { color: var(--text); font-weight: 600; }
  .host { margin-top: 14px; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); word-break: break-all; }
  code { padding: 1px 6px; border-radius: 6px; background: var(--code); font-size: 14px; }
  footer { margin-top: 28px; padding-top: 16px; border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); }
</style>
</head>
<body>
<main>
  <img class="logo" src="${logo()}" alt="Agentic QA">
  <div class="badge" aria-hidden="true"><svg viewBox="0 0 24 24">${ok ? CHECK : CROSS}</svg></div>
  <h1>${title}</h1>
  <p>${body}</p>
  <div class="host">${escapeHtml(host)}</div>
  <footer>Agentic QA for Claude</footer>
</main>
</body>
</html>
`;
}
