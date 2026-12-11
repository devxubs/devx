/**
 * Courier booking service (Phase C1) — SERVER-SIDE ONLY.
 *
 * Orchestrates explicit API booking on top of CourierShipment:
 * eligibility validation, idempotent shipment creation, provider
 * call, state transitions with activeOrderKey held/released
 * atomically, D3 Order mirror updates, shipment events, and
 * audit rows. Manual courier assignment never touches this code.
 *
 * Safety rules (approved architecture):
 *  - Booking is always explicitly requested; selecting a courier
 *    name never books.
 *  - Global master switch + per-provider switch + configured
 *    credentials are all required; defaults are OFF.
 *  - Idempotency: client key (unique) -> activeOrderKey (unique)
 *    -> per-attempt merchantRef (unique per provider). Pathao
 *    duplicate merchant_order_id behavior is never relied upon.
 *  - Ambiguous provider outcomes (timeout / network / 5xx during
 *    create) NEVER blind-retry: the shipment stays BOOKING with
 *    activeOrderKey held until reconciliation.
 *  - Order.status is never read for lifecycle control and never
 *    written. COD = max(0, round(dueAmount)) — includes the
 *    customer-facing delivery charge (approved, unchanged).
 */
import { prisma } from "@src/lib/prisma";
import { logAudit, type AuditActor } from "@src/lib/audit";
import {
   isProviderBookable,
   resolveBookingSwitches,
   type CourierBookingSwitches,
   type CourierProviderId,
} from "./config";
import { getAllProviderHealth } from "./credentials";
import {
   CourierApiError,
   CourierError,
   CourierNotImplementedError,
} from "./errors";
import {
   COURIER_CAPABILITY_DECLARATIONS,
   getCapabilityDeclaration,
} from "./capabilities";
import { getCourierProvider, type AnyCourierProvider } from "./index";
import { mapToShipmentState } from "./statusMap";
import {
   isTerminalShipment,
   merchantRefForAttempt,
   nextShipmentState,
   normalizeBdPhone,
   resolvePathaoWeightKg,
} from "./shipmentState";
import type { CreateConsignmentInput } from "./types";
import { applyInvoicePrefix } from "./providers";
import { getProviderVerificationState } from "./verificationState";
import { resolvePickupForBooking } from "./pickupLocations";
import {
   capProviderField,
   MAX_CONSIGNMENT_ID_LENGTH,
   MAX_FAILURE_REASON_LENGTH,
   MAX_PROVIDER_STATUS_LENGTH,
   MAX_TRACKING_CODE_LENGTH,
} from "./http";
import { shipmentExceptionReasons } from "./shipmentView";
import {
   courierEventForShipmentState,
   createCourierNotifier,
   type CourierNotificationEvent,
   type CourierNotifier,
} from "./courierNotifications";
import {
   resolveCourierModuleEnabled,
   resolveDefaultCourierNote,
   resolveDefaultParcelWeightKg,
   resolveDefaultSendItemDescription,
} from "@src/lib/courierSubmission";

export interface BookingDeps {
   db?: any;
   providerFactory?: (id: CourierProviderId) => Promise<AnyCourierProvider>;
   switches?: CourierBookingSwitches;
   configuredProviders?: CourierProviderId[];
   verifiedProviders?: CourierProviderId[];
   /** Notification producer override (tests); false suppresses
    * per-item producers (bulk aggregation emits summaries). */
   notify?: CourierNotifier | false;
}

export interface BookShipmentInput {
   orderId: string; // Order.id (cuid)
   provider: CourierProviderId;
   idempotencyKey: string;
   weightKg?: number | null;
   recipientCityId?: number | null;
   recipientZoneId?: number | null;
   recipientAreaId?: number | null;
   /** eCourier documented mandatory location names + zip +
    * optional package override (default: configured code).
    * recipientArea is also Taratari Express's documented
    * mandatory `area` name — explicit input, never guessed. */
   recipientCity?: string | null;
   recipientThana?: string | null;
   recipientArea?: string | null;
   recipientZip?: string | null;
   packageCode?: string | null;
   /** Explicit pickup location (Batch 3). Missing required
    * provider IDs hard-fail; omit for legacy booking. */
   pickupLocationId?: string | null;
   /** Exchange parcel (Taratari documented flag; ignored by
    * adapters without a documented exchange field). */
   isExchange?: boolean;
   note?: string | null;
   /** Required when rebooking after a Delivered shipment. */
   adminConfirmedRebook?: boolean;
   actor: AuditActor;
   actorIsAdmin: boolean;
}

const PROVIDER_LABELS: Record<CourierProviderId, string> = {
   steadfast: "Steadfast",
   pathao: "Pathao",
   redx: "REDX",
   ecourier: "eCourier",
   taratari: "Taratari Express",
};

// Provider address limits from documented contracts.
const ADDRESS_MAX: Record<CourierProviderId, number> = {
   steadfast: 250,
   pathao: 220,
   // REDX documents no address length limit; this is an
   // internal sanity cap only, not a provider contract.
   redx: 1000,
   // eCourier v5.5: recipient_address not more than 40 chars.
   ecourier: 40,
   // Taratari documents no address length limit; internal
   // sanity cap only, not a provider contract.
   taratari: 1000,
};

function bookingError(code: string, message: string): CourierError {
   return new CourierError(code, message, "unknown", false);
}

/** After-commit courier notification (Batch 2). Runs only for
 * the caller that won the CAS transition; failures are
 * swallowed inside the notifier. */
async function emitCourierNotification(
   db: any,
   deps: BookingDeps,
   event: CourierNotificationEvent,
   provider: CourierProviderId,
   merchantRef?: string | null,
   count?: number,
): Promise<void> {
   if (deps.notify === false) return;
   const notify = deps.notify ?? createCourierNotifier(db);
   await notify({
      event,
      providerLabel: PROVIDER_LABELS[provider],
      merchantRef: merchantRef ?? null,
      count,
   }).catch(() => { /* never break booking */ });
}

async function loadSwitches(db: any): Promise<CourierBookingSwitches> {
   const settings = await db.storeSetting.findUnique({
      where: { id: "default" },
      select: { customConfig: true },
   });
   return resolveBookingSwitches(settings?.customConfig);
}

/** Phase 3: general + provider booking defaults (best-effort reads). */
async function loadBookingDefaults(db: any, provider: CourierProviderId) {
   let customConfig: unknown = null;
   let deliveryConfig: any = null;
   try {
      const settings = await db.storeSetting.findUnique({
         where: { id: "default" }, select: { customConfig: true },
      });
      customConfig = settings?.customConfig;
   } catch { /* defaults are a convenience */ }
   try {
      const row = await db.courierProvider.findFirst({
         where: { adapterId: provider, integrationType: "API", isActive: true },
         select: { deliveryConfig: true },
      });
      deliveryConfig = row?.deliveryConfig ?? null;
   } catch { /* provider table may be unavailable */ }
   return {
      moduleEnabled: resolveCourierModuleEnabled(customConfig),
      generalNote: resolveDefaultCourierNote(customConfig),
      generalWeightKg: resolveDefaultParcelWeightKg(customConfig),
      invoicePrefix: typeof deliveryConfig?.invoicePrefix === "string" ? deliveryConfig.invoicePrefix : null,
      providerWeightKg: typeof deliveryConfig?.defaultWeightKg === "number" ? deliveryConfig.defaultWeightKg : null,
      // Provider legacy override wins when explicitly set;
      // otherwise the centralized general default applies.
      sendItemDescription: typeof deliveryConfig?.sendItemDescription === "boolean"
         ? deliveryConfig.sendItemDescription
         : resolveDefaultSendItemDescription(customConfig),
      providerNote: typeof deliveryConfig?.defaultNote === "string" ? deliveryConfig.defaultNote : null,
   };
}

async function assertBookable(
   db: any,
   provider: CourierProviderId,
   deps: BookingDeps,
): Promise<void> {
   const switches = deps.switches ?? (await loadSwitches(db));
   let configured: boolean;
   if (deps.configuredProviders) {
      configured = deps.configuredProviders.includes(provider);
   } else {
      const health = await getAllProviderHealth(db);
      configured =
         health.find((entry) => entry.provider === provider)
            ?.effectiveConfigured === true;
   }
   const defaults = await loadBookingDefaults(db, provider);
   if (!defaults.moduleEnabled) {
      throw bookingError(
         "COURIER_MODULE_DISABLED",
         "The courier module is disabled in Settings → Courier. Manual courier assignment remains available.",
      );
   }
   // An active API CourierProvider row is required: env-only
   // credentials (never added in Settings) or a deactivated
   // provider must not book, even with switches on.
   const verification = await getProviderVerificationState(db, provider);
   if (!verification.active) {
      throw bookingError(
         "COURIER_PROVIDER_NOT_ACTIVE",
         `${PROVIDER_LABELS[provider]} is not an active API courier. Add and activate it in Settings \u2192 Courier before booking.`,
      );
   }
   // Rule 9.3 at the booking gate too: a provider enabled
   // earlier whose verification went stale (credential/base-URL
   // change clears lastTestOk) must not book until re-verified.
   const verified = deps.verifiedProviders
      ? deps.verifiedProviders.includes(provider)
      : verification.verified;
   if (!verified) {
      throw bookingError(
         "COURIER_NOT_VERIFIED",
         `${PROVIDER_LABELS[provider]} connection is not verified. Run Test Connection successfully in Settings \u2192 Courier before booking.`,
      );
   }
   if (!isProviderBookable(provider, configured, switches, verified)) {
      throw bookingError(
         "COURIER_BOOKING_DISABLED",
         `Live booking with ${PROVIDER_LABELS[provider]} is not enabled. An administrator must configure credentials and enable live booking first.`,
      );
   }
}

function isUniqueViolation(err: unknown): boolean {
   return (
      typeof err === "object" &&
      err !== null &&
      (err as { code?: string }).code === "P2002"
   );
}

/**
 * Ambiguous = the provider may have created the parcel (H1).
 * Only a definitive provider rejection (4xx / body-level error)
 * or a pre-send configuration failure is safe to mark FAILED.
 * Timeout, network, 5xx, malformed/incomplete 200 responses
 * (invalid_response), and unknown post-send errors all leave
 * provider acceptance uncertain — the lock stays held.
 */
export function isAmbiguousBookingError(err: unknown): boolean {
   if (err instanceof CourierApiError) {
      if (err.kind === "timeout" || err.kind === "network") return true;
      if (err.kind === "invalid_response") return true;
      // M3: 401 on create is never auto-retried and its outcome
      // is treated as uncertain until panel reconciliation.
      if (err.status === 401) return true;
      if (typeof err.status === "number" && err.status >= 500) return true;
      return false;
   }
   if (err instanceof CourierError) {
      // Typed pre-send failures (not configured, not implemented)
      // never reached the provider.
      return false;
   }
   // Unknown error after the request was sent: uncertain.
   return true;
}

function stateConflictError(): CourierError {
   return bookingError(
      "COURIER_STATE_CONFLICT",
      "This shipment changed state while the action was in progress. Re-read the shipment and try again.",
   );
}

/**
 * Atomic compare-and-set transition (H3). Returns the updated
 * row, or null when the expected state no longer matches —
 * callers must report a conflict, never force an overwrite.
 */
async function transitionShipment(
   tx: any,
   shipmentId: string,
   expected: Record<string, unknown>,
   data: Record<string, unknown>,
): Promise<any | null> {
   const { count } = await tx.courierShipment.updateMany({
      where: { id: shipmentId, ...expected },
      data,
   });
   if (count === 0) return null;
   return tx.courierShipment.findUnique({ where: { id: shipmentId } });
}

