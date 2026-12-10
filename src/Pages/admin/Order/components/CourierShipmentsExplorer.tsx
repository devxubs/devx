"use client";

import * as React from "react";
import {
   Box, Button, Checkbox, Chip, FormControlLabel, MenuItem,
   Stack, TextField, Typography,
} from "@mui/material";
import CustomModal from "@src/components/Modal";
import { toast } from "sonner";

// Phase 5 Batch B: shipment list + exception queue. Filters are
// server-side; actions reuse the shipment action endpoint and
// stay capability-safe (refresh only where tracking exists,
// retry only FAILED, ambiguous stays locked for reconcile in
// the shipment panel). Blocked providers are never offered as
// filter choices for new work; historical rows still appear
// under "All providers".

const PROVIDERS = [
   ["", "All providers"], ["steadfast", "Steadfast"], ["pathao", "Pathao"],
   ["redx", "REDX"], ["ecourier", "eCourier"], ["taratari", "Taratari Express"],
] as const;
const SHIPMENT_STATES = ["", "Pending", "In Courier", "Hold", "Exception", "Delivered", "Returned", "Cancelled"];
const SYNC_STATES = [
   ["", "Any sync state"], ["fresh", "Fresh"], ["stale", "Stale"],
   ["never", "Never synced"], ["unsupported", "No sync support"], ["terminal", "Terminal"],
] as const;

