"use client";

import React, { useEffect, useState } from "react";
import {
   Box,
   Button,
   Chip,
   CircularProgress,
   Collapse,
   Divider,
   Stack,
   Typography,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomAutocomplete from "@src/components/Autocomplete";
import SettingsField from "./SettingsField";
import CourierCredentialModal, {
   type CourierProviderHealthView,
} from "./CourierCredentialModal";
import {
   COURIER_STATUSES,
   buildCourierOptions,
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
   source?: "database" | "environment" | "none";
}

interface CourierStatusResponse {
   providers: ProviderStatus[];
   liveBookingEnabled: boolean;
}

interface CourierCredentialsResponse {
   encryption: {
      keyConfigured: boolean;
      keyValid: boolean;
      previousKeyConfigured: boolean;
      previousKeyValid: boolean;
   };
   providers: CourierProviderHealthView[];
}

interface TestResult {
   verified: boolean;
   message: string;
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

const chipSx = { height: 22, fontSize: 11, fontWeight: 600 } as const;

/**
 * One concise status per provider row. "Configured" means a
 * complete credential set is effective (stored in the app or in
 * the server environment) — it never means a live connection
 * was verified or that booking is enabled. A stored set that
 * needs admin attention outranks the effective state so the
 * problem cannot hide behind an environment fallback.
 */
function statusChip(
   provider: ProviderStatus,
   health: CourierProviderHealthView | undefined,
): { label: string; color: "success" | "warning" | "default"; filled: boolean } {
   if (
      health &&
      (health.stored.health === "undecryptable" ||
         health.stored.health === "incomplete" ||
         health.stored.health === "encryption-unavailable" ||
         !health.effectiveBaseUrlTrusted)
   ) {
      return { label: "Needs attention", color: "warning", filled: true };
   }
   if (provider.configured) {
      return {
         label:
            provider.source === "database"
               ? "Configured · Stored in app"
               : provider.source === "environment"
                 ? "Configured · Server environment"
                 : "Configured",
         color: "success",
         filled: true,
      };
   }
   return { label: "Not configured", color: "default", filled: false };
}

/** Admin-only health warnings, shown only when they apply. */
function healthWarnings(
   provider: ProviderStatus,
   health: CourierProviderHealthView,
): { text: string; error: boolean }[] {
   const warnings: { text: string; error: boolean }[] = [];
   const envFallback =
      health.effectiveSource === "environment"
         ? " The server environment configuration is being used instead."
         : "";
   if (health.stored.health === "undecryptable") {
      warnings.push({
         text: `Stored credentials cannot be read (the server encryption key may have changed).${envFallback} Use Edit to replace them.`,
         error: true,
      });
   }
   if (health.stored.health === "incomplete") {
      warnings.push({
         text: `Stored credentials are incomplete — missing: ${health.stored.missingKeys.join(", ")}.${envFallback}`,
         error: false,
      });
   }
   if (health.stored.health === "encryption-unavailable") {
      warnings.push({
         text: "Stored credentials cannot be checked — the server encryption key is missing or invalid.",
         error: false,
      });
   }
   if (!health.effectiveBaseUrlTrusted) {
      warnings.push({
         text: `API base URL ${health.effectiveBaseUrl} is not an approved ${provider.label} host — outbound calls are blocked.`,
         error: true,
      });
   }
   return warnings;
}

// Courier Settings (Phase A compact redesign, 2026-12-08).
//
// One status fetch drives the provider rows; administrators
// additionally load the credentials health projection (a second,
// admin-only fetch — non-admin settings users get a 403 there
// and see the same rows read-only, without Configure/Test).
// Stored credentials are encrypted on the server; this page only
// ever sees booleans, key names in warnings, and timestamps —
// never a secret value. Delivery Defaults keep their existing
// customConfig keys and behavior. Live booking stays disabled
// (D5): "Configured" means a complete credential set exists,
// not that a connection was verified.
export default function CourierTab({ values, onConfigChange }: CourierTabProps) {
   const [status, setStatus] = useState<CourierStatusResponse | null>(null);
   const [statusFailed, setStatusFailed] = useState(false);
   const [credentials, setCredentials] =
      useState<CourierCredentialsResponse | null>(null);
   const [configureProvider, setConfigureProvider] = useState<string | null>(null);
   const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
   const [testing, setTesting] = useState<string | null>(null);
   const [advancedOpen, setAdvancedOpen] = useState(false);

   const loadStatus = async () => {
      try {
         const res = await fetch("/api/courier/status");
         if (!res.ok) throw new Error("status failed");
         setStatus(await res.json());
         setStatusFailed(false);
      } catch {
         setStatusFailed(true);
      }
   };

   const loadCredentials = async () => {
      try {
         const res = await fetch("/api/courier/credentials");
         if (!res.ok) {
            // 403 for non-admin settings users: the admin-only
            // controls simply never render.
            setCredentials(null);
            return;
         }
         setCredentials(await res.json());
      } catch {
         setCredentials(null);
      }
   };

   useEffect(() => {
      void loadStatus();
      void loadCredentials();
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

   const refreshAll = async () => {
      await Promise.all([loadStatus(), loadCredentials()]);
   };

   const runTest = async (provider: string) => {
      setTesting(provider);
      try {
         const res = await fetch("/api/courier/test-connection", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider }),
         });
         const data = await res.json().catch(() => ({}));
         setTestResults((prev) => ({
            ...prev,
            [provider]: {
               verified: Boolean(data?.verified),
               message:
                  data?.message ||
                  data?.error ||
                  "Connection test did not complete.",
            },
         }));
      } catch {
         setTestResults((prev) => ({
            ...prev,
            [provider]: {
               verified: false,
               message: "Connection test could not be run.",
            },
         }));
      } finally {
         setTesting(null);
      }
   };

   const defaultName = resolveDefaultCourierName(values.customConfig) || "";
   const providers = status?.providers ?? [];
   // Phase B: Default Courier options list configured API
   // providers first, then manual names. Free text stays
   // allowed, so a stored default naming an unconfigured
   // provider remains valid and editable.
   const defaultCourierGroups = buildCourierOptions(
      providers.filter((p) => p.configured).map((p) => p.label),
   );
   const defaultCourierOptions = [
      ...defaultCourierGroups.api,
      ...defaultCourierGroups.manual,
   ];
   const healthByProvider = new Map(
      (credentials?.providers ?? []).map((entry) => [entry.provider, entry]),
   );
   const encryptionReady = credentials?.encryption.keyValid === true;
   const activeHealth = configureProvider
      ? (healthByProvider.get(configureProvider) ?? null)
      : null;

   return (
      <Stack spacing={3}>
         {/* ── Courier Providers ─────────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Courier Providers"
               description="API courier providers. Manual couriers are assigned by name on the Orders page."
            />
            {statusFailed ? (
               <Typography variant="body2" color="error.main">
                  Could not load courier provider status.
               </Typography>
            ) : status === null ? (
               <CircularProgress size={20} />
            ) : (
               <Stack spacing={1.5}>
                  {providers.map((p) => {
                     const health = healthByProvider.get(p.provider);
                     const chip = statusChip(p, health);
                     const warnings =
                        credentials && health ? healthWarnings(p, health) : [];
                     const test = testResults[p.provider];
                     return (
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
                                 flexWrap="wrap"
                                 useFlexGap
                                 spacing={1}
                              >
                                 <Stack direction="row" spacing={1} alignItems="center">
                                    <Icon icon="solar:delivery-bold" size="20px" />
                                    <Typography variant="subtitle2" fontWeight={600}>
                                       {p.label}
                                    </Typography>
                                    <Chip
                                       size="small"
                                       color={chip.color}
                                       variant={chip.filled ? "filled" : "outlined"}
                                       label={chip.label}
                                       sx={chipSx}
                                    />
                                    {health?.stored.keyVersion === "previous" && (
                                       <Chip
                                          size="small"
                                          variant="outlined"
                                          label="Previous encryption key"
                                          sx={chipSx}
                                       />
                                    )}
                                 </Stack>
                                 {credentials && health && (
                                    <Stack direction="row" spacing={1} alignItems="center">
                                       <Button
                                          size="small"
                                          variant="outlined"
                                          disabled={!encryptionReady}
                                          onClick={() => setConfigureProvider(p.provider)}
                                       >
                                          {health.stored.present ? "Edit" : "Configure"}
                                       </Button>
                                       {p.provider === "pathao" && (
                                          <Button
                                             size="small"
                                             variant="outlined"
                                             disabled={testing === p.provider}
                                             onClick={() => void runTest(p.provider)}
                                          >
                                             {testing === p.provider
                                                ? "Testing…"
                                                : "Test Connection"}
                                          </Button>
                                       )}
                                    </Stack>
                                 )}
                              </Stack>
                              {warnings.map((warning) => (
                                 <Typography
                                    key={warning.text}
                                    variant="body2"
                                    color={warning.error ? "error.main" : "warning.main"}
                                 >
                                    {warning.text}
                                 </Typography>
                              ))}
                              {credentials && !encryptionReady && (
                                 <Typography variant="caption" color="text.secondary">
                                    Set COURIER_ENCRYPTION_KEY on the server to
                                    enable in-app credential storage.
                                 </Typography>
                              )}
                              {test && (
                                 <Typography
                                    variant="body2"
                                    color={test.verified ? "success.main" : "error.main"}
                                 >
                                    {test.message}
                                 </Typography>
                              )}
                           </Stack>
                        </Box>
                     );
                  })}
               </Stack>
            )}
         </Stack>

         <Divider />

         {/* ── Delivery Defaults ─────────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Delivery Defaults"
               description="Pre-filled when assigning couriers to orders. Staff can change them before submitting."
            />
            <SettingsField
               label="Default Courier"
               helper="Pre-selected in the bulk courier dialog. Leave empty for no pre-selection."
            >
               <CustomAutocomplete
                  arrow
                  freeSolo
                  size="small"
                  options={defaultCourierOptions}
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
               helper="Pre-selected in the bulk courier dialog."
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
         </Stack>

         <Divider />

         {/* ── Advanced Configuration (collapsed) ────────────── */}
         <Stack spacing={1}>
            <Stack
               direction="row"
               spacing={1}
               alignItems="center"
               role="button"
               aria-expanded={advancedOpen}
               onClick={() => setAdvancedOpen((v) => !v)}
               sx={{ cursor: "pointer", width: "fit-content", borderRadius: 1 }}
            >
               <Typography variant="subtitle1" fontWeight={700}>
                  Advanced Configuration
               </Typography>
               <Box
                  sx={{
                     display: "flex",
                     color: "text.secondary",
                     transform: advancedOpen ? "rotate(180deg)" : "none",
                     transition: "transform 200ms ease",
                  }}
               >
                  <Icon icon="solar:alt-arrow-down-bold" size="small" />
               </Box>
            </Stack>
            <Collapse in={advancedOpen}>
               <Stack spacing={2} sx={{ pt: 1 }}>
                  <Stack spacing={1}>
                     <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        justifyContent="space-between"
                     >
                        <Typography variant="body2">Live API booking</Typography>
                        <Chip
                           size="small"
                           variant="outlined"
                           label={status?.liveBookingEnabled ? "Enabled" : "Disabled"}
                           sx={chipSx}
                        />
                     </Stack>
                     {!status?.liveBookingEnabled && (
                        <Typography variant="body2" color="text.secondary">
                           Booking stays disabled until the provider contracts
                           are verified against live merchant accounts.
                        </Typography>
                     )}
                     <Typography variant="body2" color="text.secondary">
                        Credentials are encrypted on the server
                        (COURIER_ENCRYPTION_KEY) or set through environment
                        variables (STEADFAST_* / PATHAO_*). A complete stored
                        set takes precedence; the two are never mixed. Base
                        URLs are restricted to official provider hosts.
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        Pathao credentials can be tested after saving.
                        Steadfast has no verification endpoint, so no live
                        check is offered for it.
                     </Typography>
                  </Stack>
                  <Box>
                     <Typography variant="body2" fontWeight={600} mb={0.5}>
                        Internal courier statuses
                     </Typography>
                     <Typography variant="body2" color="text.secondary" mb={1}>
                        Recorded on every order when a courier is assigned.
                     </Typography>
                     <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                        {COURIER_STATUSES.map((s) => (
                           <Chip
                              key={s}
                              size="small"
                              variant="outlined"
                              label={s}
                              sx={{ height: 24, fontSize: 12 }}
                           />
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
            </Collapse>
         </Stack>

         <CourierCredentialModal
            open={configureProvider !== null}
            health={activeHealth}
            onClose={() => setConfigureProvider(null)}
            onSaved={() => void refreshAll()}
         />
      </Stack>
   );
}
