"use client";

import React, { useEffect, useState } from "react";
import { Box, Button, Chip, Stack, Typography } from "@mui/material";
import { toast } from "sonner";

/**
 * Courier sync health (Phase 5 Batch C). Every number comes
 * from /api/courier/sync-health, derived from actual shipment,
 * event and webhook-audit records. Unsupported sync (Taratari
 * create-only, Pathao webhook) is labelled as such — never as
 * healthy. Recovery is refresh/reconciliation, never webhook
 * payload replay.
 */

interface ProviderHealth {
   provider: string;
   label: string;
   syncState: "configured" | "not_configured" | "unsupported";
   trackingSupported: boolean;
   webhookSupported: boolean;
   webhookConfigured: boolean | null;
   pollingSupported: boolean;
   lastSuccessfulSyncAt: string | null;
   lastFailedSyncAt: string | null;
   lastSyncFailure: string | null;
   activeShipments: number;
   pendingSync: number;
   staleShipments: number;
   neverSyncedShipments: number;
   ambiguousShipments: number;
   exceptionShipments: number;
   webhook: {
      received: number; duplicates: number; rejected: number;
      failed: number; lastReceivedAt: string | null;
   } | null;
}

interface DeadLetter {
   provider: string;
   outcome: string;
   consignmentId: string | null;
   createdAt: string;
}

function when(value: string | null): string {
   return value ? new Date(value).toLocaleString() : "—";
}

export default function CourierSyncHealth() {
   const [providers, setProviders] = useState<ProviderHealth[] | null>(null);
   const [deadLetters, setDeadLetters] = useState<DeadLetter[]>([]);
   const [cronSecret, setCronSecret] = useState(false);
   const [scanTruncated, setScanTruncated] = useState(false);
   const [failed, setFailed] = useState(false);
   const [running, setRunning] = useState(false);

   const load = async () => {
      try {
         const res = await fetch("/api/courier/sync-health");
         if (!res.ok) throw new Error("sync health failed");
         const data = await res.json();
         setProviders(Array.isArray(data?.providers) ? data.providers : []);
         setDeadLetters(Array.isArray(data?.deadLetters) ? data.deadLetters : []);
         setCronSecret(Boolean(data?.cronSecretConfigured));
         setScanTruncated(Boolean(data?.scanTruncated));
         setFailed(false);
      } catch {
         setFailed(true);
      }
   };

   useEffect(() => { void load(); }, []);

   const runReconcile = async () => {
      setRunning(true);
      try {
         const res = await fetch("/api/courier/reconcile", { method: "POST" });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Reconciliation failed.");
         toast.success(
            data?.skipped
               ? `Reconciliation skipped: ${data.skipped}.`
               : `Reconciliation checked ${data?.checked ?? 0}, updated ${data?.updated ?? 0}, failed ${data?.failed ?? 0}.`,
         );
         await load();
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Reconciliation failed.");
      } finally {
         setRunning(false);
      }
   };

   if (failed) {
      return (
         <Typography variant="caption" color="text.secondary">
            Sync health could not be loaded.
         </Typography>
      );
   }
   if (!providers) {
      return (
         <Typography variant="caption" color="text.secondary">
            Loading sync health…
         </Typography>
      );
   }

   return (
      <Stack spacing={1.5}>
         <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap>
            <Box>
               <Typography variant="subtitle1" fontWeight={700} lineHeight={1.3}>
                  Sync Health
               </Typography>
               <Typography variant="caption" color="text.secondary" component="p">
                  Derived from shipment, event and webhook records. Unsupported sync is labelled, never shown as healthy.
               </Typography>
               {scanTruncated && (
                  <Typography variant="caption" color="warning.main" component="p">
                     Scan truncated to the most recent records — counts may be incomplete.
                  </Typography>
               )}
            </Box>
            <Button size="small" variant="outlined" disabled={running}
               sx={{ height: 28, px: 1.25, fontSize: 12.5, textTransform: "none" }}
               onClick={() => void runReconcile()}>
               {running ? "Reconciling…" : "Run reconciliation now"}
            </Button>
         </Stack>

         <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
            {providers.map((p, index) => (
               <Box key={p.provider}
                  sx={{ px: 1.75, py: 1.25, ...(index > 0 && { borderTop: "1px solid", borderColor: "divider" }) }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                     <Typography variant="subtitle2" fontWeight={600}>{p.label}</Typography>
                     <Chip size="small" variant="outlined"
                        label={
                           p.syncState === "unsupported"
                              ? "Tracking sync unsupported (create-only)"
                              : p.syncState === "configured"
                                ? "Configured"
                                : "Not configured"
                        } />
                     {p.webhookSupported && (
                        <Chip size="small" variant="outlined"
                           label={p.webhookConfigured ? "Webhook configured" : "Webhook not configured"} />
                     )}
                     {!p.webhookSupported && p.trackingSupported && (
                        <Chip size="small" variant="outlined" label="Polling sync (no webhook)" />
                     )}
                  </Stack>
                  {p.trackingSupported ? (
                     <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                        Active {p.activeShipments} · Pending sync {p.pendingSync}
                        {" "}(stale {p.staleShipments}, never synced {p.neverSyncedShipments})
                        {" "}· Ambiguous {p.ambiguousShipments} · Exceptions {p.exceptionShipments}
                        <br />
                        Last successful sync: {when(p.lastSuccessfulSyncAt)}
                        {" "}· Last failed sync: {when(p.lastFailedSyncAt)}
                        {p.lastSyncFailure ? ` (${p.lastSyncFailure})` : ""}
                        {p.webhook && (
                           <>
                              <br />
                              Webhooks received {p.webhook.received} · duplicates {p.webhook.duplicates}
                              {" "}· rejected {p.webhook.rejected} · failed {p.webhook.failed}
                              {" "}· last received {when(p.webhook.lastReceivedAt)}
                           </>
                        )}
                     </Typography>
                  ) : (
                     <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                        No documented tracking/status API — booked shipments stay active until resolved manually.
                        {" "}Active {p.activeShipments} · Ambiguous {p.ambiguousShipments} · Exceptions {p.exceptionShipments}
                     </Typography>
                  )}
               </Box>
            ))}
         </Box>

         <Box>
            <Typography variant="subtitle2" fontWeight={600}>
               Failed / rejected webhook deliveries
            </Typography>
            {deadLetters.length === 0 ? (
               <Typography variant="caption" color="text.secondary" component="p">
                  None recorded.
               </Typography>
            ) : (
               deadLetters.slice(0, 10).map((d, i) => (
                  <Typography key={`${d.createdAt}-${i}`} variant="caption" color="text.secondary" component="p">
                     {when(d.createdAt)} · {d.provider} · {d.outcome.replace(/_/g, " ")}
                     {d.consignmentId ? ` · consignment ${d.consignmentId}` : ""}
                  </Typography>
               ))
            )}
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
               Recovery: refresh the shipment or run reconciliation — webhook payloads are not stored and are never replayed.
            </Typography>
            <Typography variant="caption" color="text.secondary" component="p">
               Scheduled reconciliation: {cronSecret
                  ? "CRON_SECRET is set on the server. The external scheduler itself (POST /api/courier/reconcile every 15–30 min with the Bearer secret) is owner-operated and cannot be verified from here."
                  : "CRON_SECRET is not set. To schedule reconciliation, set CRON_SECRET on the server and call POST /api/courier/reconcile every 15–30 minutes with Authorization: Bearer <CRON_SECRET> from your scheduler."}
            </Typography>
         </Box>
      </Stack>
   );
}
