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
   Tooltip,
   Typography,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomAutocomplete from "@src/components/Autocomplete";
import SettingsField from "./SettingsField";
import CustomSwitch from "@src/components/CustomSwitch";
import CourierCredentialModal, {
   type CourierProviderHealthView,
} from "./CourierCredentialModal";
import {
   COURIER_STATUSES,
   buildCourierOptions,
   resolveDefaultCourierName,
   resolveDefaultCourierStatus,
} from "@src/lib/courierSubmission";
import CourierProviderModal, { type CourierProviderView } from "./CourierProviderModal";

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
         <Typography variant="subtitle1" fontWeight={700} lineHeight={1.3}>
            {title}
         </Typography>
         {description && (
            <Typography variant="caption" color="text.secondary" component="p">
               {description}
            </Typography>
         )}
      </Box>
   );
}

/** Small, subtle status chip — outlined, never a filled block. */
const chipSx = {
   height: 20,
   fontSize: 10.5,
   fontWeight: 600,
   "& .MuiChip-label": { px: 0.75 },
} as const;

/** Compact row action (Configure / Edit / Test Connection). */
const actionButtonSx = {
   height: 28,
   px: 1.25,
   fontSize: 12.5,
   textTransform: "none",
} as const;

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
): { label: string; color: "success" | "warning" | "default" } {
   if (
      health &&
      (health.stored.health === "undecryptable" ||
         health.stored.health === "incomplete" ||
         health.stored.health === "encryption-unavailable" ||
         !health.effectiveBaseUrlTrusted)
   ) {
      return { label: "Needs attention", color: "warning" };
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
      };
   }
   return { label: "Not configured", color: "default" };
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

/**
 * Shown once, above the provider rows, when in-app credential
 * storage is blocked by the server encryption key. This is a
 * SERVER configuration problem, not a provider credential
 * problem: Configure stays disabled (credentials are never
 * stored without valid encryption), while providers configured
 * through environment variables keep working. No key material
 * is ever shown — only the setup the administrator must do.
 */