async function appendEvent(
   tx: any,
   shipmentId: string,
   type: string,
   providerStatus?: string | null,
   detail?: Record<string, unknown> | null,
): Promise<void> {
   await tx.courierShipmentEvent.create({
      data: {
         shipmentId,
         type,
         providerStatus: capProviderField(providerStatus, MAX_PROVIDER_STATUS_LENGTH),
         ...(detail ? { detail } : {}),
      },
   });
}

async function auditShipment(
   tx: any,
   actor: AuditActor,
   shipment: any,
   operation: string,
   summary: string,
): Promise<void> {
   await logAudit(tx, {
      actor,
      action: "UPDATE",
      entityType: "COURIER_SHIPMENT",
      entityId: shipment.id,
      entityCustomId: capProviderField(shipment.merchantRef, 191),
      summary: summary.slice(0, 500),
      changes: {
         provider: shipment.provider,
         operation,
         merchantRef: shipment.merchantRef,
         consignmentId: capProviderField(shipment.consignmentId, MAX_CONSIGNMENT_ID_LENGTH),
      },
   });
}

/** Mirror the active shipment onto the Order D3 fields. */
async function mirrorToOrder(tx: any, shipment: any): Promise<void> {
   await tx.order.update({
      where: { id: shipment.orderId },
      data: {
         courier: PROVIDER_LABELS[shipment.provider as CourierProviderId],
         courierProvider: shipment.provider,
         courierConsignmentId: capProviderField(shipment.consignmentId, MAX_CONSIGNMENT_ID_LENGTH),
         courierTrackingCode: capProviderField(shipment.trackingCode, MAX_TRACKING_CODE_LENGTH),
         courierProviderStatus: capProviderField(shipment.providerStatus, MAX_PROVIDER_STATUS_LENGTH),
         courierStatus: shipment.shipmentState ?? "Pending",
         courierCharge: shipment.deliveryCharge ?? undefined,
         courierSubmittedAt: shipment.bookedAt ?? undefined,
         courierLastSyncAt: shipment.lastSyncAt ?? undefined,
      },
   });
}

interface ValidatedOrder {
   order: any;
   recipientName: string;
   recipientPhone: string;
   recipientAddress: string;
   codAmount: number;
   weightKg: number | null;
}

function validateOrderForBooking(
   order: any,
   provider: CourierProviderId,
   input: BookShipmentInput,
): ValidatedOrder {
   if (!order || order.isDeleted) {
      throw bookingError("COURIER_ORDER_NOT_FOUND", "Order not found.");
   }
   const name = String(order.customer?.name || "").trim();
   const phone = normalizeBdPhone(String(order.customer?.phone || ""));
   const address = String(order.customer?.address || "").trim();
   const missing: string[] = [];
   if (!name) missing.push("recipient name");
   if (!phone) missing.push("valid Bangladesh recipient phone (11 digits)");
   if (!address) missing.push("recipient address");
   if (missing.length > 0) {
      throw bookingError(
         "COURIER_ORDER_INCOMPLETE",
         `Cannot book this order — missing ${missing.join(", ")}.`,
      );
   }
   if (address.length > ADDRESS_MAX[provider]) {
      throw bookingError(
         "COURIER_ADDRESS_TOO_LONG",
         `Recipient address is ${address.length} characters; ${PROVIDER_LABELS[provider]} accepts at most ${ADDRESS_MAX[provider]}. Shorten the address before booking.`,
      );
   }
   if (name.length > 100) {
      throw bookingError(
         "COURIER_NAME_TOO_LONG",
         "Recipient name exceeds the provider limit of 100 characters.",
      );
   }
   if (input.note && input.note.trim().length > 480) {
      throw bookingError(
         "COURIER_NOTE_TOO_LONG",
         "Booking note exceeds the provider limit of 480 characters.",
      );
   }
   let weightKg: number | null = null;
   if (provider === "redx") {
      // REDX requires parcel_weight (grams on the wire). Use the
      // explicit/default weight, else 1 kg — same defaulting
      // posture as Pathao; no documented REDX range to enforce.
      const w =
         input.weightKg === null || input.weightKg === undefined
            ? 1
            : Number(input.weightKg);
      if (!Number.isFinite(w) || w <= 0) {
         throw bookingError(
            "COURIER_WEIGHT_INVALID",
            "REDX parcel weight must be a positive number of kilograms.",
         );
      }
      weightKg = Math.round(w * 100) / 100;
      if (
         input.recipientAreaId !== null &&
         input.recipientAreaId !== undefined &&
         (!Number.isInteger(input.recipientAreaId) ||
            input.recipientAreaId <= 0)
      ) {
         throw bookingError(
            "COURIER_LOCATION_INVALID",
            "REDX recipient area ID is invalid.",
         );
      }
   }
   if (provider === "pathao") {
      weightKg = resolvePathaoWeightKg(input.weightKg);
      if (weightKg === null) {
         throw bookingError(
            "COURIER_WEIGHT_INVALID",
            "Pathao parcel weight must be between 0.5 and 10 kg.",
         );
      }
      for (const [label, value] of [
         ["city", input.recipientCityId],
         ["zone", input.recipientZoneId],
         ["area", input.recipientAreaId],
      ] as const) {
         if (
            value !== null &&
            value !== undefined &&
            (!Number.isInteger(value) || value <= 0)
         ) {
            throw bookingError(
               "COURIER_LOCATION_INVALID",
               `Pathao recipient ${label} ID is invalid.`,
            );
         }
      }
   }
   if (provider === "ecourier") {
      // Documented mandatory strings, each ≤40 chars; zip
      // mandatory in the v5.5 table. Never guessed from the
      // free-text address.
      for (const [label, value] of [
         ["recipient city", input.recipientCity],
         ["recipient thana", input.recipientThana],
         ["recipient area", input.recipientArea],
         ["recipient zip", input.recipientZip],
      ] as const) {
         const trimmed = String(value ?? "").trim();
         if (!trimmed) {
            throw bookingError(
               "COURIER_LOCATION_INVALID",
               `eCourier booking requires the ${label}.`,
            );
         }
         if (trimmed.length > 40) {
            throw bookingError(
               "COURIER_LOCATION_INVALID",
               `eCourier ${label} exceeds the documented 40-character limit.`,
            );
         }
      }
      if (input.note && input.note.trim().length > 255) {
         throw bookingError(
            "COURIER_NOTE_TOO_LONG",
            "eCourier booking note (comments) exceeds the documented 255-character limit.",
         );
      }
      if (Math.max(0, Math.round(Number(order.dueAmount) || 0)) <= 0) {
         throw bookingError(
            "COURIER_ORDER_INCOMPLETE",
            "eCourier booking requires a COD amount above 0 — v5.5 does not allow product_price 0 for COD and does not define the prepaid payment_method.",
         );
      }
   }
   if (provider === "taratari") {
      // Documented mandatory `area` name (from /get-area).
      // Never guessed from the free-text address.
      if (!String(input.recipientArea ?? "").trim()) {
         throw bookingError(
            "COURIER_LOCATION_INVALID",
            "Taratari Express booking requires the recipient area (a documented /get-area name). Select it explicitly before booking.",
         );
      }
   }
   return {
      order,
      recipientName: name,
      recipientPhone: phone as string,
      recipientAddress: address,
      // Approved COD: outstanding due, includes customer-facing
      // delivery charge, excludes advance already paid.
      codAmount: Math.max(0, Math.round(Number(order.dueAmount) || 0)),
      weightKg,
   };
}

async function loadOrder(db: any, orderId: string): Promise<any> {
   return db.order.findUnique({
      where: { id: orderId },
      include: { customer: true, items: { select: { name: true, quantity: true } } },
   });
}

/**
 * Execute the provider create call for a BOOKING shipment and
 * persist the outcome. Shared by book + retry.
 */
async function executeBooking(
   db: any,
   shipment: any,
   validated: ValidatedOrder,
   input: BookShipmentInput,
   deps: BookingDeps,
): Promise<any> {
   const provider = shipment.provider as CourierProviderId;
   const factory =
      deps.providerFactory ?? ((id) => getCourierProvider(id, process.env, db));
   const client = await factory(provider);
   const defaults = await loadBookingDefaults(db, provider);
   const itemDescription = defaults.sendItemDescription && Array.isArray(validated.order?.items)
      ? validated.order.items.map((i: any) => `${i.name} x${i.quantity}`).join(", ").slice(0, 500) || undefined
      : undefined;
   const consignmentInput: CreateConsignmentInput = {
      invoice: shipment.merchantRef,
      itemDescription,
      recipientName: validated.recipientName,
      recipientPhone: validated.recipientPhone,
      recipientAddress: validated.recipientAddress,
      codAmount: validated.codAmount,
      note: input.note?.trim() || undefined,
      weightKg: validated.weightKg ?? undefined,
      recipientCityId: input.recipientCityId ?? undefined,
      recipientZoneId: input.recipientZoneId ?? undefined,
      recipientAreaId: input.recipientAreaId ?? undefined,
      recipientCity: input.recipientCity ?? undefined,
      recipientThana: input.recipientThana ?? undefined,
      recipientArea: input.recipientArea ?? undefined,
      recipientZip: input.recipientZip ?? undefined,
      packageCode: input.packageCode ?? undefined,
      exchange: input.isExchange === true ? true : undefined,
      // Snapshot wins: retry sends the exact store ID of the
      // original attempt, never a re-resolved current value.
      storeId: shipment.pickupProviderStoreId ?? undefined,
   };

   let result;
   try {
      result = await client.createConsignment(consignmentInput);
   } catch (err) {
      const message =
         err instanceof Error ? err.message : "Provider booking failed.";
      if (isAmbiguousBookingError(err)) {
         // Stay BOOKING, activeOrderKey held. Never blind-retry.
         const updated = await db.$transaction(async (tx: any) => {
            const row = await transitionShipment(
               tx,
               shipment.id,
               { bookingState: "BOOKING" },
               {
                  failureReason: capProviderField(`Ambiguous provider outcome — the parcel may already exist. Reconciliation required before any retry. (${message})`, MAX_FAILURE_REASON_LENGTH),
               },
            );
            if (!row) throw stateConflictError();
            await appendEvent(tx, shipment.id, "BOOKING_AMBIGUOUS", null, {
               error: capProviderField(message, MAX_FAILURE_REASON_LENGTH),
               kind: err instanceof CourierError ? err.kind : "unknown",
               status: err instanceof CourierApiError ? err.status : null,
               code: err instanceof CourierError ? err.code : null,
            });
            await auditShipment(
               tx,
               input.actor,
               row,
               "booking_ambiguous",
               `Ambiguous ${PROVIDER_LABELS[provider]} booking for ${shipment.merchantRef} — reconciliation required`,
            );
            return row;
         });
         await emitCourierNotification(db, deps, "courier.booking_ambiguous", provider, shipment.merchantRef);
         return updated;
      }
      // Definitive rejection: FAILED, release activeOrderKey atomically.
      const updated = await db.$transaction(async (tx: any) => {
         const row = await transitionShipment(
            tx,
            shipment.id,
            { bookingState: "BOOKING" },
            {
               bookingState: "FAILED",
               activeOrderKey: null,
               failureReason: capProviderField(message, MAX_FAILURE_REASON_LENGTH),
            },
         );
         if (!row) throw stateConflictError();
         await appendEvent(tx, shipment.id, "BOOKING_FAILED", null, {
            error: capProviderField(message, MAX_FAILURE_REASON_LENGTH),
            kind: err instanceof CourierError ? err.kind : "unknown",
            status: err instanceof CourierApiError ? err.status : null,
            code: err instanceof CourierError ? err.code : null,
            retryable: err instanceof CourierError ? err.retryable : false,
         });
         await auditShipment(
            tx,
            input.actor,
            row,
            "booking_failed",
            `${PROVIDER_LABELS[provider]} booking failed for ${shipment.merchantRef}`,
         );
         return row;
      });
      await emitCourierNotification(db, deps, "courier.booking_failed", provider, shipment.merchantRef);
      return updated;
   }

   const bookedAt = new Date();
   const updated = await db.$transaction(async (tx: any) => {
      // H3: only a still-BOOKING row may become BOOKED. If staff
      // reconciled it away mid-call, report conflict instead of
      // resurrecting a terminal shipment.
      const row = await transitionShipment(
         tx,
         shipment.id,
         { bookingState: "BOOKING" },
         {
            bookingState: "BOOKED",
            shipmentState: "Pending",
            consignmentId: capProviderField(result.consignmentId, MAX_CONSIGNMENT_ID_LENGTH),
            trackingCode: capProviderField(result.trackingCode, MAX_TRACKING_CODE_LENGTH),
            providerStatus: capProviderField(result.providerStatus, MAX_PROVIDER_STATUS_LENGTH),
            deliveryCharge: result.deliveryCharge ?? null,
            failureReason: null,
            bookedAt,
            lastSyncAt: bookedAt,
         },
      );
      if (!row) throw stateConflictError();
      await appendEvent(
         tx,
         shipment.id,
         "BOOKED",
         result.providerStatus ?? null,
         { consignmentId: capProviderField(result.consignmentId, MAX_CONSIGNMENT_ID_LENGTH) },
      );
      await mirrorToOrder(tx, row);
      await auditShipment(
         tx,
         input.actor,
         row,
         "booked",
         `Booked ${PROVIDER_LABELS[provider]} shipment ${shipment.merchantRef} (consignment ${result.consignmentId})`,
      );
      return row;
   });
   await emitCourierNotification(db, deps, "courier.booked", provider, shipment.merchantRef);
   return updated;
}

