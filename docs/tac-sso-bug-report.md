# Bug report: embedded widget SSO (`exchange_session`) fails with 400 on every load

**Reporter:** Aniraku (aniraku.tech) — we embed your comment widget on every Info/Watch page.
**Affected flow:** silent sign-in inside the embedded widget.

---

## Summary

The comment widget's silent SSO — `attemptSsoSessionCookieLogin()` in
`CommentSection.tsx` → `POST https://theanimecommunity.com/api/v1/auth/exchange_session`
— returns **400 (Bad Request) on every single page load** for users who are signed
in to TAC on your main site. The widget therefore always falls back to
"Log In / Sign Up", and users must sign in again every time.

We believe the root cause is browser third-party cookie partitioning/blocking:
the widget runs in a cross-origin iframe, and the TAC session cookie the
exchange depends on never reaches the request.

---

## Repro

1. Sign in to TAC at `theanimecommunity.com` (top-level, first-party).
2. Open any Aniraku info page, e.g.
   `https://aniraku.tech/info/191656/seitokai-ni-mo-ana-wa-aru` (widget loaded via
   `https://theanimecommunity.com/embed.js` → iframe `…/embed-widget`).
3. Widget mounts, `exchange_session` fires, DevTools shows:

```
POST https://theanimecommunity.com/api/v1/auth/exchange_session  400 (Bad Request)
  initiator: iframe-*.js (widget bundle)
  caller:    attemptSsoSessionCookieLogin @ CommentSection.tsx:86
  console:   "Error signing in with custom token: AxiosError: Request failed with status code 400"
```

4. Widget renders logged-out ("Log in to comment"). Reproduces on every load,
   every browser with third-party cookies partitioned/blocked (Brave by default;
   Chrome phase-out / Incognito; Safari; Firefox ETP).

**DevTools confirmation:** Network → `exchange_session` → Headers/Cookies — the
request carries **no `Cookie` request header** (browser flags cookies as not
sent); Application → Cookies shows TAC's cookie only under a partition key from
the top-level visit.

---

## Root-cause analysis

- The widget iframe (`theanimecommunity.com` inside `aniraku.tech`) is a
  **third-party context**. The session cookie set during a top-level TAC visit
  lives in the first-party jar; the iframe's partitioned jar doesn't contain it,
  and browsers that block third-party cookies drop it entirely.
- The exchange is purely cookie-authenticated (`withCredentials`), so the backend
  sees no session → 400.
- **Ruled out:** Cloudflare bot mitigation — challenges return 403 with a
  `cf-mitigated` header; the observed 400 reached the origin app. Adblockers —
  the only blocked requests in our captures are YouTube telemetry
  (`youtube-nocookie.com/...log_event`, `ERR_BLOCKED_BY_CLIENT`), unrelated.
- Note: the console message "Error signing in with custom token" is misleading —
  the exchange fails before any custom token exists. A clearer log (e.g.
  "session exchange failed: no session cookie") would help embedders a lot.

## Suggested fixes (any one of the first three resolves the login loop)

1. **Storage Access API (smallest change):** in
   `attemptSsoSessionCookieLogin`, call `await document.requestStorageAccess()`
   (guarded by `document.hasStorageAccess()`) before the XHR, so the iframe can
   read its first-party cookie jar; keep the current exchange as-is behind it.
2. **CHIPS:** issue the session cookie as `Secure; SameSite=None; Partitioned`,
   and have the widget's own Log In set the cookie inside the iframe partition —
   then document that a top-level TAC login doesn't transfer (partitioned jars
   are separate by design).
3. **Cookie-free SSO handshake (most robust):** `postMessage` a one-time
   handoff between parent page and widget, with the final token mint produced
   server-side, so the flow no longer depends on cookies at all.
4. **Status code/log hygiene:** return **401** (not 400) when the request has no
   session cookie, and include a machine-readable reason — it makes embedder
   debugging feasible.

## Secondary: CSP violations on `/embed-widget`

The embed page's own `script-src 'self'` CSP blocks two of your own resources:

```
Executing inline script violates CSP 'script-src 'self''
  → required hash: 'sha256-wFRuleR+F09hDLybFFjq84khXHlGtD5IpEM3sqHOtZ4='
Loading 'https://static.cloudflareinsights.com/beacon.min.js/vce701823…' blocked
```

That's Cloudflare Web Analytics auto-injection colliding with the page CSP.
Analytics-only impact today, but it pollutes every embedder's console. Fix:
exclude `/embed-widget` from CF Web Analytics auto-injection, or extend
`script-src` with the hash above plus `https://static.cloudflareinsights.com`.

Also worth verifying that Cloudflare challenge/WAF rules **exclude
`/api/v1/auth/*`** — an XHR cannot solve a managed challenge, and one rule
change would silently break the same flow with 403s.

---

## Environment

- Embedder: `aniraku.tech` (Vite SPA), widget via `embed.js` → `/embed-widget`
  iframe, `postMessage` init/ready/resize handshake only (no auth bridge).
- Observed: 2026-11-07, Chromium-based browsers, widget bundle
  `iframe-GtsaMD6V.js`; two `exchange_session` attempts per page load, both 400.
- Comments and threads themselves load fine — only authentication is affected.

## Addendum: same embed works from `localhost` (supporting evidence)

The identical embed (same `embed.js`, same `/embed-widget` iframe) silently
signs in successfully when the embedder is `http://localhost:*`, but 400s from
`https://aniraku.tech`. The widget code is byte-identical in both cases — only
the top-level site differs. This matches per-top-level-site cookie
partitioning: the `(localhost, theanimecommunity.com)` partitioned jar holds a
session cookie from a prior in-widget sign-in, while the
`(aniraku.tech, theanimecommunity.com)` jar is empty (users only sign in on
TAC's top-level site, whose first-party cookie is never shared with the iframe
partition). I.e. the SSO works exactly and only when the widget's partitioned
cookie jar happens to be populated — never via the top-level TAC login.

## Addendum 2: confirmed backend rejection reason (2026-11-07)

A same-origin probe executed inside `https://theanimecommunity.com/embed-widget`
itself (fresh browser, no TAC login) reproduces the failure and reveals the
exact backend response:

```
POST /api/v1/auth/exchange_session  →  400
{"error": "Session cookie is missing."}
```

Controlled comparison in the same fresh browser profile:

| Embedder | Widget mounts | Comments load | SSO |
|---|---|---|---|
| `https://aniraku.tech/info/191656/…` | ✅ | ✅ | ❌ → Log In / Sign Up |
| `http://localhost:3000/info/191656/…` | ✅ | ✅ | ❌ → Log In / Sign Up |
| top-level `theanimecommunity.com/embed-widget` | ✅ | n/a | ❌ `Session cookie is missing.` |

Both embedders fail **identically** for a visitor with no TAC cookies — the
embedder origin changes nothing in the request. The only variable that makes
SSO succeed is a TAC session cookie being present and sendable in the widget's
third-party context. That is exactly the state that differs between
`localhost` (developer browser has a usable cookie there) and production
(users' partitioned jar is empty and third-party cookies are blocked).
