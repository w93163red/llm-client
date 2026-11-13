export interface LoginPageState {
  readonly to: string
  readonly notice?: { readonly tone: 'error' | 'info'; readonly text: string }
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

export const LOGIN_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: light-dark(#f5f6f7, #151517);
  --card: light-dark(#ffffff, #232324);
  --line: light-dark(rgba(0, 0, 0, .12), rgba(255, 255, 255, .16));
  --text: light-dark(#0f1115, #f9fafb);
  --muted: light-dark(#61666b, #cfd3d6);
  --field: light-dark(rgba(38, 49, 72, .06), rgba(255, 255, 255, .07));
  --ink: light-dark(#0f1115, #f9fafb);
  --on-ink: light-dark(#ffffff, #0f1115);
  --danger: light-dark(#b42318, #f97066);
  --danger-bg: light-dark(rgba(236, 19, 19, .06), rgba(242, 90, 90, .15));
  --info-bg: light-dark(rgba(38, 49, 72, .06), rgba(255, 255, 255, .08));
}
* { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px;
  background: var(--bg); color: var(--text);
  font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif;
}
main { width: 100%; max-width: 360px; background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 28px 24px 24px; }
h1 { margin: 0 0 4px; font-size: 20px; font-weight: 650; }
p { margin: 0 0 20px; color: var(--muted); }
label { display: block; margin-bottom: 6px; font-weight: 550; }
input[type=password] {
  width: 100%; height: 40px; padding: 0 12px; border: 1px solid var(--line); border-radius: 8px;
  background: var(--field); color: var(--text); font: inherit;
}
input[type=password]:focus-visible { outline: 2px solid var(--ink); outline-offset: 1px; }
button {
  margin-top: 16px; width: 100%; height: 40px; border: 0; border-radius: 8px;
  background: var(--ink); color: var(--on-ink); font: inherit; font-weight: 600; cursor: pointer;
}
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.notice { margin: 0 0 16px; padding: 10px 12px; border-radius: 8px; color: var(--text); }
.notice.error { background: var(--danger-bg); color: var(--danger); }
.notice.info { background: var(--info-bg); }
`

export function renderLoginPage(state: LoginPageState): string {
  const notice = state.notice === undefined ? '' : `<div class="notice ${state.notice.tone}" role="${state.notice.tone === 'error' ? 'alert' : 'status'}" data-testid="login-notice">${escapeHtml(state.notice.text)}</div>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sign in to Mishu</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>Mishu</h1>
<p>Enter the password to continue.</p>
${notice}<form method="post" action="/login" data-testid="login-form">
<input type="hidden" name="to" value="${escapeHtml(state.to)}">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
<button type="submit">Sign in</button>
</form>
</main>
</body>
</html>
`
}