function EncryptionNotice({
   keyConfigured,
}: {
   keyConfigured: boolean;
}) {
   return (
      <Box
         sx={{
            border: "1px solid",
            borderColor: "warning.main",
            borderRadius: 1,
            px: 1.5,
            py: 1.25,
         }}
      >
         <Stack direction="row" spacing={1} alignItems="flex-start">
            <Box sx={{ color: "warning.main", display: "flex", mt: 0.25 }}>
               <Icon icon="solar:lock-bold" size="18px" />
            </Box>
            <Stack spacing={0.5}>
               <Typography variant="body2" fontWeight={600}>
                  Credential storage is unavailable
               </Typography>
               <Typography variant="caption" color="text.secondary" component="p">
                  {keyConfigured
                     ? "COURIER_ENCRYPTION_KEY is set on the server but is not a valid base64-encoded 32-byte key, so credentials cannot be stored in the app."
                     : "COURIER_ENCRYPTION_KEY is not set on the server, so credentials cannot be stored in the app."}{" "}
                  The server administrator must set it in the server
                  environment and restart. Providers configured through
                  environment variables are unaffected.
               </Typography>
               <Typography
                  variant="caption"
                  component="code"
                  sx={{
                     fontFamily: "monospace",
                     fontSize: 11,
                     color: "text.secondary",
                     wordBreak: "break-all",
                  }}
               >
                  node -e
                  &quot;console.log(require(&apos;crypto&apos;).randomBytes(32).toString(&apos;base64&apos;))&quot;
               </Typography>
            </Stack>
         </Stack>
      </Box>
   );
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
   const [dynamicProviders, setDynamicProviders] = useState<CourierProviderView[]>([]);
   const [providerModal, setProviderModal] = useState<{ provider: CourierProviderView | null; readOnly: boolean } | null>(null);
   const [providerError, setProviderError] = useState<string | null>(null);
   const [expandedProvider, setExpandedProvider] = useState<string | null>(null);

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

   const loadProviders = async () => {
      try {
         const res = await fetch("/api/courier/providers");
         if (!res.ok) { setDynamicProviders([]); return; }
         const data = await res.json();
         setDynamicProviders(Array.isArray(data?.providers) ? data.providers : []);
      } catch { setDynamicProviders([]); }
   };

   useEffect(() => {
      void loadStatus();
      void loadCredentials();
      void loadProviders();
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

   const refreshAll = async () => {
      await Promise.all([loadStatus(), loadCredentials(), loadProviders()]);
   };

   const toggleProviderActive = async (provider: CourierProviderView) => {
      setProviderError(null);
      const res = await fetch(`/api/courier/providers/${provider.id}`, {
         method: "PUT", headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ isActive: !provider.isActive }),
      });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setProviderError(d?.error || "Could not update courier."); return; }
      void loadProviders();
   };

   const deleteProvider = async (provider: CourierProviderView) => {
      setProviderError(null);
      const res = await fetch(`/api/courier/providers/${provider.id}`, { method: "DELETE" });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setProviderError(d?.error || "Could not delete courier."); return; }
      void loadProviders();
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
   const activeManualNames = dynamicProviders
      .filter((p) => p.isActive && p.integrationType === "MANUAL")
      .map((p) => p.name);
   const defaultCourierGroups = buildCourierOptions(
      providers.filter((p) => p.configured).map((p) => p.label),
      activeManualNames.length > 0 ? [...activeManualNames, "Manual/Direct", "Home Delivery", "Store Pickup", "In-House Delivery"] : undefined,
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
      <Stack spacing={2.5}>
         {/* ── Courier Providers ─────────────────────────────── */}
         <Stack spacing={1.5}>
            <SectionHeader
               title="Courier Providers"
               description="API courier providers. Manual couriers are assigned by name on the Orders page."
            />
            {credentials && !encryptionReady && (
               <EncryptionNotice
                  keyConfigured={credentials.encryption.keyConfigured}
               />
            )}
            {statusFailed ? (
               <Typography variant="body2" color="error.main">
                  Could not load courier provider status.
               </Typography>
            ) : status === null ? (
               <CircularProgress size={20} />
            ) : (
               <Box
                  sx={{
                     border: "1px solid",
                     borderColor: "divider",
                     borderRadius: 1,
                     overflow: "hidden",
                  }}
               >
                  {providers.map((p, index) => {
                     const health = healthByProvider.get(p.provider);
                     const chip = statusChip(p, health);
                     const warnings =
                        credentials && health ? healthWarnings(p, health) : [];
                     const test = testResults[p.provider];
                     return (
                        <Box
                           key={p.provider}
                           sx={{
                              px: 1.75,
                              py: 1.25,
                              ...(index > 0 && {
                                 borderTop: "1px solid",
                                 borderColor: "divider",
                              }),
                           }}
                        >
                           <Stack spacing={0.75}>
                              <Stack
                                 direction="row"
                                 alignItems="center"
                                 justifyContent="space-between"
                                 flexWrap="wrap"
                                 useFlexGap
                                 spacing={1}
                              >
                                 <Stack
                                    direction="row"
                                    spacing={1}
                                    alignItems="center"
                                    flexWrap="wrap"
                                    useFlexGap
                                    sx={{ minWidth: 0 }}
                                 >
                                    <Icon icon="solar:delivery-bold" size="18px" />
                                    <Typography variant="subtitle2" fontWeight={600}>
                                       {p.label}
                                    </Typography>
                                    <Chip
                                       size="small"
                                       color={chip.color}
                                       variant="outlined"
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
                                    <Stack direction="row" spacing={0.75} alignItems="center">
                                       <Tooltip
                                          title={
                                             encryptionReady
                                                ? ""
                                                : "Set COURIER_ENCRYPTION_KEY on the server to enable credential storage"
                                          }
                                       >
                                          <span>
                                             <Button
                                                size="small"
                                                variant="outlined"
                                                disabled={!encryptionReady}
                                                onClick={() => setConfigureProvider(p.provider)}
                                                sx={actionButtonSx}
                                             >
                                                {health.stored.present ? "Edit" : "Configure"}
                                             </Button>
                                          </span>
                                       </Tooltip>
                                       {p.provider === "pathao" && (
                                          <Button
                                             size="small"
                                             variant="outlined"
                                             disabled={testing === p.provider}
                                             onClick={() => void runTest(p.provider)}
                                             sx={actionButtonSx}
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
                                    variant="caption"
                                    component="p"
                                    color={warning.error ? "error.main" : "warning.main"}
                                 >
                                    {warning.text}
                                 </Typography>
                              ))}
                              {test && (
                                 <Typography
                                    variant="caption"
                                    component="p"
                                    color={test.verified ? "success.main" : "error.main"}
                                 >
                                    {test.message}
                                 </Typography>
                              )}
                           </Stack>
                        </Box>
                     );
                  })}
               </Box>
            )}
         </Stack>

         <Divider />

         {/* ── Dynamic Courier Providers ─────────────────────── */}
         <Stack spacing={1.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
               <SectionHeader title="All Courier Providers" description="Add and manage manual and API couriers. Inactive couriers are hidden from new assignments." />
               {credentials && (
                  <Button variant="contained" size="small" sx={actionButtonSx}
                     onClick={() => setProviderModal({ provider: null, readOnly: false })}>
                     + Add Courier
                  </Button>
               )}
            </Stack>
            {providerError && <Typography variant="caption" color="error.main">{providerError}</Typography>}
            {dynamicProviders.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  No couriers yet.{credentials ? " Use + Add Courier to create one." : ""}
               </Typography>
            ) : (
               <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
                  {dynamicProviders.map((provider, index) => {
                     const expanded = expandedProvider === provider.id;
                     const dc: any = provider.deliveryConfig ?? {};
                     return (
                     <Box key={provider.id} sx={{ ...(index > 0 && { borderTop: "1px solid", borderColor: "divider" }) }}>
                        <Stack direction="row" spacing={1} alignItems="center"
                           justifyContent="space-between" flexWrap="wrap" useFlexGap
                           sx={{ px: 1.75, py: 1.25, cursor: "pointer" }}
                           onClick={() => setExpandedProvider(expanded ? null : provider.id)}>
                           <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ minWidth: 0 }}>
                              <Icon icon="solar:delivery-bold" size="18px" />
                              <Typography variant="subtitle2" fontWeight={600}>{provider.displayName || provider.name}</Typography>
                              <Chip size="small" variant="outlined" sx={chipSx}
                                 label={provider.integrationType === "API" ? `API · ${provider.adapterId}` : "Manual"} />
                              <Chip size="small" variant="outlined" sx={chipSx}
                                 label={provider.isActive ? "Active" : "Inactive"} />
                              {provider.integrationType === "API" && (
                                 <Typography variant="caption" color="text.secondary">
                                    {provider.lastTestAt ? `Last test ${provider.lastTestOk ? "passed" : "failed"}` : "Not tested"}
                                 </Typography>
                              )}
                           </Stack>
                           <Stack direction="row" spacing={0.75} alignItems="center">
                              {credentials && (
                                 <Button size="small" variant="outlined" sx={actionButtonSx}
                                    onClick={(e) => { e.stopPropagation(); setProviderModal({ provider, readOnly: false }); }}>
                                    Configure
                                 </Button>
                              )}
                              <Icon icon={expanded ? "solar:alt-arrow-up-bold" : "solar:alt-arrow-down-bold"} size="small" />
                           </Stack>
                        </Stack>
                        <Collapse in={expanded}>
                           <Stack spacing={1} sx={{ px: 1.75, pb: 1.5 }}>
                              <Typography variant="caption" color="text.secondary">
                                 Updated {new Date(provider.updatedAt).toLocaleDateString()}
                                 {provider.lastTestAt ? ` · Last connection test ${provider.lastTestOk ? "passed" : "failed"} ${new Date(provider.lastTestAt).toLocaleString()}` : ""}
                                 {provider.trackingEnabled ? " · Tracking enabled" : " · Tracking disabled"}
                                 {dc.insideDhakaCharge != null ? ` · Inside Dhaka ৳${dc.insideDhakaCharge}` : ""}
                                 {dc.outsideDhakaCharge != null ? ` · Outside Dhaka ৳${dc.outsideDhakaCharge}` : ""}
                                 {dc.codSupported ? " · COD supported" : ""}
                              </Typography>
                              {credentials && (
                                 <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                                    <Button size="small" variant="outlined" sx={actionButtonSx}
                                       onClick={() => setProviderModal({ provider, readOnly: true })}>View</Button>
                                    {provider.integrationType === "API" && provider.adapterId && (
                                       <Button size="small" variant="outlined" sx={actionButtonSx}
                                          disabled={testing === provider.adapterId}
                                          onClick={() => void runTest(provider.adapterId as string)}>
                                          {testing === provider.adapterId ? "Testing…" : "Test Connection"}
                                       </Button>
                                    )}
                                    <Button size="small" variant="outlined" sx={actionButtonSx}
                                       onClick={() => void toggleProviderActive(provider)}>
                                       {provider.isActive ? "Deactivate" : "Activate"}
                                    </Button>
                                    <Button size="small" variant="outlined" color="error" sx={actionButtonSx}
                                       onClick={() => void deleteProvider(provider)}>Delete</Button>
                                 </Stack>
                              )}
                           </Stack>
                        </Collapse>
                     </Box>
                     );
                  })}
               </Box>
            )}
         </Stack>

         <Divider />

         {/* ── Delivery Defaults ─────────────────────────────── */}
         <Stack spacing={1.5}>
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

         {/* ── Live Booking switches (Phase C2, admin only) ── */}
         <Stack spacing={1.5}>
            <SectionHeader
               title="Live API Booking"
               description="Booking is explicit per order and never happens on courier selection. All switches default off; only an administrator can change them."
            />
            {credentials === null ? (
               <Typography variant="caption" color="text.secondary">
                  Only an administrator can view or change live booking
                  switches.
               </Typography>
            ) : (
               <Stack spacing={1}>
                  {[
                     ["courierLiveBookingEnabled", "Global live booking", "Master switch for all API courier booking."],
                     ["courierBookingEnabledSteadfast", "Steadfast booking", "Allow live Steadfast bookings (requires configured credentials)."],
                     ["courierBookingEnabledPathao", "Pathao booking", "Allow live Pathao bookings (requires configured credentials)."],
                  ].map(([key, label, helper]) => (
                     <Stack
                        key={key}
                        direction="row"
                        spacing={1.5}
                        alignItems="center"
                        justifyContent="space-between"
                        sx={{ maxWidth: 440 }}
                     >
                        <Box>
                           <Typography variant="body2" fontWeight={600}>
                              {label}
                           </Typography>
                           <Typography variant="caption" color="text.secondary">
                              {helper}
                           </Typography>
                        </Box>
                        <CustomSwitch
                           checked={values.customConfig?.[key] === true}
                           onChange={(e: any) =>
                              onConfigChange(key, e.target.checked)
                           }
                        />
                     </Stack>
                  ))}
                  <Typography variant="caption" color="text.secondary">
                     Changes apply when Settings are saved. Enabling
                     booking creates real parcels and charges — verify
                     credentials and provider contracts first.
                  </Typography>
               </Stack>
            )}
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
               <Stack spacing={1.5} sx={{ pt: 1 }}>
                  <Stack spacing={0.5}>
                     <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                     >
                        <Typography variant="body2" fontWeight={600}>
                           Live API booking
                        </Typography>
                        <Chip
                           size="small"
                           variant="outlined"
                           label={status?.liveBookingEnabled ? "Enabled" : "Disabled"}
                           sx={chipSx}
                        />
                     </Stack>
                     {!status?.liveBookingEnabled && (
                        <Typography
                           variant="caption"
                           color="text.secondary"
                           component="p"
                        >
                           Booking stays disabled until the provider contracts
                           are verified against live merchant accounts.
                           Assignment records the courier name only.
                        </Typography>
                     )}
                     <Typography
                        variant="caption"
                        color="text.secondary"
                        component="p"
                     >
                        A complete stored credential set takes precedence over
                        environment variables (STEADFAST_* / PATHAO_*); the two
                        are never mixed. Base URLs are restricted to official
                        provider hosts.
                     </Typography>
                  </Stack>
                  <Box>
                     <Typography variant="body2" fontWeight={600} mb={0.5}>
                        Internal courier statuses
                     </Typography>
                     <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {COURIER_STATUSES.map((s) => (
                           <Chip
                              key={s}
                              size="small"
                              variant="outlined"
                              label={s}
                              sx={chipSx}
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
                        sx={actionButtonSx}
                     >
                        Open Reports — Courier tab
                     </Button>
                  </Box>
               </Stack>
            </Collapse>
         </Stack>

         <CourierProviderModal
            open={providerModal !== null}
            provider={providerModal?.provider ?? null}
            readOnly={providerModal?.readOnly}
            existingProviders={dynamicProviders}
            onSelectExisting={(existing) => setProviderModal({ provider: existing, readOnly: false })}
            onClose={() => setProviderModal(null)}
            onSaved={() => void loadProviders()}
         />
         <CourierCredentialModal
            open={configureProvider !== null}
            health={activeHealth}
            onClose={() => setConfigureProvider(null)}
            onSaved={() => void refreshAll()}
         />
      </Stack>
   );
}
