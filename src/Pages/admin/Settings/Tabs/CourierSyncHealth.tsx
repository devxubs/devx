"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
   Box, Button, Chip, Divider, Skeleton, Stack, Typography,
} from "@mui/material";
import { toast } from "sonner";
import Icon from "@src/components/Icon";

/**
 * Courier sync health (Phase 5 Batch C, UI redesigned).
 * Every number comes from /api/courier/sync-health, derived
 * from actual shipment, event and webhook-audit records.
 * Unsupported sync (Taratari create-only, Pathao/eCourier
 * webhook) is labelled as such — never as healthy. Summary
 * totals are sums of the per-provider API values; missing
 * data renders "—", never a fabricated zero. Recovery is
 * refresh/reconciliation, never webhook payload replay.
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
   if (!value) return "—";
   const d = new Date(value);
   return Number.isFinite(d.getTime()) ? d.toLocaleString() : "—";
}

const cardSx = {
   border: "1px solid",
   borderColor: "divider",
   borderRadius: 1,
   bgcolor: "background.paper",
} as const;

function StatusDot({ color }: { color: string }) {
   return (
      <Box sx={{
         width: 8, height: 8, borderRadius: "50%", flexShrink: 0,
         bgcolor: color,
      }} />
   );
}

function Metric({ label, value, tone }: {
   label: string; value: React.ReactNode; tone?: string;
}) {
   return (
      <Box sx={{ minWidth: 0 }}>
         <Typography variant="caption" color="text.secondary" component="p"
            sx={{ lineHeight: 1.35, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {label}
         </Typography>
         <Typography variant="subtitle2" fontWeight={700} component="p"
            sx={{ lineHeight: 1.35, color: tone || "text.primary" }}>
            {value}
         </Typography>
      </Box>
   );
}

function SummaryCard({ icon, label, value, caption, tone }: {
   icon: string; label: string; value: number; caption: string; tone?: string;
}) {
   return (
      <Box sx={{ ...cardSx, p: 1.75, flex: "1 1 150px", minWidth: 140 }}>
         <Stack direction="row" spacing={0.75} alignItems="center">
            <Icon icon={icon} size="16px" />
            <Typography variant="caption" color="text.secondary" fontWeight={600}
               sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
               {label}
            </Typography>
         </Stack>
         <Typography variant="h5" fontWeight={800} sx={{ mt: 0.5, lineHeight: 1.2, color: tone || "text.primary" }}>
            {value.toLocaleString()}
         </Typography>
         <Typography variant="caption" color="text.secondary" component="p">
            {caption}
         </Typography>
      </Box>
   );
}

function providerStatus(p: ProviderHealth): { label: string; color: string; chipColor: "success" | "warning" | "default" } {
   if (p.syncState === "unsupported") {
      return { label: "Create-only · tracking unsupported", color: "text.disabled", chipColor: "default" };
   }
   if (p.syncState === "not_configured") {
      return { label: "Not configured", color: "warning.main", chipColor: "warning" };
   }
   if (p.ambiguousShipments > 0 || p.exceptionShipments > 0) {
      return { label: "Configured · attention needed", color: "error.main", chipColor: "warning" };
   }
   if (p.staleShipments > 0) {
      return { label: "Configured · stale shipments", color: "warning.main", chipColor: "warning" };
   }
   return { label: "Configured", color: "success.main", chipColor: "success" };
}

export default function CourierSyncHealth() {
   const [providers, setProviders] = useState<ProviderHealth[] | null>(null);
   const [deadLetters, setDeadLetters] = useState<DeadLetter[]>([]);
   const [cronSecret, setCronSecret] = useState(false);
   const [scanTruncated, setScanTruncated] = useState(false);
   const [failed, setFailed] = useState(false);
   const [running, setRunning] = useState(false);
   const [loadedAt, setLoadedAt] = useState<Date | null>(null);

   const load = async () => {
      try {
         const res = await fetch("/api/courier/sync-health");
         if (!res.ok) throw new Error("sync health failed");
         const data = await res.json();
         setProviders(Array.isArray(data?.providers) ? data.providers : []);
         setDeadLetters(Array.isArray(data?.deadLetters) ? data.deadLetters : []);
         setCronSecret(Boolean(data?.cronSecretConfigured));
         setScanTruncated(Boolean(data?.scanTruncated));
         setLoadedAt(new Date());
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

   const totals = useMemo(() => {
      const list = providers || [];
      const sum = (pick: (p: ProviderHealth) => number) =>
         list.reduce((acc, p) => acc + (pick(p) || 0), 0);
      return {
         active: sum((p) => p.activeShipments),
         pending: sum((p) => p.pendingSync),
         stale: sum((p) => p.staleShipments),
         ambiguous: sum((p) => p.ambiguousShipments),
         exceptions: sum((p) => p.exceptionShipments),
         webhookFailed: sum((p) => (p.webhook?.failed || 0) + (p.webhook?.rejected || 0)),
         configured: list.filter((p) => p.syncState === "configured").length,
      };
   }, [providers]);

   // Latest actual recorded activity per provider/channel,
   // from API timestamps only — not a fabricated event stream.
   const activity = useMemo(() => {
      const rows: Array<{ at: string; label: string; tone: string }> = [];
      for (const p of providers || []) {
         if (p.lastSuccessfulSyncAt) {
            rows.push({ at: p.lastSuccessfulSyncAt, label: `${p.label} — last successful sync`, tone: "success.main" });
         }
         if (p.lastFailedSyncAt) {
            rows.push({ at: p.lastFailedSyncAt, label: `${p.label} — last failed sync`, tone: "error.main" });
         }
         if (p.webhook?.lastReceivedAt) {
            rows.push({ at: p.webhook.lastReceivedAt, label: `${p.label} — last webhook received`, tone: "info.main" });
         }
      }
      for (const d of deadLetters.slice(0, 5)) {
         rows.push({
            at: d.createdAt, tone: "error.main",
            label: `${d.provider} — webhook ${d.outcome.replace(/_/g, " ")}${d.consignmentId ? ` · ${d.consignmentId}` : ""}`,
         });
      }
      return rows
         .filter((r) => Number.isFinite(new Date(r.at).getTime()))
         .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
         .slice(0, 8);
   }, [providers, deadLetters]);

   const issueProviders = (providers || []).filter(
      (p) => p.staleShipments > 0 || p.ambiguousShipments > 0
         || p.exceptionShipments > 0 || p.lastSyncFailure,
   );

   const header = (
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start"
         flexWrap="wrap" useFlexGap spacing={1.5}>
         <Box>
            <Typography variant="h6" fontWeight={800} lineHeight={1.3}>
               Sync Health
            </Typography>
            <Typography variant="body2" color="text.secondary" component="p">
               Shipment synchronization monitoring across courier providers.
            </Typography>
            {loadedAt && (
               <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>
                  Updated {loadedAt.toLocaleString()}
                  {scanTruncated ? " · scan truncated to most recent records — counts may be incomplete" : ""}
               </Typography>
            )}
         </Box>
         <Button size="small" variant="contained" disabled={running || !providers}
            startIcon={<Icon icon="solar:refresh-bold" size="small" />}
            sx={{ height: 34, px: 1.75, textTransform: "none", fontWeight: 600 }}
            onClick={() => void runReconcile()}>
            {running ? "Reconciling…" : "Run Reconciliation Now"}
         </Button>
      </Stack>
   );

   if (failed) {
      return (
         <Stack spacing={2}>
            {header}
            <Box sx={{ ...cardSx, p: 3, textAlign: "center" }}>
               <Icon icon="solar:danger-triangle-bold-duotone" size="28px" />
               <Typography variant="subtitle2" fontWeight={700} sx={{ mt: 1 }}>
                  Sync health could not be loaded
               </Typography>
               <Typography variant="body2" color="text.secondary" component="p">
                  Check your connection and try again.
               </Typography>
               <Button size="small" variant="outlined" sx={{ mt: 1.5, textTransform: "none" }}
                  onClick={() => { setFailed(false); void load(); }}>
                  Retry
               </Button>
            </Box>
         </Stack>
      );
   }

   if (!providers) {
      return (
         <Stack spacing={2}>
            {header}
            <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
               {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} variant="rounded" height={96}
                     sx={{ flex: "1 1 150px", minWidth: 140, borderRadius: 1 }} />
               ))}
            </Stack>
            {[0, 1, 2].map((i) => (
               <Skeleton key={i} variant="rounded" height={150} sx={{ borderRadius: 1 }} />
            ))}
         </Stack>
      );
   }

   return (
      <Stack spacing={2.5}>
         {header}

         {/* Overview summary — sums of per-provider API values */}
         <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
            <SummaryCard icon="solar:delivery-bold-duotone" label="Active Shipments"
               value={totals.active} caption="Booked, not yet terminal" />
            <SummaryCard icon="solar:clock-circle-bold-duotone" label="Pending Sync"
               value={totals.pending} caption="Stale + never synced"
               tone={totals.pending > 0 ? "warning.main" : undefined} />
            <SummaryCard icon="solar:close-circle-bold-duotone" label="Failed Sync"
               value={totals.webhookFailed}
               caption="Rejected + failed webhook deliveries"
               tone={totals.webhookFailed > 0 ? "error.main" : undefined} />
            <SummaryCard icon="solar:hourglass-bold-duotone" label="Stale Shipments"
               value={totals.stale} caption="Past provider sync threshold"
               tone={totals.stale > 0 ? "warning.main" : undefined} />
            <SummaryCard icon="solar:question-circle-bold-duotone" label="Ambiguous"
               value={totals.ambiguous} caption="Locked until reconciled"
               tone={totals.ambiguous > 0 ? "error.main" : undefined} />
            <SummaryCard icon="solar:danger-triangle-bold-duotone" label="Exceptions"
               value={totals.exceptions} caption="Shipments needing attention"
               tone={totals.exceptions > 0 ? "error.main" : undefined} />
         </Stack>

         {/* Provider monitoring */}
         <Box>
            <Typography variant="subtitle1" fontWeight={800}>
               Providers
            </Typography>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1.25 }}>
               {totals.configured} of {providers.length} configured for tracking sync.
               Unsupported synchronization is labelled, never shown as healthy.
            </Typography>
            {providers.length === 0 ? (
               <Box sx={{ ...cardSx, p: 3, textAlign: "center" }}>
                  <Typography variant="body2" color="text.secondary">
                     No courier providers available.
                  </Typography>
               </Box>
            ) : (
               <Box sx={{
                  display: "grid", gap: 1.5,
                  gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
               }}>
                  {providers.map((p) => {
                     const status = providerStatus(p);
                     return (
                        <Box key={p.provider} sx={{ ...cardSx, p: 2 }}>
                           <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                              <StatusDot color={status.color} />
                              <Typography variant="subtitle1" fontWeight={800} sx={{ mr: "auto" }}>
                                 {p.label}
                              </Typography>
                              <Chip size="small" color={status.chipColor} variant="outlined" label={status.label} />
                           </Stack>
                           <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                              {p.trackingSupported && (
                                 <Chip size="small" variant="outlined" label="Tracking sync" />
                              )}
                              {p.pollingSupported && (
                                 <Chip size="small" variant="outlined" label="Polling" />
                              )}
                              {p.webhookSupported ? (
                                 <Chip size="small" variant="outlined"
                                    color={p.webhookConfigured ? "success" : "warning"}
                                    label={p.webhookConfigured ? "Webhook configured" : "Webhook not configured"} />
                              ) : p.trackingSupported ? (
                                 <Chip size="small" variant="outlined" label="No webhook support" />
                              ) : null}
                           </Stack>

                           {p.trackingSupported ? (
                              <>
                                 <Box sx={{
                                    display: "grid", gap: 1.25, mt: 1.75,
                                    gridTemplateColumns: "repeat(3, 1fr)",
                                 }}>
                                    <Metric label="Active" value={p.activeShipments} />
                                    <Metric label="Pending sync" value={p.pendingSync}
                                       tone={p.pendingSync > 0 ? "warning.main" : undefined} />
                                    <Metric label="Stale" value={p.staleShipments}
                                       tone={p.staleShipments > 0 ? "warning.main" : undefined} />
                                    <Metric label="Never synced" value={p.neverSyncedShipments}
                                       tone={p.neverSyncedShipments > 0 ? "warning.main" : undefined} />
                                    <Metric label="Ambiguous" value={p.ambiguousShipments}
                                       tone={p.ambiguousShipments > 0 ? "error.main" : undefined} />
                                    <Metric label="Exceptions" value={p.exceptionShipments}
                                       tone={p.exceptionShipments > 0 ? "error.main" : undefined} />
                                 </Box>
                                 <Divider sx={{ my: 1.5 }} />
                                 <Stack spacing={0.5}>
                                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                                       <Typography variant="caption" color="text.secondary">Last successful sync</Typography>
                                       <Typography variant="caption" fontWeight={600}>{when(p.lastSuccessfulSyncAt)}</Typography>
                                    </Stack>
                                    <Stack direction="row" justifyContent="space-between" spacing={1}>
                                       <Typography variant="caption" color="text.secondary">Last failed sync</Typography>
                                       <Typography variant="caption" fontWeight={600}
                                          color={p.lastFailedSyncAt ? "error.main" : "text.primary"}>
                                          {when(p.lastFailedSyncAt)}
                                       </Typography>
                                    </Stack>
                                    {p.lastSyncFailure && (
                                       <Typography variant="caption" color="error.main" component="p">
                                          {p.lastSyncFailure}
                                       </Typography>
                                    )}
                                 </Stack>
                                 {p.webhook && (
                                    <>
                                       <Divider sx={{ my: 1.5 }} />
                                       <Typography variant="caption" fontWeight={700}
                                          sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
                                          Webhooks
                                       </Typography>
                                       <Box sx={{
                                          display: "grid", gap: 1.25, mt: 0.75,
                                          gridTemplateColumns: "repeat(4, 1fr)",
                                       }}>
                                          <Metric label="Received" value={p.webhook.received} />
                                          <Metric label="Duplicates" value={p.webhook.duplicates} />
                                          <Metric label="Rejected" value={p.webhook.rejected}
                                             tone={p.webhook.rejected > 0 ? "warning.main" : undefined} />
                                          <Metric label="Failed" value={p.webhook.failed}
                                             tone={p.webhook.failed > 0 ? "error.main" : undefined} />
                                       </Box>
                                       <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
                                          Last received: {when(p.webhook.lastReceivedAt)}
                                       </Typography>
                                    </>
                                 )}
                              </>
                           ) : (
                              <Box sx={{ mt: 1.5 }}>
                                 <Typography variant="body2" color="text.secondary" component="p">
                                    Create-only provider — no documented tracking/status API.
                                    Booked shipments stay active until resolved manually;
                                    synchronization health cannot be verified.
                                 </Typography>
                                 <Box sx={{
                                    display: "grid", gap: 1.25, mt: 1.5,
                                    gridTemplateColumns: "repeat(3, 1fr)",
                                 }}>
                                    <Metric label="Active" value={p.activeShipments} />
                                    <Metric label="Ambiguous" value={p.ambiguousShipments}
                                       tone={p.ambiguousShipments > 0 ? "error.main" : undefined} />
                                    <Metric label="Exceptions" value={p.exceptionShipments}
                                       tone={p.exceptionShipments > 0 ? "error.main" : undefined} />
                                 </Box>
                              </Box>
                           )}
                        </Box>
                     );
                  })}
               </Box>
            )}
         </Box>

         {/* Failed & exception monitoring — actual records only */}
         <Box sx={{ ...cardSx, p: 2 }}>
            <Typography variant="subtitle1" fontWeight={800}>
               Failed &amp; Exception Monitoring
            </Typography>
            {issueProviders.length === 0 && deadLetters.length === 0 ? (
               <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                  <StatusDot color="success.main" />
                  <Typography variant="body2" color="text.secondary">
                     No failed syncs, stale shipments, ambiguous bookings or webhook failures recorded.
                  </Typography>
               </Stack>
            ) : (
               <Stack divider={<Divider />} sx={{ mt: 0.5 }}>
                  {issueProviders.map((p) => (
                     <Stack key={p.provider} direction="row" spacing={1.5} alignItems="flex-start"
                        flexWrap="wrap" useFlexGap sx={{ py: 1.25 }}>
                        <StatusDot color={p.ambiguousShipments > 0 || p.exceptionShipments > 0 ? "error.main" : "warning.main"} />
                        <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
                           <Typography variant="body2" fontWeight={700}>{p.label}</Typography>
                           <Typography variant="caption" color="text.secondary" component="p">
                              {[
                                 p.staleShipments > 0 ? `${p.staleShipments} stale` : null,
                                 p.ambiguousShipments > 0 ? `${p.ambiguousShipments} ambiguous (locked)` : null,
                                 p.exceptionShipments > 0 ? `${p.exceptionShipments} exceptions` : null,
                              ].filter(Boolean).join(" · ")}
                              {p.lastSyncFailure ? ` — ${p.lastSyncFailure}` : ""}
                           </Typography>
                        </Box>
                        <Typography variant="caption" color="text.secondary">
                           {p.lastFailedSyncAt ? `Last failure ${when(p.lastFailedSyncAt)}` : ""}
                        </Typography>
                     </Stack>
                  ))}
                  {deadLetters.slice(0, 10).map((d, i) => (
                     <Stack key={`${d.createdAt}-${i}`} direction="row" spacing={1.5} alignItems="flex-start"
                        flexWrap="wrap" useFlexGap sx={{ py: 1.25 }}>
                        <StatusDot color="error.main" />
                        <Box sx={{ flex: "1 1 220px", minWidth: 0 }}>
                           <Typography variant="body2" fontWeight={700} sx={{ textTransform: "capitalize" }}>
                              {d.provider} webhook {d.outcome.replace(/_/g, " ")}
                           </Typography>
                           <Typography variant="caption" color="text.secondary" component="p">
                              {d.consignmentId ? `Consignment ${d.consignmentId}` : "No consignment reference recorded"}
                           </Typography>
                        </Box>
                        <Typography variant="caption" color="text.secondary">{when(d.createdAt)}</Typography>
                     </Stack>
                  ))}
               </Stack>
            )}
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
               Recovery: refresh the shipment or run reconciliation — webhook payloads are not stored and are never replayed.
            </Typography>
         </Box>

         {/* Recent activity + scheduled reconciliation */}
         <Box sx={{
            display: "grid", gap: 1.5,
            gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
         }}>
            <Box sx={{ ...cardSx, p: 2 }}>
               <Typography variant="subtitle1" fontWeight={800}>
                  Recent Activity
               </Typography>
               <Typography variant="caption" color="text.secondary" component="p">
                  Latest recorded sync and webhook activity per provider.
               </Typography>
               {activity.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 1.25 }}>
                     No sync or webhook activity recorded yet.
                  </Typography>
               ) : (
                  <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                     {activity.map((row, i) => (
                        <Stack key={`${row.at}-${i}`} direction="row" spacing={1.25} alignItems="flex-start">
                           <Box sx={{ pt: 0.6 }}><StatusDot color={row.tone} /></Box>
                           <Box sx={{ minWidth: 0 }}>
                              <Typography variant="body2" fontWeight={600} sx={{ lineHeight: 1.35 }}>
                                 {row.label}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                 {when(row.at)}
                              </Typography>
                           </Box>
                        </Stack>
                     ))}
                  </Stack>
               )}
            </Box>
            <Box sx={{ ...cardSx, p: 2 }}>
               <Typography variant="subtitle1" fontWeight={800}>
                  Scheduled Reconciliation
               </Typography>
               <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1 }}>
                  <StatusDot color={cronSecret ? "success.main" : "warning.main"} />
                  <Typography variant="body2" fontWeight={700}>
                     {cronSecret ? "CRON_SECRET configured" : "CRON_SECRET not set"}
                  </Typography>
               </Stack>
               <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
                  {cronSecret
                     ? "The external scheduler (POST /api/courier/reconcile every 15–30 min with the Bearer secret) is owner-operated and cannot be verified from here."
                     : "Set CRON_SECRET on the server and call POST /api/courier/reconcile every 15–30 minutes with Authorization: Bearer <CRON_SECRET> from your scheduler."}
               </Typography>
               {scanTruncated && (
                  <Typography variant="body2" color="warning.main" component="p" sx={{ mt: 1 }}>
                     Scan truncated to the most recent records — counts on this page may be incomplete.
                  </Typography>
               )}
            </Box>
         </Box>
      </Stack>
   );
}