export async function bookShipment(
   input: BookShipmentInput,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!input.idempotencyKey?.trim()) {
      throw bookingError(
         "COURIER_IDEMPOTENCY_KEY_REQUIRED",
         "An idempotency key is required to book a shipment.",
      );
   }
   // Repeated idempotency key returns the original shipment —
   // but only for the same order + provider (M1). A key reused
   // for a different booking is a client bug, never a silent
   // wrong-order success.
   const existing = await db.courierShipment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
   });
   if (existing) {
      if (
         existing.orderId !== input.orderId ||
         existing.provider !== input.provider
      ) {
         throw bookingError(
            "COURIER_IDEMPOTENCY_KEY_MISMATCH",
            "This idempotency key was already used for a different order or provider.",
         );
      }
      return existing;
   }

   await assertBookable(db, input.provider, deps);
   const order = await loadOrder(db, input.orderId);
   // Phase 3 defaults: explicit input wins, then provider
   // Booking Defaults, then General Courier Configuration.
   const defaults = await loadBookingDefaults(db, input.provider);
   if (input.weightKg == null) {
      input.weightKg = defaults.providerWeightKg ?? defaults.generalWeightKg;
   }
   if (!input.note?.trim()) {
      input.note = defaults.providerNote ?? defaults.generalNote;
   }
   const validated = validateOrderForBooking(order, input.provider, input);
   const pickup = await resolvePickupForBooking(db, input.provider, input.pickupLocationId);

   const prior = await db.courierShipment.findMany({
      where: { orderId: input.orderId },
      orderBy: { createdAt: "desc" },
   });
   const active = prior.find(
      (row: any) => !isTerminalShipment(row.bookingState, row.shipmentState),
   );
   if (active) {
      throw bookingError(
         "COURIER_ALREADY_ACTIVE",
         `This order already has an active ${PROVIDER_LABELS[active.provider as CourierProviderId]} shipment (${active.merchantRef}). It cannot be booked again until that shipment is terminal.`,
      );
   }
   const lastDelivered = prior.find(
      (row: any) => row.shipmentState === "Delivered",
   );
   if (lastDelivered && !(input.actorIsAdmin && input.adminConfirmedRebook)) {
      throw bookingError(
         "COURIER_DELIVERED_REBOOK_CONFIRMATION_REQUIRED",
         "This order was already delivered by courier. Rebooking creates a new consignment and requires explicit Admin confirmation.",
      );
   }

   const merchantRef = applyInvoicePrefix(
      defaults.invoicePrefix,
      merchantRefForAttempt(order.orderId, prior.length),
      order.orderId,
   );
   let shipment: any;
   try {
      shipment = await db.$transaction(async (tx: any) => {
         const row = await tx.courierShipment.create({
            data: {
               orderId: input.orderId,
               provider: input.provider,
               merchantRef,
               bookingState: "BOOKING",
               codAmount: validated.codAmount,
               weightKg: validated.weightKg,
               recipientCityId: input.recipientCityId ?? null,
               recipientZoneId: input.recipientZoneId ?? null,
               recipientAreaId: input.recipientAreaId ?? null,
               pickupLocationId: pickup?.pickupLocationId ?? null,
               pickupNameSnapshot: pickup?.pickupNameSnapshot ?? null,
               pickupProviderStoreId: pickup?.pickupProviderStoreId ?? null,
               idempotencyKey: input.idempotencyKey,
               activeOrderKey: input.orderId,
               attemptCount: 1,
               createdById: input.actor.id,
               createdByLabel: input.actor.label,
            },
         });
         await appendEvent(
            tx,
            row.id,
            "BOOKING_REQUESTED",
            null,
            input.provider === "ecourier"
               ? {
                    ...(input.isExchange ? { isExchange: true } : {}),
                    recipientCity: input.recipientCity ?? null,
                    recipientThana: input.recipientThana ?? null,
                    recipientArea: input.recipientArea ?? null,
                    recipientZip: input.recipientZip ?? null,
                    packageCode: input.packageCode ?? null,
                 }
               : input.provider === "taratari"
                 ? // No schema column for the area name; the
                   // original event detail carries it for retry.
                   { recipientArea: input.recipientArea ?? null, ...(input.isExchange ? { isExchange: true } : {}) }
                 : null,
         );
         await auditShipment(
            tx,
            input.actor,
            row,
            "booking_requested",
            `Booking requested with ${PROVIDER_LABELS[input.provider]} for ${merchantRef}`,
         );
         return row;
      });
   } catch (err) {
      if (isUniqueViolation(err)) {
         // Lost a race: either the same idempotency key or another
         // active shipment for this order. Return/reject honestly.
         const byKey = await db.courierShipment.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
         });
         if (byKey) {
            if (
               byKey.orderId !== input.orderId ||
               byKey.provider !== input.provider
            ) {
               throw bookingError(
                  "COURIER_IDEMPOTENCY_KEY_MISMATCH",
                  "This idempotency key was already used for a different order or provider.",
               );
            }
            return byKey;
         }
         throw bookingError(
            "COURIER_ALREADY_ACTIVE",
            "This order already has an active courier shipment. It cannot be booked again until that shipment is terminal.",
         );
      }
      throw err;
   }

   return executeBooking(db, shipment, validated, input, deps);
}

export async function retryShipment(
   shipmentId: string,
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
   });
   if (!shipment) {
      throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   }
   if (shipment.bookingState !== "FAILED") {
      throw bookingError(
         "COURIER_RETRY_NOT_ELIGIBLE",
         shipment.bookingState === "BOOKING"
            ? "This booking outcome is ambiguous and must be reconciled before any retry."
            : `Only a failed booking can be retried (current state: ${shipment.bookingState}).`,
      );
   }
   await assertBookable(db, shipment.provider, deps);
   const order = await loadOrder(db, shipment.orderId);
   // eCourier location/package inputs and the Taratari area
   // name live in the original BOOKING_REQUESTED event detail
   // (no schema columns exist).
   let ecourierDetail: any = {};
   if (
      shipment.provider === "ecourier" ||
      shipment.provider === "taratari"
   ) {
      try {
         const requested = await db.courierShipmentEvent.findFirst({
            where: { shipmentId, type: "BOOKING_REQUESTED" },
            orderBy: { createdAt: "asc" },
         });
         ecourierDetail = requested?.detail ?? {};
      } catch { /* validation below reports missing fields */ }
   }
   const input: BookShipmentInput = {
      orderId: shipment.orderId,
      provider: shipment.provider,
      idempotencyKey: shipment.idempotencyKey,
      weightKg:
         shipment.weightKg === null ? null : Number(shipment.weightKg),
      recipientCityId: shipment.recipientCityId,
      recipientZoneId: shipment.recipientZoneId,
      recipientAreaId: shipment.recipientAreaId,
      recipientCity: ecourierDetail.recipientCity ?? null,
      recipientThana: ecourierDetail.recipientThana ?? null,
      recipientArea: ecourierDetail.recipientArea ?? null,
      recipientZip: ecourierDetail.recipientZip ?? null,
      packageCode: ecourierDetail.packageCode ?? null,
      isExchange: ecourierDetail.isExchange === true,
      pickupLocationId: shipment.pickupLocationId ?? null,
      actor,
      actorIsAdmin: false,
   };
   const validated = validateOrderForBooking(order, shipment.provider, input);
   // M2: retry sends the originally persisted COD, never a
   // silently recalculated amount.
   validated.codAmount = Number(shipment.codAmount);

   // Re-acquire activeOrderKey atomically with the transition.
   let claimed: any;
   try {
      claimed = await db.$transaction(async (tx: any) => {
         const { count } = await tx.courierShipment.updateMany({
            where: { id: shipmentId, bookingState: "FAILED" },
            data: {
               bookingState: "BOOKING",
               activeOrderKey: shipment.orderId,
               attemptCount: { increment: 1 },
               failureReason: null,
            },
         });
         if (count === 0) {
            throw bookingError(
               "COURIER_RETRY_NOT_ELIGIBLE",
               "This shipment is no longer in a retryable state.",
            );
         }
         await appendEvent(tx, shipmentId, "BOOKING_REQUESTED", null, {
            retry: true,
         });
         return tx.courierShipment.findUnique({ where: { id: shipmentId } });
      });
   } catch (err) {
      if (isUniqueViolation(err)) {
         throw bookingError(
            "COURIER_ALREADY_ACTIVE",
            "Another active shipment exists for this order; this failed booking cannot be retried until it is terminal.",
         );
      }
      throw err;
   }
   return executeBooking(db, claimed, validated, input, deps);
}

/**
 * Apply a provider status observation transactionally: monotonic
 * guard, raw status preserved, terminal release of
 * activeOrderKey, D3 mirror, event. Late notifications on
 * terminal shipments are recorded without resurrecting them.
 */
