"use client";

/**
 * Phase 7 COD & Analytics dashboard (admin-only API).
 * Delivered != collected != remitted; missing amounts render as
 * "—" (unavailable), never ৳0. Settlement figures are staff-entered
 * and labelled unverified. No provider ranking, no ETA/on-time.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
   Box, Button, Card, CardContent, Chip, Dialog, DialogActions,
   DialogContent, DialogTitle, Grid, MenuItem, Skeleton, Stack, Table,
   TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
   Typography,
} from "@mui/material";
import { toast } from "sonner";

const bdt = (v: number | null | undefined) =>
   v === null || v === undefined
      ? "—"
      : `৳${Number(v).toLocaleString("en-BD", { maximumFractionDigits: 2 })}`;
const known = (k: any) =>
   !k || k.total === null ? "—" : bdt(k.total);
const coverage = (k: any) =>
   k ? `${k.knownCount} known · ${k.missingCount} missing` : "";

export default function CodAnalytics() {
   const [data, setData] = useState<any>(null);
   const [loading, setLoading] = useState(true);
   const [error, setError] = useState("");
   const [from, setFrom] = useState("");
   const [to, setTo] = useState("");
   const [provider, setProvider] = useState("");
   const [settlementStatus, setSettlementStatus] = useState("");
   const [search, setSearch] = useState("");
   const [dialog, setDialog] = useState<null | {
      kind: "settlement" | "correction" | "resolve";
      row?: any; discrepancy?: any;
   }>(null);
   const [form, setForm] = useState<Record<string, string>>({});
   const [saving, setSaving] = useState(false);

   const params = useCallback(() => {
      const p = new URLSearchParams();
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      if (provider) p.set("provider", provider);
      if (settlementStatus) p.set("settlementStatus", settlementStatus);
      if (search) p.set("search", search);
      return p;
   }, [from, to, provider, settlementStatus, search]);

   const load = useCallback(async () => {
      setLoading(true); setError("");
      try {
         const res = await fetch(`/api/courier/cod-analytics?${params()}`);
         const body = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(body.error || "Failed to load COD analytics");
         setData(body);
      } catch (e: any) {
         setError(e.message || "Failed to load COD analytics");
      }
      setLoading(false);
   }, [params]);

   useEffect(() => { load(); }, [load]);

   const exportCsv = async () => {
      try {
         const p = params(); p.set("format", "csv");
         const res = await fetch(`/api/courier/cod-analytics?${p}`);
         if (!res.ok) throw new Error("CSV export failed");
         const url = URL.createObjectURL(await res.blob());
         const a = document.createElement("a");
         a.href = url; a.download = "courier-cod-analytics.csv"; a.click();
         URL.revokeObjectURL(url);
      } catch (e: any) { toast.error(e.message); }
   };

   const submit = async () => {
      if (!dialog) return;
      setSaving(true);
      try {
         const key = `${dialog.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
         const payload: any =
            dialog.kind === "settlement"
               ? { action: "record-settlement", shipmentId: dialog.row.shipmentId,
                   settlementKey: key, collectedAmount: form.collected || undefined,
                   remittedAmount: form.remitted || undefined,
                   finalChargeAmount: form.finalCharge || undefined,
                   reference: form.reference, settledAt: form.settledAt || undefined,
                   note: form.note }
               : dialog.kind === "correction"
                 ? { action: "correct-settlement", shipmentId: dialog.row.shipmentId,
                     correctionKey: key, reason: form.reason,
                     collectedDelta: form.collected || undefined,
                     remittedDelta: form.remitted || undefined,
                     finalChargeDelta: form.finalCharge || undefined }
                 : { action: "resolve-discrepancy",
                     shipmentId: dialog.discrepancy.shipmentId,
                     discrepancyKey: dialog.discrepancy.key, reason: form.reason };
         const res = await fetch("/api/courier/cod-analytics", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
         });
         const body = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(body.error || "Request failed");
         toast.success(body.duplicate ? "Already recorded (duplicate prevented)"
            : "Saved. Settlement data remains staff-entered / unverified.");
         setDialog(null); setForm({}); load();
      } catch (e: any) { toast.error(e.message); }
      setSaving(false);
   };

   const o = data?.overview;
   const cards = o ? [
      ["Delivered expected COD", known(o.deliveredExpectedCod),
       `${o.delivered} delivered · delivered ≠ collected`],
      ["Collected (entered)", known(o.collectedEntered), coverage(o.collectedEntered)],
      ["Remitted (entered)", known(o.remittedEntered), coverage(o.remittedEntered)],
      ["Pending settlement", known(o.pendingSettlement.expectedCod),
       `${o.pendingSettlement.count} delivered, no settlement entry`],
      ["Partial / Settled", `${o.partialSettlement.count} / ${o.settled.count}`,
       `${o.unverified.count} unverified · ${o.discrepancy.count} discrepancy`],
      ["Reported charges", known(o.charges.reportedAtBooking),
       `${coverage(o.charges.reportedAtBooking)} · at booking, not final`],
      ["Avg delivery time",
       o.performance.avgDurationHours === null ? "—"
          : `${o.performance.avgDurationHours}h`,
       `${o.performance.durationKnownCount} known · ${o.performance.durationUnavailableCount} unavailable · ETA/on-time unavailable`],
      ["Returns",
       `${o.returns.customer_return + o.returns.rto + o.returns.manual + o.returns.exchange}`,
       `customer ${o.returns.customer_return} · RTO ${o.returns.rto} · manual ${o.returns.manual} · exchange ${o.returns.exchange}`],
   ] : [];

   return (
      <Stack spacing={2} sx={{ mt: 2 }}>
         <Typography variant="h5" fontWeight={700}>COD &amp; Analytics</Typography>
         <Typography variant="body2" color="text.secondary">
            {data?.unverifiedLabel ||
               "Staff-entered, unverified — no provider settlement feed is integrated."}
            {" "}Delivered does not mean collected or remitted; missing amounts
            are shown as —, never zero. Dates use Asia/Dhaka; amounts in BDT.
         </Typography>
         <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} flexWrap="wrap">
            <TextField label="From (Dhaka)" type="date" size="small"
               InputLabelProps={{ shrink: true }} value={from}
               onChange={(e) => setFrom(e.target.value)} />
            <TextField label="To (Dhaka)" type="date" size="small"
               InputLabelProps={{ shrink: true }} value={to}
               onChange={(e) => setTo(e.target.value)} />
            <TextField label="Provider" select size="small" value={provider}
               onChange={(e) => setProvider(e.target.value)} sx={{ minWidth: 150 }}>
               <MenuItem value="">All providers</MenuItem>
               {["steadfast", "pathao", "redx", "ecourier", "taratari"].map((p) =>
                  <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
            <TextField label="Settlement" select size="small" value={settlementStatus}
               onChange={(e) => setSettlementStatus(e.target.value)} sx={{ minWidth: 150 }}>
               <MenuItem value="">All statuses</MenuItem>
               {["pending", "partial", "settled", "discrepancy", "unverified"].map((p) =>
                  <MenuItem key={p} value={p}>{p}</MenuItem>)}
            </TextField>
            <TextField label="Search ref / order" size="small" value={search}
               onChange={(e) => setSearch(e.target.value)} />
            <Button variant="outlined" onClick={exportCsv}>Export CSV</Button>
         </Stack>

         {loading ? (
            <Grid container spacing={2}>
               {[1, 2, 3, 4].map((i) => (
                  <Grid key={i} size={{ xs: 12, sm: 6, md: 3 }}>
                     <Skeleton variant="rounded" height={110} />
                  </Grid>))}
            </Grid>
         ) : error ? (
            <Card><CardContent>
               <Stack direction="row" spacing={2} alignItems="center">
                  <Typography color="error">{error}</Typography>
                  <Button onClick={load}>Retry</Button>
               </Stack>
            </CardContent></Card>
         ) : !data?.rows?.length ? (
            <Card><CardContent>
               <Typography color="text.secondary">
                  No courier shipments match these filters yet.
               </Typography>
            </CardContent></Card>
         ) : (
            <>
               <Grid container spacing={2}>
                  {cards.map(([title, value, sub]) => (
                     <Grid key={title} size={{ xs: 12, sm: 6, md: 3 }}>
                        <Card sx={{ height: "100%" }}><CardContent>
                           <Typography variant="body2" color="text.secondary">{title}</Typography>
                           <Typography variant="h6" fontWeight={700}>{value}</Typography>
                           <Typography variant="caption" color="text.secondary">{sub}</Typography>
                        </CardContent></Card>
                     </Grid>))}
               </Grid>

               <Typography variant="h6" fontWeight={700}>
                  Provider comparison (real metrics only, unranked)
               </Typography>
               <TableContainer component={Card} sx={{ overflowX: "auto" }}>
                  <Table size="small">
                     <TableHead><TableRow>
                        {["Provider", "Booked", "Delivered", "Returned", "Delivered %",
                          "Return %", "Expected COD (delivered)", "Remitted (entered)",
                          "Reported charges", "Avg hours"].map((h) =>
                           <TableCell key={h}>{h}</TableCell>)}
                     </TableRow></TableHead>
                     <TableBody>
                        {data.byProvider.map((p: any) => (
                           <TableRow key={p.provider}>
                              <TableCell>{p.provider}</TableCell>
                              <TableCell>{p.booked}</TableCell>
                              <TableCell>{p.delivered}</TableCell>
                              <TableCell>{p.returned}</TableCell>
                              <TableCell>{p.deliveredRate === null ? "—" : `${p.deliveredRate}%`}</TableCell>
                              <TableCell>{p.returnRate === null ? "—" : `${p.returnRate}%`}</TableCell>
                              <TableCell>{known(p.deliveredExpectedCod)}</TableCell>
                              <TableCell>{known(p.remittedEntered)}</TableCell>
                              <TableCell>{known(p.charges.reportedAtBooking)}</TableCell>
                              <TableCell>{p.performance.avgDurationHours ?? "—"}</TableCell>
                           </TableRow>))}
                     </TableBody>
                  </Table>
               </TableContainer>

               <Typography variant="h6" fontWeight={700}>
                  Shipments &amp; settlement (unverified, staff-entered)
               </Typography>
               <TableContainer component={Card} sx={{ overflowX: "auto" }}>
                  <Table size="small">
                     <TableHead><TableRow>
                        {["Order / Ref", "Provider", "State", "Expected COD",
                          "Collected", "Remitted", "Status", "Charge (reported/final)",
                          "Return", "Actions"].map((h) =>
                           <TableCell key={h}>{h}</TableCell>)}
                     </TableRow></TableHead>
                     <TableBody>
                        {data.rows.map((r: any) => (
                           <TableRow key={r.shipmentId}>
                              <TableCell>{r.orderId || "—"}<br />
                                 <Typography variant="caption">{r.merchantRef}</Typography></TableCell>
                              <TableCell>{r.provider}</TableCell>
                              <TableCell>{r.shipmentState || r.bookingState}</TableCell>
                              <TableCell>{bdt(r.expectedCod)}</TableCell>
                              <TableCell>{bdt(r.collectedEntered)}</TableCell>
                              <TableCell>{bdt(r.remittedEntered)}</TableCell>
                              <TableCell><Chip size="small" label={r.settlementStatus} /></TableCell>
                              <TableCell>{bdt(r.reportedCharge)} / {bdt(r.finalChargeEntered)}</TableCell>
                              <TableCell>{r.returnClass}</TableCell>
                              <TableCell>
                                 <Stack direction="row" spacing={0.5}>
                                    <Button size="small" onClick={() => {
                                       setForm({}); setDialog({ kind: "settlement", row: r });
                                    }}>Settle</Button>
                                    <Button size="small" onClick={() => {
                                       setForm({}); setDialog({ kind: "correction", row: r });
                                    }}>Correct</Button>
                                 </Stack>
                              </TableCell>
                           </TableRow>))}
                     </TableBody>
                  </Table>
               </TableContainer>

               <Typography variant="h6" fontWeight={700}>
                  Reconciliation discrepancies ({data.openDiscrepancies} open)
               </Typography>
               {data.discrepancies.length === 0 ? (
                  <Typography color="text.secondary">No discrepancies in this view.</Typography>
               ) : (
                  <TableContainer component={Card} sx={{ overflowX: "auto" }}>
                     <Table size="small">
                        <TableHead><TableRow>
                           {["Ref", "Type", "Expected", "Actual", "Difference",
                             "Detail", "Status", ""].map((h, i) =>
                              <TableCell key={i}>{h}</TableCell>)}
                        </TableRow></TableHead>
                        <TableBody>
                           {data.discrepancies.map((d: any) => (
                              <TableRow key={d.key}>
                                 <TableCell>{d.merchantRef}</TableCell>
                                 <TableCell>{d.type}</TableCell>
                                 <TableCell>{bdt(d.expected)}</TableCell>
                                 <TableCell>{bdt(d.actual)}</TableCell>
                                 <TableCell>{bdt(d.difference)}</TableCell>
                                 <TableCell>{d.detail}</TableCell>
                                 <TableCell>{d.resolved
                                    ? `Resolved: ${d.resolution?.reason}` : "Open"}</TableCell>
                                 <TableCell>{!d.resolved && (
                                    <Button size="small" onClick={() => {
                                       setForm({});
                                       setDialog({ kind: "resolve", discrepancy: d });
                                    }}>Resolve</Button>)}</TableCell>
                              </TableRow>))}
                        </TableBody>
                     </Table>
                  </TableContainer>
               )}
               <Box>
                  <Typography variant="caption" color="text.secondary">
                     Quoted charges are not persisted, so quoted-vs-final variance
                     is unavailable. Charge variance uses provider-reported charge
                     at booking vs staff-entered final charge.
                     {data.scanTruncated
                        ? " Scan truncated at 5,000 shipments — narrow the date range."
                        : ""}
                  </Typography>
               </Box>
            </>
         )}

         <Dialog open={Boolean(dialog)} onClose={() => setDialog(null)}
            fullWidth maxWidth="sm">
            <DialogTitle>
               {dialog?.kind === "settlement" ? "Record settlement (unverified)"
                  : dialog?.kind === "correction" ? "Financial correction (admin, audited)"
                  : "Resolve discrepancy (amounts unchanged)"}
            </DialogTitle>
            <DialogContent>
               <Stack spacing={2} sx={{ mt: 1 }}>
                  {dialog?.kind !== "resolve" && (<>
                     <TextField label="Collected amount BDT (optional)" type="number"
                        value={form.collected || ""}
                        onChange={(e) => setForm({ ...form, collected: e.target.value })} />
                     <TextField label="Remitted amount BDT (optional)" type="number"
                        value={form.remitted || ""}
                        onChange={(e) => setForm({ ...form, remitted: e.target.value })} />
                     <TextField label="Final charge BDT (optional)" type="number"
                        value={form.finalCharge || ""}
                        onChange={(e) => setForm({ ...form, finalCharge: e.target.value })} />
                  </>)}
                  {dialog?.kind === "settlement" && (<>
                     <TextField label="Settlement reference (statement/bank ref)"
                        value={form.reference || ""}
                        onChange={(e) => setForm({ ...form, reference: e.target.value })} />
                     <TextField label="Settled date" type="date"
                        InputLabelProps={{ shrink: true }} value={form.settledAt || ""}
                        onChange={(e) => setForm({ ...form, settledAt: e.target.value })} />
                     <TextField label="Note" value={form.note || ""}
                        onChange={(e) => setForm({ ...form, note: e.target.value })} />
                  </>)}
                  {dialog?.kind !== "settlement" && (
                     <TextField label="Reason (required, audited)" multiline rows={3}
                        value={form.reason || ""}
                        onChange={(e) => setForm({ ...form, reason: e.target.value })} />
                  )}
                  {dialog?.kind === "correction" && (
                     <Typography variant="caption" color="text.secondary">
                        Enter signed deltas (e.g. -50). Originals are never
                        overwritten; this appends a compensating correction.
                     </Typography>)}
               </Stack>
            </DialogContent>
            <DialogActions>
               <Button onClick={() => setDialog(null)}>Cancel</Button>
               <Button variant="contained" disabled={saving} onClick={submit}>
                  {saving ? "Saving…" : "Save"}
               </Button>
            </DialogActions>
         </Dialog>
      </Stack>
   );
}
