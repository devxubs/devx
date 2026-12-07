"use client";

import React, { useEffect, useState } from "react";
import {
   Alert,
   Box,
   Button,
   IconButton,
   InputAdornment,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomModal from "@src/components/Modal";
import SettingsField from "./SettingsField";

// Official provider API hosts (display only — the server enforces
// this same allowlist from src/lib/courier/baseUrl.ts, which is a
// server-only module and cannot be imported into the browser).
const TRUSTED_HOSTS: Record<string, string[]> = {
   steadfast: ["portal.packzy.com"],
   pathao: ["api-hermes.pathao.com", "courier-api-sandbox.pathao.com"],
};

// Courier credential configuration (Phase 2).
//
// Workflow is Configure → Save → Test: this modal only SAVES.
// Testing happens afterwards, from the provider card, and only
// ever against the saved credentials — unsaved values in this
// form cannot be tested, and nothing here claims otherwise.
//
// Secret handling: fields are NEVER prefilled. A field left
// blank preserves the stored value; the helper text says only
// whether a value is currently set. Submitted values go to the
// admin-only PUT endpoint and are never echoed back.

export interface CourierProviderHealthView {
   provider: string;
   label: string;
   effectiveSource: "database" | "environment" | "none";
   effectiveConfigured: boolean;
   effectiveMissingKeys: string[];
   effectiveBaseUrl: string;
   effectiveBaseUrlTrusted: boolean;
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
   secret: boolean;
   placeholder: string;
}

// Key NAMES are public (documented in .env.example); values are
// never present in the browser.
const PROVIDER_FIELDS: Record<string, FieldSpec[]> = {
   steadfast: [
      { key: "STEADFAST_API_KEY", label: "API Key", secret: true, placeholder: "Steadfast API key" },
      { key: "STEADFAST_SECRET_KEY", label: "Secret Key", secret: true, placeholder: "Steadfast secret key" },
   ],
   pathao: [
      { key: "PATHAO_CLIENT_ID", label: "Client ID", secret: false, placeholder: "Pathao client ID" },
      { key: "PATHAO_CLIENT_SECRET", label: "Client Secret", secret: true, placeholder: "Pathao client secret" },
      { key: "PATHAO_USERNAME", label: "Username", secret: false, placeholder: "Merchant account username" },
      { key: "PATHAO_PASSWORD", label: "Password", secret: true, placeholder: "Merchant account password" },
      { key: "PATHAO_STORE_ID", label: "Store ID", secret: false, placeholder: "Approved store ID" },
   ],
};

interface CourierCredentialModalProps {
   open: boolean;
   health: CourierProviderHealthView | null;
   onClose: () => void;
   onSaved: () => void;
}

export default function CourierCredentialModal({
   open,
   health,
   onClose,
   onSaved,
}: CourierCredentialModalProps) {
   const [values, setValues] = useState<Record<string, string>>({});
   const [baseUrl, setBaseUrl] = useState("");
   const [visible, setVisible] = useState<Record<string, boolean>>({});
   const [saving, setSaving] = useState(false);
   const [error, setError] = useState<string | null>(null);
   const [savedNote, setSavedNote] = useState<string | null>(null);

   // Fresh, empty form on every open — no value is ever carried
   // over or prefilled.
   useEffect(() => {
      if (open) {
         setValues({});
         setBaseUrl("");
         setVisible({});
         setError(null);
         setSavedNote(null);
         setSaving(false);
      }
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

   const handleSave = async () => {
      setError(null);
      setSavedNote(null);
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
         if (value) submitted[field.key] = value;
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
         setSavedNote(
            "Credentials saved. You can now test the saved credentials from the provider card.",
         );
         onSaved();
      } catch (err) {
         setError(err instanceof Error ? err.message : "Could not save credentials.");
      } finally {
         setSaving(false);
      }
   };

   return (
      <CustomModal
         open={open}
         onClose={onClose}
         title={`Configure ${health.label} credentials`}
         closeIcon
         size="md"
         sx={{ display: "flex", flexDirection: "column", maxHeight: "94vh" }}
      >
         <Box sx={{ overflowY: "auto", minHeight: 0 }}>
            <Stack spacing={2} sx={{ py: 1 }}>
               <Typography variant="body2" color="text.secondary">
                  Credentials are encrypted on the server before they are
                  stored. Fields are never shown back — leave a field blank
                  to keep its current value.
               </Typography>
               {undecryptable && (
                  <Alert severity="warning">
                     The stored credentials for {health.label} cannot be read
                     (the server encryption key may have changed). Saving
                     will replace them, so every field is required.
                  </Alert>
               )}
               {health.stored.health === "incomplete" && (
                  <Alert severity="warning">
                     The stored credentials are incomplete — missing:{" "}
                     {health.stored.missingKeys.join(", ")}. Saving a complete
                     set will repair them.
                  </Alert>
               )}
               {fields.map((field) => (
                  <SettingsField
                     key={field.key}
                     label={field.label}
                     helper={
                        keyIsSet(field.key)
                           ? "Currently set — leave blank to keep it."
                           : "Not set — required."
                     }
                  >
                     <TextField
                        size="small"
                        fullWidth
                        placeholder={field.placeholder}
                        value={values[field.key] ?? ""}
                        onChange={(e) =>
                           setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                        }
                        type={field.secret && !visible[field.key] ? "password" : "text"}
                        autoComplete="off"
                        InputProps={
                           field.secret
                              ? {
                                   endAdornment: (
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
                                   ),
                                }
                              : undefined
                        }
                     />
                  </SettingsField>
               ))}
               <SettingsField
                  label="API Base URL (optional)"
                  helper={`Only official ${health.label} hosts are accepted: ${hosts.join(", ")}. Current effective URL: ${health.effectiveBaseUrl}. Leave blank to keep it.`}
               >
                  <TextField
                     size="small"
                     fullWidth
                     placeholder={health.effectiveBaseUrl}
                     value={baseUrl}
                     onChange={(e) => setBaseUrl(e.target.value)}
                     autoComplete="off"
                  />
               </SettingsField>
               {health.stored.present && health.stored.updatedAt && (
                  <Typography variant="caption" color="text.secondary">
                     Last saved {new Date(health.stored.updatedAt).toLocaleString()}
                     {health.stored.updatedByLabel
                        ? ` by ${health.stored.updatedByLabel}`
                        : ""}
                     {health.stored.keyVersion === "previous"
                        ? " · stored under the previous encryption key (rotates automatically on next read)"
                        : ""}
                  </Typography>
               )}
               {error && <Alert severity="error">{error}</Alert>}
               {savedNote && <Alert severity="success">{savedNote}</Alert>}
            </Stack>
         </Box>
         <Stack
            direction="row"
            spacing={1.5}
            justifyContent="flex-end"
            alignItems="center"
            sx={{ pt: 2 }}
         >
            <Button variant="outlined" size="small" onClick={onClose} disabled={saving}>
               Cancel
            </Button>
            <Button
               variant="contained"
               size="small"
               onClick={handleSave}
               disabled={saving}
            >
               {saving ? "Saving…" : "Save Credentials"}
            </Button>
         </Stack>
      </CustomModal>
   );
}