export async function applyProviderStatus(
   db: any,
   shipment: any,
   rawStatus: string,
   actor: AuditActor,
   eventType = "STATUS_CHANGED",
   deps: BookingDeps = {},
): Promise<any> {
   const provider = shipment.provider as CourierProviderId;
   const status = capProviderField(rawStatus, MAX_PROVIDER_STATUS_LENGTH) ?? "";
   const mapped = mapToShipmentState(provider, status);
   const next = mapped
      ? nextShipmentState(shipment.shipmentState, mapped)
      : null;
   const now = new Date();
   const result = await db.$transaction(async (tx: any) => {
      let row: any;
      if (next) {
         const data: Record<string, unknown> = {
            providerStatus: status,
            lastSyncAt: now,
            shipmentState: next,
         };
         if (isTerminalShipment(shipment.bookingState, next)) {
            data.activeOrderKey = null;
         }
         // H3: compare-and-set on the state we read. A concurrent
         // transition (e.g. terminal) makes this a conflict instead
         // of a stale overwrite / terminal regression.
         row = await transitionShipment(
            tx,
            shipment.id,
            {
               bookingState: shipment.bookingState,
               shipmentState: shipment.shipmentState ?? null,
            },
            data,
         );
         if (!row) throw stateConflictError();
      } else {
         // Non-applied observation (unknown status, same state, or
         // stale/terminal regression): record the event only.
         // providerStatus/lastSyncAt must NOT be overwritten by a
         // status we did not apply. Still verify the row has not
         // moved since it was read.
         const current = await tx.courierShipment.findUnique({
            where: { id: shipment.id },
         }).catch(() => null);
         if (
            current &&
            (current.bookingState !== shipment.bookingState ||
               (current.shipmentState ?? null) !==
                  (shipment.shipmentState ?? null))
         ) {
            throw stateConflictError();
         }
         row = current ?? shipment;
      }
      await appendEvent(tx, shipment.id, eventType, status, {
         mappedState: mapped,
         appliedState: next,
      });
      // Phase 5 Batch D return progression: derived only from
      // this provider observation + a prior recorded return
      // request. Distinct provider statuses append once;
      // receipt is recorded once. Never fabricated.
      const priorReturn = await tx.courierShipmentEvent.findFirst({
         where: { shipmentId: shipment.id, type: "RETURN_REQUESTED" },
      }).catch(() => null);
      if (priorReturn && mapped === "Returned") {
         const seen = await tx.courierShipmentEvent.findFirst({
            where: { shipmentId: shipment.id, type: "RETURN_RECEIVED" },
         }).catch(() => null);
         if (!seen) await appendEvent(tx, shipment.id, "RETURN_RECEIVED", status, { mappedState: mapped });
      } else if (priorReturn && /return/i.test(status)) {
         const seen = await tx.courierShipmentEvent.findFirst({
            where: { shipmentId: shipment.id, type: "RETURN_IN_PROGRESS" },
         }).catch(() => null);
         if (!seen || seen.providerStatus !== status)
            await appendEvent(tx, shipment.id, "RETURN_IN_PROGRESS", status, { mappedState: mapped });
      }
      if (next) {
         await mirrorToOrder(tx, row);
         await auditShipment(
            tx,
            actor,
            row,
            "status_changed",
            `${PROVIDER_LABELS[provider]} shipment ${shipment.merchantRef} status: ${next}`,
         );
      }
      return row;
   });
   // After-commit: only an applied, changed, notifiable state
   // notifies. Replays/same-state/unknown observations have
   // next === null or unchanged and stay silent.
   const notifyEvent = next
      ? courierEventForShipmentState(next, shipment.shipmentState)
      : null;
   if (notifyEvent) {
      await emitCourierNotification(db, deps, notifyEvent, provider, shipment.merchantRef);
   }
   return result;
}

export async function refreshShipment(
   shipmentId: string,
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
   });
   if (!shipment) {
      throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   }
   if (shipment.bookingState !== "BOOKED" || !shipment.consignmentId) {
      throw bookingError(
         "COURIER_REFRESH_NOT_ELIGIBLE",
         "Only a booked shipment with a consignment ID can be refreshed.",
      );
   }
   // Create-only providers (Taratari Express) document no
   // tracking/status endpoint: fail honestly with
   // not-implemented, never fabricate a status, never touch
   // shipmentState or Order.status. The shipment stays active
   // until staff resolve it manually.
   if (
      !getCapabilityDeclaration(shipment.provider as CourierProviderId)
         .tracking
   ) {
      throw new CourierNotImplementedError(
         shipment.provider,
         `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} has no documented tracking/status API, so status sync is not available. The shipment stays active until it is resolved manually (check the provider panel).`,
      );
   }
   const factory =
      deps.providerFactory ??
      ((id: CourierProviderId) => getCourierProvider(id, process.env, db));
   try {
      const client = await factory(shipment.provider);
      const status = await client.getStatus(shipment.consignmentId);
      return await applyProviderStatus(db, shipment, status.providerStatus, actor, "SYNC");
   } catch (err) {
      // Sync-health visibility (Batch C): record the failed sync
      // as a system event with a sanitized, truncated message.
      // State is untouched — a failed read never changes
      // shipmentState, activeOrderKey, or Order.status, and the
      // shipment stays eligible for the next reconcile run.
      try {
         await db.courierShipmentEvent.create({
            data: {
               shipmentId: shipment.id,
               type: "SYNC_FAILED",
               providerStatus: shipment.providerStatus ?? null,
               detail: {
                  error: String(
                     err instanceof CourierError ? err.message : "Status sync failed.",
                  ).slice(0, 200),
                  code: err instanceof CourierError ? err.code : null,
               },
            },
         });
      } catch { /* visibility only */ }
      throw err;
   }
}

/**
 * Reconcile an ambiguous BOOKING shipment. Steadfast: query by
 * invoice — found means adopt, not-found (provider rejection)
 * means safe to mark FAILED. Pathao: no lookup endpoint exists,
 * so staff confirm the panel result explicitly (order_update).
 */
export async function reconcileAmbiguousShipment(
   shipmentId: string,
   actor: AuditActor,
   resolution:
      | { kind: "auto" }
      | { kind: "panel_confirmed_exists"; consignmentId: string }
      | { kind: "panel_confirmed_missing" },
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
   });
   if (!shipment) {
      throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   }
   if (shipment.bookingState !== "BOOKING") {
      throw bookingError(
         "COURIER_RECONCILE_NOT_ELIGIBLE",
         "Only an ambiguous in-progress booking can be reconciled.",
      );
   }
   const provider = shipment.provider as CourierProviderId;

   if (resolution.kind === "auto") {
      if (provider === "ecourier") {
         // Documented /track by product_id returns the REFID,
         // so an ambiguous booking can be adopted directly.
         // Not-found stays advisory (delayed indexing possible):
         // staff panel confirmation is still required to fail it.
         const { ecourierProductId } = await import("./ecourier");
         const factory =
            deps.providerFactory ??
            ((id: CourierProviderId) => getCourierProvider(id, process.env, db));
         const client = (await factory(provider)) as any;
         let found: any;
         try {
            found = await client.getStatusByProductId(
               ecourierProductId(shipment.merchantRef),
            );
         } catch (err) {
            if (
               err instanceof CourierApiError &&
               (err.kind === "provider_rejected" || err.status === 404)
            ) {
               await db.$transaction(async (tx: any) => {
                  await appendEvent(tx, shipment.id, "RECONCILIATION_NOT_FOUND", null, {
                     advisory: true,
                  });
               });
               throw bookingError(
                  "COURIER_RECONCILE_CONFIRM_REQUIRED",
                  `eCourier has no parcel for product_id ${ecourierProductId(shipment.merchantRef)} yet. This may be delayed indexing — check the eCourier panel, and only confirm "not created" there if the parcel truly does not exist. The shipment stays locked until staff confirmation.`,
               );
            }
            throw err;
         }
         if (!found?.consignmentId) {
            throw bookingError(
               "COURIER_RECONCILE_ADOPT_REQUIRED",
               "eCourier confirms the parcel exists but returned no REFID. Enter the consignment ID from the eCourier panel to adopt it.",
            );
         }
         const bookedAt = new Date();
         return db.$transaction(async (tx: any) => {
            const row = await transitionShipment(
               tx,
               shipment.id,
               { bookingState: "BOOKING" },
               {
                  bookingState: "BOOKED",
                  shipmentState: "Pending",
                  consignmentId: capProviderField(found.consignmentId, MAX_CONSIGNMENT_ID_LENGTH),
                  trackingCode: capProviderField(found.consignmentId, MAX_TRACKING_CODE_LENGTH),
                  providerStatus: capProviderField(found.providerStatus, MAX_PROVIDER_STATUS_LENGTH),
                  failureReason: null,
                  bookedAt,
                  lastSyncAt: bookedAt,
               },
            );
            if (!row) throw stateConflictError();
            await appendEvent(tx, shipment.id, "RECONCILED_ADOPTED", found.providerStatus ?? null, {
               consignmentId: found.consignmentId,
               source: "track_by_product_id",
            });
            await mirrorToOrder(tx, row);
            await auditShipment(
               tx,
               actor,
               row,
               "reconciled_adopted",
               `Ambiguous eCourier booking ${shipment.merchantRef} adopted with consignment ${found.consignmentId}`,
            );
            return row;
         });
      }
      if (provider !== "steadfast") {
         throw bookingError(
            "COURIER_RECONCILE_MANUAL_REQUIRED",
            `${PROVIDER_LABELS[provider]} has no lookup-by-reference endpoint. Check the ${PROVIDER_LABELS[provider]} merchant panel and confirm whether the consignment exists.`,
         );
      }
      const factory =
         deps.providerFactory ??
         ((id: CourierProviderId) => getCourierProvider(id, process.env, db));
      const client = (await factory(provider)) as any;
      let status;
      try {
         status = await client.getStatusByInvoice(shipment.merchantRef);
      } catch (err) {
         if (
            err instanceof CourierApiError &&
            (err.kind === "provider_rejected" || err.status === 404)
         ) {
            // H2: advisory only. Eventual consistency / delayed
            // indexing (and the unverified not-found shape) mean
            // one Not Found can never release the lock. Staff
            // must confirm in the panel before FAILED.
            await db.$transaction(async (tx: any) => {
               await appendEvent(
                  tx,
                  shipment.id,
                  "RECONCILIATION_NOT_FOUND",
                  null,
                  { advisory: true },
               );
            });
            throw bookingError(
               "COURIER_RECONCILE_CONFIRM_REQUIRED",
               `Steadfast has no parcel for invoice ${shipment.merchantRef} yet. This may be delayed indexing — check the Steadfast panel, and only confirm "not created" there if the parcel truly does not exist. The shipment stays locked until staff confirmation.`,
            );
         }
         throw err;
      }
      // Parcel exists, but status_by_invoice returns no
      // consignment ID — staff adopt the ID from the panel.
      await db.$transaction(async (tx: any) => {
         await appendEvent(tx, shipment.id, "RECONCILIATION_FOUND", status.providerStatus);
      });
      throw bookingError(
         "COURIER_RECONCILE_ADOPT_REQUIRED",
         `Steadfast confirms parcel ${shipment.merchantRef} exists (status: ${status.providerStatus}), but the status endpoint does not return its consignment ID. Enter the consignment ID from the Steadfast panel to adopt it.`,
      );
   }

   if (resolution.kind === "panel_confirmed_missing") {
      return markAmbiguousFailed(db, shipment, actor, "panel_confirmed_missing");
   }

   const consignmentId = resolution.consignmentId.trim();
   if (consignmentId.length > MAX_CONSIGNMENT_ID_LENGTH) {
      throw bookingError(
         "COURIER_CONSIGNMENT_ID_REQUIRED",
         `Consignment ID exceeds ${MAX_CONSIGNMENT_ID_LENGTH} characters — check the ID from the provider panel.`,
      );
   }
   if (!consignmentId) {
      throw bookingError(
         "COURIER_CONSIGNMENT_ID_REQUIRED",
         "Enter the consignment ID from the provider panel to adopt this booking.",
      );
   }
   const bookedAt = new Date();
   try {
      return await db.$transaction(async (tx: any) => {
         const row = await transitionShipment(
            tx,
            shipment.id,
            { bookingState: "BOOKING" },
            {
               bookingState: "BOOKED",
               shipmentState: "Pending",
               consignmentId: capProviderField(consignmentId, MAX_CONSIGNMENT_ID_LENGTH),
               trackingCode: capProviderField(consignmentId, MAX_TRACKING_CODE_LENGTH),
               failureReason: null,
               bookedAt,
               lastSyncAt: bookedAt,
            },
         );
         if (!row) throw stateConflictError();
      await appendEvent(tx, shipment.id, "RECONCILED_ADOPTED", null, {
         consignmentId,
      });
      await mirrorToOrder(tx, row);
         await auditShipment(
            tx,
            actor,
            row,
            "reconciled_adopted",
            `Ambiguous ${PROVIDER_LABELS[provider]} booking ${shipment.merchantRef} adopted with consignment ${consignmentId}`,
         );
         return row;
      });
   } catch (err) {
      if (isUniqueViolation(err)) {
         throw bookingError(
            "COURIER_CONSIGNMENT_CONFLICT",
            `Consignment ${consignmentId} is already attached to another shipment. Check the ID in the provider panel.`,
         );
      }
      throw err;
   }
}

