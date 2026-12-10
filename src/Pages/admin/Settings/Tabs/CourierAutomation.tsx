"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
   Box, Button, Chip, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import { toast } from "sonner";
import CustomSwitch from "@src/components/CustomSwitch";
import Icon from "@src/components/Icon";

/**
 * Automation Control Center (Phase 6, UI redesigned).
 * Admin-only API; every switch defaults OFF. Recommendation/
 * assignment never book. Cron is owner-operated — shown
 * honestly, never claimed.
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

const cardSx = {
   border: "1px solid",
   borderColor: "divider",
   borderRadius: 1,
   bgcolor: "background.paper",
} as const;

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

export default function CourierAutomation() {
   const [data, setData] = useState<any>(null);
   const [loadError, setLoadError] = useState(false);
   const [saving, setSaving] = useState(false);
   const [running, setRunning] = useState<string | null>(null);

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

   return (
      <Stack spacing={2.5}>
         <Stack direction="row" spacing={2} alignItems="center"
            justifyContent="flex-end" flexWrap="wrap" useFlexGap>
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
      </Stack>
   );
}
