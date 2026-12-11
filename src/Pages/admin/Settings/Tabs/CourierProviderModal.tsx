"use client";
import React, { useEffect, useState } from "react";
import { Button, Stack, TextField, Typography } from "@mui/material";
import { toast } from "sonner";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import SettingsField from "./SettingsField";
import {
   ACTIVE_COURIER_REGISTRY_NAMES,
   isApiRegistryName,
   registryAdapterId,
} from "@src/lib/courierSubmission";
import { PROVIDER_FIELDS } from "./CourierCredentialModal";

export interface CourierProviderView {
   id: string; name: string; displayName: string | null; description: string | null;
   logoUrl: string | null; websiteUrl: string | null; supportPhone: string | null;
   supportEmail: string | null; supportAddress: string | null;
   integrationType: string; adapterId: string | null; isActive: boolean;
   trackingEnabled: boolean; trackingUrlTemplate: string | null;
   deliveryConfig: Record<string, any> | null; sortOrder: number;
   lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null;
   /** Derived server-side (fingerprint match); never the fingerprint itself. */
   verificationCurrent?: boolean;
   createdAt: string; updatedAt: string;
}

// Add Courier only. Provider names are immutable and come from
// the predefined registry — no custom provider creation. Shared
// settings live in General Courier Settings, invoice prefix in
// the accordion, API credentials in the Configure modal.
export default function CourierProviderModal({ open, existingProviders, onSelectExisting, onClose, onSaved }: {
   open: boolean;
   existingProviders?: CourierProviderView[];
   onSelectExisting?: (provider: CourierProviderView) => void;
   onClose: () => void; onSaved: () => void;
}) {
   const [form, setForm] = useState<Record<string, any>>({});
   const [saving, setSaving] = useState(false);
   const [error, setError] = useState<string | null>(null);
   const [selection, setSelection] = useState<string | null>(null);
   const [credValues, setCredValues] = useState<Record<string, string>>({});
   useEffect(() => {
      if (!open) return;
      setError(null); setSaving(false); setCredValues({}); setSelection(null);
      setForm({
         name: "", displayName: "", description: "", logoUrl: "", websiteUrl: "",
         supportPhone: "", supportEmail: "", supportAddress: "",
         integrationType: "MANUAL", adapterId: "steadfast", isActive: false,
         trackingEnabled: true, trackingUrlTemplate: "", sortOrder: 0, deliveryConfig: {},
      });
   }, [open]);
   const set = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));

   const credFields = form.integrationType === "API" && form.adapterId
      ? (PROVIDER_FIELDS[form.adapterId] ?? []) : [];
   const save = async () => {
      if (!String(form.name ?? "").trim()) { toast.error("Courier name is required."); return; }
      const missingCred = credFields.filter((f) => !(credValues[f.key] ?? "").trim());
      if (missingCred.length > 0) {
         toast.error(`Required: ${missingCred.map((f) => f.label).join(", ")}.`);
         return;
      }
      setSaving(true); setError(null);
      try {
         const res = await fetch("/api/courier/providers", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(form),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Could not save courier.");
         if (credFields.length > 0) {
            const credRes = await fetch("/api/courier/credentials", {
               method: "PUT", headers: { "Content-Type": "application/json" },
               body: JSON.stringify({ provider: form.adapterId, values: credValues }),
            });
            const credData = await credRes.json().catch(() => ({}));
            if (!credRes.ok) {
               // Provider exists but stays Inactive/unconfigured.
               toast.error(credData?.error || "Courier added, but credentials could not be saved. Configure it from the list.");
               onSaved(); onClose();
               return;
            }
         }
         toast.success("Courier saved.");
         onSaved(); onClose();
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Could not save courier.");
      } finally { setSaving(false); }
   };

   return (
      <CustomModal open={open} onClose={onClose} closeIcon size="md"
         title="Add Courier"
         sx={{ display: "flex", flexDirection: "column", maxHeight: "94vh" }}>
         <Stack spacing={2} sx={{ overflowY: "auto", py: 1, pr: 0.5 }}>
            {(
               <SettingsField width="full" label="Select Courier" helper="Steadfast, Pathao, REDX, eCourier and Taratari Express (create-only — no status sync) have API integrations.">
                  <CustomAutocomplete arrow size="small"
                     options={[...ACTIVE_COURIER_REGISTRY_NAMES]}
                     value={selection}
                     onChange={(next: any) => {
                        setSelection(next);
                        const existing = (existingProviders ?? []).find(
                           (p) => p.name === next,
                        );
                        if (existing && onSelectExisting) { onSelectExisting(existing); return; }
                        if (next && isApiRegistryName(next)) {
                           setForm((f) => ({ ...f, name: next,
                              displayName: next === "Taratari Express" ? next : `${next} Courier`,
                              integrationType: "API", adapterId: registryAdapterId(next) }));
                        } else if (next) {
                           // Registry courier without a verified API
                           // adapter: assignment only, never fake API.
                           setForm((f) => ({ ...f, name: next, displayName: next, integrationType: "MANUAL", adapterId: null }));
                        }
                     }} />
               </SettingsField>
            )}
            {selection && (<>
            {credFields.length > 0 ? (<>
               <Typography variant="subtitle2" fontWeight={700}>API Credentials</Typography>
               {credFields.map((f) => (
                  <SettingsField key={f.key} width="full" label={`${f.label} *`} helper="Validated with the provider and stored encrypted.">
                     <TextField size="small" fullWidth type="password" autoComplete="off"
                        value={credValues[f.key] ?? ""}
                        onChange={(e) => setCredValues((v) => ({ ...v, [f.key]: e.target.value }))} />
                  </SettingsField>
               ))}
            </>) : form.integrationType === "API" ? (
               <Typography variant="caption" color="text.secondary">
                  API credentials are managed in Configure and stored encrypted.
               </Typography>
            ) : selection ? (
               <Typography variant="caption" color="text.secondary">
                  {form.name} has no verified API integration in DevX POS yet. It will be added for courier assignment only — no API booking or connection test.
               </Typography>
            ) : null}
            </>)}
         </Stack>
         <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ pt: 2 }}>
            <Button variant="outlined" size="small" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="contained" size="small" onClick={() => void save()} disabled={saving}>
               {saving ? "Saving…" : "Add Courier"}
            </Button>
         </Stack>
      </CustomModal>
   );
}
