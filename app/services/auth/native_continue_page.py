"""The one-tap Continue to igni mobile page, between a native sign-in and its code.

igni mobile's redirect is a private-use scheme, and any app can register
one, or start a sign-in of its own while naming igni mobile. If the
callback sent the code straight to the scheme, an identity provider that
signs the person in without asking (a session already open in the
browser) would hand such an app a session with nobody seeing a thing.
RFC 8252 §8.6 asks for exactly this instead: no code for a native client
without the person's interaction.

So the callback shows this page. It names the account and the app, and
its one button posts a ticket back to igni server, which only then mints
the code and sends the browser to the app (`POST /v1/auth/mobile/continue`).

The page is igni server's own and deliberately inert:

* **No script**, so nothing submits it but a tap. The CSP allows none.
* **Not frameable** (`frame-ancestors 'none'`, `X-Frame-Options: DENY`),
  so no other page can lay it under a button of its own.
* **Nothing loaded**, so the callback's URL is in no `Referer` and the
  ticket in no other server's log; the form posts only here, and the
  answer redirects only to the app's scheme (`form-action`).

Plain, in igni's colours (the portal's tokens, light and dark), with the
button at the foot of the screen where a thumb reaches.
"""

from __future__ import annotations

from html import escape
from urllib.parse import urlsplit

from fastapi import status
from fastapi.responses import HTMLResponse

from app.api.base_v1.schema.native_client import NativeAuthorization
from app.config import settings

#: Where the page's button posts: `app/api/base_v1/endpoints/client/native_sign_in.py`.
MOBILE_CONTINUE_PATH = '/v1/auth/mobile/continue'

#: igni's surface and text colours: the portal's light tokens
#: (`portal/src/ui/theme.css`) and its dark ones (ui-css). The primary
#: button is the text colour, as the portal's and the desktop's are;
#: igni orange stays off controls.
_STYLE = """
:root { color-scheme: light dark; --bg: #262624; --fg: #f0efea; --fg-muted: #b8b5ad; }
@media (prefers-color-scheme: light) { :root { --bg: #faf9f5; --fg: #1f1e1c; --fg-muted: #64635d; } }
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  background: var(--bg); color: var(--fg);
  font: 17px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", Helvetica, Arial, sans-serif;
}
main {
  display: flex; flex-direction: column; min-height: 100%; max-width: 30rem; margin: 0 auto;
  padding: 56px 24px calc(24px + env(safe-area-inset-bottom));
}
h1 { font-size: 28px; line-height: 1.2; margin: 0 0 16px; }
p { margin: 0 0 12px; }
.muted { color: var(--fg-muted); font-size: 15px; }
.account { font-weight: 600; overflow-wrap: anywhere; }
form { margin-top: auto; padding-top: 32px; }
button {
  width: 100%; min-height: 48px; border: 0; border-radius: 10px;
  background: var(--fg); color: var(--bg); font: inherit; font-weight: 600;
}
button:active { background: color-mix(in srgb, var(--fg) 80%, var(--bg)); }
"""

_PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<style>{style}</style>
</head>
<body>
<main>
{body}
</main>
</body>
</html>
"""

_CONTINUE = """<h1>Finish signing in</h1>
<p>You are signed in as <span class="account">{email}</span>.</p>
<p>Continue to hand this sign-in to the {client} app on this phone.</p>
<p class="muted">If you did not just open {client} to sign in, close this page instead.</p>
<form method="post" action="{action}">
<input type="hidden" name="ticket" value="{ticket}">
<button type="submit">Continue to {client}</button>
</form>"""

_EXPIRED = """<h1>This sign-in has expired</h1>
<p>It was not finished in time, or it was finished already.</p>
<p class="muted">Open igni mobile and sign in again.</p>"""


def continue_page(*, native: NativeAuthorization, client_name: str, email: str, ticket: str) -> HTMLResponse:
    """The page that asks the person to hand the sign-in to the app; its button posts `ticket`."""
    action = f'{settings.oauth_redirect_base_url.rstrip("/")}{MOBILE_CONTINUE_PATH}'
    body = _CONTINUE.format(
        email=escape(email), client=escape(client_name), action=escape(action), ticket=escape(ticket)
    )
    return _page(f'Continue to {client_name}', body, redirect_scheme=urlsplit(native.redirect_uri).scheme)


def expired_page() -> HTMLResponse:
    """What a tap on a spent, expired or unknown ticket gets: the app must start over."""
    return _page('Sign-in expired', _EXPIRED, status_code=status.HTTP_400_BAD_REQUEST)


def _page(title: str, body: str, *, redirect_scheme: str = '', status_code: int = status.HTTP_200_OK) -> HTMLResponse:
    form_action = "form-action 'self'" + (f' {redirect_scheme}:' if redirect_scheme else '')
    return HTMLResponse(
        _PAGE.format(title=escape(title), style=_STYLE, body=body),
        status_code=status_code,
        headers={
            'Content-Security-Policy': (
                f"default-src 'none'; style-src 'unsafe-inline'; {form_action}; "
                "frame-ancestors 'none'; base-uri 'none'"
            ),
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
        },
    )
