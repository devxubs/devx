"use client";
import React, { useEffect, useState } from "react";
import { Button, Stack, TextField, Typography } from "@mui/material";
import { useSnackbar } from "@src/lib/snackbarContext";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import CustomSwitch from "@src/components/CustomSwitch";
import SettingsField from "./SettingsField";
import { COURIER_REGISTRY_NAMES, isApiRegistryName } from "@src/lib/courierSubmission";

export interface CourierProviderView {
   id: string; name: string; displayName: string | null; description: string | null;
   logoUrl: string | null; websiteUrl: string | null; supportPhone: string | null;
   supportEmail: string | null; supportAddress: string | null;
   integrationType: string; adapterId: string | null; isActive: boolean;
   trackingEnabled: boolean; trackingUrlTemplate: string | null;
   deliveryConfig: Record<string, any> | null; sortOrder: number;
   lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null;
   createdAt: string; updatedAt: string;
}

export default function CourierProviderModal({ open, provider, readOnly, existingProviders, onSelectExisting, onClose, onSaved }: {
   open: boolean; provider: CourierProviderView | null; readOnly?: boolean;
   existingProviders?: CourierProviderView[];
   onSelectExisting?: (provider: CourierProviderView) => void;
   onClose: () => void; onSaved: () => void;
}) {
   const [form, setForm] = useState<Record<string, any>>({});
   const [saving, setSaving] = useState(false);
   const [error, setError] = useState<string | null>(null);
   const [selection, setSelection] = useState<string | null>(null);
   const { showSnackbar } = useSnackbar();
   useEffect(() => {
      if (!open) return;
      setError(null); setSaving(false); setSelection(provider ? provider.name : null);
      setForm(provider ? {
         ...provider,
         deliveryConfig: provider.deliveryConfig ?? {},
      } : {
         name: "", displayName: "", description: "", logoUrl: "", websiteUrl: "",
         supportPhone: "", supportEmail: "", supportAddress: "",
         integrationType: "MANUAL", adapterId: "steadfast", isActive: false,
         trackingEnabled: true, trackingUrlTemplate: "", sortOrder: 0, deliveryConfig: {},
      });
   }, [open, provider]);
   const set = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));

   const save = async () => {
      if (!String(form.name ?? "").trim()) { showSnackbar("Courier name is required.", "error"); return; }
      setSaving(true); setError(null);
      try {
         const res = await fetch(provider ? `/api/courier/providers/${provider.id}` : "/api/courier/providers", {
            method: provider ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(form),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Could not save courier.");
         showSnackbar("Courier saved.", "success");
         onSaved(); onClose();
      } catch (err) {
         showSnackbar(err instanceof Error ? err.message : "Could not save courier.", "error");
      } finally { setSaving(false); }
   };

   const text = (key: string, label: string, helper?: string) => (
      <SettingsField key={key} width="full" label={label} helper={helper}>
         <TextField size="small" fullWidth disabled={readOnly} value={form[key] ?? ""}
            onChange={(e) => set(key, e.target.value)} />
      </SettingsField>
   );

   return (
      <CustomModal open={open} onClose={onClose} closeIcon size="md"
         title={readOnly ? (provider?.displayName || provider?.name || "Courier") : provider ? `Edit ${provider.name}` : "Add Courier"}
         sx={{ display: "flex", flexDirection: "column", maxHeight: "94vh" }}>
         <Stack spacing={2} sx={{ overflowY: "auto", py: 1, pr: 0.5 }}>
            {!provider && !readOnly && (
               <SettingsField width="full" label="Select Courier" helper="Steadfast and Pathao have API integrations. All other couriers are added as Manual providers (no API booking) until an integration is verified.">
                  <CustomAutocomplete arrow size="small"
                     options={[...COURIER_REGISTRY_NAMES, "Manual / Custom Courier"]}
                     value={selection}
                     onChange={(next: any) => {
                        setSelection(next);
                        const existing = (existingProviders ?? []).find(
                           (p) => p.name === next,
                        );
                        if (existing && onSelectExisting) { onSelectExisting(existing); return; }
                        if (next && isApiRegistryName(next)) {
                           setForm((f) => ({ ...f, name: next, displayName: `${next} Courier`,
                              integrationType: "API", adapterId: next.toLowerCase() }));
                        } else if (next === "Manual / Custom Courier") {
                           setForm((f) => ({ ...f, name: "", displayName: "", integrationType: "MANUAL", adapterId: null }));
                        } else if (next) {
                           // Registry courier without a verified API
                           // adapter: manual provider, never fake API.
                           setForm((f) => ({ ...f, name: next, displayName: next, integrationType: "MANUAL", adapterId: null }));
                        }
                     }} />
               </SettingsField>
            )}
            {(provider || readOnly || selection) && (<>
            <Typography variant="subtitle2" fontWeight={700}>Basic Information</Typography>
            {text("name", "Courier Name *", "Assignment name written to orders. Must be unique.")}
            {form.integrationType === "API" ? (
               <Typography variant="caption" color="text.secondary">
                  API credentials for {form.name} are managed from Configure in the provider list and stored encrypted.
               </Typography>
            ) : selection && selection !== "Manual / Custom Courier" ? (
               <Typography variant="caption" color="text.secondary">
                  {form.name} has no verified API integration in DevX POS yet. It will be added as a Manual courier for assignment only — no API booking or connection test.
               </Typography>
            ) : null}
            {provider && (
               <Typography variant="caption" color="text.secondary">
                  Created {new Date(provider.createdAt).toLocaleString()} · Updated {new Date(provider.updatedAt).toLocaleString()}
                  {provider.lastTestAt ? ` · Last test ${new Date(provider.lastTestAt).toLocaleString()}: ${provider.lastTestOk ? "passed" : "failed"}` : ""}
               </Typography>
            )}
            </>)}
         </Stack>
         <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ pt: 2 }}>
            <Button variant="outlined" size="small" onClick={onClose} disabled={saving}>Cancel</Button>
            {!readOnly && (
               <Button variant="contained" size="small" onClick={() => void save()} disabled={saving}>
                  {saving ? "Saving…" : "Save Courier"}
               </Button>
            )}
         </Stack>
      </CustomModal>
   );
}
