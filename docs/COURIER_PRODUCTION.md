# DevX POS Courier — Production Readiness & Launch (Phase 8)

Status date: 2026-12-10. Baseline: `42d0891` plus Phase 8 hardening (uncommitted
until owner approval). **Live booking ships OFF and stays OFF until the owner
completes the launch checklist below.** No provider is live-verified; no real
shipment has been created by this system. Courier status never changes
`Order.status`.

## 1. Architecture overview

- Adapters: `src/lib/courier/{steadfast,pathao,redx,ecourier,taratari}.ts`
  behind capability declarations (`capabilities.ts`). Unsupported operations
  throw typed errors; they are never faked.
- Booking: `booking.ts` — explicit staff action only, idempotency keys,
  compare-and-set state transitions, nullable-unique `activeOrderKey`,
  ambiguity lock (uncertain create outcomes stay locked until reconciled;
  never blind-retry).
- Credentials: AES-256-GCM (`crypto.ts`), independent
  `COURIER_ENCRYPTION_KEY`, previous-key rotation with lazy re-encryption,
  masked display, blank-preserve saves, no plaintext fallback.
- Outbound HTTP: exact-host allowlist per provider, DNS validation + pinning,
  no redirects, request/response size caps, timeouts (`outbound.ts`,
  `baseUrl.ts`).
- Sync: Steadfast/REDX webhooks; Pathao/eCourier polling via reconcile cron;
  Taratari create-only (never polled). Monotonic state handling, append-only
  `CourierShipmentEvent` history, sanitized `SYNC_FAILED` records.
- Automation (Phase 6): recommendation, assignment rules, auto-retry of
  classified retryable failures only, tracking sync — all switches default
  OFF, admin-configured, audited. Recommendation/assignment never book.
- COD/analytics (Phase 7): expected vs collected-entered vs remitted-entered
  kept distinct; staff-entered settlements are labeled unverified; missing
  values render "—", never 0; on-time metrics unavailable (no verified ETA).

## 2. Provider capability matrix (18 registered)

| Provider | Create | Track | Cancel | Return | Webhook | Charge | Area | ETA | Readiness |
|---|---|---|---|---|---|---|---|---|---|
| Steadfast | ✓ | ✓ | — | ✓ | ✓ Bearer | — | — | — | Code-ready; contract unverified (panel-gated docs, no sandbox) |
| Pathao | ✓ | ✓ | — | — | — (docs unverified) | ✓ | ✓ | — | Code-ready; sandbox pending; test proves OAuth, not Store ID |
| REDX | ✓ | ✓ | ✓ | blocked (undocumented) | ✓ query token | ✓ | ✓ | — | Code-ready; sandbox pending; weight-grams assumption unverified |
| eCourier | ✓ | ✓ | ✓ Initiated only | — | — | — | ✓ | — | Code-ready; staging pending; zero-COD refused; COD composition unverified |
| Taratari Express | ✓ create-only | — | — | — | — | — | ✓ | — | Code-ready; no tracking/cancel/return/charge/sandbox documented |
| Paperfly, CarryBee | — | — | — | — | — | — | — | — | BLOCKED: panel-gated API docs; hidden from selection |
| Sundarban, RX Courier, Bahok, DigiBox*, Courier Fast, S A Paribahan, AJR Courier, Janani†, Shodagor Express, Karatoa Courier, USB Courier | — | — | — | — | — | — | — | — | BLOCKED: no authoritative public API contract; hidden from selection |

\* DigiBox is a locker/fulfillment network, not a conventional courier; it
needs a separate locker design, not a courier clone.
† Janani is physical-office booking only per its own terms.

Blocked providers: names remain in the registry, cannot be created/renamed
into, existing/historical records are preserved. No Manual/Custom providers.

## 3. Environment variables (server `.env` only, never source control)

Required for in-app credential storage:

- `COURIER_ENCRYPTION_KEY` — canonical base64, exactly 32 bytes.
  Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
  Back it up separately from the database; losing it makes stored
  credentials unreadable. Invalid/missing key = credential storage
  unavailable with a clear error (no plaintext fallback).
- `COURIER_ENCRYPTION_KEY_PREVIOUS` — optional, only during key rotation.

Required for background/webhook operation:

- `CRON_SECRET` — long random value (32+ chars recommended) for
  `POST /api/courier/reconcile`. Unset = cron auth fails closed.
- `STEADFAST_WEBHOOK_TOKEN` — long random value, matches panel callback token.
- `REDX_WEBHOOK_TOKEN` — long random value; REDX sends it as a query
  parameter (documented contract) — ensure proxy/access logs redact query
  strings for the webhook path.

Optional env credentials (alternative/complement to Settings → Courier;
values saved in Settings are encrypted in DB and take precedence once saved):