async function markAmbiguousFailed(
   db: any,
   shipment: any,
   actor: AuditActor,
   source: string,
): Promise<any> {
   return db.$transaction(async (tx: any) => {
      const row = await transitionShipment(
         tx,
         shipment.id,
         { bookingState: "BOOKING" },
         {
            bookingState: "FAILED",
            activeOrderKey: null,
            failureReason:
               "Reconciled: staff confirmed in the provider panel that no consignment was created. Safe to retry.",
         },
      );
      if (!row) throw stateConflictError();
      await appendEvent(tx, shipment.id, "RECONCILED_NOT_CREATED", null, {
         source,
      });
      await auditShipment(
         tx,
         actor,
         row,
         "reconciled_not_created",
         `Ambiguous booking ${shipment.merchantRef} reconciled as not created; retry is safe`,
      );
      return row;
   });
}

/**
 * Cancel a booked shipment with a cancel-capable provider
 * (REDX: PATCH /parcels status=cancelled). Capability-gated:
 * providers without a documented cancel endpoint are refused,
 * never faked. Only provider confirmation moves shipmentState
 * to Cancelled (via applyProviderStatus monotonic guard);
 * Order.status is never touched. A repeated cancel targets the
 * same provider state, so concurrent/retried calls converge
 * instead of duplicating parcels.
 */
export async function cancelShipment(
   shipmentId: string,
   reason: string | null,
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
   });
   if (!shipment) {
      throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   }
   if (shipment.bookingState !== "BOOKED" || !shipment.consignmentId) {
      throw bookingError(
         "COURIER_CANCEL_NOT_ELIGIBLE",
         "Only a booked shipment with a consignment ID can be cancelled.",
      );
   }
   if (isTerminalShipment(shipment.bookingState, shipment.shipmentState)) {
      throw bookingError(
         "COURIER_CANCEL_NOT_ELIGIBLE",
         `This shipment is already terminal (${shipment.shipmentState}) and cannot be cancelled.`,
      );
   }
   const factory =
      deps.providerFactory ??
      ((id: CourierProviderId) => getCourierProvider(id, process.env, db));
   const client: any = await factory(shipment.provider);
   if (
      !client.capabilities?.cancelShipment ||
      typeof client.cancelShipment !== "function"
   ) {
      throw bookingError(
         "COURIER_CANCEL_UNSUPPORTED",
         getCapabilityDeclaration(shipment.provider as CourierProviderId)
            .tracking
            ? `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} has no documented cancel API. Cancel it in the provider merchant panel; the outcome will sync from provider status.`
            : `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} has no documented cancel or tracking/status API. Cancel it in the provider merchant panel and resolve the shipment manually — no outcome will sync automatically.`,
      );
   }
   const result = await client.cancelShipment({
      consignmentId: shipment.consignmentId,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
   });
   return applyProviderStatus(
      db,
      shipment,
      result.providerStatus,
      actor,
      "CANCELLED",
      deps,
   );
}

/**
 * Steadfast return request. Required free-text reason. Records
 * RETURN_REQUESTED only — never marks Cancelled/Returned; the
 * provider-confirmed outcome arrives via status sync.
 */
export async function requestSteadfastReturn(
   shipmentId: string,
   reason: string,
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!reason?.trim()) {
      throw bookingError(
         "COURIER_RETURN_REASON_REQUIRED",
         "A return reason is required.",
      );
   }
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
   });
   if (!shipment) {
      throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   }
   if (shipment.provider !== "steadfast") {
      throw bookingError(
         "COURIER_RETURN_UNSUPPORTED",
         getCapabilityDeclaration(shipment.provider as CourierProviderId)
            .tracking
            ? `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} has no documented return-request API. Request the return in the provider merchant panel; the outcome will sync from provider status.`
            : `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} has no documented return-request or tracking/status API. Request the return in the provider merchant panel and resolve the shipment manually — no outcome will sync automatically.`,
      );
   }
   if (shipment.bookingState !== "BOOKED" || !shipment.consignmentId) {
      throw bookingError(
         "COURIER_RETURN_NOT_ELIGIBLE",
         "Only a booked shipment can have a return requested.",
      );
   }
   if (isTerminalShipment(shipment.bookingState, shipment.shipmentState)) {
      throw bookingError(
         "COURIER_RETURN_NOT_ELIGIBLE",
         "This shipment is already terminal; a return cannot be requested.",
      );
   }
   // M6: return-request is a provider write — same enable
   // switches as booking. (Read-only refresh stays allowed.)
   await assertBookable(db, "steadfast", deps);
   // M4 + Wave A race fix: claim the return request atomically
   // BEFORE the provider call. The claim transaction re-checks
   // for an existing RETURN_REQUESTED/claim event and CAS-touches
   // the shipment row (expected updatedAt + state), so two
   // concurrent requests cannot both reach the provider: one
   // wins the claim, the other gets ALREADY_REQUESTED. A claim
   // older than the stale window (crashed process) is reclaimable.
   const RETURN_CLAIM_STALE_MS = 15 * 60 * 1000;
   // M2: a benign shipment touch (e.g. status refresh) between
   // the initial read and the claim CAS must not be reported as
   // ALREADY_REQUESTED. Claim outcomes are discriminated:
   // duplicate (real return/claim exists), ambiguous (prior
   // uncertain outcome blocks blind retry), conflict (CAS
   // mismatch only — re-read and retry the claim once, then
   // surface COURIER_STATE_CONFLICT).
   let claim: any = null;
   let current: any = shipment;
   for (let attempt = 0; attempt < 2 && !claim; attempt++) {
      if (attempt > 0) {
         current = await db.courierShipment.findUnique({
            where: { id: shipment.id },
         });
         if (!current) {
            throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
         }
         if (
            current.bookingState !== "BOOKED" ||
            !current.consignmentId ||
            isTerminalShipment(current.bookingState, current.shipmentState)
         ) {
            throw stateConflictError();
         }
      }
      const expectedUpdatedAt = current.updatedAt;
      const expectedBookingState = current.bookingState;
      const expectedShipmentState = current.shipmentState ?? null;
      const outcome: any = await db.$transaction(async (tx: any) => {
         const existingReturn = await tx.courierShipmentEvent.findFirst({
            where: { shipmentId: shipment.id, type: "RETURN_REQUESTED" },
         });
         if (existingReturn) return { kind: "duplicate" };
         const ambiguous = await tx.courierShipmentEvent.findFirst({
            where: { shipmentId: shipment.id, type: "RETURN_REQUEST_AMBIGUOUS" },
         });
         if (ambiguous) return { kind: "ambiguous" };
         const existingClaim = await tx.courierShipmentEvent.findFirst({
            where: { shipmentId: shipment.id, type: "RETURN_REQUEST_CLAIMED" },
         });
         if (existingClaim) {
            const claimedAt = existingClaim.createdAt
               ? new Date(existingClaim.createdAt).getTime()
               : 0;
            if (Date.now() - claimedAt < RETURN_CLAIM_STALE_MS)
               return { kind: "duplicate" };
            await tx.courierShipmentEvent.deleteMany({
               where: { id: existingClaim.id, type: "RETURN_REQUEST_CLAIMED" },
            });
         }
         const touched = await transitionShipment(
            tx,
            shipment.id,
            {
               bookingState: expectedBookingState,
               shipmentState: expectedShipmentState,
               ...(expectedUpdatedAt ? { updatedAt: expectedUpdatedAt } : {}),
            },
            { updatedAt: new Date() },
         );
         if (!touched) return { kind: "conflict" };
         const created = await tx.courierShipmentEvent.create({
            data: {
               shipmentId: shipment.id,
               type: "RETURN_REQUEST_CLAIMED",
               providerStatus: null,
               detail: { reason: reason.trim() },
            },
         });
         return { kind: "claimed", claim: created };
      });
      if (outcome.kind === "claimed") claim = outcome.claim;
      else if (outcome.kind === "duplicate") {
         throw bookingError(
            "COURIER_RETURN_ALREADY_REQUESTED",
            "A return has already been requested for this shipment — awaiting provider confirmation.",
         );
      } else if (outcome.kind === "ambiguous") {
         throw bookingError(
            "COURIER_RETURN_AMBIGUOUS",
            "A previous return request outcome is uncertain. Check the Steadfast merchant panel and confirm the outcome before any new return request — never retry blindly.",
         );
      } else if (attempt === 1) {
         throw stateConflictError();
      }
   }
   const factory =
      deps.providerFactory ??
      ((id: CourierProviderId) => getCourierProvider(id, process.env, db));
   const client = (await factory("steadfast")) as any;
   let result: any;
   try {
      result = await client.createReturnRequest({
         consignmentId: shipment.consignmentId,
         reason: reason.trim(),
      });
   } catch (error) {
      // M3: ambiguous failure (timeout/network/5xx/malformed
      // response/unknown post-send) — Steadfast may have created
      // the return request. Never release for blind retry:
      // convert the claim to RETURN_REQUEST_AMBIGUOUS, which
      // blocks new requests until panel confirmation via
      // reconcileAmbiguousReturn. Only a definitive provider
      // rejection (or pre-send config failure) releases the claim.
      if (isAmbiguousBookingError(error)) {
         await db.courierShipmentEvent
            .updateMany({
               where: { id: claim.id, type: "RETURN_REQUEST_CLAIMED" },
               data: {
                  type: "RETURN_REQUEST_AMBIGUOUS",
                  detail: {
                     reason: reason.trim(),
                     ambiguous: true,
                     errorKind:
                        (error as { kind?: string })?.kind ?? "unknown",
                  },
               },
            })
            .catch(() => {});
         throw bookingError(
            "COURIER_RETURN_AMBIGUOUS",
            "The return request outcome is uncertain — Steadfast may have received it. Check the Steadfast merchant panel and confirm the outcome before any new return request — never retry blindly.",
         );
      }
      await db.courierShipmentEvent
         .deleteMany({
            where: { id: claim.id, type: "RETURN_REQUEST_CLAIMED" },
         })
         .catch(() => {});
      throw error;
   }
   return db.$transaction(async (tx: any) => {
      const { count } = await tx.courierShipmentEvent.updateMany({
         where: { id: claim.id, type: "RETURN_REQUEST_CLAIMED" },
         data: {
            type: "RETURN_REQUESTED",
            detail: {
               returnRequestId: result.returnRequestId,
               requestStatus: result.requestStatus,
               reason: reason.trim(),
            },
         },
      });
      if (count === 0) {
         // Claim was reclaimed while the provider call ran; the
         // provider request exists, so record it regardless.
         await appendEvent(tx, shipment.id, "RETURN_REQUESTED", null, {
            returnRequestId: result.returnRequestId,
            requestStatus: result.requestStatus,
            reason: reason.trim(),
         });
      }
      const row = await tx.courierShipment.findUnique({
         where: { id: shipment.id },
      });
      await auditShipment(
         tx,
         actor,
         row,
         "return_requested",
         `Return requested for Steadfast shipment ${shipment.merchantRef} — awaiting provider confirmation`,
      );
      return { ...row, returnRequest: result };
   });
}


