"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
   Box, Button, Chip, Divider, InputAdornment, MenuItem, Skeleton,
   Stack, Table, TableBody, TableCell, TableContainer, TableHead,
   TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import { toast } from "sonner";
import CustomSwitch from "@src/components/CustomSwitch";
import Icon from "@src/components/Icon";
import { SYNC_CHANNELS } from "@src/lib/courier/syncHealth";

/**
 * Automation Control Center (Phase 6, UI redesigned).
 * Admin-only API; every switch defaults OFF. Recommendation/
 * assignment never book. Cron is owner-operated — shown
 * honestly, never claimed. Capability truth comes from the
 * API capability declarations + SYNC_CHANNELS metadata;
 * configured ≠ active ≠ production-ready, and unsupported
 * capabilities are never shown as healthy.
 */

interface Capabilities {
   createBooking: boolean;
   tracking: boolean;
   cancelShipment: boolean;
   returnRequest: boolean;
   areaLookup: boolean;
   deliveryCharge: boolean;
   connectionTest: boolean;
}

interface ProviderRow {
   provider: string;
   label: string;
   configured: boolean;
   active: boolean;
   bookingEnabled: boolean;
   capabilities: Capabilities;
}

interface HistoryAudit {
   id: string;
   at: string;
   actor: string | null;
   summary: string;
   operation: string | null;
}

interface HistoryEvent {
   id: string;
   at: string;
   type: string;
   shipmentId: string;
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

/** Capability display state — distinct, never conflated. */
type CapState = "supported" | "unsupported" | "restricted" | "config_required";

function capState(
   supported: boolean, configured: boolean, restricted = false,
): CapState {
   if (!supported) return "unsupported";
   if (!configured) return "config_required";
   return restricted ? "restricted" : "supported";
}

const CAP_META: Record<CapState, { label: string; icon: string; color: string }> = {
   supported: {
      label: "Supported",
      icon: "solar:check-circle-bold-duotone",
      color: "success.main",
   },
   restricted: {
      label: "Restricted",
      icon: "solar:danger-triangle-bold-duotone",
      color: "warning.main",
   },
   config_required: {
      label: "Config required",
      icon: "solar:question-circle-bold-duotone",
      color: "warning.main",
   },
   unsupported: {
      label: "Unsupported",
      icon: "solar:close-circle-bold-duotone",
      color: "text.disabled",
   },
};

function CapRow({ label, state, note }: {
   label: string; state: CapState; note?: string;
}) {
   const meta = CAP_META[state];
   const row = (
      <Stack direction="row" spacing={1} alignItems="center"
         justifyContent="space-between" sx={{ py: 0.35 }}>
         <Typography variant="body2" color="text.secondary">{label}</Typography>
         <Stack direction="row" spacing={0.5} alignItems="center">
            <Box sx={{ color: meta.color, display: "flex" }}>
               <Icon icon={meta.icon} size="small" />
            </Box>
            <Typography variant="caption" fontWeight={600}
               sx={{ color: state === "unsupported" ? "text.disabled" : "text.primary" }}>
               {meta.label}
            </Typography>
         </Stack>
      </Stack>
   );
   return note ? <Tooltip title={note} arrow>{row}</Tooltip> : row;
}

function SummaryCard({ icon, label, value, caption }: {
   icon: string; label: string; value: React.ReactNode; caption?: string;
}) {
   return (
      <Box sx={{ ...cardSx, p: 2, flex: "1 1 150px", minWidth: 140 }}>
         <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.75 }}>
            <Box sx={{ color: "primary.main", display: "flex" }}>
               <Icon icon={icon} size="small" />
            </Box>
            <Typography variant="caption" color="text.secondary" fontWeight={600}
               sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
               {label}
            </Typography>
         </Stack>
         <Typography variant="h6" fontWeight={700} sx={{ lineHeight: 1.2 }}>
            {value}
         </Typography>
         {caption && (
            <Typography variant="caption" color="text.secondary">{caption}</Typography>
         )}
      </Box>
   );
}

