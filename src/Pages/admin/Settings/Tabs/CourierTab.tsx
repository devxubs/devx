"use client";

import React, { useEffect, useRef, useState } from "react";
import {
   Box,
   Button,
   Chip,
   CircularProgress,
   Collapse,
   Divider,
   MenuItem,
   Stack,
   TextField,
   Tooltip,
   Typography,
   useMediaQuery,
   useTheme,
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
   isApiRegistryName,
   registryAdapterId,
   isBlockedCourierName,
   COURIER_REGISTRY_NAMES,
   API_REGISTRY_ADAPTER_IDS,
   API_PROVIDER_CAPABILITY_LABELS,
   warehousePickupView,
   providerChargeQuoteView,
   providerTrackingView,
   eligibleActiveConfiguredProviders,
   canDeleteUnconfiguredProvider,
} from "@src/lib/courierSubmission";
import { toast } from "sonner";
import CustomModal from "@src/components/Modal";
import DateRangePickerCustom from "@src/components/DateRange";
import CourierProviderModal, { type CourierProviderView } from "./CourierProviderModal";
import dynamic from "next/dynamic";
import type { ApexOptions } from "apexcharts";
import CustomCard from "@src/components/CustomCard";
import CustomTable from "@src/components/Table";

// Dashboard chart pattern (YearlySalesChart / SalesByGender):
// react-apexcharts loaded client-only.
const ReactApexChart = dynamic(() => import("react-apexcharts"), { ssr: false });

export interface CourierProviderEdit {
   invoicePrefix: string;
   originalInvoicePrefix: string;
   deliveryConfig: any;
   providerName: string;
}

interface CourierTabProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
   providerEdits: Record<string, CourierProviderEdit>;
   onProviderEditChange: (provider: CourierProviderView, invoicePrefix: string) => void;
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
   bookingEnabled?: boolean;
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

/** Compact row action (Configure / Edit / Test Connection). */
const actionButtonSx = {
   height: 28,
   px: 1.25,
   fontSize: 12.5,
   textTransform: "none",
} as const;

/** Header action with a leading icon (Activity Logs / Add Courier):
 *  consistent icon size, icon-to-label gap, padding and focus ring
 *  via MUI startIcon instead of inline icon + text spacing. */
const iconActionButtonSx = {
   height: 32,
   px: 1.75,
   fontSize: 13,
   fontWeight: 600,
   textTransform: "none",
   whiteSpace: "nowrap",
   "& .MuiButton-startIcon": {
      mr: 0.75,
      ml: 0,
      display: "inline-flex",
      alignItems: "center",
   },
   "&:focus-visible": {
      outline: "2px solid",
      outlineColor: "primary.main",
      outlineOffset: 2,
   },
} as const;

/** Activity Logs header action: same shared button style, with
 *  only the leading icon in the theme primary color. */