export default function CourierShipmentsExplorer({
   open, onClose, onOpenOrder,
}: {
   open: boolean;
   onClose: () => void;
   onOpenOrder: (order: { id: string; orderId: string }) => void;
}) {
   const [provider, setProvider] = React.useState("");
   const [shipmentState, setShipmentState] = React.useState("");
   const [syncState, setSyncState] = React.useState("");
   const [exceptionOnly, setExceptionOnly] = React.useState(false);
   const [dateFrom, setDateFrom] = React.useState("");
   const [dateTo, setDateTo] = React.useState("");
   const [search, setSearch] = React.useState("");
   const [rows, setRows] = React.useState<any[]>([]);
   const [total, setTotal] = React.useState(0);
   const [exceptionCount, setExceptionCount] = React.useState(0);
   const [scanTruncated, setScanTruncated] = React.useState(false);
   const [loading, setLoading] = React.useState(false);
   const [workingId, setWorkingId] = React.useState<string | null>(null);

   const load = React.useCallback(async () => {
      if (!open) return;
      setLoading(true);
      try {
         const params = new URLSearchParams({ limit: "100" });
         if (provider) params.set("provider", provider);
         if (shipmentState) params.set("shipmentState", shipmentState);
         if (syncState) params.set("syncState", syncState);
         if (exceptionOnly) params.set("exception", "1");
         if (dateFrom) params.set("dateFrom", new Date(dateFrom).toISOString());
         if (dateTo) params.set("dateTo", new Date(`${dateTo}T23:59:59`).toISOString());
         if (search.trim()) params.set("search", search.trim());
         const res = await fetch(`/api/courier/shipments?${params.toString()}`);
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Failed to load shipments.");
         setRows(data.shipments || []);
         setTotal(data.total || 0);
         setExceptionCount(data.exceptionCount || 0);
         setScanTruncated(Boolean(data.scanTruncated));
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Failed to load shipments.");
      } finally {
         setLoading(false);
      }
   }, [open, provider, shipmentState, syncState, exceptionOnly, dateFrom, dateTo, search]);

   React.useEffect(() => { load(); }, [load]);

   const act = async (id: string, action: string) => {
      setWorkingId(id);
      try {
         const res = await fetch(`/api/courier/shipments/${encodeURIComponent(id)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Action failed.");
         toast.success(action === "refresh" ? "Status refreshed." : "Retry started.");
         await load();
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Action failed.");
      } finally {
         setWorkingId(null);
      }
   };

   return (
      <CustomModal open={open} onClose={onClose} size="lg" sx={{ borderRadius: 1 }}
         title={`Courier shipments (${total}) · Exceptions: ${exceptionCount}`}>
         <Stack spacing={2}>
            <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
               <TextField select size="small" label="Provider" value={provider}
                  onChange={(e) => setProvider(e.target.value)} sx={{ minWidth: 150 }}>
                  {PROVIDERS.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
               </TextField>
               <TextField select size="small" label="Courier status" value={shipmentState}
                  onChange={(e) => setShipmentState(e.target.value)} sx={{ minWidth: 150 }}>
                  {SHIPMENT_STATES.map((v) => <MenuItem key={v} value={v}>{v || "Any status"}</MenuItem>)}
               </TextField>
               <TextField select size="small" label="Sync state" value={syncState}
                  onChange={(e) => setSyncState(e.target.value)} sx={{ minWidth: 150 }}>
                  {SYNC_STATES.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
               </TextField>
               <TextField size="small" type="date" label="Booked from" InputLabelProps={{ shrink: true }}
                  value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
               <TextField size="small" type="date" label="Booked to" InputLabelProps={{ shrink: true }}
                  value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
               <TextField size="small" label="Search ref / consignment / order" value={search}
                  onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 200 }} />
               <FormControlLabel
                  control={<Checkbox checked={exceptionOnly}
                     onChange={(e) => setExceptionOnly(e.target.checked)} />}
                  label="Exception queue only" />
            </Stack>
            {scanTruncated && (
               <Typography variant="body2" color="warning.main">
                  Showing the most recent 1,000 matching shipments only — totals
                  and exception counts may be incomplete. Narrow the filters.
               </Typography>
            )}
            {loading && <Typography variant="body2">Loading…</Typography>}
            {!loading && rows.length === 0 && (
               <Typography variant="body2" color="text.secondary">
                  No shipments match these filters.
               </Typography>
            )}
            <Stack spacing={1} sx={{ maxHeight: "55vh", overflowY: "auto" }}>
               {rows.map((s) => (
                  <Box key={s.id} sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5 }}>
                     <Stack direction="row" spacing={1} flexWrap="wrap" alignItems="center">
                        <Typography variant="subtitle2">
                           {s.provider} · {s.merchantRef}
                        </Typography>
                        <Chip size="small" label={s.bookingState} />
                        {s.shipmentState && <Chip size="small" variant="outlined" label={s.shipmentState} />}
                        {s.syncState === "stale" && (
                           <Chip size="small" color="warning" variant="outlined"
                              label={`Stale ${s.staleHours}h — may not be current`} />
                        )}
                        {(s.exceptionReasons || []).map((r: string) => (
                           <Chip key={r} size="small" color="error" variant="outlined" label={r.replace(/_/g, " ")} />
                        ))}
                        {s.actions?.locked && (
                           <Chip size="small" color="error" label="Locked — reconcile first" />
                        )}
                     </Stack>
                     <Typography variant="caption" color="text.secondary">
                        Order: {s.order?.orderId || s.orderId} · Consignment: {s.consignmentId || "—"} ·
                        Tracking: {s.trackingCode || "—"} · Provider status: {s.providerStatus || "—"} ·
                        Booked: {s.bookedAt ? new Date(s.bookedAt).toLocaleString() : "—"} ·
                        Last sync: {s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString() : "never"}
                     </Typography>
                     {s.failureReason && (
                        <Typography variant="body2" color="error.main">{s.failureReason}</Typography>
                     )}
                     <Stack direction="row" spacing={1} flexWrap="wrap">
                        <Button size="small" variant="text"
                           onClick={() => onOpenOrder({ id: s.order?.id || s.orderId, orderId: s.order?.orderId || s.orderId })}>
                           Open timeline / actions
                        </Button>
                        {s.trackingUrl && (
                           <Button size="small" variant="text" component="a" href={s.trackingUrl}
                              target="_blank" rel="noopener noreferrer">
                              Track parcel ↗
                           </Button>
                        )}
                        {s.actions?.canRefresh && (
                           <Button size="small" variant="outlined" disabled={workingId === s.id}
                              onClick={() => act(s.id, "refresh")}>Refresh status</Button>
                        )}
                        {s.actions?.canRetry && (
                           <Button size="small" variant="outlined" disabled={workingId === s.id}
                              onClick={() => act(s.id, "retry")}>Retry booking</Button>
                        )}
                     </Stack>
                  </Box>
               ))}
            </Stack>
            <Stack direction="row" justifyContent="flex-end">
               <Button onClick={onClose}>Close</Button>
            </Stack>
         </Stack>
      </CustomModal>
   );
}