function relativeTime(iso: string): string {
   const t = new Date(iso).getTime();
   if (!Number.isFinite(t)) return "";
   const diff = Date.now() - t;
   if (diff < 60_000) return "just now";
   if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
   if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
   if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d ago`;
   return "";
}

type HistoryCategory =
   | "configuration" | "assignment" | "retry" | "sync" | "other";

const CATEGORY_META: Record<HistoryCategory, { label: string; icon: string }> = {
   configuration: { label: "Configuration", icon: "solar:settings-bold-duotone" },
   assignment: { label: "Assignment", icon: "solar:delivery-bold-duotone" },
   retry: { label: "Retry", icon: "solar:refresh-bold" },
   sync: { label: "Synchronization", icon: "solar:clock-circle-bold-duotone" },
   other: { label: "Activity", icon: "solar:question-circle-bold-duotone" },
};

function categorize(summary: string, operation: string | null, type?: string): HistoryCategory {
   const text = `${summary} ${operation ?? ""} ${type ?? ""}`.toLowerCase();
   if (/retry/.test(text)) return "retry";
   if (/sync|webhook|reconcil/.test(text)) return "sync";
   if (/assign|courier set|override|recommendation/.test(text)) return "assignment";
   if (/settings|configuration|automation_settings|updated/.test(text)) return "configuration";
   return "other";
}

interface TimelineItem {
   id: string;
   at: string;
   title: string;
   description: string;
   category: HistoryCategory;
}

export default function CourierAutomation() {
   const [data, setData] = useState<any>(null);
   const [loadError, setLoadError] = useState(false);
   const [saving, setSaving] = useState(false);
   const [running, setRunning] = useState<string | null>(null);
   const [providerSearch, setProviderSearch] = useState("");
   const [historySearch, setHistorySearch] = useState("");
   const [historyCategory, setHistoryCategory] = useState<"all" | HistoryCategory>("all");
   const [historyLimit, setHistoryLimit] = useState(15);

   const load = async () => {
      try {
         const res = await fetch("/api/courier/automation");
         if (!res.ok) throw new Error("automation load failed");
         setData(await res.json());
         setLoadError(false);
      } catch {
         setLoadError(true);
      }
   };
   useEffect(() => { void load(); }, []);

   const providers: ProviderRow[] = useMemo(
      () => (Array.isArray(data?.providers) ? data.providers : []),
      [data],
   );

   const timeline: TimelineItem[] = useMemo(() => {
      const audits: HistoryAudit[] = data?.history?.audits ?? [];
      const events: HistoryEvent[] = data?.history?.events ?? [];
      const items: TimelineItem[] = [
         ...audits.map((a) => ({
            id: `audit-${a.id}`,
            at: a.at,
            title: a.summary,
            description: a.actor ? `By ${a.actor}` : "Recorded automation activity",
            category: categorize(a.summary, a.operation),
         })),
         ...events.map((e) => ({
            id: `event-${e.id}`,
            at: e.at,
            title: e.type.replaceAll("_", " ").toLowerCase()
               .replace(/^\w/, (c) => c.toUpperCase()),
            description: `Shipment ${e.shipmentId}`,
            category: categorize("", null, e.type),
         })),
      ];
      return items.sort(
         (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
      );
   }, [data]);

   if (!data && !loadError) {
      return (
         <Stack spacing={2}>
            <Skeleton variant="rounded" height={64} sx={{ borderRadius: 1 }} />
            <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
               {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} variant="rounded" height={96}
                     sx={{ flex: "1 1 150px", borderRadius: 1 }} />
               ))}
            </Stack>
            <Skeleton variant="rounded" height={220} sx={{ borderRadius: 1 }} />
         </Stack>
      );
   }

   if (!data) {
      return (
         <Box sx={{ ...cardSx, p: 3, textAlign: "center" }}>
            <Box sx={{ color: "error.main", display: "flex", justifyContent: "center", mb: 1 }}>
               <Icon icon="solar:danger-triangle-bold-duotone" size="28px" />
            </Box>
            <Typography variant="subtitle2" fontWeight={700}>
               Courier automation could not be loaded
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
               The automation API did not respond. No settings were changed.
            </Typography>
            <Button size="small" variant="outlined" onClick={() => void load()}
               startIcon={<Icon icon="solar:refresh-bold" size="small" />}>
               Retry
            </Button>
         </Box>
      );
   }

   const config = data.config;
   const switchesOn = [
      config.recommendationEnabled, config.assignmentEnabled,
      config.autoRetryEnabled, config.trackingSyncEnabled,
   ].filter((v) => v === true).length;

   const save = async (patch: Record<string, unknown>) => {
      setSaving(true);
      try {
         const res = await fetch("/api/courier/automation", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ config: { ...config, ...patch } }),
         });
         if (!res.ok) throw new Error("save failed");
         const json = await res.json();
         setData({ ...data, config: json.config });
         toast.success("Courier automation settings saved.");
      } catch {
         toast.error("Could not save courier automation settings.");
      } finally { setSaving(false); }
   };

   const run = async (action: string) => {
      setRunning(action);
      try {
         const res = await fetch("/api/courier/automation", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
         });
         const json = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(json.error || "Automation run failed.");
         toast.success(`Automation run complete: ${JSON.stringify(json)}`);
         void load();
      } catch (e: any) {
         toast.error(e?.message || "Automation run failed.");
      } finally { setRunning(null); }
   };

   const toggle = (label: string, key: string, helper: string) => (
      <Stack direction="row" spacing={1.5} alignItems="center"
         justifyContent="space-between"
         sx={{ py: 1.25, borderBottom: "1px solid", borderColor: "divider",
            "&:last-of-type": { borderBottom: "none" } }}>
         <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center">
               <Typography variant="body2" fontWeight={600}>{label}</Typography>
               <Chip size="small" variant="outlined"
                  color={config[key] === true ? "success" : "default"}
                  label={config[key] === true ? "On" : "Off"} />
            </Stack>
            <Typography variant="caption" color="text.secondary">{helper}</Typography>
         </Box>
         <CustomSwitch
            checked={config[key] === true}
            disabled={saving}
            onChange={(e: any) => void save({ [key]: e.target.checked })}
         />
      </Stack>
   );

   const visibleProviders = providers.filter((p) =>
      p.label.toLowerCase().includes(providerSearch.trim().toLowerCase()));

   const filteredHistory = timeline.filter((item) => {
      if (historyCategory !== "all" && item.category !== historyCategory) return false;
      const q = historySearch.trim().toLowerCase();
      return !q || `${item.title} ${item.description}`.toLowerCase().includes(q);
   });

   const categoryCounts = timeline.reduce<Record<string, number>>((acc, item) => {
      acc[item.category] = (acc[item.category] ?? 0) + 1;
      return acc;
   }, {});

   const capCells = (p: ProviderRow) => {
      const c = p.capabilities;
      const webhook = SYNC_CHANNELS[p.provider as keyof typeof SYNC_CHANNELS]?.webhook === true;
      return [
         { key: "create", label: "Create", state: capState(c.createBooking, p.configured) },
         { key: "tracking", label: "Tracking", state: capState(c.tracking, p.configured) },
         {
            key: "cancel", label: "Cancel",
            state: capState(c.cancelShipment, p.configured, p.provider === "ecourier"),
            note: p.provider === "ecourier"
               ? "Cancellation — Initiated shipments only (official v5.5)."
               : p.provider === "redx"
                 ? "Cancellation via documented parcel status update."
                 : undefined,
         },
         { key: "return", label: "Return", state: capState(c.returnRequest, p.configured) },
         { key: "charge", label: "Charge", state: capState(c.deliveryCharge, p.configured) },
         { key: "area", label: "Area", state: capState(c.areaLookup, p.configured) },
         // No provider has verified ETA support (Phase 6 audit).
         { key: "eta", label: "ETA", state: "unsupported" as CapState,
           note: "No verified provider ETA support." },
         {
            key: "webhook", label: "Webhook",
            state: capState(webhook, p.configured),
            note: webhook
               ? "Webhook implemented; configuration status is shown in Sync Health."
               : "No documented webhook support.",
         },
      ];
   };

   return (
      <Stack spacing={2.5}>
         {/* Header */}
         <Stack direction="row" spacing={2} alignItems="flex-start"
            justifyContent="space-between" flexWrap="wrap" useFlexGap>
            <Box>
               <Typography variant="subtitle1" fontWeight={700}>
                  Courier Automation
               </Typography>
               <Typography variant="caption" color="text.secondary">
                  Manage courier assignment, synchronization and automation.
                  All automation defaults OFF; recommendation and assignment
                  never book a parcel.
               </Typography>
            </Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
               <Chip size="small" variant="outlined"
                  color={switchesOn > 0 ? "success" : "default"}
                  label={`${switchesOn} of 4 automations on`} />
               <Chip size="small" variant="outlined"
                  color={data.cronConfigured ? "success" : "warning"}
                  label={data.cronConfigured
                     ? "Cron secret configured"
                     : "Cron not configured (owner-operated)"} />
               <Button size="small" variant="outlined" onClick={() => void load()}
                  startIcon={<Icon icon="solar:refresh-bold" size="small" />}>
                  Refresh
               </Button>
            </Stack>
         </Stack>

         {/* Overview */}
         <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            <SummaryCard icon="solar:delivery-bold-duotone" label="Active Providers"
               value={providers.filter((p) => p.active).length}
               caption={`of ${providers.length} integrated`} />
            <SummaryCard icon="solar:settings-bold-duotone" label="Configured"
               value={providers.filter((p) => p.configured).length}
               caption="credentials present" />
            <SummaryCard icon="solar:clock-circle-bold-duotone" label="Tracking"
               value={providers.filter((p) => p.capabilities.tracking).length}
               caption="providers support tracking" />
            <SummaryCard icon="solar:card-bold-duotone" label="Charge Quote"
               value={providers.filter((p) => p.capabilities.deliveryCharge).length}
               caption="providers support quotes" />
            <SummaryCard icon="solar:hourglass-bold-duotone" label="ETA"
               value="Unavailable"
               caption="no verified provider ETA" />
            <SummaryCard icon="solar:bolt-bold-duotone" label="Automation"
               value={switchesOn === 0 ? "All off" : `${switchesOn} on`}
               caption="switches default OFF" />
         </Stack>

         {/* Automation controls */}
         <Box sx={{ ...cardSx, p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700}>Automation Controls</Typography>
            <Typography variant="caption" color="text.secondary">
               Scheduled runs need the owner-operated cron; it is{" "}
               {data.cronConfigured ? "configured with a secret" : "not configured"}.
            </Typography>
            <Box sx={{ mt: 1 }}>
               {toggle("Smart Recommendation", "recommendationEnabled",
                  "Capability-aware provider advice with reasons.")}
               {toggle("Automatic Assignment", "assignmentEnabled",
                  "Rule-based courier assignment, separate from booking.")}
               {toggle("Failed Booking Auto-Retry", "autoRetryEnabled",
                  "Retryable FAILED bookings only; ambiguous outcomes stay locked.")}
               {toggle("Tracking Synchronization", "trackingSyncEnabled",
                  "Provider-aware polling; Taratari create-only is excluded.")}
            </Box>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}
               sx={{ mt: 2 }} alignItems={{ sm: "center" }} flexWrap="wrap" useFlexGap>
               <TextField
                  label="Max auto-retry attempts" type="number" size="small"
                  defaultValue={config.autoRetryMaxAttempts}
                  onBlur={(e) => void save({ autoRetryMaxAttempts: Number(e.target.value) })}
               />
               <TextField
                  label="Retry cooldown (minutes)" type="number" size="small"
                  defaultValue={config.autoRetryCooldownMinutes}
                  onBlur={(e) => void save({ autoRetryCooldownMinutes: Number(e.target.value) })}
               />
               <Box sx={{ flexGrow: 1 }} />
               <Button size="small" variant="outlined"
                  disabled={!config.autoRetryEnabled || running !== null}
                  onClick={() => void run("run-auto-retry")}>
                  {running === "run-auto-retry" ? "Running…" : "Run auto-retry now"}
               </Button>
               <Button size="small" variant="outlined"
                  disabled={!config.trackingSyncEnabled || running !== null}
                  onClick={() => void run("run-sync")}>
                  {running === "run-sync" ? "Running…" : "Run tracking sync now"}
               </Button>
            </Stack>
         </Box>

         {/* Providers */}
         <Box>
            <Stack direction="row" spacing={2} alignItems="flex-end"
               justifyContent="space-between" flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
               <Box>
                  <Typography variant="subtitle2" fontWeight={700}>Courier Providers</Typography>
                  <Typography variant="caption" color="text.secondary">
                     Provider configuration and supported capabilities ·{" "}
                     {providers.filter((p) => p.configured).length} of {providers.length} configured.
                     Unsupported providers remain hidden from active selection.
                  </Typography>
               </Box>
               <TextField size="small" placeholder="Search providers"
                  value={providerSearch}
                  onChange={(e) => setProviderSearch(e.target.value)}
                  InputProps={{
                     startAdornment: (
                        <InputAdornment position="start">
                           <Icon icon="solar:magnifer-bold-duotone" size="small" />
                        </InputAdornment>
                     ),
                  }} />
            </Stack>
            {visibleProviders.length === 0 ? (
               <Box sx={{ ...cardSx, p: 3, textAlign: "center" }}>
                  <Typography variant="body2" color="text.secondary">
                     No providers match “{providerSearch}”.
                  </Typography>
               </Box>
            ) : (
               <Box sx={{
                  display: "grid", gap: 2,
                  gridTemplateColumns: {
                     xs: "1fr", md: "repeat(2, 1fr)", xl: "repeat(3, 1fr)",
                  },
               }}>
                  {visibleProviders.map((p) => {
                     const cells = capCells(p);
                     const byKey = Object.fromEntries(cells.map((c) => [c.key, c]));
                     const group = (title: string, keys: string[]) => (
                        <Box key={title}>
                           <Typography variant="caption" fontWeight={700}
                              color="text.secondary"
                              sx={{ textTransform: "uppercase", letterSpacing: 0.4 }}>
                              {title}
                           </Typography>
                           {keys.map((k) => (
                              <CapRow key={k} label={byKey[k].label}
                                 state={byKey[k].state} note={byKey[k].note} />
                           ))}
                        </Box>
                     );
                     return (
                        <Box key={p.provider} sx={{ ...cardSx, p: 2 }}>
                           <Stack direction="row" spacing={1} alignItems="center"
                              flexWrap="wrap" useFlexGap>
                              <StatusDot color={p.active && p.configured
                                 ? "success.main" : p.configured ? "warning.main" : "text.disabled"} />
                              <Typography variant="body1" fontWeight={700} sx={{ mr: 0.5 }}>
                                 {p.label}
                              </Typography>
                              <Chip size="small" variant="outlined"
                                 color={p.configured ? "success" : "default"}
                                 label={p.configured ? "Configured" : "Not configured"} />
                              <Chip size="small" variant="outlined"
                                 color={p.active ? "success" : "default"}
                                 label={p.active ? "Active" : "Inactive"} />
                              <Chip size="small" variant="outlined"
                                 color={p.bookingEnabled ? "warning" : "default"}
                                 label={p.bookingEnabled ? "Live booking on" : "Live booking off"} />
                           </Stack>
                           <Divider sx={{ my: 1.5 }} />
                           <Stack spacing={1.5}>
                              {group("Shipment", ["create", "tracking", "cancel", "return"])}
                              {group("Additional Services", ["charge", "area", "eta"])}
                              {group("Webhook", ["webhook"])}
                           </Stack>
                        </Box>
                     );
                  })}
               </Box>
            )}
         </Box>

         {/* Capability matrix */}
         <Box sx={{ ...cardSx, p: 2 }}>
            <Typography variant="subtitle2" fontWeight={700}>
               Capability Comparison
            </Typography>
            <Typography variant="caption" color="text.secondary">
               From verified capability metadata. “Config required” means the
               capability exists but credentials are not configured.
            </Typography>
            <TableContainer sx={{ overflowX: "auto", mt: 1.5 }}>
               <Table size="small" sx={{ minWidth: 720 }}>
                  <TableHead>
                     <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>Provider</TableCell>
                        {["Create", "Tracking", "Cancel", "Return", "Charge", "Area", "ETA", "Webhook"]
                           .map((h) => (
                              <TableCell key={h} align="center" sx={{ fontWeight: 700 }}>
                                 {h}
                              </TableCell>
                           ))}
                     </TableRow>
                  </TableHead>
                  <TableBody>
                     {providers.map((p) => (
                        <TableRow key={p.provider} hover>
                           <TableCell>
                              <Stack direction="row" spacing={1} alignItems="center">
                                 <StatusDot color={p.active && p.configured
                                    ? "success.main" : "text.disabled"} />
                                 <Typography variant="body2" fontWeight={600}>
                                    {p.label}
                                 </Typography>
                              </Stack>
                           </TableCell>
                           {capCells(p).map((cell) => {
                              const meta = CAP_META[cell.state];
                              const content = (
                                 <Stack spacing={0.25} alignItems="center">
                                    <Box sx={{ color: meta.color, display: "flex" }}>
                                       <Icon icon={meta.icon} size="small" />
                                    </Box>
                                    <Typography variant="caption" color="text.secondary"
                                       sx={{ whiteSpace: "nowrap" }}>
                                       {meta.label}
                                    </Typography>
                                 </Stack>
                              );
                              return (
                                 <TableCell key={cell.key} align="center">
                                    {cell.note
                                       ? <Tooltip title={cell.note} arrow>{content}</Tooltip>
                                       : content}
                                 </TableCell>
                              );
                           })}
                        </TableRow>
                     ))}
                  </TableBody>
               </Table>
            </TableContainer>
         </Box>

         {/* History */}
         <Box sx={{ ...cardSx, p: 2 }}>
            <Stack direction="row" spacing={2} alignItems="flex-end"
               justifyContent="space-between" flexWrap="wrap" useFlexGap>
               <Box>
                  <Typography variant="subtitle2" fontWeight={700}>
                     Automation History
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                     Recent courier automation and configuration activities.
                  </Typography>
               </Box>
               <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                  <TextField size="small" placeholder="Search history"
                     value={historySearch}
                     onChange={(e) => { setHistorySearch(e.target.value); setHistoryLimit(15); }}
                     InputProps={{
                        startAdornment: (
                           <InputAdornment position="start">
                              <Icon icon="solar:magnifer-bold-duotone" size="small" />
                           </InputAdornment>
                        ),
                     }} />
                  <TextField size="small" select label="Category"
                     value={historyCategory}
                     onChange={(e) => {
                        setHistoryCategory(e.target.value as typeof historyCategory);
                        setHistoryLimit(15);
                     }}
                     sx={{ minWidth: 160 }}>
                     <MenuItem value="all">All events ({timeline.length})</MenuItem>
                     {(Object.keys(CATEGORY_META) as HistoryCategory[])
                        .filter((c) => (categoryCounts[c] ?? 0) > 0)
                        .map((c) => (
                           <MenuItem key={c} value={c}>
                              {CATEGORY_META[c].label} ({categoryCounts[c]})
                           </MenuItem>
                        ))}
                  </TextField>
               </Stack>
            </Stack>

            {timeline.length > 0 && (
               <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                  <Chip size="small" variant="outlined"
                     label={`${timeline.length} total events`} />
                  {(Object.keys(CATEGORY_META) as HistoryCategory[])
                     .filter((c) => (categoryCounts[c] ?? 0) > 0)
                     .map((c) => (
                        <Chip key={c} size="small" variant="outlined"
                           label={`${CATEGORY_META[c].label}: ${categoryCounts[c]}`} />
                     ))}
               </Stack>
            )}

            <Box sx={{ mt: 2 }}>
               {timeline.length === 0 ? (
                  <Typography variant="body2" color="text.secondary"
                     sx={{ textAlign: "center", py: 3 }}>
                     No automation activity recorded yet.
                  </Typography>
               ) : filteredHistory.length === 0 ? (
                  <Typography variant="body2" color="text.secondary"
                     sx={{ textAlign: "center", py: 3 }}>
                     No matching events.
                  </Typography>
               ) : (
                  <>
                     {filteredHistory.slice(0, historyLimit).map((item, idx, arr) => {
                        const meta = CATEGORY_META[item.category];
                        const d = new Date(item.at);
                        const valid = Number.isFinite(d.getTime());
                        return (
                           <Stack key={item.id} direction="row" spacing={1.5}>
                              <Stack alignItems="center" sx={{ width: 32, flexShrink: 0 }}>
                                 <Box sx={{
                                    ...cardSx, width: 32, height: 32,
                                    display: "flex", alignItems: "center",
                                    justifyContent: "center", color: "primary.main",
                                 }}>
                                    <Icon icon={meta.icon} size="small" />
                                 </Box>
                                 {idx < arr.length - 1 && (
                                    <Box sx={{
                                       width: "1px", flexGrow: 1, minHeight: 16,
                                       bgcolor: "divider",
                                    }} />
                                 )}
                              </Stack>
                              <Stack direction={{ xs: "column", sm: "row" }}
                                 spacing={{ xs: 0.25, sm: 2 }}
                                 justifyContent="space-between"
                                 sx={{ flexGrow: 1, minWidth: 0, pb: 2 }}>
                                 <Box sx={{ minWidth: 0 }}>
                                    <Typography variant="body2" fontWeight={600}>
                                       {item.title}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                       {meta.label} · {item.description}
                                    </Typography>
                                 </Box>
                                 <Box sx={{ textAlign: { sm: "right" }, flexShrink: 0 }}>
                                    <Typography variant="caption" display="block">
                                       {valid ? d.toLocaleDateString() : "—"}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                       {valid ? d.toLocaleTimeString() : ""}
                                       {relativeTime(item.at) ? ` · ${relativeTime(item.at)}` : ""}
                                    </Typography>
                                 </Box>
                              </Stack>
                           </Stack>
                        );
                     })}
                     {filteredHistory.length > historyLimit && (
                        <Box sx={{ textAlign: "center" }}>
                           <Button size="small" variant="text"
                              onClick={() => setHistoryLimit((n) => n + 15)}>
                              Show more ({filteredHistory.length - historyLimit} remaining)
                           </Button>
                        </Box>
                     )}
                  </>
               )}
            </Box>
         </Box>
      </Stack>
   );
}
