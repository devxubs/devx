"use client";

import React, { useEffect, useState } from "react";
import {
   Box,
   Button,
   Collapse,
   IconButton,
   InputAdornment,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomModal from "@src/components/Modal";
import SettingsField from "./SettingsField";
import { toast } from "sonner";

// Official provider API hosts (display only — the server enforces
// this same allowlist from src/lib/courier/baseUrl.ts, which is a
// server-only module and cannot be imported into the browser).
const TRUSTED_HOSTS: Record<string, string[]> = {
   steadfast: ["portal.packzy.com"],
   pathao: ["api-hermes.pathao.com", "courier-api-sandbox.pathao.com"],
   redx: ["openapi.redx.com.bd", "sandbox.redx.com.bd"],
   ecourier: ["backoffice.ecourier.com.bd", "staging.ecourier.com.bd"],
   taratari: ["taratariexpress.com.bd"],
};

// Courier credential configuration (Phase 2; Phase A UX, 2026-12-08).
//
// Workflow is Configure → Save → Test: this modal only SAVES.
// Testing happens afterwards, from the provider row, and only
// ever against the saved credentials — unsaved values in this
// form cannot be tested, and nothing here claims otherwise.
//
// Secret handling: fields are NEVER prefilled and every field is
// masked. A field left blank preserves the stored value; the
// helper text says only whether a value is currently set.
// Submitted values go to the admin-only PUT endpoint and are
// never echoed back.

export interface CourierProviderHealthView {
   provider: string;
   label: string;
   effectiveSource: "database" | "environment" | "none";
   effectiveConfigured: boolean;
   effectiveMissingKeys: string[];
   effectiveBaseUrl: string;
   effectiveBaseUrlTrusted: boolean;
   environment?: "sandbox" | "live" | "unknown";
   envSeedOnFirstSave?: boolean;
   maskedHints?: Record<string, string>;
   stored: {
      present: boolean;
      health: string;
      missingKeys: string[];
      keyVersion: "current" | "previous" | null;
      baseUrlTrusted: boolean | null;
      updatedAt: string | null;
      updatedByLabel: string | null;
   };
}

interface FieldSpec {
   key: string;
   label: string;
   /** Secret fields are never prefilled; blank preserves the stored value. */
   secret?: boolean;
}

// Key NAMES are public (documented in .env.example); values are
// never present in the browser.
export const PROVIDER_FIELDS: Record<string, FieldSpec[]> = {
   steadfast: [
      { key: "STEADFAST_API_KEY", label: "API Key", secret: true },
      { key: "STEADFAST_SECRET_KEY", label: "Secret Key", secret: true },
   ],
   pathao: [
      { key: "PATHAO_CLIENT_ID", label: "Client ID" },
      { key: "PATHAO_CLIENT_SECRET", label: "Client Secret", secret: true },
      { key: "PATHAO_USERNAME", label: "Username" },
      { key: "PATHAO_PASSWORD", label: "Password", secret: true },
      { key: "PATHAO_STORE_ID", label: "Store ID" },
   ],
   redx: [
      { key: "REDX_ACCESS_TOKEN", label: "API Access Token", secret: true },
   ],
   ecourier: [
      { key: "ECOURIER_API_KEY", label: "API Key", secret: true },
      { key: "ECOURIER_API_SECRET", label: "API Secret", secret: true },
      { key: "ECOURIER_USER_ID", label: "User ID" },
      { key: "ECOURIER_PACKAGE_CODE", label: "Package Code (assigned)" },
   ],
   taratari: [
      { key: "TARATARI_API_KEY", label: "API Key", secret: true },
      { key: "TARATARI_SECRET_KEY", label: "Secret Key", secret: true },
   ],
};

interface CourierCredentialModalProps {
   open: boolean;
   health: CourierProviderHealthView | null;
   onClose: () => void;
   onSaved: () => void;
   extraContent?: React.ReactNode;
}

export default function CourierCredentialModal({
   open,
   health,
   extraContent,
   onClose,
   onSaved,
}: CourierCredentialModalProps) {
   const [values, setValues] = useState<Record<string, string>>({});
   const [baseUrl, setBaseUrl] = useState("");
   const [visible, setVisible] = useState<Record<string, boolean>>({});
   const [advancedOpen, setAdvancedOpen] = useState(false);
   const [saving, setSaving] = useState(false);
   const [error, setError] = useState<string | null>(null);
   const [initialValues, setInitialValues] = useState<Record<string, string>>({});

   // Fresh, empty form on every open — no value is ever carried
   // over or prefilled, and Advanced starts collapsed.
   useEffect(() => {
      let cancelled = false;
      if (open && health?.provider) {
         setValues({});
         setInitialValues({});
         setBaseUrl("");
         setVisible({});
         setAdvancedOpen(false);
         setError(null);
         setSaving(false);
         // Load previously saved credentials into their fields
         // (admin-only endpoint; stored values only).
         fetch(`/api/courier/credentials?reveal=${health.provider}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
               if (cancelled) return;
               const loaded = (data?.values ?? {}) as Record<string, string>;
               setValues(loaded);
               setInitialValues(loaded);
            })
            .catch(() => {});
      }
      return () => {
         cancelled = true;
      };
   }, [open, health?.provider]);

   if (!health) return null;
   const provider = health.provider;
   const fields = PROVIDER_FIELDS[provider] ?? [];
   const undecryptable = health.stored.health === "undecryptable";
   const hosts = TRUSTED_HOSTS[provider] ?? [];

   const keyIsSet = (key: string): boolean => {
      if (
         health.stored.present &&
         (health.stored.health === "ok" || health.stored.health === "incomplete")
      ) {
         return !health.stored.missingKeys.includes(key);
      }
      return !health.effectiveMissingKeys.includes(key);
   };

   const clearForm = () => {
      setValues({});
      setInitialValues({});
      setBaseUrl("");
      setVisible({});
      setError(null);
   };

   const handleClose = () => {
      if (saving) return;
      clearForm();
      onClose();
   };

   const handleSave = async () => {
      if (saving) return;
      setError(null);
      if (undecryptable) {
         const missing = fields.filter((f) => !(values[f.key] ?? "").trim());
         if (missing.length > 0) {
            setError(
               `The stored credentials cannot be read, so nothing can be preserved — enter every field before saving (missing: ${missing.map((f) => f.label).join(", ")}).`,
            );
            return;
         }
      }
      const submitted: Record<string, string> = {};
      for (const field of fields) {
         const value = (values[field.key] ?? "").trim();
         // Only changed values are submitted; unchanged saved
         // values are preserved exactly as stored.
         if (value && value !== (initialValues[field.key] ?? "")) {
            submitted[field.key] = value;
         }
      }
      if (Object.keys(submitted).length === 0 && !baseUrl.trim()) {
         toast.info("No credential changes to save.");
         clearForm();
         onClose();
         return;
      }
      setSaving(true);
      try {
         const res = await fetch("/api/courier/credentials", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
               provider,
               values: submitted,
               ...(baseUrl.trim() ? { baseUrl: baseUrl.trim() } : {}),
            }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) {
            const missingNote = Array.isArray(data?.missing)
               ? ` Missing: ${data.missing.join(", ")}.`
               : "";
            throw new Error(`${data?.error || "Could not save credentials."}${missingNote}`);
         }
         // Close only after successful persistence; the parent
         // reloads provider + verification state from the server.
         onSaved();
         toast.success(
            data?.seededFromEnvironment
               ? "Credentials saved (environment values copied into the encrypted store). Run Test Connection to verify."
               : data?.verificationInvalidated
                 ? "Credentials saved. Run Test Connection to verify."
                 : "Credentials saved.",
         );
         clearForm();
         onClose();
      } catch (err) {
         const message =
            err instanceof Error ? err.message : "Could not save credentials.";
         setError(message);
         toast.error(message);
      } finally {
         setSaving(false);
      }
   };

   return (
      <CustomModal
         open={open}
         onClose={handleClose}
         title={
            `Configure ${health.label} API`
         }
         closeIcon
         size="md"
         sx={{ display: "flex", flexDirection: "column", maxHeight: "94vh" }}
      >
         <Box sx={{ overflowY: "auto", minHeight: 0 }}>
            <Stack spacing={2} sx={{ py: 1 }}>
               <Typography variant="body2" color="text.secondary">
                  {"Encrypted on the server before storage."}
               </Typography>
               <Typography variant="caption" color="text.secondary">
                  {undecryptable
                     ? "Status: stored credentials cannot be read"
                     : health.stored.present
                       ? "Status: credentials configured in app"
                       : health.effectiveConfigured
                         ? "Status: configured from server environment"
                         : "Status: not configured"}
               </Typography>
               <Typography variant="caption" color={health.environment === "live" ? "warning.main" : "text.secondary"}>
                  {health.environment === "sandbox"
                     ? "Environment: SANDBOX (from the configured base URL host) — bookings would not create real parcels."
                     : health.environment === "live"
                       ? "Environment: LIVE / production (from the configured base URL host) — bookings create real parcels when live booking is enabled."
                       : "Environment: unknown — the configured base URL host is not a recognised sandbox or production host."}
               </Typography>
               {health.envSeedOnFirstSave && !health.stored.present && (
                  <Typography variant="caption" color="warning.main">
                     These credentials currently come from the server
                     environment. Saving here copies the complete
                     environment set into the encrypted in-app store
                     (fields you leave blank keep their environment
                     values) — after that, the in-app copy wins and
                     later environment changes no longer apply.
                  </Typography>
               )}
               {health.provider === "taratari" && (
                  <Typography variant="caption" color="text.secondary">
                     Taratari Express is create-only: its official API
                     has no tracking/status, cancel, or return endpoint,
                     so booked shipments stay active until resolved
                     manually. Booking requires the recipient area name
                     for every order.
                  </Typography>
               )}

               {undecryptable && (
                  <Typography variant="caption" color="warning.main">
                     The stored credentials for {health.label} cannot be read
                     (the server encryption key may have changed). Saving
                     will replace them, so every field is required.
                  </Typography>
               )}
               {health.stored.health === "incomplete" && (
                  <Typography variant="caption" color="warning.main">
                     The stored credentials are incomplete — missing:{" "}
                     {health.stored.missingKeys.join(", ")}. Saving a complete
                     set will repair them.
                  </Typography>
               )}
               {fields.map((field) => (
                  <SettingsField
                     key={field.key}
                     width="full"
                     label={field.label}
                     helper={
                        field.secret
                           ? keyIsSet(field.key)
                              ? "Configured. Leave blank to keep it, or enter a new value to replace it."
                              : "Required. Validated with the provider before saving."
                           : keyIsSet(field.key)
                             ? "Saved value loaded. Edit to replace it; new values are validated with the provider before saving."
                             : "Required. Validated with the provider before saving."
                     }
                  >
                     <TextField
                        size="small"
                        fullWidth
                        value={values[field.key] ?? ""}
                        placeholder={
                           field.secret
                              ? keyIsSet(field.key)
                                 ? "Leave blank to keep current value"
                                 : `Enter ${field.label.toLowerCase()}`
                              : `Enter ${field.label.toLowerCase()}`
                        }
                        onChange={(e) => {
                           setError(null);
                           setValues((prev) => ({ ...prev, [field.key]: e.target.value }));
                        }}
                        type={
                           field.secret && !visible[field.key]
                              ? "password"
                              : "text"
                        }
                        autoComplete="off"
                        InputProps={{
                           endAdornment: field.secret ? (
                              <InputAdornment position="end">
                                 <IconButton
                                    size="small"
                                    edge="end"
                                    aria-label={visible[field.key] ? "Hide value" : "Show value"}
                                    onClick={() =>
                                       setVisible((prev) => ({
                                          ...prev,
                                          [field.key]: !prev[field.key],
                                       }))
                                    }
                                 >
                                    <Icon
                                       icon={visible[field.key] ? "solar:eye-bold" : "solar:eye-closed-bold"}
                                       size="18px"
                                    />
                                 </IconButton>
                              </InputAdornment>
                           ) : undefined,
                        }}
                     />
                  </SettingsField>
               ))}

               {/* ── Advanced Settings (collapsed) ─────────────── */}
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
                     <Typography variant="subtitle2" fontWeight={700}>
                        Advanced Settings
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
                     <Box sx={{ pt: 1 }}>
                        <SettingsField
                           width="full"
                           label="API Base URL (optional)"
                           helper={`Official hosts only: ${hosts.join(", ")}. Current: ${health.effectiveBaseUrl}. Blank keeps it.`}
                        >
                           <TextField
                              size="small"
                              fullWidth
                              value={baseUrl}
                              placeholder={health.effectiveBaseUrl}
                              onChange={(e) => {
                                 setError(null);
                                 setBaseUrl(e.target.value);
                              }}
                              autoComplete="off"
                           />
                        </SettingsField>
                     </Box>
                  </Collapse>
               </Stack>

               {health.stored.present && health.stored.updatedAt && (
                  <Typography variant="caption" color="text.secondary">
                     Last saved {new Date(health.stored.updatedAt).toLocaleString()}
                     {health.stored.updatedByLabel
                        ? ` by ${health.stored.updatedByLabel}`
                        : ""}
                     {health.stored.keyVersion === "previous"
                        ? " · stored under the previous encryption key"
                        : ""}
                  </Typography>
               )}
               {error && (
                  <Typography variant="caption" color="error" role="alert">
                     {error}
                  </Typography>
               )}
               {extraContent}
            </Stack>
         </Box>
         <Stack
            direction="row"
            spacing={1.5}
            justifyContent="flex-end"
            alignItems="center"
            sx={{ pt: 2 }}
         >
            <Button variant="outlined" size="small" onClick={handleClose} disabled={saving}>
               Cancel
            </Button>
            <Button
               variant="contained"
               size="small"
               onClick={handleSave}
               disabled={saving}
            >
               {saving ? "Saving…" : "Save Connection"}
            </Button>
         </Stack>
      </CustomModal>
   );
}