/**
 * Resolve an ambiguous return-request outcome after staff check
 * the Steadfast merchant panel (M3). panel_confirmed_exists
 * converts the ambiguous event to RETURN_REQUESTED;
 * panel_confirmed_missing removes it so a fresh request is safe.
 * Never calls the provider; never touches Order.status.
 */
export async function reconcileAmbiguousReturn(
   shipmentId: string,
   resolution: "panel_confirmed_exists" | "panel_confirmed_missing",
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   return db.$transaction(async (tx: any) => {
      const shipment = await tx.courierShipment.findUnique({
         where: { id: shipmentId },
      });
      if (!shipment) {
         throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
      }
      const ambiguous = await tx.courierShipmentEvent.findFirst({
         where: { shipmentId, type: "RETURN_REQUEST_AMBIGUOUS" },
      });
      if (!ambiguous) {
         throw bookingError(
            "COURIER_RETURN_NOT_AMBIGUOUS",
            "This shipment has no uncertain return request to confirm.",
         );
      }
      if (resolution === "panel_confirmed_exists") {
         await tx.courierShipmentEvent.updateMany({
            where: { id: ambiguous.id, type: "RETURN_REQUEST_AMBIGUOUS" },
            data: {
               type: "RETURN_REQUESTED",
               detail: {
                  ...(ambiguous.detail ?? {}),
                  reconciled: "panel_confirmed_exists",
               },
            },
         });
      } else {
         await tx.courierShipmentEvent.deleteMany({
            where: { id: ambiguous.id, type: "RETURN_REQUEST_AMBIGUOUS" },
         });
      }
      await auditShipment(
         tx,
         actor,
         shipment,
         "return_reconciled",
         `Ambiguous return request for Steadfast shipment ${shipment.merchantRef} reconciled: ${resolution}`,
      );
      return shipment;
   });
}

/* ---- Phase 5 Batch D: return progression / manual return / exchange ---- */

/**
 * Staff-confirmed manual return workflow for providers with NO
 * documented return API (Pathao/REDX/eCourier/Taratari).
 * "requested" records that staff requested the return in the
 * provider panel (state unchanged; outcome syncs from provider
 * status where tracking exists). "received" records staff
 * panel confirmation that the parcel came back and moves the
 * shipment to Returned. Distinct event types — never a fake
 * provider response. Steadfast must use the real return API.
 * Ambiguous Steadfast returns stay locked in reconcile.
 */
export async function confirmManualReturn(
   shipmentId: string,
   outcome: "requested" | "received",
   reason: string | null,
   actor: AuditActor,
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!reason?.trim())
      throw bookingError("COURIER_RETURN_REASON_REQUIRED", "A return reason / panel confirmation note is required.");
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
      include: { events: true },
   });
   if (!shipment) throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   if (getCapabilityDeclaration(shipment.provider as CourierProviderId).returnRequest)
      throw bookingError("COURIER_RETURN_API_REQUIRED", `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} supports API return requests; use Request return instead of manual confirmation.`);
   const events: any[] = shipment.events || [];
   if (events.some((e: any) => e.type === "RETURN_REQUEST_AMBIGUOUS"))
      throw bookingError("COURIER_RETURN_AMBIGUOUS", "A previous return request outcome is uncertain — reconcile it before recording a manual return.");
   if (shipment.bookingState !== "BOOKED")
      throw bookingError("COURIER_RETURN_NOT_ELIGIBLE", "Only a booked shipment can have a return recorded.");
   if (outcome === "requested") {
      if (isTerminalShipment(shipment.bookingState, shipment.shipmentState))
         throw bookingError("COURIER_RETURN_NOT_ELIGIBLE", "This shipment is already terminal; a return cannot be requested.");
      if (events.some((e: any) => ["RETURN_MANUAL_REQUESTED", "RETURN_REQUESTED"].includes(e.type)))
         throw bookingError("COURIER_RETURN_ALREADY_REQUESTED", "A return has already been recorded for this shipment.");
      return db.$transaction(async (tx: any) => {
         await appendEvent(tx, shipmentId, "RETURN_MANUAL_REQUESTED", shipment.providerStatus ?? null, {
            reason: reason.trim(), confirmedBy: actor.label ?? actor.id ?? null,
            guidance: "Requested in provider merchant panel; no documented return API for this provider.",
         });
         await auditShipment(tx, actor, shipment, "return_manual_requested",
            `Manual return requested in provider panel for ${shipment.merchantRef}: ${reason.trim()}`);
         return tx.courierShipment.findUnique({ where: { id: shipmentId }, include: { events: { orderBy: { createdAt: "asc" } } } });
      });
   }
   // received
   if (shipment.shipmentState === "Returned" || events.some((e: any) => e.type === "RETURN_MANUAL_RECEIVED"))
      throw bookingError("COURIER_RETURN_ALREADY_REQUESTED", "This return has already been recorded as received.");
   if (isTerminalShipment(shipment.bookingState, shipment.shipmentState))
      throw bookingError("COURIER_RETURN_NOT_ELIGIBLE", "This shipment is already terminal; return receipt cannot be recorded.");
   const result = await db.$transaction(async (tx: any) => {
      const row = await transitionShipment(tx, shipmentId,
         { bookingState: "BOOKED", shipmentState: shipment.shipmentState ?? null },
         { shipmentState: "Returned", activeOrderKey: null, lastSyncAt: new Date() });
      if (!row) throw stateConflictError();
      await appendEvent(tx, shipmentId, "RETURN_MANUAL_RECEIVED", shipment.providerStatus ?? null, {
         reason: reason.trim(), confirmedBy: actor.label ?? actor.id ?? null,
      });
      await mirrorToOrder(tx, row);
      await auditShipment(tx, actor, row, "return_manual_received",
         `Manual return received confirmed in provider panel for ${shipment.merchantRef}: ${reason.trim()}`);
      return tx.courierShipment.findUnique({ where: { id: shipmentId }, include: { events: { orderBy: { createdAt: "asc" } } } });
   });
   await emitCourierNotification(db, deps, "courier.returned", shipment.provider, shipment.merchantRef);
   return result;
}

/**
 * Exchange = a new outbound shipment for the same order,
 * linked to the original via event detail (no schema change).
 * The original must be terminal (Delivered/Returned/Cancelled):
 * the activeOrderKey unique prevents a parallel active parcel
 * without a schema change, so exchange-before-return-received
 * would need a separate schema proposal. Duplicate prevention:
 * deterministic idempotency key exchange:<parent>:<exchangeKey>
 * plus an EXCHANGE_BOOKED event check on the parent. Reuses
 * bookShipment capability/switch/COD/ambiguity handling.
 * Inventory restocking is out of courier scope.
 */
export async function bookExchangeShipment(
   parentShipmentId: string,
   input: {
      exchangeKey: string;
      provider?: CourierProviderId;
      actor: AuditActor;
      actorIsAdmin: boolean;
      adminConfirmedRebook?: boolean;
      weightKg?: number | null;
      note?: string | null;
      recipientCityId?: number | null;
      recipientZoneId?: number | null;
      recipientAreaId?: number | null;
      recipientCity?: string | null;
      recipientThana?: string | null;
      recipientArea?: string | null;
      recipientZip?: string | null;
      packageCode?: string | null;
      pickupLocationId?: string | null;
   },
   deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!input.exchangeKey?.trim() || input.exchangeKey.length > 80)
      throw bookingError("COURIER_IDEMPOTENCY_KEY_REQUIRED", "An exchangeKey of at most 80 characters is required.");
   const parent = await db.courierShipment.findUnique({
      where: { id: parentShipmentId },
      include: { events: true },
   });
   if (!parent) throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Original shipment not found.");
   const idempotencyKey = `exchange:${parentShipmentId}:${input.exchangeKey.trim()}`;
   const priorEvent = (parent.events || []).find(
      (e: any) => e.type === "EXCHANGE_BOOKED" && e.detail?.exchangeKey === input.exchangeKey.trim(),
   );
   if (priorEvent?.detail?.exchangeShipmentId) {
      const existing = await db.courierShipment.findUnique({ where: { id: priorEvent.detail.exchangeShipmentId } });
      if (existing) return existing;
   }
   if (!isTerminalShipment(parent.bookingState, parent.shipmentState) || parent.bookingState === "FAILED")
      throw bookingError("COURIER_EXCHANGE_NOT_ELIGIBLE",
         "Exchange booking requires the original shipment to be Delivered, Returned or Cancelled first. A parallel active exchange parcel would require a schema change (active-shipment uniqueness) and separate approval.");
   const provider = input.provider ?? (parent.provider as CourierProviderId);
   // eCourier/Taratari recipient inputs live in the parent's
   // BOOKING_REQUESTED event detail (no schema columns): an
   // exchange to the same recipient reuses them unless staff
   // explicitly override. Never guessed from the address.
   const parentDetail: any =
      (parent.events || []).find((e: any) => e.type === "BOOKING_REQUESTED")?.detail ?? {};
   const exchange = await bookShipment({
      orderId: parent.orderId,
      provider,
      idempotencyKey,
      actor: input.actor,
      actorIsAdmin: input.actorIsAdmin,
      adminConfirmedRebook: input.adminConfirmedRebook,
      weightKg: input.weightKg ?? parent.weightKg ?? null,
      note: input.note ?? `Exchange for shipment ${parent.merchantRef}`,
      recipientCityId: input.recipientCityId ?? parent.recipientCityId ?? null,
      recipientZoneId: input.recipientZoneId ?? parent.recipientZoneId ?? null,
      recipientAreaId: input.recipientAreaId ?? parent.recipientAreaId ?? null,
      recipientCity: input.recipientCity ?? parentDetail.recipientCity ?? null,
      recipientThana: input.recipientThana ?? parentDetail.recipientThana ?? null,
      recipientArea: input.recipientArea ?? parentDetail.recipientArea ?? null,
      recipientZip: input.recipientZip ?? parentDetail.recipientZip ?? null,
      packageCode: input.packageCode ?? parentDetail.packageCode ?? null,
      isExchange: true,
      // Explicit selection wins; otherwise re-resolve the
      // parent location for the exchange provider (hard-fails
      // if that provider's ID is missing on the location).
      pickupLocationId: input.pickupLocationId ?? parent.pickupLocationId ?? null,
   }, deps);
   // Link both directions in event detail; idempotent on resubmit.
   await db.$transaction(async (tx: any) => {
      const priorLinks = typeof tx.courierShipmentEvent.findMany === "function"
         ? await tx.courierShipmentEvent.findMany({
              where: { shipmentId: parentShipmentId, type: "EXCHANGE_BOOKED" },
           }).catch(() => [])
         : [];
      const already = (priorLinks as any[]).some(
         (e) => e?.detail?.exchangeKey === input.exchangeKey.trim(),
      );
      if (!already) {
         await appendEvent(tx, parentShipmentId, "EXCHANGE_BOOKED", null, {
            exchangeKey: input.exchangeKey.trim(),
            exchangeShipmentId: exchange.id,
            exchangeMerchantRef: exchange.merchantRef,
            provider,
         });
         await appendEvent(tx, exchange.id, "EXCHANGE_LINKED", null, {
            exchangeKey: input.exchangeKey.trim(),
            parentShipmentId,
            parentMerchantRef: parent.merchantRef,
         });
         await auditShipment(tx, input.actor, exchange, "exchange_booked",
            `Exchange shipment ${exchange.merchantRef} booked for original ${parent.merchantRef}`);
      }
   }).catch(() => { /* linkage visibility only; booking already idempotent */ });
   return exchange;
}

