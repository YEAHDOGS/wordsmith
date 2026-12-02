# Security gate: the 20 public attacks

Every DOGS app must survive these before it ships. An item passes when it has a test, or a
reasoned check written here with the code it rests on. "Not here" means Wordsmith has no such
surface today; the item comes back the day one is added. "To check" means nobody has looked
yet. A failure becomes its own ticket.

Started 2026-12-01 against master bae16ff. First watch for Wordsmith, in order: 4, 20, 12, 8,
10, 7.

| # | Attack | Wordsmith today | Rests on | Test |
|---|--------|-----------------|----------|------|
| 1 | HTTP/2 rapid reset | Cloudflare's edge ends every connection before the Worker, with the rapid reset fix; the Worker never sees HTTP/2 framing. | Cloudflare Workers | |
| 2 | Over-long names and secrets | To check: every field a stranger can send (titles, bodies, token names, search) against a 52 and a 10,000 character value. Note titles are capped (`MAX_TITLE`). People sign in with GitHub, Google or Apple; the only passwords are the shared beta sign-up password and the Preview password, both rate limited per address. | `src/lib/models.js`, `api/lib/login.js` | |
| 3 | SAML bypass | Not here: no SAML. | | |
| 4 | Unverified email takes an account | To check: memberships and account linking follow verified emails only (PR #56), which covers part of it. Check each provider's verified flag is read, and that an Apple or Google sign-in cannot attach to an account made with GitHub through an unverified address. | `api/lib/oauth.js`, `api/lib/users.js` | |
| 5 | GraphQL alias brute force | Not here: no GraphQL. | | |
| 6 | 2FA code replay | Not here: no one-time codes. | | |
| 7 | Regex that hangs (ReDoS) | Pass: every regex literal in `src/` and `api/` is found and run on 20,000 character runs of the characters that make backtracking blow up; none takes over 250 ms. The one that came closest (the title field's line break pattern, about 250 ms on 20,000 tabs) is now a linear `oneLine` that finds each run of spaces once. | `src/lib/autosize.js` `oneLine` | tested: `tests/redos.test.js`, `tests/one-line.test.js` |
| 8 | JWT algorithm confusion | Pass by reading: no JWT is ever trusted from a caller. Sessions and agent tokens are random secrets looked up by their SHA-256. The one JWT read is Apple's id_token, which Wordsmith fetches itself from Apple's token endpoint over TLS (allowed by OpenID Connect without a signature check) and whose issuer and audience are checked; Google is read from its userinfo endpoint. The one JWT made is Apple's client secret, signed ES256. | `api/lib/auth.js`, `api/lib/crypto.js` `decodeJwtPayload`, `api/lib/oauth.js` | needs a test that a bearer JWT is refused |
| 9 | Request smuggling | Cloudflare's edge parses every request before the Worker and hands it a fresh one. | Cloudflare Workers | |
| 10 | Cache poisoning | Pass: every API answer, refusals included, is `private, no-store` and never goes into the edge cache. The one page cached at the edge is a public note (`/n/<id>`, 60 s), keyed by its URL and built only from that URL's origin and path and the note: X-Forwarded-Host, X-Host, X-Original-URL, X-Rewrite-URL, Forwarded and X-Forwarded-Proto change nothing in it, a query string never reaches it, and a private or missing note is a `no-store` 404 that is never kept. Attachments are `private` (browser only). GitHub lookups cached inside the Worker are keyed by the person's id. | `api/lib/http.js` `json`, `api/functions/n/[id].js`, `api/lib/attachments.js`, `api/lib/github-api.js` `cached` | tested: `tests/cache.test.js` |
| 11 | Spoofed IP header | Pass by reading: rate limits key on `CF-Connecting-IP`, which Cloudflare sets and a caller cannot; nothing reads X-Forwarded-For. | `api/lib/rate-limit.js` `clientIp` | |
| 12 | Views that skip per-person rules | Pass: two people on the real schema (every migration, in Node's SQLite): the second tries the first's ticket and design by id through every route that takes an id (read, change, claim, rate, events, attach, trash, delete), and through every list, search, events feed, standing context, sync pull and export, and gets nothing back and changes nothing. Found and fixed: a sync push carrying another person's id changed nothing of theirs but was answered as saved and wrote a "created" entry in the pusher's own timeline; such a row is now refused (`id already in use`). | `api/functions/api/sync.js`, `api/lib/rows.js` `takenByOthers`, `upsertStatement` | tested: `tests/isolation.test.js` (helper `tests/fake-d1.js`) |
| 13 | Predictable tokens | Pass by reading: sessions, agent tokens and IVs come from `crypto.getRandomValues`. | `api/lib/crypto.js` | |
| 14 | Timing attacks | Pass by reading: sessions and tokens are found by the SHA-256 of what was sent, so their time says nothing about the secret; webhook signatures are checked with WebCrypto `verify`, and other secrets with `sameSecret` (constant time). | `api/lib/auth.js`, `api/lib/crypto.js` | |
| 15 | Padding oracle | Pass by reading: stored OAuth tokens use AES-GCM, which has no padding and refuses a changed message whole. | `api/lib/crypto.js` | |
| 16 | Prototype pollution | Pass: a synced row keeps only the fields its model names, so a `__proto__` or `constructor` key in a body lands nowhere; diagrams copy only their listed node fields. No deep merge anywhere. `toApi` copies every key, but only of rows read from D1, whose column names are fixed. | `src/lib/models.js` `cleanRow`, `api/lib/diagrams.js` `mergeNodes`, `api/lib/rows.js` `toApi` | tested: `tests/prototype.test.js` |
| 17 | Template injection | Not here: no server template engine. The app renders text through Svelte, which escapes it. To check: the six `{@html}` uses in `src/`, each must get only text Wordsmith made or cleaned. | `src/` | |
| 18 | XML external entities | Not here: nothing in `api/` or `src/` parses XML. A .docx attachment is stored and handed back as a download, never opened; `src/lib/zip.js` only writes zips (Download my data). | | |
| 19 | WebSocket hijack | Not here: no route upgrades to a WebSocket (no `WebSocketPair` or `Upgrade` handling anywhere). | `api/worker.js` | |
| 20 | Unicode look-alike accounts | To check: accounts are keyed by the provider's account id, not a typed name; check display names and memberships by email (a look-alike email must not join someone's project). | `api/lib/users.js` | |
