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
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Action failed.");
         await load();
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

                        {(s.events || []).length > 0 && (
                           <>
                              <Divider />
                              <Stack spacing={0.25}>
                                 {s.events.map((e: any) => (
                                    <Typography
                                       key={e.id}
                                       variant="caption"
                                       color="text.secondary"
                                    >
                                       {new Date(
                                          e.createdAt,
                                       ).toLocaleString()}{" "}
                                       — {({
                                          RETURN_REQUEST_CLAIMED: "Return request in progress",
                                          RETURN_REQUESTED: "Return requested",
                                          RETURN_REQUEST_AMBIGUOUS: "Return outcome uncertain — panel confirmation required",
                                       } as Record<string, string>)[e.type] || e.type}
                                       {e.providerStatus
                                          ? ` (${e.providerStatus})`
                                          : ""}
                                    </Typography>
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