/* ---- Phase 5 Batch A: bulk booking / retry / cancellation ---- */

export const MAX_BULK_COURIER_ITEMS = 50;

export interface BulkBookItem extends Omit<BookShipmentInput, "provider" | "idempotencyKey" | "actor" | "actorIsAdmin"> {}
export interface BulkResult {
   orderId?: string;
   shipmentId?: string;
   ok: boolean;
   outcome: "booked" | "failed" | "ambiguous" | "ineligible" | "retried" | "cancelled" | "manual_required" | "manual_confirmed";
   code?: string;
   error?: string;
   guidance?: string;
   shipment?: any;
}

function bulkErrorResult(base: Partial<BulkResult>, err: unknown): BulkResult {
   const code = (err as any)?.code as string | undefined;
   return {
      ...base,
      ok: false,
      outcome: code === "COURIER_CANCEL_UNSUPPORTED" ? "manual_required" : "ineligible",
      code,
      error: err instanceof Error ? err.message : "Courier action failed.",
      ...(code === "COURIER_CANCEL_UNSUPPORTED"
         ? { guidance: err instanceof Error ? err.message : undefined }
         : {}),
   } as BulkResult;
}

function assertBulkSize(ids: unknown[], label: string) {
   if (!Array.isArray(ids) || ids.length === 0)
      throw bookingError("COURIER_BULK_EMPTY", `At least one ${label} is required.`);
   if (ids.length > MAX_BULK_COURIER_ITEMS)
      throw bookingError(
         "COURIER_BULK_TOO_LARGE",
         `Bulk courier actions accept at most ${MAX_BULK_COURIER_ITEMS} items per request.`,
      );
}

/** Pre-flight eligibility without any provider call. */
export async function preflightBulkBooking(
   provider: CourierProviderId,
   items: BulkBookItem[],
   actor: AuditActor,
   actorIsAdmin: boolean,
   deps: BookingDeps = {},
): Promise<Map<string, BulkResult>> {
   const db = deps.db ?? prisma;
   const results = new Map<string, BulkResult>();
   await assertBookable(db, provider, deps);
   const defaults = await loadBookingDefaults(db, provider);
   const seen = new Set<string>();
   for (const item of items) {
      if (seen.has(item.orderId)) {
         results.set(item.orderId, { orderId: item.orderId, ok: false, outcome: "ineligible", code: "COURIER_BULK_DUPLICATE_ORDER", error: "Duplicate order in bulk request." });
         continue;
      }
      seen.add(item.orderId);
      try {
         const input: BookShipmentInput = {
            ...item, provider, idempotencyKey: "preflight", actor, actorIsAdmin,
            weightKg: item.weightKg ?? defaults.providerWeightKg ?? defaults.generalWeightKg,
            note: item.note?.trim() ? item.note : defaults.providerNote ?? defaults.generalNote,
         };
         const order = await loadOrder(db, item.orderId);
         validateOrderForBooking(order, provider, input);
         await resolvePickupForBooking(db, provider, item.pickupLocationId);
         const prior = await db.courierShipment.findMany({ where: { orderId: item.orderId }, orderBy: { createdAt: "desc" } });
         const active = prior.find((r: any) => !isTerminalShipment(r.bookingState, r.shipmentState));
         if (active) throw bookingError("COURIER_ALREADY_ACTIVE", `Order already has an active ${PROVIDER_LABELS[active.provider as CourierProviderId]} shipment (${active.merchantRef}).`);
         const delivered = prior.find((r: any) => r.shipmentState === "Delivered");
         if (delivered && !(actorIsAdmin && item.adminConfirmedRebook))
            throw bookingError("COURIER_DELIVERED_REBOOK_CONFIRMATION_REQUIRED", "Order was already delivered; rebooking requires explicit Admin confirmation.");
      } catch (err) {
         results.set(item.orderId, bulkErrorResult({ orderId: item.orderId }, err));
      }
   }
   return results;
}

/** One aggregated summary per outcome instead of per-item
 * notifications (bulk flood prevention). Resubmitted originals
 * are excluded by the caller via freshResults. */
async function emitBulkSummary(
   db: any,
   deps: BookingDeps,
   provider: CourierProviderId,
   freshResults: BulkResult[],
): Promise<void> {
   if (deps.notify === false) return;
   const counts: Partial<Record<CourierNotificationEvent, number>> = {};
   for (const r of freshResults) {
      const event: CourierNotificationEvent | null =
         r.outcome === "booked" || r.outcome === "retried" || r.outcome === "cancelled" || r.outcome === "manual_confirmed"
            ? r.outcome === "cancelled" || r.outcome === "manual_confirmed" ? "courier.cancelled" : "courier.booked"
            : r.outcome === "ambiguous" ? "courier.booking_ambiguous"
            : r.outcome === "failed" ? "courier.booking_failed"
            : null;
      if (event) counts[event] = (counts[event] ?? 0) + 1;
   }
   for (const [event, count] of Object.entries(counts)) {
      await emitCourierNotification(db, deps, event as CourierNotificationEvent, provider, null, count);
   }
}

export async function bulkBookShipments(
   input: { provider: CourierProviderId; batchKey: string; items: BulkBookItem[]; actor: AuditActor; actorIsAdmin: boolean },
   deps: BookingDeps = {},
): Promise<{ results: BulkResult[]; summary: Record<string, number> }> {
   assertBulkSize(input.items, "order");
   if (!input.batchKey?.trim() || input.batchKey.length > 100)
      throw bookingError("COURIER_IDEMPOTENCY_KEY_REQUIRED", "A batchKey of at most 100 characters is required.");
   // Pre-flight first: ineligible rows never reach the provider.
   // Duplicate orderIds keep only the first occurrence eligible.
   const preflight = await preflightBulkBooking(input.provider, input.items, input.actor, input.actorIsAdmin, deps);
   const results: BulkResult[] = [];
   const freshResults: BulkResult[] = [];
   const seen = new Set<string>();
   for (const item of input.items) {
      if (seen.has(item.orderId)) {
         results.push({ orderId: item.orderId, ok: false, outcome: "ineligible", code: "COURIER_BULK_DUPLICATE_ORDER", error: "Duplicate order in bulk request." });
         continue;
      }
      seen.add(item.orderId);
      // Deterministic-key resubmission returns the original
      // shipment (pre-flight would otherwise call it active).
      const db = deps.db ?? prisma;
      const existing = await db.courierShipment.findUnique({
         where: { idempotencyKey: `${input.batchKey}:${item.orderId}` },
      }).catch(() => null);
      if (existing && existing.orderId === item.orderId && existing.provider === input.provider) {
         results.push({
            orderId: item.orderId, shipmentId: existing.id,
            ok: existing.bookingState === "BOOKED",
            outcome: existing.bookingState === "BOOKED" ? "booked" : existing.bookingState === "BOOKING" ? "ambiguous" : "failed",
            shipment: serializeShipment(existing),
         });
         continue;
      }
      const blocked = preflight.get(item.orderId);
      if (blocked) { results.push(blocked); continue; }
      try {
         // Deterministic per-order key: resubmitting the same
         // batch returns originals, never duplicate parcels.
         // Sequential single bookings only — never a provider
         // bulk endpoint (Pathao bulk returns no tracking IDs).
         const shipment = await bookShipment({
            ...item,
            provider: input.provider,
            idempotencyKey: `${input.batchKey}:${item.orderId}`,
            actor: input.actor,
            actorIsAdmin: input.actorIsAdmin,
         }, { ...deps, notify: false });
         const fresh: BulkResult = {
            orderId: item.orderId, shipmentId: shipment.id,
            ok: shipment.bookingState === "BOOKED",
            outcome: shipment.bookingState === "BOOKED" ? "booked" : shipment.bookingState === "BOOKING" ? "ambiguous" : "failed",
            ...(shipment.bookingState !== "BOOKED" ? { error: shipment.failureReason || undefined } : {}),
            shipment: serializeShipment(shipment),
         };
         results.push(fresh);
         freshResults.push(fresh);
      } catch (err) {
         results.push(bulkErrorResult({ orderId: item.orderId }, err));
      }
   }
   await emitBulkSummary(deps.db ?? prisma, deps, input.provider, freshResults);
   return { results, summary: summarizeBulk(results) };
}

function summarizeBulk(results: BulkResult[]): Record<string, number> {
   const summary: Record<string, number> = { total: results.length, ok: 0 };
   for (const r of results) {
      if (r.ok) summary.ok++;
      summary[r.outcome] = (summary[r.outcome] || 0) + 1;
   }
   return summary;
}

export async function bulkRetryShipments(
   shipmentIds: string[], actor: AuditActor, deps: BookingDeps = {},
): Promise<{ results: BulkResult[]; summary: Record<string, number> }> {
   assertBulkSize(shipmentIds, "shipment");
   const results: BulkResult[] = [];
   const freshResults: BulkResult[] = [];
   let bulkProvider: CourierProviderId | null = null;
   for (const id of [...new Set(shipmentIds)]) {
      try {
         // retryShipment enforces FAILED-only (ambiguous BOOKING
         // stays blocked), preserves persisted COD, CAS-claims.
         // Staff-initiated only; nothing auto-retries here.
         const shipment = await retryShipment(id, actor, { ...deps, notify: false });
         bulkProvider = shipment.provider;
         const fresh: BulkResult = {
            shipmentId: id, orderId: shipment.orderId,
            ok: shipment.bookingState === "BOOKED",
            outcome: shipment.bookingState === "BOOKED" ? "retried" : shipment.bookingState === "BOOKING" ? "ambiguous" : "failed",
            ...(shipment.bookingState !== "BOOKED" ? { error: shipment.failureReason || undefined } : {}),
            shipment: serializeShipment(shipment),
         };
         results.push(fresh);
         freshResults.push(fresh);
      } catch (err) {
         results.push(bulkErrorResult({ shipmentId: id }, err));
      }
   }
   if (bulkProvider) await emitBulkSummary(deps.db ?? prisma, deps, bulkProvider, freshResults);
   return { results, summary: summarizeBulk(results) };
}

/**
 * Staff-confirmed manual cancellation for providers with NO
 * documented cancel API. Records a distinct event — never a
 * fabricated provider response. Capable providers must use
 * the real cancel API instead.
 */
