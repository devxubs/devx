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
import CourierCredentialModal, {
   type CourierProviderHealthView,
} from "./CourierCredentialModal";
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
   source?: "database" | "environment" | "none";
}

interface CourierStatusResponse {
   providers: ProviderStatus[];
   liveBookingEnabled: boolean;
   note: string;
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

const SOURCE_CHIP: Record<string, string> = {
   database: "Stored in app",
   environment: "Server environment",
   none: "Not stored",
};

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

// Courier Settings (Phase 1 redesign, 2026-12-06; Phase 2
// credential management, 2026-12-06).
//
// One status fetch drives the whole tab: the Connection
// Overview counts and the per-provider cards below render the
// SAME response, so each provider appears exactly once.
// Administrators additionally load the credentials health
// projection (a second, admin-only fetch — non-admin settings
// users get a 403 there and simply see this Phase 1 page).
// Stored credentials are encrypted on the server; this page
// only ever sees key names, booleans and timestamps — never a
// secret value. Delivery Defaults keep their existing
// customConfig keys and behavior, and live booking stays
// disabled (D5) — "Configured" means a complete credential set
// exists, not that a connection was verified.
export default function CourierTab({ values, onConfigChange }: CourierTabProps) {
   const [status, setStatus] = useState<CourierStatusResponse | null>(null);
   const [statusFailed, setStatusFailed] = useState(false);
   const [credentials, setCredentials] =
      useState<CourierCredentialsResponse | null>(null);
   const [configureProvider, setConfigureProvider] = useState<string | null>(null);
   const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
   const [testing, setTesting] = useState<string | null>(null);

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
   const configuredCount = providers.filter((p) => p.configured).length;
   const healthByProvider = new Map(
      (credentials?.providers ?? []).map((entry) => [entry.provider, entry]),
   );
   const encryptionReady = credentials?.encryption.keyValid === true;
   const activeHealth = configureProvider
      ? (healthByProvider.get(configureProvider) ?? null)
      : null;

   return (
      <Stack spacing={3}>
         {/* ── Connection Overview ───────────────────────────── */}
         <Stack spacing={2}>
            <SectionHeader
               title="Connection Overview"
               description="Live status of the courier providers DevX POS integrates with. Administrators can store credentials in the app (encrypted on the server) or configure them through server environment variables — this page reports whether a complete set is present, never the values."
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
                           {(() => {
                              const health = healthByProvider.get(p.provider);
                              if (!credentials || !health) return null;
                              const test = testResults[p.provider];
                              return (
                                 <Stack spacing={1}>
                                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                       <Chip
                                          size="small"
                                          variant="outlined"
                                          label={SOURCE_CHIP[health.effectiveSource]}
                                          sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                                       />
                                       {health.stored.keyVersion === "previous" && (
                                          <Chip
                                             size="small"
                                             variant="outlined"
                                             label="Previous encryption key"
                                             sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                                          />
                                       )}
                                    </Stack>
                                    {health.stored.health === "undecryptable" && (
                                       <Typography variant="body2" color="error.main">
                                          The credentials stored in the app cannot be
                                          read (the server encryption key may have
                                          changed).
                                          {health.effectiveSource === "environment"
                                             ? " The server environment configuration is being used instead."
                                             : ""}{" "}
                                          Open Configure to replace them.
                                       </Typography>
                                    )}
                                    {health.stored.health === "incomplete" && (
                                       <Typography variant="body2" color="warning.main">
                                          The credentials stored in the app are
                                          incomplete — missing:{" "}
                                          {health.stored.missingKeys.join(", ")}.
                                          {health.effectiveSource === "environment"
                                             ? " The server environment configuration is being used instead."
                                             : ""}
                                       </Typography>
                                    )}
                                    {health.stored.health === "encryption-unavailable" && (
                                       <Typography variant="body2" color="warning.main">
                                          Stored credentials cannot be checked
                                          because the server encryption key is
                                          missing or invalid.
                                       </Typography>
                                    )}
                                    {!health.effectiveBaseUrlTrusted && (
                                       <Typography variant="body2" color="error.main">
                                          The configured API base URL (
                                          {health.effectiveBaseUrl}) is not an
                                          approved {p.label} host — outbound calls
                                          are blocked.
                                       </Typography>
                                    )}
                                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                       <Button
                                          size="small"
                                          variant="outlined"
                                          disabled={!encryptionReady}
                                          onClick={() => setConfigureProvider(p.provider)}
                                       >
                                          Configure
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
                                    {!encryptionReady && (
                                       <Typography variant="caption" color="text.secondary">
                                          Set COURIER_ENCRYPTION_KEY on the server
                                          to enable in-app credential storage.
                                       </Typography>
                                    )}
                                    {p.provider === "pathao" && (
                                       <Typography variant="caption" color="text.secondary">
                                          Test Connection checks the saved
                                          credentials — save first, then test.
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
                              );
                           })()}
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
                  <strong>Credentials:</strong> administrators can store them in
                  the app — encrypted on the server with COURIER_ENCRYPTION_KEY —
                  or set them through server environment variables
                  (STEADFAST_* / PATHAO_*). A complete stored set takes
                  precedence; the environment is the fallback, and the two are
                  never mixed. The status shown above returns key names and
                  booleans only — secret values never appear in any response,
                  page, or log. API base URLs are restricted to the official
                  provider hosts; arbitrary URLs are rejected.
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  <strong>Test connection:</strong> available for Pathao —
                  save the credentials first, then test the saved set from the
                  provider card. Steadfast has no verification endpoint in its
                  unverified contract, so no live check is offered for it (D5).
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

         <CourierCredentialModal
            open={configureProvider !== null}
            health={activeHealth}
            onClose={() => setConfigureProvider(null)}
            onSaved={() => void refreshAll()}
         />
      </Stack>
   );
}
