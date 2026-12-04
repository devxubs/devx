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
import CourierProvidersCard from "./CourierProvidersCard";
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

// Courier Management & Configuration Center (2026-12-04).
//
// This tab centralizes the courier configuration that GENUINELY
// exists in DevX POS today:
//   - Delivery Defaults consumed by the bulk courier assignment
//     dialog (default courier name + default courier status,
//     both in customConfig, both pre-filled — never forced — in
//     the dialog).
//   - Provider configuration status for the two providers with
//     server modules (Steadfast, Pathao). Credentials are
//     server-environment-only by design (D4): this page shows
//     WHICH env keys are set/missing (names only, from the
//     admin-only status endpoint) and never collects or displays
//     a secret.
//   - Tracking/status vocabulary and diagnostics.
// Live API booking, status sync, pickup/parcel configuration and
// courier automation are NOT offered: the provider clients exist
// in src/lib/courier but are deliberately not wired to any route
// until merchant credentials exist and the provider contracts
// are verified (D5). Sections for them would be decorative, so
// they are documented in Advanced Configuration instead.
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

   return (
      <Stack spacing={3}>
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

         {/* ── Courier Providers (env-credential status) ─────── */}
         <CourierProvidersCard />

         <Divider />

         {/* ── API Configuration ─────────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="API Configuration"
               description="Courier API credentials live only in the server's environment variables (D4) — they are never entered in the browser, stored in the database, or shown here. Set the keys below on the server and restart the application; this checklist then updates on its own."
            />
            {statusFailed ? (
               <Typography variant="body2" color="error.main">
                  Could not load courier provider status.
               </Typography>
            ) : status === null ? (
               <CircularProgress size={20} />
            ) : (
               <Stack spacing={2}>
                  {status.providers.map((p) => (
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
                           <Typography variant="subtitle2" fontWeight={600}>
                              {p.label}
                           </Typography>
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
                           <Typography variant="caption" color="text.secondary">
                              {p.provider === "pathao"
                                 ? "PATHAO_STORE_ID is the merchant store the parcels are booked under. PATHAO_BASE_URL / STEADFAST_BASE_URL may optionally override the API base URL on the server."
                                 : "STEADFAST_BASE_URL may optionally override the API base URL on the server."}
                           </Typography>
                        </Stack>
                     </Box>
                  ))}
               </Stack>
            )}
         </Stack>

         <Divider />

         {/* ── Tracking & Status ─────────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Tracking & Status"
               description="Every order records its courier name, courier status and submission time when a courier is assigned. The internal courier statuses used across DevX POS are:"
            />
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
               {COURIER_STATUSES.map((s) => (
                  <Chip key={s} size="small" variant="outlined" label={s} sx={{ height: 24, fontSize: 12 }} />
               ))}
            </Stack>
            <Typography variant="body2" color="text.secondary">
               Automatic tracking synchronization with providers activates
               together with live booking (see Advanced Configuration) — until
               then, statuses are updated by staff in the Orders list, and the
               Courier report shows every assignment.
            </Typography>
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

         <Divider />

         {/* ── Advanced Configuration ────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Advanced Configuration"
               description="Integration state and security properties of the courier subsystem."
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
                  <strong>Credentials:</strong> server environment only. The
                  status endpoint is administrator-only and returns key names
                  and booleans — secret values never appear in any response,
                  page, or log.
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  <strong>Test connection:</strong> not offered yet. The
                  Steadfast and Pathao API clients are implemented in the
                  codebase but their contracts are unverified against live
                  merchant accounts (D5); a connection test is only
                  meaningful after that verification, together with live
                  booking and status sync.
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  <strong>Duplicate protection:</strong> the booking service
                  already refuses to book an order that carries a
                  consignment ID, so an order can never be double-booked
                  once live booking activates.
               </Typography>
            </Stack>
         </Stack>
      </Stack>
   );
}