export async function confirmManualCancellation(
   shipmentId: string, reason: string | null, actor: AuditActor, deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!reason?.trim())
      throw bookingError("COURIER_CANCEL_REASON_REQUIRED", "A cancellation reason / panel confirmation note is required.");
   const shipment = await db.courierShipment.findUnique({ where: { id: shipmentId } });
   if (!shipment) throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   if (getCapabilityDeclaration(shipment.provider as CourierProviderId).cancelShipment)
      throw bookingError("COURIER_CANCEL_API_REQUIRED", `${PROVIDER_LABELS[shipment.provider as CourierProviderId]} supports API cancellation; use Cancel instead of manual confirmation.`);
   if (shipment.bookingState !== "BOOKED" || isTerminalShipment(shipment.bookingState, shipment.shipmentState))
      throw bookingError("COURIER_CANCEL_NOT_ELIGIBLE", "Only a booked, non-terminal shipment can be manually confirmed cancelled.");
   const result = await db.$transaction(async (tx: any) => {
      const row = await transitionShipment(tx, shipmentId,
         { bookingState: "BOOKED", shipmentState: shipment.shipmentState ?? null },
         { shipmentState: "Cancelled", activeOrderKey: null, lastSyncAt: new Date() });
      if (!row) throw stateConflictError();
      await appendEvent(tx, shipmentId, "CANCEL_CONFIRMED_MANUAL", null, { reason: reason.trim(), confirmedBy: actor.label ?? actor.id ?? null });
      await mirrorToOrder(tx, row);
      await auditShipment(tx, actor, row, "cancel_confirmed_manual", `Manual cancellation confirmed in provider panel for ${shipment.merchantRef}: ${reason.trim()}`);
      return row;
   });
   await emitCourierNotification(db, deps, "courier.cancelled", shipment.provider, shipment.merchantRef);
   return result;
}

export async function bulkCancelShipments(
   shipmentIds: string[],
   opts: { reason?: string | null; manualConfirmed?: boolean },
   actor: AuditActor, deps: BookingDeps = {},
): Promise<{ results: BulkResult[]; summary: Record<string, number> }> {
   assertBulkSize(shipmentIds, "shipment");
   const results: BulkResult[] = [];
   const freshResults: BulkResult[] = [];
   let bulkProvider: CourierProviderId | null = null;
   for (const id of [...new Set(shipmentIds)]) {
      try {
         if (opts.manualConfirmed) {
            const shipment = await confirmManualCancellation(id, opts.reason ?? null, actor, { ...deps, notify: false });
            bulkProvider = shipment.provider;
            const fresh: BulkResult = { shipmentId: id, orderId: shipment.orderId, ok: true, outcome: "manual_confirmed", shipment: serializeShipment(shipment) };
            results.push(fresh); freshResults.push(fresh);
         } else {
            // cancelShipment: capability-gated, provider-confirmed
            // state only (REDX; eCourier Initiated-only enforced
            // by provider rejection). Unsupported -> manual_required.
            const shipment = await cancelShipment(id, opts.reason ?? null, actor, { ...deps, notify: false });
            bulkProvider = shipment.provider;
            const fresh: BulkResult = { shipmentId: id, orderId: shipment.orderId, ok: shipment.shipmentState === "Cancelled", outcome: shipment.shipmentState === "Cancelled" ? "cancelled" : "failed", shipment: serializeShipment(shipment) };
            results.push(fresh); freshResults.push(fresh);
         }
      } catch (err) {
         results.push(bulkErrorResult({ shipmentId: id }, err));
      }
   }
   if (bulkProvider) await emitBulkSummary(deps.db ?? prisma, deps, bulkProvider, freshResults);
   return { results, summary: summarizeBulk(results) };
}

/**
 * Phase 5 Batch B: staff exception resolution. Records an
 * auditable internal event + audit row ONLY — it never changes
 * booking/shipment state, never unlocks an ambiguous booking,
 * never touches Order.status, and never fabricates a provider
 * outcome. State changes still require provider confirmation,
 * refresh, reconcile, retry, or manual-cancel confirmation.
 */
export async function resolveShipmentException(
   shipmentId: string, note: string | null, actor: AuditActor, deps: BookingDeps = {},
): Promise<any> {
   const db = deps.db ?? prisma;
   if (!note?.trim())
      throw bookingError("COURIER_EXCEPTION_NOTE_REQUIRED", "A resolution note is required.");
   const shipment = await db.courierShipment.findUnique({
      where: { id: shipmentId },
      include: { events: { orderBy: { createdAt: "asc" } } },
   });
   if (!shipment) throw bookingError("COURIER_SHIPMENT_NOT_FOUND", "Shipment not found.");
   const reasons = shipmentExceptionReasons(shipment);
   if (reasons.length === 0)
      throw bookingError("COURIER_EXCEPTION_NOT_ELIGIBLE", "This shipment is not currently in the exception queue.");
   return db.$transaction(async (tx: any) => {
      await appendEvent(tx, shipmentId, "EXCEPTION_RESOLVED", shipment.providerStatus ?? null, {
         note: note.trim().slice(0, 500),
         reasons,
         reviewedBy: actor.label ?? actor.id ?? null,
      });
      await auditShipment(tx, actor, shipment, "exception_resolved",
         `Exception reviewed for ${shipment.merchantRef} (${reasons.join(", ")}): ${note.trim().slice(0, 200)}`);
      return tx.courierShipment.findUnique({
         where: { id: shipmentId },
         include: { events: { orderBy: { createdAt: "asc" } } },
      });
   });
}

/** Decimal fields -> numbers for JSON responses. */
export function serializeShipment(shipment: any) {
   if (!shipment) return shipment;
   const num = (v: any) =>
      v === null || v === undefined ? v : Number(v);
   return {
      ...shipment,
      codAmount: num(shipment.codAmount),
      deliveryCharge: num(shipment.deliveryCharge),
      weightKg: num(shipment.weightKg),
   };
}

/**
 * Distributed reconciliation lock (Phase C3/C4): atomic
 * compare-and-set on the StoreSetting singleton's customConfig
 * JSON — no schema change, safe across multiple server
 * instances sharing one database. Acquire succeeds only when
 * no lock exists or the existing lock expired (crash safety:
 * 10-minute expiry, far above a bounded batch's duration).
 * Release only removes the caller's own lock (owner token).
 * The settings route preserves the stored lock across generic
 * settings saves, so a mid-run save cannot drop it.
 */
export async function acquireReconcileLock(
   db: any = prisma,
   owner: string = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
   ttlMs = 10 * 60_000,
): Promise<string | null> {
   const now = Date.now();
   const tryAcquire = async (): Promise<number> => db.$executeRaw`
      UPDATE StoreSetting
      SET customConfig = JSON_SET(
         COALESCE(NULLIF(customConfig, ''), '{}'),
         '$.courierReconcileLock',
         JSON_OBJECT('owner', ${owner}, 'expiresAt', ${now + ttlMs})
      )
      WHERE id = 'default'
        AND (
           JSON_EXTRACT(
              COALESCE(NULLIF(customConfig, ''), '{}'),
              '$.courierReconcileLock.expiresAt'
           ) IS NULL
           OR CAST(
                JSON_UNQUOTE(
                   JSON_EXTRACT(customConfig, '$.courierReconcileLock.expiresAt')
                ) AS UNSIGNED
              ) < ${now}
        )`;
   let affected = await tryAcquire();
   if (affected === 1) return owner;
   // Missing singleton row: the CAS can never match, which used
   // to report "already running" forever. Create the row with
   // schema defaults (create-only upsert) and retry once; if it
   // still cannot be acquired because the row is absent, throw
   // so the caller reports the real problem instead of skipping.
   if (typeof db.storeSetting?.findUnique === "function") {
      const row = await db.storeSetting.findUnique({
         where: { id: "default" }, select: { id: true },
      }).catch(() => undefined);
      if (row === null) {
         if (typeof db.storeSetting.upsert !== "function") {
            throw bookingError(
               "COURIER_SETTINGS_ROW_MISSING",
               "Store settings row is missing; save Settings once before running courier reconciliation.",
            );
         }
         await db.storeSetting.upsert({
            where: { id: "default" },
            update: {},
            create: { id: "default" },
         });
         affected = await tryAcquire();
         if (affected === 1) return owner;
         const after = await db.storeSetting.findUnique({
            where: { id: "default" }, select: { id: true },
         }).catch(() => undefined);
         if (after === null) {
            throw bookingError(
               "COURIER_SETTINGS_ROW_MISSING",
               "Store settings row could not be created; save Settings once before running courier reconciliation.",
            );
         }
      }
   }
   return null;
}

export async function releaseReconcileLock(
   owner: string,
   db: any = prisma,
): Promise<void> {
   await db.$executeRaw`
      UPDATE StoreSetting
      SET customConfig = JSON_REMOVE(customConfig, '$.courierReconcileLock')
      WHERE id = 'default'
        AND JSON_UNQUOTE(
              JSON_EXTRACT(customConfig, '$.courierReconcileLock.owner')
            ) = ${owner}`;
}

/**
 * Scheduled reconciliation (Phase C3): refresh a bounded batch
 * of active BOOKED shipments, oldest sync first. Sequential with
 * per-shipment error isolation — one provider failure never
 * blocks the batch, and ambiguous BOOKING rows are never
 * auto-retried here. Idempotent: monotonic state application
 * makes overlapping runs safe; the route additionally guards
 * against concurrent invocations. Intended cadence 15–30 min
 * via external cron hitting POST /api/courier/reconcile.
 */
export async function reconcileActiveShipments(
   deps: BookingDeps & {
      batchSize?: number;
      /** Phase 6 provider-aware polling intervals (minutes).
       * When provided, shipments synced more recently than
       * their provider interval are skipped this run. */
      syncIntervalMinutes?: Partial<Record<CourierProviderId, number>>;
      concurrency?: number;
      now?: Date;
   } = {},
): Promise<{ checked: number; updated: number; failed: number; skipped: number; scanned: number; scanTruncated: boolean }> {
   const db = deps.db ?? prisma;
   const batchSize = Math.min(Math.max(deps.batchSize ?? 50, 1), 100);
   // Create-only providers (Taratari Express) have no status
   // endpoint to reconcile against; excluding them keeps their
   // permanently-active shipments from starving the batch.
   const noTrackingProviders = (
      Object.keys(
         COURIER_CAPABILITY_DECLARATIONS,
      ) as CourierProviderId[]
   ).filter(
      (id) => !COURIER_CAPABILITY_DECLARATIONS[id].tracking,
   );
   // Anti-starvation: scan past interval-ineligible shipments
   // (bounded) instead of letting the oldest batchSize rows —
   // all recently synced for their provider — block due rows
   // behind them every run.
   const scanLimit = Math.min(batchSize * 10, 500);
   const scanned = await db.courierShipment.findMany({
      where: {
         bookingState: "BOOKED",
         activeOrderKey: { not: null },
         consignmentId: { not: null },
         ...(noTrackingProviders.length > 0
            ? { provider: { notIn: noTrackingProviders } }
            : {}),
      },
      orderBy: { lastSyncAt: "asc" },
      take: scanLimit,
   });
   const now = deps.now ?? new Date();
   const eligible = scanned.filter((shipment: any) => {
      const interval = deps.syncIntervalMinutes?.[shipment.provider as CourierProviderId];
      if (!interval) return true;
      if (!shipment.lastSyncAt) return true;
      return now.getTime() - new Date(shipment.lastSyncAt).getTime() >= interval * 60_000;
   });
   const due = eligible.slice(0, batchSize);
   const active = scanned;
   let updated = 0;
   let failed = 0;
   const concurrency = Math.min(Math.max(deps.concurrency ?? 5, 1), 10);
   let cursor = 0;
   async function worker() {
      while (cursor < due.length) {
         const shipment = due[cursor++];
         const beforeState = shipment.shipmentState;
         try {
            const row = await refreshShipment(
               shipment.id,
               { id: null, label: "Scheduled reconciliation" },
               deps,
            );
            if (row.shipmentState !== beforeState) updated++;
         } catch {
            failed++;
         }
      }
   }
   await Promise.all(Array.from({ length: Math.min(concurrency, due.length) }, worker));
   return {
      checked: due.length, updated, failed,
      skipped: active.length - due.length,
      scanned: scanned.length,
      scanTruncated: scanned.length >= scanLimit,
   };
}