- Steadfast: `STEADFAST_API_KEY`, `STEADFAST_SECRET_KEY`, `STEADFAST_BASE_URL`
- Pathao: `PATHAO_CLIENT_ID`, `PATHAO_CLIENT_SECRET`, `PATHAO_USERNAME`,
  `PATHAO_PASSWORD`, `PATHAO_STORE_ID`, `PATHAO_BASE_URL`
- REDX: `REDX_ACCESS_TOKEN`, `REDX_BASE_URL`
- eCourier: `ECOURIER_API_KEY`, `ECOURIER_API_SECRET`, `ECOURIER_USER_ID`,
  `ECOURIER_PACKAGE_CODE`, `ECOURIER_BASE_URL`
- Taratari: `TARATARI_API_KEY`, `TARATARI_SECRET_KEY`, `TARATARI_BASE_URL`

Base URLs are restricted to each provider's exact-host allowlist
(production + documented sandbox/staging hosts). Any other host is rejected.
**Sandbox vs production is determined by the configured base URL** — verify
it in the provider's Configure modal before enabling booking; there is no
separate environment switch. Missing configuration produces explicit
"not configured" states, never silent success.

## 4. Webhooks

- Steadfast: `POST https://<domain>/api/courier/webhooks/steadfast`,
  `Authorization: Bearer <STEADFAST_WEBHOOK_TOKEN>`. Constant-time compare,
  deduplication, monotonic transitions, sanitized dead-letter audit rows
  (no payload/token stored). A reported HMAC signature scheme is unverified
  and not implemented.
- REDX: `POST https://<domain>/api/courier/webhooks/redx?token=<REDX_WEBHOOK_TOKEN>`
  (documented scheme). Same dedup/monotonic handling.
- Pathao: webhook **not implemented** — panel documentation unverified and
  public sources conflict. Polling covers Pathao. Do not register a Pathao
  callback until panel docs are provided.
- eCourier/Taratari: no webhook documented.

## 5. Cron / background jobs

Nothing runs automatically until the owner schedules it. Recommended:
every 15–30 minutes,
`POST /api/courier/reconcile` with `Authorization: Bearer <CRON_SECRET>`.
Bounded batches, provider-aware intervals (webhook providers 60m floor,
polling providers 30m), concurrency ≤10, DB overlap lock (manual run-now
uses the same lock), auto-retry runs only when its switch is ON and only
for classified retryable failures — ambiguous/permanent/unclassified
failures are never auto-retried. Sync Health (Courier Settings) shows last
success/failure, stale/never-synced/ambiguous counts, webhook delivery
visibility, and whether `CRON_SECRET` is set. It does not prove cron is
scheduled — verify in your scheduler.

## 6. Monitoring & troubleshooting

- Exception queue (Shipments explorer): failed, ambiguous, return-ambiguous,
  held, stale, never-synced, return-stale (>72h). Staff resolution requires
  a note and is audited; it never unlocks ambiguous bookings.
- Ambiguous booking: check the provider panel first, then adopt the
  consignment ID or confirm "not created" with evidence. Never retry blind.
- States operators must distinguish: failed vs retryable vs permanent vs
  ambiguous vs unverified vs missing data ("—") vs provider unavailable vs
  configuration missing. Missing is never displayed as zero or success.
- Audit: shipment events + AuditLog record transitions, automation,
  settlement entry/corrections (actor, reason, before/after). Credentials,
  tokens, and raw webhook payloads are never recorded.

## 7. COD / settlement limitations

No provider settlement feed is integrated. Collected/remitted amounts exist
only where staff entered them (labeled unverified). Delivered ≠ collected ≠
remitted. Settled status requires amount match **and** a reference.
Reconciliation discrepancies are computed and resolved with a required
reason; financial values are never silently overwritten, and sales/payment/
inventory records are never altered by courier analytics.

## 8. Security checklist

- [ ] `COURIER_ENCRYPTION_KEY` generated, backed up separately, not in git.
- [ ] Webhook/cron secrets long + random; proxy logs redact webhook query.
- [ ] Public HTTPS origin for webhooks; no localhost callbacks.
- [ ] Admin-only: credentials, booking/automation switches, COD corrections.
- [ ] Staff booking requires `order_update`; switches default OFF.
- [ ] Rate limits are per-process in-memory (reset on restart; not shared
      across instances) — acceptable single-instance, revisit if scaled out.
- [ ] Rotate any credential ever shared in screenshots/chat before go-live.

## 9. Deployment / rollback / incident response

Deploy: pull `muse`, restart, owner runs `prisma db push`/`generate` on the
test DB first (schema already includes courier models; Phase 8 adds none),
set env vars, configure providers in Settings, register webhooks, schedule
cron, verify Sync Health, then enable switches per provider, global last.
First live booking per provider: one owner-approved real order, watched
end-to-end in the provider panel.
Rollback: global booking switch OFF (instant, no deploy). Code rollback
leaves courier tables harmless. Never drop shipment tables without a backup
(destroys history). Incident: disable switches, preserve events/audit,
reconcile ambiguous shipments from provider panels before re-enabling.