const activityLogsButtonSx = {
   ...iconActionButtonSx,
   "& .MuiButton-startIcon": {
      ...iconActionButtonSx["& .MuiButton-startIcon"],
      color: "primary.main",
   },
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
         text: `Stored credentials cannot be read (the server encryption key may have changed).${envFallback} Use Configure to replace them.`,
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
                  Set it in the server environment and restart. Env-configured providers are unaffected.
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
/**
 * Provider-specific settings only. Invoice Prefix stays
 * per-provider: it is merchant-account/provider identity (the
 * reference system also sets it per provider), and one global
 * prefix could collide across providers. Shared defaults
 * (weight, note, item description) are centralized in General
 * Courier Settings below; legacy per-provider values in
 * deliveryConfig are still honored at booking time.
 */
function ProviderSettingsForm({
   provider,
   edit,
   onEditChange,
}: {
   provider: CourierProviderView;
   edit?: CourierProviderEdit;
   onEditChange: (provider: CourierProviderView, invoicePrefix: string) => void;
}) {
   const dc: any = provider.deliveryConfig ?? {};
   // Controlled by the Settings page: edits live in the parent
   // form state, survive panel/tab switching, and are written
   // by the main Settings Save — no per-accordion save button
   // and no autosave on open/close/change.
   const invoicePrefix = edit?.invoicePrefix ?? dc.invoicePrefix ?? "";
   return (
      <Stack spacing={1.25} sx={{ pt: 1 }}>
         <SettingsField label="Invoice Prefix" helper="Tokens: {order_date}, {id_mask}">
            <TextField size="small" fullWidth value={invoicePrefix}
               onChange={(e) => onEditChange(provider, e.target.value)} />
         </SettingsField>
      </Stack>
   );
}

const ACTIVITY_CATEGORY_OPTIONS = [
   { value: "all", name: "All categories" },
   { value: "shipment", name: "Shipment" },
   { value: "assignment", name: "Assignment" },
   { value: "provider", name: "Provider" },
   { value: "automation", name: "Automation" },
   { value: "recommendation", name: "Recommendation" },
   { value: "switch", name: "Switches" },
   { value: "webhook", name: "Webhook" },
   { value: "settings", name: "Settings" },
   { value: "other", name: "Other" },
];

export default function CourierTab({ values, onConfigChange, providerEdits, onProviderEditChange }: CourierTabProps) {
   const theme = useTheme();
   const [deletingProvider, setDeletingProvider] = useState<string | null>(null);
   const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
   const [status, setStatus] = useState<CourierStatusResponse | null>(null);
   const [statusFailed, setStatusFailed] = useState(false);
   const [credentials, setCredentials] =
      useState<CourierCredentialsResponse | null>(null);
   const [configureProvider, setConfigureProvider] = useState<string | null>(null);
   const [configureTarget, setConfigureTarget] = useState<CourierProviderView | null>(null);
   const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
   const [testing, setTesting] = useState<string | null>(null);
   const [dynamicProviders, setDynamicProviders] = useState<CourierProviderView[]>([]);
   const [warehouses, setWarehouses] = useState<any[] | null>(null);
   const [pickupLocations, setPickupLocations] = useState<any[] | null>(null);
   const [pickupUnavailable, setPickupUnavailable] = useState(false);
   const [pickupForm, setPickupForm] = useState<any>(null);
   const [pickupSaving, setPickupSaving] = useState(false);
   const [providerModal, setProviderModal] = useState<{ provider: CourierProviderView | null; readOnly: boolean } | null>(null);
   const [providerError, setProviderError] = useState<string | null>(null);
   const [expandedProvider, setExpandedProvider] = useState<string | null>(null);
   const [togglingProvider, setTogglingProvider] = useState<string | null>(null);
   // Table records and graph summary have fully independent
   // filter state, requests, loading and pagination: changing
   // one area never touches the other. Both reuse the existing
   // admin-only /api/courier/activity endpoint (its summary is
   // computed over the full filtered list, so the graph request
   // only needs limit=1 and ignores the returned entries).
   const [activity, setActivity] = useState<any[] | null>(null);
   const [activityTotal, setActivityTotal] = useState(0);
   const [activityTruncated, setActivityTruncated] = useState(false);
   const [activityFailed, setActivityFailed] = useState(false);
   const [activityLoading, setActivityLoading] = useState(false);
   const [activityOpen, setActivityOpen] = useState(false);
   const [activityCategory, setActivityCategory] = useState("all");
   const [activityProvider, setActivityProvider] = useState("");
   const [activityFrom, setActivityFrom] = useState("");
   const [activityTo, setActivityTo] = useState("");
   const activityRequestRef = useRef(0);
   const [graphSummary, setGraphSummary] = useState<any>(null);
   const [graphTotal, setGraphTotal] = useState(0);
   const [graphFailed, setGraphFailed] = useState(false);
   const [graphLoading, setGraphLoading] = useState(false);
   const [graphCategory, setGraphCategory] = useState("all");
   const [graphProvider, setGraphProvider] = useState("");
   const [graphFrom, setGraphFrom] = useState("");
   const [graphTo, setGraphTo] = useState("");
   const graphRequestRef = useRef(0);
   const activitySmallScreen = useMediaQuery(theme.breakpoints.down("sm"));
   type ActivityFilterNext = { category?: string; provider?: string; from?: string; to?: string };
   const activityParams = (
      filters: Required<ActivityFilterNext>, limit: number, offset: number,
   ) => {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (filters.category && filters.category !== "all") params.set("category", filters.category);
      if (filters.provider) params.set("provider", filters.provider);
      if (filters.from) params.set("from", new Date(`${filters.from}T00:00:00`).toISOString());
      if (filters.to) params.set("to", new Date(`${filters.to}T23:59:59.999`).toISOString());
      return params;
   };
   // Table only: records + pagination, never the graph summary.
   const loadActivity = async (offset = 0, next?: ActivityFilterNext) => {
      const filters = {
         category: next?.category ?? activityCategory,
         provider: next?.provider ?? activityProvider,
         from: next?.from ?? activityFrom,
         to: next?.to ?? activityTo,
      };
      const requestId = ++activityRequestRef.current;
      setActivityLoading(true);
      try {
         const res = await fetch(`/api/courier/activity?${activityParams(filters, 20, offset).toString()}`);
         if (!res.ok) throw new Error("activity failed");
         const data = await res.json();
         if (activityRequestRef.current !== requestId) return;
         setActivity((prev) => offset === 0 ? data.entries : [...(prev ?? []), ...data.entries]);
         setActivityTotal(data.total ?? 0);
         setActivityTruncated(data.truncated === true);
         setActivityFailed(false);
      } catch {
         if (activityRequestRef.current === requestId) setActivityFailed(true);
      } finally {
         if (activityRequestRef.current === requestId) setActivityLoading(false);
      }
   };
   // Graphs only: summary + graph total, never table records.
   const loadGraphActivity = async (next?: ActivityFilterNext) => {
      const filters = {
         category: next?.category ?? graphCategory,
         provider: next?.provider ?? graphProvider,
         from: next?.from ?? graphFrom,
         to: next?.to ?? graphTo,
      };
      const requestId = ++graphRequestRef.current;
      setGraphLoading(true);
      try {
         const res = await fetch(`/api/courier/activity?${activityParams(filters, 1, 0).toString()}`);
         if (!res.ok) throw new Error("activity graph failed");
         const data = await res.json();
         if (graphRequestRef.current !== requestId) return;
         setGraphSummary(data.summary ?? null);
         setGraphTotal(data.total ?? 0);
         setGraphFailed(false);
      } catch {
         if (graphRequestRef.current === requestId) setGraphFailed(true);
      } finally {
         if (graphRequestRef.current === requestId) setGraphLoading(false);
      }
   };
   const activityFiltersActive =
      activityCategory !== "all" || !!activityProvider || !!activityFrom || !!activityTo;
   const graphFiltersActive =
      graphCategory !== "all" || !!graphProvider || !!graphFrom || !!graphTo;
   const activityProviderOptions = [
      { value: "", name: "All providers" },
      ...[...new Set([
         "steadfast", "pathao", "redx", "ecourier", "taratari",
         ...dynamicProviders.map((p: any) => p.adapterId || p.name).filter(Boolean),
      ])].map((value) => ({ value, name: value })),
   ];
   // Shared control rendering only — state, requests and Clear
   // stay scoped to whichever area (graph or table) renders it.
   const activityFilterControls = (scope: {
      category: string; provider: string; from: string; to: string;
      filtersActive: boolean;
      onChange: (next: Required<ActivityFilterNext>) => void;
      onClear: () => void;
   }) => (
      <Stack direction="row" spacing={1} alignItems="center"
         flexWrap="wrap" useFlexGap justifyContent="flex-end">
         <Box sx={{ width: { xs: "100%", sm: 180 } }}>
            <CustomAutocomplete
               arrow size="small"
               options={ACTIVITY_CATEGORY_OPTIONS}
               getOptionLabel={(o: any) => o?.name || ""}
               isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
               value={ACTIVITY_CATEGORY_OPTIONS.find((o) => o.value === scope.category) || ACTIVITY_CATEGORY_OPTIONS[0]}
               onChange={(next: any) => scope.onChange({
                  category: next?.value ?? "all", provider: scope.provider,
                  from: scope.from, to: scope.to,
               })}
            />
         </Box>
         <Box sx={{ width: { xs: "100%", sm: 180 } }}>
            <CustomAutocomplete
               arrow size="small"
               options={activityProviderOptions}
               getOptionLabel={(o: any) => o?.name || ""}
               isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
               value={activityProviderOptions.find((o) => o.value === scope.provider) || activityProviderOptions[0]}
               onChange={(next: any) => scope.onChange({
                  category: scope.category, provider: next?.value ?? "",
                  from: scope.from, to: scope.to,
               })}
            />
         </Box>
         <DateRangePickerCustom size="small" title="Select date range"
            value={[
               scope.from ? new Date(`${scope.from}T00:00:00`) : null,
               scope.to ? new Date(`${scope.to}T00:00:00`) : null,
            ]}
            onChange={([start, end]) => {
               const fmt = (d: Date | null) => d
                  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
                  : "";
               scope.onChange({
                  category: scope.category, provider: scope.provider,
                  from: fmt(start), to: fmt(end),
               });
            }} />
         {scope.filtersActive && (
            <Button size="small" variant="outlined" sx={actionButtonSx}
               onClick={scope.onClear}>
               Clear filters
            </Button>
         )}
      </Stack>
   );


   const loadPickupLocations = async () => {
      const r = await fetch("/api/courier/pickup-locations");
      const d = await r.json().catch(() => null);
      setPickupUnavailable(!r.ok);
      setPickupLocations(Array.isArray(d?.pickupLocations) ? d.pickupLocations : []);
   };
   const savePickupLocation = async () => {
      if (!pickupForm || pickupSaving) return;
      setPickupSaving(true);
      try {
         const num = (v: any) => v === "" || v === null || v === undefined ? null : Number(v);
         const payload = { ...pickupForm, pathaoStoreId: num(pickupForm.pathaoStoreId), redxPickupStoreId: num(pickupForm.redxPickupStoreId), redxPickupAreaId: num(pickupForm.redxPickupAreaId), warehouseId: pickupForm.warehouseId || null };
         const res = await fetch(pickupForm.id ? `/api/courier/pickup-locations/${pickupForm.id}` : "/api/courier/pickup-locations", {
            method: pickupForm.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
         });
         const d = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(d?.error || "Could not save pickup location.");
         toast.success("Pickup location saved.");
         setPickupForm(null);
         await loadPickupLocations();
      } catch (err) { toast.error(err instanceof Error ? err.message : "Could not save pickup location."); }
      finally { setPickupSaving(false); }
   };
   const deletePickupLocation = async (loc: any) => {
      const res = await fetch(`/api/courier/pickup-locations/${loc.id}`, { method: "DELETE" });
      if (!res.ok) { const d = await res.json().catch(() => ({})); toast.error(d?.error || "Could not delete pickup location."); return; }
      toast.success("Pickup location deleted.");
      if (pickupForm?.id === loc.id) setPickupForm(null);
      await loadPickupLocations();
   };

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
      fetch("/api/courier/pickup-locations").then(async (r) => {
         const d = await r.json().catch(() => null);
         if (!r.ok) { setPickupUnavailable(true); setPickupLocations([]); return; }
         setPickupLocations(Array.isArray(d?.pickupLocations) ? d.pickupLocations : []);
      }).catch(() => { setPickupUnavailable(true); setPickupLocations([]); });
      fetch("/api/warehouses").then((r) => r.ok ? r.json() : null)
         .then((d) => setWarehouses(Array.isArray(d) ? d.filter((w: any) => !w.isDeleted) : []))
         .catch(() => setWarehouses([]));
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

   const refreshAll = async () => {
      await Promise.all([loadStatus(), loadCredentials(), loadProviders()]);
   };

   const toggleProviderActive = async (provider: CourierProviderView) => {
      if (togglingProvider) return;
      setTogglingProvider(provider.id);
      // Optimistic switch; restored on failure.
      setDynamicProviders((prev) => prev.map((p) =>
         p.id === provider.id ? { ...p, isActive: !provider.isActive } : p));
      try {
         const res = await fetch(`/api/courier/providers/${provider.id}`, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isActive: !provider.isActive }),
         });
         if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            setDynamicProviders((prev) => prev.map((p) =>
               p.id === provider.id ? { ...p, isActive: provider.isActive } : p));
            toast.error(d?.error || "Could not update courier status.");
            return;
         }
         toast.success(`${provider.name} ${provider.isActive ? "deactivated" : "activated"}.`);
         void loadProviders();
      } catch {
         setDynamicProviders((prev) => prev.map((p) =>
            p.id === provider.id ? { ...p, isActive: provider.isActive } : p));
         toast.error("Could not update courier status.");
      } finally {
         setTogglingProvider(null);
      }
   };

   // Unconfigured providers only (button hidden otherwise and
   // the API blocks configured/referenced providers). No
   // confirmation modal and no success toast: the row simply
   // disappears; failures stay visible inline on the provider.
   const deleteProvider = async (provider: CourierProviderView) => {
      if (deletingProvider) return;
      setDeletingProvider(provider.id);
      setDeleteError(null);
      try {
         const res = await fetch(`/api/courier/providers/${provider.id}`, { method: "DELETE" });
         if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            setDeleteError({ id: provider.id, message: d?.error || "Could not delete courier." });
            return;
         }
         setDynamicProviders((prev) => prev.filter((x) => x.id !== provider.id));
         if (expandedProvider === provider.id) setExpandedProvider(null);
         void loadProviders();
         void loadStatus();
      } catch {
         setDeleteError({ id: provider.id, message: "Could not delete courier." });
      } finally {
         setDeletingProvider(null);
      }
   };

   // A registry courier added before its API adapter existed
   // (e.g. REDX as manual) can be converted in place: same row,
   // same name/history, now API with its adapter. Starts
   // unconfigured/inactive until credentials are saved.
   const convertToApi = async (provider: CourierProviderView) => {
      const adapterId = registryAdapterId(provider.name);
      if (!adapterId) return;
      try {
         const res = await fetch(`/api/courier/providers/${provider.id}`, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ integrationType: "API", adapterId, isActive: false }),
         });
         const d = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(d?.error || "Could not enable the API integration.");
         toast.success(`${provider.name} API integration enabled — configure credentials to activate.`);
         await loadProviders();
         setConfigureTarget({ ...provider, integrationType: "API", adapterId, isActive: false });
         setConfigureProvider(adapterId);
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Could not enable the API integration.");
      }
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
         toast[data?.verified ? "success" : "error"](data?.message || data?.error || "Connection test did not complete.");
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
   // Default Courier: only user-added, active, configured providers.
   // API-blocked providers are hidden from active Settings
   // selection (owner cleanup 2026-12-10). Existing database
   // rows/history are untouched — only display/selection hides.
   const visibleProviders = dynamicProviders.filter(
      (p) => !isBlockedCourierName(p.name),
   );
   const defaultCourierOptions = visibleProviders
      .filter((p) => p.isActive && (p.integrationType !== "API" ||
         Boolean(providers.find((sp) => sp.provider === p.adapterId)?.configured)))
      .map((p) => p.name);
   // Quote/tracking sections present only providers that are
   // added, active and configured (existing status state).
   // Historical shipment/activity records stay untouched.
   const eligibleProviders = eligibleActiveConfiguredProviders(visibleProviders, providers);
   const chargeQuoteRows = providerChargeQuoteView(eligibleProviders);
   const trackingRows = providerTrackingView(eligibleProviders);
   const healthByProvider = new Map(
      (credentials?.providers ?? []).map((entry) => [entry.provider, entry]),
   );
   const encryptionReady = credentials?.encryption.keyValid === true;
   const overview = [
      { label: "Registered providers", value: COURIER_REGISTRY_NAMES.length, caption: "" },
      { label: "Supported API providers", value: Object.keys(API_REGISTRY_ADAPTER_IDS).length, caption: "" },
      { label: "Configured", value: status ? providers.filter((x) => x.configured).length : null, caption: "" },
      { label: "Connection verified", value: visibleProviders.filter((x) => x.verificationCurrent === true).length, caption: "" },
      { label: "Enabled for booking", value: status ? providers.filter((x) => x.bookingEnabled && status.liveBookingEnabled).length : null, caption: status?.liveBookingEnabled ? "Global + provider switch on" : "Global live booking is off" },
   ];
   const activeHealth = configureProvider
      ? (healthByProvider.get(configureProvider) ?? null)
      : null;

   return (
      <Stack spacing={2.5}>
         <Stack spacing={1.5} id="courier-overview">
            <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" useFlexGap>
               <SectionHeader title="Overview" />
               <Button size="small" variant="outlined" sx={activityLogsButtonSx}
                  startIcon={<Icon icon="solar:history-bold-duotone" size="18px" />}
                  onClick={() => { setActivityOpen(true); void loadActivity(0); void loadGraphActivity(); }}>
                  Activity Logs
               </Button>
            </Stack>
            {statusFailed && (
               <Typography variant="caption" color="error.main">Provider status could not be loaded — counts below may be incomplete.</Typography>
            )}
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
               {overview.map((card) => (
                  <Box key={card.label} sx={{ flex: "1 1 150px", maxWidth: 220, border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.75, py: 1.5 }}>
                     <Typography variant="caption" color="text.secondary" fontWeight={600}>{card.label}</Typography>
                     <Typography variant="h5" fontWeight={700} lineHeight={1.2}>{card.value ?? "—"}</Typography>
                     {card.caption && <Typography variant="caption" color="text.secondary">{card.caption}</Typography>}
                  </Box>
               ))}
            </Box>
         </Stack>

         <Divider />

         {/* ── Dynamic Courier Providers ─────────────────────── */}
         <Stack spacing={1.5} id="courier-providers">
            <Stack direction="row" justifyContent="space-between" alignItems="center">
               <SectionHeader title="Courier Providers" />
               {credentials && (
                  <Button variant="contained" size="small" sx={iconActionButtonSx}
                     startIcon={<Icon icon="solar:add-circle-bold" size="18px" style={{ color: "inherit" }} />}
                     onClick={() => setProviderModal({ provider: null, readOnly: false })}>
                     Add Courier
                  </Button>
               )}
            </Stack>
            {credentials && !encryptionReady && (
               <Typography variant="caption" color="warning.main">
                  Credential storage is unavailable: set COURIER_ENCRYPTION_KEY on the server and restart.
               </Typography>
            )}
            {visibleProviders.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  No couriers yet.{credentials ? " Use Add Courier to create one." : ""}
               </Typography>
            ) : (
               <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
                  {visibleProviders.map((provider, index) => {
                     const expanded = expandedProvider === provider.id;
                     const isApi = provider.integrationType === "API";
                     const configured = isApi &&
                        Boolean(providers.find((p) => p.provider === provider.adapterId)?.configured);
                     // Non-API providers have nothing to configure;
                     // their switch controls assignment availability.
                     const switchEnabled = !isApi || configured;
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
                              <Typography variant="caption" color={configured ? "success.main" : "text.secondary"} fontWeight={600}>
                                 {isApi ? (configured ? "Configured" : "Not Configured") : "No API"}
                              </Typography>
                              <Chip size="small" variant="outlined"
                                 color={provider.isActive ? "success" : "default"}
                                 label={provider.isActive ? "Active" : "Inactive"} />
                              {isApi && (
                                 <Chip size="small" variant="outlined"
                                    color={provider.verificationCurrent ? "success" : provider.lastTestAt ? "warning" : "default"}
                                    label={provider.verificationCurrent ? "Connection verified" : provider.lastTestOk ? "Verification stale — retest" : provider.lastTestAt ? "Last test failed" : "Not verified"} />
                              )}
                           </Stack>
                           <Stack direction="row" spacing={1} alignItems="center">
                              {credentials && (
                                 <span onClick={(e) => e.stopPropagation()}>
                                    <CustomSwitch
                                       checked={provider.isActive}
                                       disabled={togglingProvider === provider.id || !switchEnabled}
                                       onChange={() => void toggleProviderActive(provider)}
                                    />
                                 </span>
                              )}
                              <Icon icon={expanded ? "solar:alt-arrow-up-bold" : "solar:alt-arrow-down-bold"} size="small" />
                           </Stack>
                        </Stack>
                        <Collapse in={expanded}>
                           <Stack spacing={1} sx={{ px: 1.75, pb: 1.5 }}>
                              <Typography variant="caption" color="text.secondary">
                                 {isApi ? "API courier" : "No API integration — assignment only"}
                                 {provider.lastTestAt ? ` · Last test ${provider.lastTestOk ? "passed" : "failed"} ${new Date(provider.lastTestAt).toLocaleString()}` : " · Never tested"}
                                 {dc.invoicePrefix ? ` · Prefix ${dc.invoicePrefix}` : ""}
                              </Typography>
                              {isApi && provider.adapterId && (
                                 <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                    {(API_PROVIDER_CAPABILITY_LABELS[provider.adapterId] ?? []).map((cap) => (
                                       <Chip key={cap} size="small" variant="outlined" label={cap} />
                                    ))}
                                 </Stack>
                              )}
                              {isApi && !configured && (
                                 <Typography variant="caption" color="text.secondary">
                                    Configure credentials to activate.
                                 </Typography>
                              )}
                              {credentials && (
                                 <ProviderSettingsForm key={provider.id}
                                    provider={provider} edit={providerEdits[provider.id]}
                                    onEditChange={onProviderEditChange} />
                              )}
                              {deleteError?.id === provider.id && (
                                 <Typography variant="caption" color="error.main">{deleteError.message}</Typography>
                              )}
                              {credentials && (
                                 <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap justifyContent="flex-end">
                                    {provider.integrationType !== "API" && isApiRegistryName(provider.name) && (
                                       <Button size="small" variant="outlined" sx={actionButtonSx}
                                          onClick={() => void convertToApi(provider)}>Enable API</Button>
                                    )}
                                    {provider.integrationType === "API" && provider.adapterId && (
                                       <Button size="small" variant="outlined" sx={actionButtonSx}
                                          disabled={testing === provider.adapterId}
                                          onClick={() => void runTest(provider.adapterId as string)}>
                                          {testing === provider.adapterId ? "Testing…" : "Test Connection"}
                                       </Button>
                                    )}
                                    {provider.integrationType === "API" && provider.adapterId && (
                                       <Button size="small" variant="outlined" sx={actionButtonSx}
                                          onClick={() => {
                                             setConfigureTarget(provider);
                                             setConfigureProvider(provider.adapterId);
                                          }}>Configure</Button>
                                       )}
                                    {canDeleteUnconfiguredProvider(provider, status ? providers : null) && (
                                       <Button size="small" variant="outlined" color="error" sx={actionButtonSx}
                                          disabled={deletingProvider === provider.id}
                                          onClick={() => void deleteProvider(provider)}>
                                          {deletingProvider === provider.id ? "Deleting…" : "Delete"}
                                       </Button>
                                    )}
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
         <Stack spacing={1.5} id="courier-general">
            <SectionHeader
               title="General Courier Settings"

            />
            <Typography variant="caption" fontWeight={700} color="text.secondary">MODULE</Typography>
            <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ maxWidth: 440 }}>
               <Box>
                  <Typography variant="body2" fontWeight={600}>Enable Courier Module</Typography>
                  <Typography variant="caption" color="text.secondary">
                     Off: API booking disabled; assignment still available.
                  </Typography>
               </Box>
               <CustomSwitch
                  checked={values.customConfig?.courierModuleEnabled !== false}
                  onChange={(e: any) => onConfigChange("courierModuleEnabled", e.target.checked)}
               />
            </Stack>
            <Typography variant="caption" fontWeight={700} color="text.secondary">DEFAULTS</Typography>
            <SettingsField
               label="Default Courier"
               helper="Bulk dialog pre-selection."
            >
               <CustomAutocomplete
                  arrow
                  size="small"
                  options={defaultCourierOptions}
                  value={defaultCourierOptions.includes(defaultName) ? defaultName : null}
                  placeholder={defaultCourierOptions.length === 0 ? "No active configured courier" : "Select courier"}
                  onChange={(next: any) => {
                     onConfigChange("defaultCourierName", (next ?? "").trim());
                  }}
               />
            </SettingsField>
            <SettingsField
               label="Default Courier Status"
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
            <Typography variant="caption" fontWeight={700} color="text.secondary">BOOKING DEFAULTS</Typography>
            <SettingsField label="Default Courier Note">
               <TextField size="small" fullWidth value={values.customConfig?.defaultCourierNote ?? ""}
                  onChange={(e) => onConfigChange("defaultCourierNote", e.target.value)}
                  inputProps={{ maxLength: 480 }} />
            </SettingsField>
            <SettingsField label="Default Parcel Weight (kg)" helper="0.5–10 kg">
                  <TextField size="small" fullWidth type="number"
                     value={values.customConfig?.defaultParcelWeightKg ?? ""}
                     onChange={(e) => onConfigChange("defaultParcelWeightKg", e.target.value === "" ? null : Number(e.target.value))}
                     inputProps={{ min: 0.5, max: 10, step: 0.1 }} />
               </SettingsField>
               <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between" sx={{ maxWidth: 440 }}>
                  <Box>
                     <Typography variant="body2" fontWeight={600}>Send Item Description</Typography>
                     <Typography variant="caption" color="text.secondary">Product names in bookings.</Typography>
                  </Box>
                  <CustomSwitch
                     checked={values.customConfig?.defaultSendItemDescription === true}
                     onChange={(e: any) => onConfigChange("defaultSendItemDescription", e.target.checked)}
                  />
               </Stack>
         </Stack>

         <Divider />


         {/* ── Live Booking switches (Phase C2, admin only) ── */}
         <Stack spacing={1.5} id="courier-live-booking">
            <SectionHeader
               title="Live API Booking"
               description="Booking is manual per order. All switches default off and are admin-controlled."
            />
            {credentials === null ? (
               <Typography variant="caption" color="text.secondary">
                  Admin only.
               </Typography>
            ) : (
               <Stack spacing={1}>
                  {([
                     ["courierLiveBookingEnabled", null, "Global live booking", "Master switch."],
                     ["courierBookingEnabledSteadfast", "steadfast", "Steadfast booking", ""],
                     ["courierBookingEnabledPathao", "pathao", "Pathao booking", ""],
                     ["courierBookingEnabledRedx", "redx", "REDX booking", ""],
                     ["courierBookingEnabledEcourier", "ecourier", "eCourier booking", ""],
                     ["courierBookingEnabledTaratari", "taratari", "Taratari Express booking", "Create-only: no status sync; manual resolution required."],
                  ] as [string, string | null, string, string][]).map(([key, adapterId, label, helper]) => {
                     const checked = values.customConfig?.[key] === true;
                     // Rule 9.3 presentation: server enforces on
                     // save + at booking; UI explains the missing
                     // requirement and prevents enabling until met
                     // (turning OFF is always allowed).
                     let missing: string[] = [];
                     if (adapterId) {
                        const row = visibleProviders.find(
                           (x) => x.adapterId === adapterId && x.integrationType === "API",
                        );
                        const health = healthByProvider.get(adapterId);
                        if (health?.effectiveConfigured !== true) missing.push("credentials not configured");
                        if (!row || row.isActive !== true) missing.push("provider not active");
                        if (row?.verificationCurrent !== true) missing.push("connection not verified for current configuration — run Test Connection");
                     }
                     const blocked = adapterId !== null && !checked && missing.length > 0;
                     return (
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
                              {adapterId && missing.length > 0
                                 ? ` Cannot enable yet: ${missing.join("; ")}.`
                                 : adapterId
                                   ? " Configured, active and connection-verified."
                                   : ""}
                           </Typography>
                        </Box>
                        <CustomSwitch
                           checked={checked}
                           disabled={blocked}
                           onChange={(e: any) =>
                              onConfigChange(key, e.target.checked)
                           }
                        />
                     </Stack>
                     );
                  })}
               </Stack>
            )}
         </Stack>

         <Divider />

         <Stack spacing={1.5} id="courier-pickup-warehouse">
            <SectionHeader title="Pickup & Warehouse" description="Pathao/REDX IDs are sent at booking; other providers: reference only. Missing required ID fails booking." />
            {pickupUnavailable && <Typography variant="caption" color="warning.main">Pickup locations unavailable — database update not applied.</Typography>}
            {pickupLocations === null ? (
               <Typography variant="caption" color="text.secondary">Loading pickup locations…</Typography>
            ) : pickupLocations.length === 0 ? (
               <Typography variant="caption" color="text.secondary">No pickup locations yet.</Typography>
            ) : pickupLocations.map((loc: any) => (
               <Box key={loc.id} sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5, maxWidth: 640 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                     <Typography variant="body2" fontWeight={600}>{loc.name}</Typography>
                     {loc.isDefault && <Chip size="small" label="Default pickup" />}
                     <Chip size="small" variant="outlined" label={loc.pathaoStoreId ? `Pathao store ${loc.pathaoStoreId}` : "Pathao store —"} />
                     <Chip size="small" variant="outlined" label={loc.redxPickupStoreId ? `REDX store ${loc.redxPickupStoreId}` : "REDX store —"} />
                     <Chip size="small" variant="outlined" label={loc.redxPickupAreaId ? `REDX area ${loc.redxPickupAreaId}` : "REDX area —"} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" component="p">
                     {[loc.contactPerson, loc.phone, loc.address, loc.area, loc.city, loc.district, loc.postcode].filter(Boolean).join(" · ") || "—"}
                  </Typography>
                  {credentials && (
                     <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                        <Button size="small" variant="outlined" sx={actionButtonSx} onClick={() => setPickupForm({ ...loc })}>Edit</Button>
                        <Button size="small" variant="outlined" color="error" sx={actionButtonSx} onClick={() => void deletePickupLocation(loc)}>Delete</Button>
                     </Stack>
                  )}
               </Box>
            ))}
            {credentials && !pickupForm && (
               <Box><Button size="small" variant="outlined" sx={actionButtonSx} onClick={() => setPickupForm({ name: "", contactPerson: "", phone: "", address: "", district: "", city: "", area: "", postcode: "", warehouseId: "", pathaoStoreId: "", redxPickupStoreId: "", redxPickupAreaId: "", isDefault: false })}>Add pickup location</Button></Box>
            )}
            {credentials && pickupForm && (
               <Stack spacing={1.5} sx={{ maxWidth: 440 }}>
                  {([["name","Name *"],["contactPerson","Contact person"],["phone","Phone"],["address","Address"],["district","District"],["city","City"],["area","Area"],["postcode","Postcode"],["pathaoStoreId","Pathao Store ID"],["redxPickupStoreId","REDX pickup store ID"],["redxPickupAreaId","REDX pickup area ID"]] as const).map(([field,label]) => (
                     <SettingsField key={field} label={label}>
                        <TextField size="small" fullWidth value={pickupForm[field] ?? ""} onChange={(e) => setPickupForm({ ...pickupForm, [field]: e.target.value })} />
                     </SettingsField>
                  ))}
                  <SettingsField label="Linked warehouse (optional)">
                     <TextField select size="small" fullWidth value={pickupForm.warehouseId ?? ""} onChange={(e) => setPickupForm({ ...pickupForm, warehouseId: e.target.value })}>
                        <MenuItem value="">— None —</MenuItem>
                        {(warehouses ?? []).map((w: any) => <MenuItem key={w.id} value={w.id}>{w.name}</MenuItem>)}
                     </TextField>
                  </SettingsField>
                  <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between">
                     <Typography variant="body2" fontWeight={600}>Default pickup location</Typography>
                     <CustomSwitch checked={pickupForm.isDefault === true} onChange={(e: any) => setPickupForm({ ...pickupForm, isDefault: e.target.checked })} />
                  </Stack>
                  <Stack direction="row" spacing={1}>
                     <Button size="small" variant="contained" sx={actionButtonSx} disabled={pickupSaving || !String(pickupForm.name || "").trim()} onClick={() => void savePickupLocation()}>{pickupSaving ? "Saving…" : "Save pickup location"}</Button>
                     <Button size="small" variant="outlined" sx={actionButtonSx} disabled={pickupSaving} onClick={() => setPickupForm(null)}>Cancel</Button>
                  </Stack>
               </Stack>
            )}
            <Typography variant="caption" color="text.secondary">Warehouses: {(warehouses ?? []).map((w: any) => w.name).join(", ") || "none recorded"}.</Typography>
         </Stack>

         <Divider />

         <Stack spacing={1.5} id="courier-cod-charges">
            <SectionHeader title="COD & Charges" description="Reference only — does not change totals." />
            <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1.75, maxWidth: 640 }}>
               <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                  <Icon icon="solar:banknote-2-bold" size="18px" />
                  <Typography variant="subtitle2" fontWeight={700}>COD reference</Typography>
                  <Chip size="small" variant="outlined" label="Informational" />
               </Stack>
               <SettingsField label="Default COD Charge (%)">
                  <TextField size="small" fullWidth type="number"
                     value={values.customConfig?.defaultCodChargePercent ?? ""}
                     onChange={(e) => onConfigChange("defaultCodChargePercent", e.target.value === "" ? null : Number(e.target.value))}
                     inputProps={{ min: 0, max: 100, step: 0.1 }} />
               </SettingsField>
            </Box>
            <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden", maxWidth: 640 }}>
               <Stack direction="row" spacing={1} alignItems="center" sx={{ px: 1.75, py: 1.25 }}>
                  <Icon icon="solar:delivery-bold" size="18px" />
                  <Typography variant="subtitle2" fontWeight={700}>Provider delivery-charge quotes</Typography>
               </Stack>
               {chargeQuoteRows.length === 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ px: 1.75, py: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
                     No active configured providers yet.
                  </Typography>
               )}
               {chargeQuoteRows.map((row) => (
                  <Stack key={row.adapterId} direction="row" spacing={1} alignItems="center"
                     sx={{ px: 1.75, py: 1, borderTop: "1px solid", borderColor: "divider" }}>
                     <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: row.chargeQuote === "supported" ? "success.main" : "text.disabled" }} />
                     <Typography variant="body2" fontWeight={600} sx={{ flex: 1 }}>{row.name}</Typography>
                     <Chip size="small" variant="outlined"
                        color={row.chargeQuote === "supported" ? "success" : "default"}
                        label={row.chargeQuote === "supported" ? "Quote supported" : "Unavailable"} />
                  </Stack>
               ))}
               <Typography variant="caption" color="text.secondary" component="p" sx={{ px: 1.75, py: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
                  Dhaka/return/exchange charges: unavailable.
               </Typography>
            </Box>
         </Stack>

         <Divider />

         <Stack spacing={1.5} id="courier-tracking-status">
            <SectionHeader title="Tracking & Status" />
            <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden", maxWidth: 720 }}>
               {trackingRows.length === 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ px: 1.75, py: 1.25 }}>
                     No active configured providers yet.
                  </Typography>
               )}
               {trackingRows.map((row, index) => (
                  <Stack key={row.adapterId} direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap
                     sx={{ px: 1.75, py: 1.25, ...(index > 0 && { borderTop: "1px solid", borderColor: "divider" }) }}>
                     <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: row.tracking === "supported" ? "success.main" : "text.disabled" }} />
                     <Typography variant="body2" fontWeight={600} sx={{ flex: 1, minWidth: 110 }}>{row.name}</Typography>
                     <Chip size="small" variant="outlined"
                        color={row.tracking === "supported" ? "success" : "default"}
                        label={row.tracking === "supported" ? "Tracking" : "No tracking"} />
                     <Chip size="small" variant="outlined"
                        color={row.sync === "unsupported" ? "default" : "info"}
                        label={row.sync === "webhook+polling" ? "Webhook + polling" : row.sync === "polling-only" ? "Polling only" : "No sync"} />
                     <Chip size="small" variant="outlined" label="ETA unavailable" />
                  </Stack>
               ))}
            </Box>
         </Stack>

         <Divider />
         <CustomModal open={activityOpen} onClose={() => setActivityOpen(false)} closeIcon size="lg"
            title="Courier Activity Logs"
            sx={{ width: { xs: "96%", sm: "94%", md: 1050 }, maxWidth: "96vw",
               maxHeight: "92dvh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* Vertical layout: header (CustomModal title/close) stays
                fixed above this single overflow-y scroll container;
                content stacks summary -> graphs -> table filters ->
                records -> Load more. No horizontal track/snap/nav. */}
            <Box sx={{
               flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden",
               scrollBehavior: "smooth", pr: 0.5, scrollbarWidth: "thin",
               "&::-webkit-scrollbar": { width: 6 },
               "&::-webkit-scrollbar-thumb": { borderRadius: 3, backgroundColor: "divider" },
            }}>
            <Stack spacing={2} sx={{ minWidth: 0 }}>
               <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="subtitle1" fontWeight={700}>Activity Overview</Typography>
                  <Chip size="small" variant="outlined" label={`${graphTotal} records`} />
                  <Chip size="small" variant="outlined" label="Partial coverage" />
               </Stack>
               <Stack spacing={0.75} sx={{ minWidth: 0 }}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">Graph filters</Typography>
                  {activityFilterControls({
                     category: graphCategory, provider: graphProvider,
                     from: graphFrom, to: graphTo,
                     filtersActive: graphFiltersActive,
                     onChange: (next) => {
                        setGraphCategory(next.category);
                        setGraphProvider(next.provider);
                        setGraphFrom(next.from);
                        setGraphTo(next.to);
                        void loadGraphActivity(next);
                     },
                     onClear: () => {
                        setGraphCategory("all");
                        setGraphProvider("");
                        setGraphFrom("");
                        setGraphTo("");
                        void loadGraphActivity({ category: "all", provider: "", from: "", to: "" });
                     },
                  })}
               </Stack>
               {graphFailed && (
                  <Stack direction="row" spacing={1} alignItems="center">
                     <Typography variant="body2" color="error">Could not load activity graphs (admin access required).</Typography>
                     <Button size="small" variant="outlined" sx={actionButtonSx} onClick={() => void loadGraphActivity()}>Retry</Button>
                  </Stack>
               )}
               {(() => {
                  const palette = [theme.palette.primary.main, theme.palette.warning.main, theme.palette.info.main, theme.palette.error.main, theme.palette.success.main];
                  const axis = { labels: { style: { colors: theme.palette.text.secondary, fontSize: "11px" } }, axisBorder: { show: false }, axisTicks: { show: false } };
                  const base: ApexOptions = {
                     chart: { toolbar: { show: false }, zoom: { enabled: false }, fontFamily: theme.typography.fontFamily },
                     dataLabels: { enabled: false },
                     grid: { strokeDashArray: 3, borderColor: theme.palette.divider },
                     legend: { show: false },
                     tooltip: { theme: theme.palette.mode },
                  };
                  const byDay = graphSummary?.byDay ?? [];
                  const byCategory = graphSummary?.byCategory ?? [];
                  const byProvider = graphSummary?.byProvider ?? [];
                  const hasSummary = !!graphSummary && graphTotal > 0;
                  const chartHeight = activitySmallScreen ? 170 : 230;
                  const breakdownHeight = activitySmallScreen ? 160 : 220;
                  if (!hasSummary) return (
                     <Typography variant="body2" color="text.secondary">
                        {graphLoading ? "Loading activity…" : graphFailed
                           ? "Could not load activity (admin access required)."
                           : graphFiltersActive
                              ? "No courier activity matches these filters."
                              : "No courier activity recorded yet."}
                     </Typography>
                  );
                  return (
                     <>
                        <CustomCard title="Volume" sx={{ p: 2, minWidth: 0, overflow: "hidden" }}>
                           <ReactApexChart type="area" height={chartHeight}
                              series={[{ name: "Activity", data: byDay.map((d: any) => d.count) }]}
                              options={{ ...base, colors: [palette[0]], stroke: { curve: "smooth", width: 2.5 },
                                 fill: { type: "gradient", gradient: { opacityFrom: 0.35, opacityTo: 0.02 } },
                                 xaxis: { ...axis, categories: byDay.map((d: any) => d.date.slice(5)) },
                                 yaxis: { ...axis, min: 0, forceNiceScale: true } }} />
                        </CustomCard>
                        <Box sx={{ display: "grid", gap: 1.5, minWidth: 0,
                           gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" } }}>
                           <CustomCard title="Categories" sx={{ p: 2, minWidth: 0, overflow: "hidden" }}>
                              <ReactApexChart type="donut" height={breakdownHeight}
                                 series={byCategory.map((r: any) => r.count)}
                                 options={{ ...base, colors: palette, labels: byCategory.map((r: any) => r.category),
                                    stroke: { width: 0 },
                                    plotOptions: { pie: { donut: { size: "62%" } } } }} />
                              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} justifyContent="center">
                                 {byCategory.map((r: any, i: number) => (
                                    <Stack key={r.category} direction="row" alignItems="center" spacing={0.5}>
                                       <Box width={8} height={8} borderRadius="50%" bgcolor={palette[i % palette.length]} />
                                       <Typography variant="caption" fontWeight={600} sx={{ textTransform: "capitalize" }}>{r.category} ({r.count})</Typography>
                                    </Stack>
                                 ))}
                              </Stack>
                           </CustomCard>
                           <CustomCard title="Providers" sx={{ p: 2, minWidth: 0, overflow: "hidden" }}>
                              <ReactApexChart type="bar" height={breakdownHeight}
                                 series={[{ name: "Activity", data: byProvider.map((r: any) => r.count) }]}
                                 options={{ ...base, colors: [palette[2]],
                                    plotOptions: { bar: { horizontal: true, borderRadius: 3, barHeight: "55%" } },
                                    xaxis: { ...axis, categories: byProvider.map((r: any) => r.provider), min: 0 },
                                    yaxis: axis }} />
                           </CustomCard>
                        </Box>
                     </>
                  );
               })()}
               <Stack spacing={1} sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" fontWeight={700}>Activity Records</Typography>
                  {activityFailed && (
                     <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" color="error">Could not load activity (admin access required).</Typography>
                        <Button size="small" variant="outlined" sx={actionButtonSx} onClick={() => void loadActivity(0)}>Retry</Button>
                     </Stack>
                  )}
                  {!activityFailed && (
                     <Box sx={{ height: { xs: 440, sm: 500 }, minWidth: 0, overflow: "hidden",
                        border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
                        <CustomTable
                           hideSearch
                           hideSharedFilterChips
                           loading={activityLoading}
                           rows={(activity ?? []).map((entry: any) => ({ ...entry }))}
                           // Built-in CustomTable filter slot (Filter.tsx
                           // customFilter render prop in the table toolbar).
                           // CustomTable has no typed courier category/provider
                           // FilterData fields and DataGrid column filters are
                           // disabled, so these controls live in that slot and
                           // drive the existing server-side activity params via
                           // local state (never the shared order filter store).
                           filter={() => activityFilterControls({
                              category: activityCategory, provider: activityProvider,
                              from: activityFrom, to: activityTo,
                              filtersActive: activityFiltersActive,
                              onChange: (next) => {
                                 setActivityCategory(next.category);
                                 setActivityProvider(next.provider);
                                 setActivityFrom(next.from);
                                 setActivityTo(next.to);
                                 void loadActivity(0, next);
                              },
                              onClear: () => {
                                 setActivityCategory("all");
                                 setActivityProvider("");
                                 setActivityFrom("");
                                 setActivityTo("");
                                 void loadActivity(0, { category: "all", provider: "", from: "", to: "" });
                              },
                           })}
                           columns={[
                              { field: "createdAt", headerName: "Date", width: 150,
                                 valueFormatter: (v: any) => v ? new Date(v).toLocaleString() : "—" },
                              { field: "label", headerName: "Activity", flex: 1, minWidth: 200,
                                 renderCell: (params: any) => (
                                    <Tooltip title={params.row.label ?? ""}>
                                       <Stack sx={{ minWidth: 0, py: 0.5 }}>
                                          <Typography variant="body2" noWrap>{params.row.label}</Typography>
                                          {(params.row.actor || params.row.providerStatus) && (
                                             <Typography variant="caption" color="text.secondary" noWrap>
                                                {[params.row.providerStatus, params.row.actor ? `by ${params.row.actor}` : ""].filter(Boolean).join(" · ")}
                                             </Typography>
                                          )}
                                       </Stack>
                                    </Tooltip>
                                 ) },
                              { field: "category", headerName: "Category", width: 120, chip: true,
                                 valueFormatter: (v: any) => v ?? "—" },
                              { field: "provider", headerName: "Provider", width: 120,
                                 valueFormatter: (v: any) => v ?? "—" },
                              { field: "reference", headerName: "Reference", width: 130,
                                 valueFormatter: (v: any) => v ?? "—" },
                              { field: "result", headerName: "Result", width: 110, chip: true,
                                 color: (params: any) => /fail|error|reject/i.test(String(params.value ?? "")) ? "error" : "success" },
                           ]}
                        />
                     </Box>
                  )}
                  {activity !== null && activity.length > 0 && (
                     <Stack direction="row" spacing={1.5} alignItems="center">
                        <Typography variant="caption" color="text.secondary">
                           {activity.length} of {activityTotal}{activityTruncated ? " (scanned window)" : ""}
                        </Typography>
                        {activity.length < activityTotal && (
                           <Button size="small" variant="outlined" sx={actionButtonSx} disabled={activityLoading}
                              onClick={() => void loadActivity(activity.length)}>
                              {activityLoading ? "Loading…" : "Load more"}
                           </Button>
                        )}
                     </Stack>
                  )}
               </Stack>
            </Stack>
            </Box>
         </CustomModal>

         <CourierProviderModal
            open={providerModal !== null}
            existingProviders={visibleProviders}
            onSelectExisting={(existing) => {
               setProviderModal(null);
               setExpandedProvider(existing.id);
               toast.info(`${existing.name} is already added.`);
            }}
            onClose={() => setProviderModal(null)}
            onSaved={() => void loadProviders()}
         />
         <CourierCredentialModal
            open={configureProvider !== null}
            health={activeHealth}
            onClose={() => setConfigureProvider(null)}
            onSaved={() => void refreshAll()}
            extraContent={configureTarget ? (<>
               {configureTarget.adapterId && (
                  <Box>
                     <Button size="small" variant="outlined" sx={actionButtonSx}
                        disabled={testing === configureTarget.adapterId}
                        onClick={() => void runTest(configureTarget.adapterId as string)}>
                        {testing === configureTarget.adapterId ? "Testing…" : "Test Connection"}
                     </Button>
                  </Box>
               )}
            </>) : undefined}
         />
      </Stack>
   );
}
