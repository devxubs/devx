"use client";

import React, { useEffect, useState } from "react";
import {
   Box,
   Button,
   Chip,
   CircularProgress,
   Divider,
   Stack,
   Typography,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomAutocomplete from "@src/components/Autocomplete";
import SettingsField from "./SettingsField";
import {
   COURIER_NAMES,
   COURIER_STATUSES,
   resolveDefaultCourierName,
   resolveDefaultCourierStatus,
} from "@src/lib/courierSubmission";

interface CourierTabProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
}

const COURIER_STATUS_OPTIONS: { value: string; name: string }[] = [
   { value: "", name: "— No default —" },
   ...COURIER_STATUSES.map((s) => ({ value: s, name: s })),
];

interface ProviderStatus {
   provider: string;
   label: string;
   configured: boolean;
   missing: string[];
   required?: string[];
}

interface CourierStatusResponse {
   providers: ProviderStatus[];
   liveBookingEnabled: boolean;
   note: string;
}

// What each provider's server client can genuinely do today.
// "Configured" means the credential keys exist on the server —
// it never means a live connection has been verified.
const PROVIDER_CAPABILITY: Record<string, string> = {
   steadfast:
      "Booking and status lookup are implemented in the server client. The provider contract is not yet verified against a live merchant account, so booking stays disabled.",
   pathao:
      "Sign-in (access token) is implemented in the server client. Booking and status sync are not yet implemented, so booking stays disabled.",
};

function SectionHeader({
   title,
   description,
}: {
   title: string;
   description?: string;
}) {
   return (
      <Box>
         <Typography variant="subtitle1" fontWeight={700}>
            {title}
         </Typography>
         {description && (
            <Typography variant="body2" color="text.secondary" mt={0.25}>
               {description}
            </Typography>
         )}
      </Box>
   );
}

function StatBox({ value, label }: { value: string; label: string }) {
   return (
      <Box
         sx={{
            flex: 1,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            px: 2,
            py: 1.5,
         }}
      >
         <Typography variant="h6" fontWeight={700} lineHeight={1.2}>
            {value}
         </Typography>
         <Typography variant="caption" color="text.secondary">
            {label}
         </Typography>
      </Box>
   );
}