## 10. Launch checklist (evidence-based)

| Gate | Status |
|---|---|
| Code-ready | ✓ Phases 1–8 implemented; automated courier suite green (see Phase 8 report) |
| Documentation-ready | ✓ This file + `COURIER_GO_LIVE.md` |
| Configuration-ready | ☐ Owner: env keys/secrets, provider credentials, webhook registration, cron scheduling |
| Provider-contract verified | ☐ Panel docs: Steadfast, Pathao webhook/status vocabulary; REDX weight/COD/return; eCourier COD/prepaid |
| Sandbox verified | ☐ REDX sandbox token, eCourier staging + package code, Pathao sandbox credentials |
| Live verified | ☐ First approved live booking per provider, watched end-to-end |
| Operationally verified | ☐ Browser QA (all 8 phases), cron running, Sync Health observed, exception queue reviewed |

Do not enable live booking until configuration + sandbox gates pass for
that provider. Enable provider-by-provider, never all at once.

## 11. Batch 3 — Pickup locations, sandbox prep, blocked providers

Pickup locations (`CourierPickupLocation`, Settings → Courier →
Pickup & Warehouse): admin CRUD, staff read for booking selectors,
transaction-safe single default, soft-delete, audit (field names
only). Provider IDs are non-secret identifiers; no credentials are
stored on pickup records. Explicit selection hard-fails when the
required ID is missing (Pathao Store ID; REDX pickup area for
quotes) — never guessed. No selection keeps legacy behavior
(Pathao credential Store ID, REDX store omitted); REDX quotes use
the default location's pickup area when one exists. Shipments
snapshot location id/name/provider store ID; retry reuses the
snapshot. Steadfast/eCourier/Taratari have no pickup payload field
— records are reference only there. Schema is additive; owner runs
`prisma db push` on `devx_pos_local_test` first (backup before),
production separately, never `--accept-data-loss`.

Sandbox verification prep (REDX, eCourier, Pathao): sandbox/staging
hosts are already allowlisted; environment follows the configured
base URL. Sequence per provider with owner-supplied credentials via
Settings/env (never chat): sandbox base URL → Test Connection
(fingerprint binds sandbox config; switching back invalidates) →
area/store/package lookups → charge quote (Pathao/REDX) → create →
track → cancel (REDX/eCourier) → REDX webhook. Verify REDX
weight-grams/COD composition/duplicate invoice/pickup semantics,
eCourier package eligibility/COD composition/zero-COD refusal,
Pathao Store ID validity/status vocabulary. Sandbox-verified is
not live-approved; switches stay OFF until per-provider approval.

Blocked providers remain blocked until owner-supplied official
documentation/credentials: Paperfly/CarryBee/Bahok (panel/KAM docs),
Courier Fast/S A Paribahan (corporate agreement + contract),
Sundarban/RX Courier/Shodagor/USB/AJR/Karatoa (written confirmation
an official API exists first), DigiBox (separate locker design),
Janani (physical-office-only terms). Steadfast/Taratari are
production-only: panel contract confirmation, non-mutating checks,
then one watched owner-approved real order each, Taratari last
(create-only manual close-out risk).


## 10. Addendum (2026-12-11, remaining-feasible pass)

- Pathao city/zone/area lookup route (`GET /api/courier/areas`,
  order-update gate, rate-limited, capability/active/configured
  gated) + booking-modal picker; selected IDs flow into booking
  and charge/recommendation inputs. Lookup never books.
- Exchange: per-attempt idempotency key in the shipment panel
  (rotated after a completed attempt); eCourier/Taratari
  exchange reuses the parent recipient inputs unless overridden;
  Taratari sends its documented `exchange: true` flag. eCourier
  v5.5 documents no exchange field, so none is invented.
- Credential-save compare-and-swap (409 on concurrent change),
  env-seeding disclosure, sandbox/live/unknown indicator from
  the base-URL host, minimum length (6, passwords exempt) for newly submitted
  secret values only (preserved/env values never re-judged).
- Duplicate provider guard (name variants + second API row per
  adapter) server-side, no schema change.
- Provider response field caps (status 100, consignment/tracking
  191, failure reason 500) and short-secret-shaped token
  redaction in provider messages.
- Rejected-webhook audit sampling (1 row/key/minute/process,
  suppressed count folded into the next row).
- Last reconcile run recorded in audit (cron vs admin) and
  exposed by sync-health; honest "no run recorded" state.
- REDX pickup-store import: admin-only, list creates nothing,
  import requires explicit selection + confirm, existing
  imports skipped, never auto-created.
- Exception/connection-failed notification cooldown (6h per
  shipment/provider) against status oscillation spam.
- Still blocked/external: sandbox credentials, panel docs,
  13 blocked providers, Steadfast/Taratari production
  verification. Live booking remains OFF.
