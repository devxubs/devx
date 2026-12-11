"use client";

import * as React from "react";
import {
   Box,
   Button,
   Chip,
   Divider,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import CustomModal from "@src/components/Modal";
import { toast } from "sonner";

// Phase C2: shipment details + actions for one order. Actions
// are server-gated (order_update); this panel only presents
// state honestly — ambiguous bookings show reconciliation,
// return requests show "awaiting provider confirmation", never
// a fabricated cancellation.

export default function CourierShipmentPanel({
   order,
   onClose,
}: {
   order: { id: string; orderId: string } | null;
   onClose: () => void;
}) {
   const [shipments, setShipments] = React.useState<any[]>([]);
   const [loading, setLoading] = React.useState(false);
   const [error, setError] = React.useState<string | null>(null);
   const [workingId, setWorkingId] = React.useState<string | null>(null);
   const [adoptId, setAdoptId] = React.useState<Record<string, string>>({});
   const [returnReason, setReturnReason] = React.useState<
      Record<string, string>
   >({});
   const [cancelReason, setCancelReason] = React.useState<Record<string, string>>({});
   const [exceptionNote, setExceptionNote] = React.useState<Record<string, string>>({});
   const [manualReturnReason, setManualReturnReason] = React.useState<Record<string, string>>({});
   const [exchangeNote, setExchangeNote] = React.useState<Record<string, string>>({});
   const [exchangeFields, setExchangeFields] = React.useState<Record<string, Record<string, string>>>({});
   // Per-attempt exchange idempotency keys: one key per exchange
   // attempt (stable across a double-click/retry of the SAME
   // attempt, rotated after a completed attempt so a second,
   // distinct exchange is never swallowed by the first).
   const exchangeKeys = React.useRef<Record<string, string>>({});
   const exchangeKeyFor = (shipmentId: string) => {
      if (!exchangeKeys.current[shipmentId]) {
         exchangeKeys.current[shipmentId] =
            typeof crypto !== "undefined" && "randomUUID" in crypto
               ? `panel-${crypto.randomUUID()}`
               : `panel-${shipmentId}-${Date.now()}`;
      }
      return exchangeKeys.current[shipmentId];
   };

   const load = React.useCallback(async () => {
      if (!order) return;
      setLoading(true);
      setError(null);
      try {
         const res = await fetch(
            `/api/courier/shipments?orderId=${encodeURIComponent(order.id)}`,
         );
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Failed to load shipments.");
         setShipments(data.shipments || []);
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Failed to load.");
      } finally {
         setLoading(false);
      }
   }, [order]);

   React.useEffect(() => {
      load();
   }, [load]);

   if (!order) return null;

   const act = async (shipmentId: string, body: any) => {
      setWorkingId(shipmentId);
      setError(null);
      try {
         const res = await fetch(
            `/api/courier/shipments/${encodeURIComponent(shipmentId)}`,
            {
               method: "POST",
               headers: { "Content-Type": "application/json" },
               body: JSON.stringify(body),
            },
         );
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Action failed.");
         await load();
         return true;
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Action failed.");
         await load();
         return false;
      } finally {
         setWorkingId(null);
      }
   };

   return (
      <CustomModal
         open={!!order}
         onClose={onClose}
         size="md"
         sx={{ borderRadius: 1 }}
         title={`Courier shipments — ${order.orderId}`}
      >
         <Stack spacing={2}>

            {loading && <Typography variant="body2">Loading…</Typography>}
            {!loading && shipments.length === 0 && (
               <Typography variant="body2" color="text.secondary">
                  No API shipments for this order. Manual courier
                  assignment does not create shipments here.
               </Typography>
            )}
            {shipments.map((s) => {
               const returnRequested = (s.events || []).some(
                  (e: any) => e.type === "RETURN_REQUESTED",
               );
               const returnAmbiguous = (s.events || []).some(
                  (e: any) => e.type === "RETURN_REQUEST_AMBIGUOUS",
               );
               const terminal =
                  s.bookingState === "FAILED" ||
                  ["Delivered", "Returned", "Cancelled"].includes(
                     s.shipmentState,
                  );
               return (
                  <Box
                     key={s.id}
                     sx={{
                        border: 1,
                        borderColor: "divider",
                        borderRadius: 1,
                        p: 2,
                     }}
                  >
                     <Stack spacing={1}>
                        <Stack
                           direction="row"
                           spacing={1}
                           alignItems="center"
                           flexWrap="wrap"
                        >
                           <Typography variant="subtitle2">
                              {s.provider} · {s.merchantRef}
                           </Typography>
                           <Chip size="small" label={s.bookingState} />
                           {s.shipmentState && (
                              <Chip
                                 size="small"
                                 variant="outlined"
                                 label={s.shipmentState}
                              />
                           )}
                           {returnAmbiguous && !terminal && (
                              <Chip
                                 size="small"
                                 color="error"
                                 variant="outlined"
                                 label="Return outcome uncertain — check provider panel"
                              />
                           )}
                           {s.returnStage && s.returnStage !== "none" && (
                              <Chip size="small" variant="outlined" label={`Return: ${String(s.returnStage).replace(/_/g, " ")}`} />
                           )}
                           {s.exchange?.isExchange && (
                              <Chip size="small" variant="outlined" label="Exchange shipment" />
                           )}
                           {s.exchange?.exchangeShipmentId && (
                              <Chip size="small" variant="outlined" label="Exchange booked" />
                           )}
                           {returnRequested && !terminal && (
                              <Chip
                                 size="small"
                                 color="warning"
                                 variant="outlined"
                                 label="Return requested — awaiting provider confirmation"
                              />
                           )}
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                           Consignment: {s.consignmentId || "—"} · Tracking:{" "}
                           {s.trackingCode || "—"} · COD: ৳
                           {Number(s.codAmount).toLocaleString()}
                           {s.deliveryCharge !== null &&
                           s.deliveryCharge !== undefined
                              ? ` · Delivery fee: ৳${Number(s.deliveryCharge).toLocaleString()}`
                              : ""}
                           {s.weightKg ? ` · Weight: ${s.weightKg} kg` : ""}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                           Provider status: {s.providerStatus || "—"} ·
                           Booked:{" "}
                           {s.bookedAt
                              ? new Date(s.bookedAt).toLocaleString()
                              : "—"}{" "}
                           · Last sync:{" "}
                           {s.lastSyncAt
                              ? new Date(s.lastSyncAt).toLocaleString()
                              : "—"}{" "}
                           · Attempts: {s.attemptCount}
                        </Typography>
                        <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
                           {s.trackingUrl && (
                              <Button size="small" variant="text" component="a"
                                 href={s.trackingUrl} target="_blank" rel="noopener noreferrer">
                                 Track parcel ↗
                              </Button>
                           )}
                           {s.syncState === "stale" && (
                              <Chip size="small" color="warning" variant="outlined"
                                 label={`Stale sync — last update ${s.staleHours}h ago (status may not be current)`} />
                           )}
                           {s.syncState === "never" && s.bookingState === "BOOKED" && (
                              <Chip size="small" color="warning" variant="outlined" label="Never synced" />
                           )}
                           {s.syncState === "unsupported" && s.bookingState === "BOOKED" && (
                              <Chip size="small" variant="outlined" label="No status sync for this provider" />
                           )}
                           {(s.exceptionReasons || []).map((r: string) => (
                              <Chip key={r} size="small" color="error" variant="outlined" label={r.replace(/_/g, " ")} />
                           ))}
                        </Stack>
                        {s.failureReason && (
                           <Typography variant="body2" color="text.secondary">{s.failureReason}</Typography>
                        )}
                        {s.provider === "taratari" && s.bookingState === "BOOKED" && (
                           <Typography variant="body2" color="text.secondary">
                              Taratari Express has no tracking/status API,
                              so this shipment cannot sync and stays active
                              until resolved manually (check the Taratari
                              Express panel).
                           </Typography>
                        )}

                        <Stack direction="row" spacing={1} flexWrap="wrap">
                           {s.bookingState === "BOOKED" &&
                              s.provider !== "taratari" && (
                              <Button
                                 size="small"
                                 variant="outlined"
                                 disabled={workingId === s.id}
                                 onClick={() =>
                                    act(s.id, { action: "refresh" })
                                 }
                              >
                                 Refresh status
                              </Button>
                           )}
                           {s.bookingState === "FAILED" && (
                              <Button
                                 size="small"
                                 variant="outlined"
                                 disabled={workingId === s.id}
                                 onClick={() => act(s.id, { action: "retry" })}
                              >
                                 Retry booking
                              </Button>
                           )}
                           {s.bookingState === "BOOKING" &&
                              s.provider === "steadfast" && (
                                 <Button
                                    size="small"
                                    variant="outlined"
                                    disabled={workingId === s.id}
                                    onClick={() =>
                                       act(s.id, {
                                          action: "reconcile",
                                          resolution: "auto",
                                       })
                                    }
                                 >
                                    Check by invoice
                                 </Button>
                              )}
                        </Stack>

                        {s.bookingState === "BOOKING" && (
                           <Stack spacing={1}>
                              <Typography variant="body2" color="text.secondary">
                                 Booking outcome uncertain. Check the{" "}
                                 {s.provider} merchant panel before
                                 confirming — never retry blindly.
                              </Typography>
                              <Stack direction="row" spacing={1}>
                                 <TextField
                                    size="small"
                                    label="Consignment ID from panel"
                                    value={adoptId[s.id] || ""}
                                    onChange={(e) =>
                                       setAdoptId((prev) => ({
                                          ...prev,
                                          [s.id]: e.target.value,
                                       }))
                                    }
                                 />
                                 <Button
                                    size="small"
                                    variant="contained"
                                    disabled={
                                       workingId === s.id ||
                                       !(adoptId[s.id] || "").trim()
                                    }
                                    onClick={() =>
                                       act(s.id, {
                                          action: "reconcile",
                                          resolution:
                                             "panel_confirmed_exists",
                                          consignmentId: adoptId[s.id],
                                       })
                                    }
                                 >
                                    Adopt consignment
                                 </Button>
                                 <Button
                                    size="small"
                                    color="error"
                                    variant="outlined"
                                    disabled={workingId === s.id}
                                    onClick={() =>
                                       act(s.id, {
                                          action: "reconcile",
                                          resolution:
                                             "panel_confirmed_missing",
                                       })
                                    }
                                 >
                                    Panel confirms: not created
                                 </Button>
                              </Stack>
                           </Stack>
                        )}

                        {s.bookingState === "BOOKED" && !terminal && (
                           <Stack spacing={1}>
                              {(s.provider === "redx" || s.provider === "ecourier") ? (
                                 <Typography variant="caption" color="text.secondary">
                                    API cancellation{s.provider === "ecourier" ? " (eCourier: Initiated shipments only)" : ""} — success only on provider confirmation.
                                 </Typography>
                              ) : (
                                 <Typography variant="caption" color="text.secondary">
                                    {s.provider} has no documented cancel API. Cancel in the provider merchant panel first, then record manual confirmation below — this never fabricates a provider result.
                                 </Typography>
                              )}
                              <Stack direction="row" spacing={1}>
                                 <TextField size="small" label="Cancellation reason" sx={{ flex: 1 }}
                                    value={cancelReason[s.id] || ""}
                                    onChange={(e) => setCancelReason((prev) => ({ ...prev, [s.id]: e.target.value }))} />
                                 {(s.provider === "redx" || s.provider === "ecourier") ? (
                                    <Button size="small" color="error" variant="outlined" disabled={workingId === s.id}
                                       onClick={() => act(s.id, { action: "cancel", reason: cancelReason[s.id] || null })}>
                                       Cancel shipment
                                    </Button>
                                 ) : (
                                    <Button size="small" color="error" variant="outlined"
                                       disabled={workingId === s.id || !(cancelReason[s.id] || "").trim()}
                                       onClick={() => act(s.id, { action: "manual-cancel-confirm", reason: cancelReason[s.id] })}>
                                       Panel cancelled — confirm
                                    </Button>
                                 )}
                              </Stack>
                           </Stack>
                        )}

                        {s.bookingState === "BOOKED" &&
                           !terminal &&
                           s.provider === "steadfast" &&
                           !returnRequested &&
                           !returnAmbiguous && (
                              <Stack direction="row" spacing={1}>
                                 <TextField
                                    size="small"
                                    label="Return reason (required)"
                                    value={returnReason[s.id] || ""}
                                    onChange={(e) =>
                                       setReturnReason((prev) => ({
                                          ...prev,
                                          [s.id]: e.target.value,
                                       }))
                                    }
                                    sx={{ flex: 1 }}
                                 />
                                 <Button
                                    size="small"
                                    variant="outlined"
                                    disabled={
                                       workingId === s.id ||
                                       !(returnReason[s.id] || "").trim()
                                    }
                                    onClick={() =>
                                       act(s.id, {
                                          action: "return-request",
                                          reason: returnReason[s.id],
                                       })
                                    }
                                 >
                                    Request return
                                 </Button>
                              </Stack>
                           )}

                        {returnAmbiguous && !terminal && (
                           <Stack spacing={1}>
                              <Typography variant="body2" color="text.secondary">
                                 The return request outcome is uncertain.
                                 Check the Steadfast merchant panel — do not
                                 submit another return request until confirmed.
                              </Typography>
                              <Stack direction="row" spacing={1}>
                                 <Button size="small" variant="contained" disabled={workingId === s.id}
                                    onClick={() => act(s.id, { action: "return-reconcile", resolution: "panel_confirmed_exists" })}>
                                    Panel confirms: return requested
                                 </Button>
                                 <Button size="small" color="error" variant="outlined" disabled={workingId === s.id}
                                    onClick={() => act(s.id, { action: "return-reconcile", resolution: "panel_confirmed_missing" })}>
                                    Panel confirms: not requested
                                 </Button>
                              </Stack>
                           </Stack>
                        )}

                        {s.bookingState === "BOOKED" && !terminal && s.provider !== "steadfast" && (
                           <Stack spacing={1}>
                              <Typography variant="caption" color="text.secondary">
                                 {s.provider} has no documented return API. Request the return in the provider merchant panel, then record staff confirmation — never a fabricated provider result.
                                 {s.provider === "taratari" ? " No status will sync automatically." : " Provider status may still sync."}
                              </Typography>
                              <Stack direction="row" spacing={1} flexWrap="wrap">
                                 <TextField size="small" label="Return reason / panel note (required)" sx={{ flex: 1 }}
                                    value={manualReturnReason[s.id] || ""}
                                    onChange={(e) => setManualReturnReason((prev) => ({ ...prev, [s.id]: e.target.value }))} />
                                 <Button size="small" variant="outlined"
                                    disabled={workingId === s.id || !(manualReturnReason[s.id] || "").trim()}
                                    onClick={() => act(s.id, { action: "manual-return-confirm", outcome: "requested", reason: manualReturnReason[s.id] })}>
                                    Panel: return requested
                                 </Button>
                                 <Button size="small" variant="outlined"
                                    disabled={workingId === s.id || !(manualReturnReason[s.id] || "").trim()}
                                    onClick={() => act(s.id, { action: "manual-return-confirm", outcome: "received", reason: manualReturnReason[s.id] })}>
                                    Panel: return received
                                 </Button>
                              </Stack>
                           </Stack>
                        )}

                        {terminal && s.bookingState === "BOOKED" && (
                           <Stack spacing={1}>
                              <Typography variant="caption" color="text.secondary">
                                 Exchange: book a linked replacement shipment with the same provider. Duplicate-safe per attempt; original history preserved. Delivered orders need Admin confirmation.
                                 {s.provider === "ecourier" ? " eCourier exchange reuses the original recipient city/thana/area/zip unless you override them below." : ""}
                                 {s.provider === "taratari" ? " Taratari exchange reuses the original recipient area unless overridden, and is sent with the documented exchange flag." : ""}
                              </Typography>
                              {s.provider === "ecourier" && (
                                 <Stack direction="row" spacing={1} flexWrap="wrap">
                                    {([["recipientCity", "City"], ["recipientThana", "Thana"], ["recipientArea", "Area"], ["recipientZip", "Zip"]] as const).map(([key, label]) => (
                                       <TextField key={key} size="small" label={`${label} (override)`}
                                          value={exchangeFields[s.id]?.[key] || ""}
                                          inputProps={{ maxLength: 40 }}
                                          onChange={(e) => setExchangeFields((prev) => ({ ...prev, [s.id]: { ...(prev[s.id] || {}), [key]: e.target.value } }))} />
                                    ))}
                                 </Stack>
                              )}
                              {s.provider === "taratari" && (
                                 <TextField size="small" label="Recipient area (override)"
                                    value={exchangeFields[s.id]?.recipientArea || ""}
                                    onChange={(e) => setExchangeFields((prev) => ({ ...prev, [s.id]: { ...(prev[s.id] || {}), recipientArea: e.target.value } }))} />
                              )}
                              <Stack direction="row" spacing={1} flexWrap="wrap">
                                 <TextField size="small" label="Exchange note (optional)" sx={{ flex: 1 }}
                                    value={exchangeNote[s.id] || ""}
                                    onChange={(e) => setExchangeNote((prev) => ({ ...prev, [s.id]: e.target.value }))} />
                                 <Button size="small" variant="outlined" disabled={workingId === s.id}
                                    onClick={async () => {
                                       const fields = exchangeFields[s.id] || {};
                                       const ok = await act(s.id, {
                                          action: "exchange-book",
                                          exchangeKey: exchangeKeyFor(s.id),
                                          note: exchangeNote[s.id] || null,
                                          adminConfirmedRebook: true,
                                          ...(fields.recipientCity?.trim() ? { recipientCity: fields.recipientCity.trim() } : {}),
                                          ...(fields.recipientThana?.trim() ? { recipientThana: fields.recipientThana.trim() } : {}),
                                          ...(fields.recipientArea?.trim() ? { recipientArea: fields.recipientArea.trim() } : {}),
                                          ...(fields.recipientZip?.trim() ? { recipientZip: fields.recipientZip.trim() } : {}),
                                       });
                                       // Rotate after a completed attempt:
                                       // the next exchange is a new parcel.
                                       if (ok) delete exchangeKeys.current[s.id];
                                    }}>
                                    Book exchange shipment
                                 </Button>
                              </Stack>
                           </Stack>
                        )}

                        {s.isException && (
                           <Stack direction="row" spacing={1}>
                              <TextField size="small" label="Exception resolution note (auditable)" sx={{ flex: 1 }}
                                 value={exceptionNote[s.id] || ""}
                                 onChange={(e) => setExceptionNote((prev) => ({ ...prev, [s.id]: e.target.value }))} />
                              <Button size="small" variant="outlined"
                                 disabled={workingId === s.id || !(exceptionNote[s.id] || "").trim()}
                                 onClick={() => act(s.id, { action: "exception-resolve", note: exceptionNote[s.id] })}>
                                 Record review
                              </Button>
                           </Stack>
                        )}

                        {(s.timeline || []).length > 0 && (
                           <>
                              <Divider />
                              <Stack spacing={0.25}>
                                 {(s.timeline || []).map((e: any) => (
                                    <Stack key={e.id} direction="row" spacing={1} alignItems="flex-start">
                                       <Chip size="small" variant={e.source === "provider" ? "filled" : "outlined"}
                                          color={e.source === "provider" ? "primary" : "default"}
                                          label={e.source === "provider" ? "Provider" : "System"}
                                          sx={{ height: 18, fontSize: 10 }} />
                                       <Typography variant="caption" color="text.secondary">
                                          {new Date(e.createdAt).toLocaleString()} — {e.label}
                                          {e.description ? ` · ${e.description}` : ""}
                                       </Typography>
                                    </Stack>
                                 ))}
                              </Stack>
                           </>
                        )}
                     </Stack>
                  </Box>
               );
            })}
            <Stack direction="row" justifyContent="flex-end">
               <Button onClick={onClose}>Close</Button>
            </Stack>
         </Stack>
      </CustomModal>
   );
}
