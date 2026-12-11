"use client";
import * as React from "react";
import { Box, Button, Checkbox, MenuItem, Stack, TextField, Typography } from "@mui/material";
import CustomModal from "@src/components/Modal";
import { toast } from "sonner";
import { useCourierOptions } from "@src/lib/useCourierOptions";
import PickupLocationSelect from "./PickupLocationSelect";

// Phase 5 Batch A: bulk booking / retry / cancellation for
// selected orders. Server enforces eligibility, capability,
// idempotency and switches; this dialog only collects explicit
// inputs and reports individual results honestly.
export interface BulkOrder { id: string; orderId: string; customerName?: string; dueAmount?: number }

export default function BulkCourierModal({ orders, onClose, onDone }: {
   orders: BulkOrder[] | null; onClose: () => void; onDone?: () => void;
}) {
   const options = useCourierOptions();
   const [mode, setMode] = React.useState<"book" | "shipments">("book");
   const [provider, setProvider] = React.useState("");
   const [weightKg, setWeightKg] = React.useState("1");
   const [note, setNote] = React.useState("");
   const [pickupLocationId, setPickupLocationId] = React.useState("");
   const [rowInputs, setRowInputs] = React.useState<Record<string, Record<string, string>>>({});
   const [shipments, setShipments] = React.useState<any[]>([]);
   const [checked, setChecked] = React.useState<Record<string, boolean>>({});
   const [reason, setReason] = React.useState("");
   const [manualConfirmed, setManualConfirmed] = React.useState(false);
   const [working, setWorking] = React.useState(false);
   const [results, setResults] = React.useState<any[] | null>(null);
   const batchKey = React.useRef("");

   React.useEffect(() => {
      if (!orders) return;
      batchKey.current = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `bulk-${Date.now()}`;
      setResults(null); setMode("book"); setChecked({}); setManualConfirmed(false);
      setWeightKg(options.defaultParcelWeightKg != null ? String(options.defaultParcelWeightKg) : "1");
      setNote(options.defaultCourierNote ?? "");
      (async () => {
         const all: any[] = [];
         for (const o of orders.slice(0, 50)) {
            try {
               const res = await fetch(`/api/courier/shipments?orderId=${encodeURIComponent(o.id)}`);
               const data = await res.json().catch(() => ({}));
               for (const s of data.shipments || []) all.push({ ...s, orderLabel: o.orderId });
            } catch { /* row simply absent */ }
         }
         setShipments(all);
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [orders]);
   React.useEffect(() => {
      if (!provider && options.bookableProviders.length) setProvider(options.bookableProviders[0]);
   }, [options.bookableProviders, provider]);

   if (!orders) return null;
   const bookable = options.apiProviders.filter((p) => options.bookableProviders.includes(p.provider));
   const setRow = (id: string, k: string, v: string) =>
      setRowInputs((prev) => ({ ...prev, [id]: { ...prev[id], [k]: v } }));
   const rowVal = (id: string, k: string) => rowInputs[id]?.[k] || "";

   const submitBook = async () => {
      setWorking(true);
      try {
         const items = orders.slice(0, 50).map((o) => ({
            orderId: o.id,
            weightKg: provider === "pathao" || provider === "redx" ? Number(weightKg) : null,
            recipientCityId: Number(rowVal(o.id, "cityId")) || null,
            recipientZoneId: Number(rowVal(o.id, "zoneId")) || null,
            recipientAreaId: Number(rowVal(o.id, "areaId")) || null,
            recipientCity: rowVal(o.id, "city") || null,
            recipientThana: rowVal(o.id, "thana") || null,
            recipientArea: rowVal(o.id, "area") || null,
            recipientZip: rowVal(o.id, "zip") || null,
            packageCode: rowVal(o.id, "packageCode") || null,
            note: note.trim() || null,
            pickupLocationId: pickupLocationId || null,
         }));
         const res = await fetch("/api/courier/book/bulk", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider, batchKey: batchKey.current, items }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Bulk booking failed.");
         setResults(data.results || []);
         toast.success(`Bulk booking: ${data.summary?.ok ?? 0}/${data.summary?.total ?? items.length} booked.`);
         onDone?.();
      } catch (err) { toast.error(err instanceof Error ? err.message : "Bulk booking failed."); }
      finally { setWorking(false); }
   };

   const submitShipmentAction = async (action: "retry" | "cancel") => {
      const ids = shipments.filter((s) => checked[s.id]).map((s) => s.id);
      if (!ids.length) { toast.error("Select at least one shipment."); return; }
      setWorking(true);
      try {
         const res = await fetch("/api/courier/shipments/bulk", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, shipmentIds: ids, reason: reason.trim() || null, manualConfirmed }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Bulk action failed.");
         setResults(data.results || []);
         toast.success(`Bulk ${action}: ${data.summary?.ok ?? 0}/${data.summary?.total ?? ids.length} succeeded.`);
         onDone?.();
      } catch (err) { toast.error(err instanceof Error ? err.message : "Bulk action failed."); }
      finally { setWorking(false); }
   };

   const resultLabel = (r: any) => {
      const o = orders.find((x) => x.id === r.orderId);
      return `${o?.orderId || r.shipmentId || r.orderId}: ${r.outcome}${r.error ? ` — ${r.error}` : ""}${r.shipment?.consignmentId ? ` (${r.shipment.consignmentId})` : ""}`;
   };

   return (
      <CustomModal open={!!orders} onClose={onClose} size="md" sx={{ borderRadius: 1 }}
         title={`Bulk courier — ${orders.length} selected order(s)`}>
         <Stack spacing={2}>
            <Stack direction="row" spacing={1}>
               <Button size="small" variant={mode === "book" ? "contained" : "outlined"} onClick={() => setMode("book")}>Bulk booking</Button>
               <Button size="small" variant={mode === "shipments" ? "contained" : "outlined"} onClick={() => setMode("shipments")}>Retry / cancel shipments</Button>
            </Stack>
            {orders.length > 50 && <Typography variant="body2" color="error">Only the first 50 orders are processed per request.</Typography>}

            {mode === "book" && (bookable.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  Live API booking is not enabled. An administrator must configure credentials and turn on booking switches in Settings → Courier.
               </Typography>
            ) : (
               <>
                  <TextField select label="API courier" value={provider} onChange={(e) => setProvider(e.target.value)} size="small" fullWidth>
                     {bookable.map((p) => <MenuItem key={p.provider} value={p.provider}>{p.label}</MenuItem>)}
                  </TextField>
                  <PickupLocationSelect value={pickupLocationId} onChange={setPickupLocationId} />
                  {(provider === "pathao" || provider === "redx") && (
                     <TextField label="Parcel weight (kg, all orders)" type="number" value={weightKg}
                        onChange={(e) => setWeightKg(e.target.value)} size="small" fullWidth />
                  )}
                  <TextField label="Note (optional, all orders)" value={note} onChange={(e) => setNote(e.target.value)} size="small" fullWidth />
                  {provider === "taratari" && <Typography variant="caption" color="text.secondary">Taratari is create-only (no status sync); area name required per order.</Typography>}
                  {provider === "ecourier" && <Typography variant="caption" color="text.secondary">eCourier city/thana/area/zip required per order (max 40 chars each); package code optional override.</Typography>}
                  <Stack spacing={1} sx={{ maxHeight: 320, overflowY: "auto" }}>
                     {orders.slice(0, 50).map((o) => (
                        <Box key={o.id} sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1 }}>
                           <Typography variant="body2">{o.orderId} · {o.customerName || ""} · COD ৳{Math.max(0, Math.round(Number(o.dueAmount) || 0)).toLocaleString()}</Typography>
                           <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mt: 1 }}>
                              {provider === "pathao" && (<>
                                 <TextField size="small" label="City ID" value={rowVal(o.id, "cityId")} onChange={(e) => setRow(o.id, "cityId", e.target.value)} />
                                 <TextField size="small" label="Zone ID" value={rowVal(o.id, "zoneId")} onChange={(e) => setRow(o.id, "zoneId", e.target.value)} />
                                 <TextField size="small" label="Area ID" value={rowVal(o.id, "areaId")} onChange={(e) => setRow(o.id, "areaId", e.target.value)} />
                              </>)}
                              {provider === "redx" && <TextField size="small" label="Area ID (optional)" value={rowVal(o.id, "areaId")} onChange={(e) => setRow(o.id, "areaId", e.target.value)} />}
                              {provider === "ecourier" && (<>
                                 <TextField size="small" label="City *" value={rowVal(o.id, "city")} onChange={(e) => setRow(o.id, "city", e.target.value)} />
                                 <TextField size="small" label="Thana *" value={rowVal(o.id, "thana")} onChange={(e) => setRow(o.id, "thana", e.target.value)} />
                                 <TextField size="small" label="Area *" value={rowVal(o.id, "area")} onChange={(e) => setRow(o.id, "area", e.target.value)} />
                                 <TextField size="small" label="Zip *" value={rowVal(o.id, "zip")} onChange={(e) => setRow(o.id, "zip", e.target.value)} />
                                 <TextField size="small" label="Package code" value={rowVal(o.id, "packageCode")} onChange={(e) => setRow(o.id, "packageCode", e.target.value)} />
                              </>)}
                              {provider === "taratari" && <TextField size="small" label="Area *" value={rowVal(o.id, "area")} onChange={(e) => setRow(o.id, "area", e.target.value)} />}
                           </Stack>
                        </Box>
                     ))}
                  </Stack>
               </>
            ))}

            {mode === "shipments" && (
               <>
                  <Typography variant="caption" color="text.secondary">
                     Retry applies to FAILED shipments only (ambiguous bookings must be reconciled first).
                     Cancellation uses the provider API where supported (REDX; eCourier Initiated-only);
                     other providers return manual guidance — tick manual confirmation only after cancelling in the provider panel.
                  </Typography>
                  {shipments.length === 0 && <Typography variant="body2" color="text.secondary">No API shipments for the selected orders.</Typography>}
                  <Stack spacing={1} sx={{ maxHeight: 300, overflowY: "auto" }}>
                     {shipments.map((s) => (
                        <Stack key={s.id} direction="row" alignItems="center" spacing={1}>
                           <Checkbox checked={!!checked[s.id]} onChange={(e) => setChecked((p) => ({ ...p, [s.id]: e.target.checked }))} />
                           <Typography variant="body2">{s.orderLabel} · {s.provider} · {s.merchantRef} · {s.bookingState}{s.shipmentState ? ` / ${s.shipmentState}` : ""}</Typography>
                        </Stack>
                     ))}
                  </Stack>
                  <TextField label="Cancellation reason / panel confirmation note" value={reason}
                     onChange={(e) => setReason(e.target.value)} size="small" fullWidth />
                  <Stack direction="row" alignItems="center">
                     <Checkbox checked={manualConfirmed} onChange={(e) => setManualConfirmed(e.target.checked)} />
                     <Typography variant="body2">I already cancelled these in the provider panel (manual confirmation, unsupported-API providers only)</Typography>
                  </Stack>
               </>
            )}

            {results && (
               <Stack spacing={0.5} sx={{ maxHeight: 200, overflowY: "auto" }}>
                  {results.map((r, i) => <Typography key={i} variant="body2">{resultLabel(r)}</Typography>)}
               </Stack>
            )}

            <Stack direction="row" spacing={1} justifyContent="flex-end">
               <Button onClick={onClose} disabled={working}>Close</Button>
               {mode === "book" && bookable.length > 0 && (
                  <Button variant="contained" onClick={submitBook} disabled={working || !provider}>
                     {working ? "Booking…" : `Book ${Math.min(orders.length, 50)} order(s)`}
                  </Button>
               )}
               {mode === "shipments" && (<>
                  <Button variant="outlined" onClick={() => submitShipmentAction("retry")} disabled={working}>Retry selected</Button>
                  <Button variant="contained" color="error" onClick={() => submitShipmentAction("cancel")} disabled={working}>Cancel selected</Button>
               </>)}
            </Stack>
         </Stack>
      </CustomModal>
   );
}