// Courier Settings (Phase 1 redesign, 2026-12-06).
//
// One status fetch drives the whole tab: the Connection
// Overview counts and the per-provider cards below render the
// SAME response, so each provider appears exactly once.
// Credentials remain server-environment-only in this phase —
// the page reports which env keys are set/missing (names only)
// and never collects or displays a secret. Delivery Defaults
// keep their existing customConfig keys and behavior, and live
// booking stays disabled (D5) — "Configured" here means the
// keys exist on the server, not that a connection was verified.
export default function CourierTab({ values, onConfigChange }: CourierTabProps) {
   const [status, setStatus] = useState<CourierStatusResponse | null>(null);
   const [statusFailed, setStatusFailed] = useState(false);

   useEffect(() => {
      let cancelled = false;
      (async () => {
         try {
            const res = await fetch("/api/courier/status");
            if (!res.ok) throw new Error("status failed");
            const data = await res.json();
            if (!cancelled) setStatus(data);
         } catch {
            if (!cancelled) setStatusFailed(true);
         }
      })();
      return () => {
         cancelled = true;
      };
   }, []);

   const defaultName = resolveDefaultCourierName(values.customConfig) || "";
   const providers = status?.providers ?? [];
   const configuredCount = providers.filter((p) => p.configured).length;

   return (
      <Stack spacing={3}>
         {/* ── Connection Overview ───────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Connection Overview"
               description="Live status of the courier providers DevX POS integrates with. Credentials are configured on the server through environment variables — this page only reports whether they are present."
            />
            {statusFailed ? (
               <Typography variant="body2" color="error.main">
                  Could not load courier provider status.
               </Typography>
            ) : status === null ? (
               <CircularProgress size={20} />
            ) : (
               <Stack direction="row" spacing={2}>
                  <StatBox value={String(providers.length)} label="Providers" />
                  <StatBox value={String(configuredCount)} label="Configured" />
                  <StatBox
                     value={String(providers.length - configuredCount)}
                     label="Not configured"
                  />
               </Stack>
            )}
         </Stack>

         <Divider />

         {/* ── Courier Providers (single render) ─────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Courier Providers"
               description="Which credential keys are set on the server for each provider, and what the integration can do today."
            />
            {statusFailed ? (
               <Typography variant="body2" color="error.main">
                  Could not load courier provider status.
               </Typography>
            ) : status === null ? (
               <CircularProgress size={20} />
            ) : (
               <Stack spacing={2}>
                  {providers.map((p) => (
                     <Box
                        key={p.provider}
                        sx={{
                           border: "1px solid",
                           borderColor: "divider",
                           borderRadius: 1,
                           px: 2,
                           py: 1.5,
                        }}
                     >
                        <Stack spacing={1}>
                           <Stack
                              direction="row"
                              alignItems="center"
                              justifyContent="space-between"
                           >
                              <Stack direction="row" spacing={1} alignItems="center">
                                 <Icon icon="solar:delivery-bold" size="20px" />
                                 <Typography variant="subtitle2" fontWeight={600}>
                                    {p.label}
                                 </Typography>
                              </Stack>
                              <Chip
                                 size="small"
                                 color={p.configured ? "success" : "default"}
                                 variant={p.configured ? "filled" : "outlined"}
                                 label={p.configured ? "Configured" : "Not configured"}
                                 sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                              />
                           </Stack>
                           <Stack spacing={0.75}>
                              {(p.required || []).map((key) => {
                                 const isSet = !p.missing.includes(key);
                                 return (
                                    <Stack
                                       key={key}
                                       direction="row"
                                       spacing={1}
                                       alignItems="center"
                                       justifyContent="space-between"
                                    >
                                       <Typography
                                          variant="body2"
                                          sx={{ fontFamily: "monospace", fontSize: 13 }}
                                       >
                                          {key}
                                       </Typography>
                                       <Chip
                                          size="small"
                                          label={isSet ? "Set" : "Missing"}
                                          color={isSet ? "success" : "default"}
                                          variant={isSet ? "filled" : "outlined"}
                                          sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                                       />
                                    </Stack>
                                 );
                              })}
                           </Stack>
                           {PROVIDER_CAPABILITY[p.provider] && (
                              <Typography variant="caption" color="text.secondary">
                                 {PROVIDER_CAPABILITY[p.provider]}
                              </Typography>
                           )}
                        </Stack>
                     </Box>
                  ))}
               </Stack>
            )}
         </Stack>

         <Divider />

         {/* ── Delivery Defaults ─────────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Delivery Defaults"
               description="Pre-filled in the bulk courier assignment dialog on the Orders page. Staff can always pick or type a different courier before submitting."
            />
            <SettingsField
               label="Default Courier"
               helper="The courier name pre-selected when assigning couriers to orders. Leave empty for no pre-selection."
            >
               <CustomAutocomplete
                  arrow
                  freeSolo
                  size="small"
                  options={[...COURIER_NAMES]}
                  value={defaultName || null}
                  onChange={(next: any) => {
                     onConfigChange("defaultCourierName", (next ?? "").trim());
                  }}
                  onInputChange={(_event: any, inputValue: string, reason: string) => {
                     // This MUI version does not commit freeSolo text
                     // on blur — commit typed input as it changes.
                     if (reason === "input") {
                        onConfigChange("defaultCourierName", inputValue.trim());
                     }
                  }}
               />
            </SettingsField>
            <SettingsField
               label="Default Courier Status"
               helper="Pre-selected in the bulk courier dialog and applied automatically on submission."
            >
               <CustomAutocomplete
                  arrow
                  size="small"
                  options={COURIER_STATUS_OPTIONS}
                  getOptionLabel={(o: any) => o?.name || ""}
                  isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                  value={
                     COURIER_STATUS_OPTIONS.find(
                        (o) => o.value === (resolveDefaultCourierStatus(values.customConfig) || ""),
                     ) || COURIER_STATUS_OPTIONS[0]
                  }
                  onChange={(next: any) => {
                     if (next) onConfigChange("defaultCourierStatus", next.value);
                  }}
               />
            </SettingsField>
            <Typography variant="body2" color="text.secondary">
               Customer delivery fees are a POS pricing setting, not a courier
               setting — they are configured in Sales &amp; POS and are not
               duplicated here.
            </Typography>
         </Stack>

         <Divider />

         {/* ── Advanced Configuration ────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Advanced Configuration"
               description="Integration state, status vocabulary, and server-level options."
            />
            <Stack spacing={1}>
               <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                  <Typography variant="body2">Live API booking</Typography>
                  <Chip
                     size="small"
                     variant="outlined"
                     label={status?.liveBookingEnabled ? "Enabled" : "Disabled"}
                     sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                  />
               </Stack>
               {status?.note && (
                  <Typography variant="body2" color="text.secondary">
                     {status.note}
                  </Typography>
               )}
               <Typography variant="body2" color="text.secondary">
                  <strong>Credentials:</strong> server environment only in this
                  phase. The status shown above returns key names and booleans —
                  secret values never appear in any response, page, or log.
                  API base URLs can be overridden on the server with
                  STEADFAST_BASE_URL / PATHAO_BASE_URL.
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  <strong>Test connection:</strong> not offered yet — it arrives
                  with in-app credential management, after the provider
                  contracts are verified (D5).
               </Typography>
            </Stack>
            <Box>
               <Typography variant="body2" fontWeight={600} mb={0.5}>
                  Internal courier statuses
               </Typography>
               <Typography variant="body2" color="text.secondary" mb={1}>
                  Recorded on every order when a courier is assigned, and
                  updated by staff in the Orders list until automatic sync
                  activates with live booking.
               </Typography>
               <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                  {COURIER_STATUSES.map((s) => (
                     <Chip key={s} size="small" variant="outlined" label={s} sx={{ height: 24, fontSize: 12 }} />
                  ))}
               </Stack>
            </Box>
            <Box>
               <Button
                  variant="outlined"
                  size="small"
                  href="/admin/reports"
                  startIcon={<Icon icon="solar:chart-2-bold-duotone" size="small" />}
               >
                  Open Reports — Courier tab
               </Button>
            </Box>
         </Stack>
      </Stack>
   );
}
