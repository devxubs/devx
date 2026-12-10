"use client";

import React, { useEffect, useState } from "react";
import { Box, Button, Chip, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import CustomSwitch from "@src/components/CustomSwitch";

/**
 * Automation Control Center (Phase 6). Admin-only API; every
 * switch defaults OFF. Recommendation/assignment never book.
 * Cron is owner-operated — shown honestly, never claimed.
 */
export default function CourierAutomation() {
   const [data, setData] = useState<any>(null);
   const [saving, setSaving] = useState(false);

   const load = async () => {
      try {
         const res = await fetch("/api/courier/automation");
         if (!res.ok) throw new Error("automation load failed");
         setData(await res.json());
      } catch {
         setData(null);
      }
   };
   useEffect(() => { void load(); }, []);

   if (!data) return null;
   const config = data.config;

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
      }
   };

   const toggle = (label: string, key: string, helper: string) => (
      <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ maxWidth: 560 }}>
         <Box>
            <Typography variant="body2" fontWeight={600}>{label}</Typography>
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
      <Stack spacing={1.5}>
         <Box>
            <Typography variant="subtitle1" fontWeight={700}>Courier Automation</Typography>
            <Typography variant="caption" color="text.secondary">
               All automation defaults OFF. Recommendation and assignment never book a parcel.
               Scheduled runs need the owner-operated cron; it is {data.cronConfigured ? "configured with a secret" : "not configured"}.
            </Typography>
         </Box>
         {toggle("Smart Recommendation", "recommendationEnabled", "Capability-aware provider advice with reasons.")}
         {toggle("Automatic Assignment", "assignmentEnabled", "Rule-based courier assignment, separate from booking.")}
         {toggle("Failed Booking Auto-Retry", "autoRetryEnabled", "Retryable FAILED bookings only; ambiguous outcomes stay locked.")}
         {toggle("Tracking Synchronization", "trackingSyncEnabled", "Provider-aware polling; Taratari create-only is excluded.")}
         <Stack direction="row" spacing={1.5} sx={{ maxWidth: 560 }}>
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
         </Stack>
         <Stack direction="row" spacing={1}>
            <Button size="small" variant="outlined" disabled={!config.autoRetryEnabled}
               onClick={() => void run("run-auto-retry")}>Run auto-retry now</Button>
            <Button size="small" variant="outlined" disabled={!config.trackingSyncEnabled}
               onClick={() => void run("run-sync")}>Run tracking sync now</Button>
         </Stack>
         <Stack spacing={0.75}>
            {data.providers.map((p: any) => (
               <Stack key={p.provider} direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                  <Typography variant="body2" fontWeight={600}>{p.label}</Typography>
                  <Chip size="small" label={p.configured ? "Configured" : "Not configured"} />
                  <Chip size="small" label={p.active ? "Active" : "Inactive"} />
                  <Chip size="small" label={p.capabilities.tracking ? "Tracking" : "No tracking"} />
                  <Chip size="small" label={p.capabilities.deliveryCharge ? "Charge quote" : "Charge unavailable"} />
                  <Chip size="small" label="ETA unavailable" />
               </Stack>
            ))}
         </Stack>
         <Box>
            <Typography variant="body2" fontWeight={600}>Automation history</Typography>
            {(data.history?.audits ?? []).slice(0, 10).map((a: any) => (
               <Typography key={a.id} variant="caption" display="block" color="text.secondary">
                  {new Date(a.at).toLocaleString()} — {a.summary}
               </Typography>
            ))}
            {(data.history?.audits ?? []).length === 0 && (
               <Typography variant="caption" color="text.secondary">No automation activity recorded yet.</Typography>
            )}
         </Box>
      </Stack>
   );
}
