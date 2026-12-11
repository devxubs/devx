# DevX POS Courier — Production Go-Live Checklist (updated 2026-12-11; supersedes Phase C4 text)

Live booking ships **disabled**. Activation is a deliberate,
admin-controlled sequence. Nothing here creates a real shipment
until the final step, which requires the owner's explicit
confirmation.

## 1. Database & code deployment
- [ ] Pull latest `muse`, restart the app.
- [ ] `npx prisma db push` (test DB first, then production with a fresh mysqldump backup).
- [ ] `npx prisma generate`.
- [ ] Verify `CourierShipment`, `CourierShipmentEvent`, `Order.courierProvider` exist.

## 2. Environment (server .env only, never source control)
- [ ] `COURIER_ENCRYPTION_KEY` — generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Back up separately from the DB. Losing it makes stored credentials unreadable.
- [ ] Provider credentials either in env (`STEADFAST_API_KEY/SECRET_KEY`, `PATHAO_CLIENT_ID/SECRET/USERNAME/PASSWORD/STORE_ID`) or saved encrypted via Settings → Courier (admin).
- [ ] `STEADFAST_WEBHOOK_TOKEN` — long random value, same as panel Callback token.
- [ ] `CRON_SECRET` — long random value for the reconcile cron.
- [ ] Public HTTPS origin reachable by Steadfast (webhook) — no localhost.

## 3. Provider verification (before enabling switches)
- [ ] Pathao: Test Connection in Settings → Courier (token issuance). Confirm store ID is approved in the panel. Sandbox booking test from a machine whose DNS resolves the sandbox host (the Muse sandbox cannot — fake-IP DNS is blocked by SSRF policy by design).
- [ ] Steadfast: no sandbox, no verification endpoint. Confirm API key/secret from the merchant panel. First live booking must be a single real order the owner explicitly approves, watched end-to-end.
- [ ] Pathao status vocabulary beyond "Pending" is provisional — confirm from panel/sandbox and update `src/lib/courier/statusMap.ts` if needed. Unknown statuses never move state, so this fails safe.
- [ ] Steadfast return-request response shape unverified — confirm on first real use.

## 4. Webhook & scheduler
- [ ] Steadfast panel: Callback URL `https://<domain>/api/courier/webhooks/steadfast`, Bearer token = `STEADFAST_WEBHOOK_TOKEN`.
- [ ] Pathao webhook: **not exposed** — signature scheme undocumented. Polling covers Pathao.
- [ ] Cron every 15–30 min: `POST /api/courier/reconcile` with `Authorization: Bearer <CRON_SECRET>`. Bounded batch (50), idempotent, database-locked overlap guard (safe across multiple instances sharing one DB; 10-min lock expiry).

## 5. Activation (owner-controlled, in order)
- [ ] Settings → Courier → Live API Booking: enable per-provider switch, then global switch. Save.
- [ ] Book ONE order via Order list → "Book Courier (API)". Verify consignment in provider panel, tracking, COD amount (includes customer delivery charge), and shipment panel history.
- [ ] Refresh status; confirm mirror fields on the order.
- [ ] Only then enable for staff (`order_update` holders can book/retry/refresh/reconcile).

## 6. Safety behavior staff must know
- Ambiguous outcome (timeout/uncertain): shipment stays locked in BOOKING. **Never retry blindly.** Check the provider panel, then Adopt consignment ID or confirm "not created" in Courier Shipments.
- Return requested ≠ cancelled. Only provider-confirmed outcomes change state.
- Delivered-order rebooking needs Admin confirmation and creates a new consignment.

## 7. Monitoring & recovery
- Shipment events + audit log (`COURIER_SHIPMENT`) record every transition; secrets/PII never logged.
- Stuck BOOKING rows = reconciliation queue; review daily until stable.
- Rollback: turn global switch off (instant, no deploy). Code rollback leaves shipment tables harmless. DB rollback = drop `CourierShipmentEvent`, `CourierShipment`, `Order.courierProvider` (only with backup; destroys shipment history).

## 8. Known limitations
- Steadfast delivery charge known only at settlement (stored null at booking).
- Pathao city/zone/area picker exists in the booking modal (optional);
  unselected locations auto-resolve from the address at Pathao.
- Bulk booking/retry/cancel exist as bounded per-item operations
  (provider bulk endpoints are still not used; Taratari single =
  bulk-create with 1 parcel per its documented contract).
- Rate limiter and webhook-audit sampling are in-process
  (best-effort; documented in code).
- Five adapters implemented (Steadfast, Pathao, REDX, eCourier,
  Taratari Express create-only); 13 registry providers BLOCKED
  (no authoritative API contract) and hidden from selection.
- Credential saves are compare-and-swap (concurrent save = 409);
  first save may seed from a complete env set — disclosed in the
  Configure modal and audit log. Sandbox/live is shown from the
  effective base-URL host (unknown when unrecognised).
- Sync health API reports the last recorded reconcile run
  (cron vs admin); "no run recorded" does not prove the external
  scheduler is absent.

## 9. Phase 8 addendum (2026-12-10, still current unless §8 says otherwise)
- Full production reference: `docs/COURIER_PRODUCTION.md` (capability matrix,
  env reference, webhook/cron setup, security + launch gates).
- REDX/eCourier/Taratari are implemented since this checklist was written;
  REDX webhook token env is `REDX_WEBHOOK_TOKEN`. Taratari is create-only.
- Automation switches (recommendation/assignment/auto-retry/sync) default
  OFF; auto-retry never retries ambiguous/permanent failures.
- COD settlements are staff-entered and unverified; delivered ≠ remitted.
- No provider is sandbox- or live-verified yet; Browser QA for all phases
  is still pending. Live booking remains OFF.
