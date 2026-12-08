"use client";
import React, { useEffect, useState } from "react";
import { Button, Stack, TextField, Typography } from "@mui/material";
import { useSnackbar } from "@src/lib/snackbarContext";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import CustomSwitch from "@src/components/CustomSwitch";
import SettingsField from "./SettingsField";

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

const DELIVERY_FIELDS: [string, string][] = [
   ["insideDhakaCharge", "Inside Dhaka charge (BDT)"],
   ["outsideDhakaCharge", "Outside Dhaka charge (BDT)"],
   ["remoteAreaCharge", "Remote area charge (BDT)"],
   ["defaultCharge", "Default delivery charge (BDT)"],
   ["codCharge", "COD charge (BDT)"],
   ["codPercentage", "COD percentage (%)"],
   ["returnCharge", "Return charge (BDT)"],
];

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
         integrationType: "MANUAL", adapterId: "steadfast", isActive: true,
         trackingEnabled: true, trackingUrlTemplate: "", sortOrder: 0, deliveryConfig: {},
      });
   }, [open, provider]);
   const set = (key: string, value: any) => setForm((f) => ({ ...f, [key]: value }));
   const setDelivery = (key: string, value: any) =>
      setForm((f) => ({ ...f, deliveryConfig: { ...(f.deliveryConfig ?? {}), [key]: value } }));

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
               <SettingsField width="full" label="Select Courier" helper="Choose a supported provider, or Manual / Custom Courier to create your own.">
                  <CustomAutocomplete arrow size="small"
                     options={["Steadfast", "Pathao", "Manual / Custom Courier"]}
                     value={selection}
                     onChange={(next: any) => {
                        setSelection(next);
                        const existing = (existingProviders ?? []).find(
                           (p) => p.name === next,
                        );
                        if (existing && onSelectExisting) { onSelectExisting(existing); return; }
                        if (next === "Steadfast" || next === "Pathao") {
                           setForm((f) => ({ ...f, name: next, displayName: `${next} Courier`,
                              integrationType: "API", adapterId: next.toLowerCase() }));
                        } else if (next) {
                           setForm((f) => ({ ...f, name: "", displayName: "", integrationType: "MANUAL", adapterId: null }));
                        }
                     }} />
               </SettingsField>
            )}
            {(provider || readOnly || selection) && (<>
            <Typography variant="subtitle2" fontWeight={700}>Basic Information</Typography>
            {text("name", "Courier Name *", "Assignment name written to orders. Must be unique.")}
            {form.integrationType === "API" && (
               <Typography variant="caption" color="text.secondary">
                  API credentials for {form.name} are managed from Configure in the provider list and stored encrypted.
               </Typography>
            )}
            {provider && (<>
            <Typography variant="subtitle2" fontWeight={700}>Delivery Configuration</Typography>
            {DELIVERY_FIELDS.map(([key, label]) => (
               <SettingsField key={key} width="full" label={label}>
                  <TextField size="small" fullWidth type="number" disabled={readOnly}
                     value={form.deliveryConfig?.[key] ?? ""}
                     onChange={(e) => setDelivery(key, e.target.value === "" ? null : Number(e.target.value))} />
               </SettingsField>
            ))}
            <Stack direction="row" spacing={3}>
               <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2">COD support</Typography>
                  <CustomSwitch disabled={readOnly} checked={form.deliveryConfig?.codSupported === true}
                     onChange={(e: any) => setDelivery("codSupported", e.target.checked)} />
               </Stack>
               <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2">Exchange support</Typography>
                  <CustomSwitch disabled={readOnly} checked={form.deliveryConfig?.exchangeSupported === true}
                     onChange={(e: any) => setDelivery("exchangeSupported", e.target.checked)} />
               </Stack>
            </Stack>
            <SettingsField width="full" label="Estimated delivery time">
               <TextField size="small" fullWidth disabled={readOnly}
                  value={form.deliveryConfig?.estimatedDeliveryTime ?? ""}
                  onChange={(e) => setDelivery("estimatedDeliveryTime", e.target.value)} />
            </SettingsField>
            <Typography variant="subtitle2" fontWeight={700}>Tracking Configuration</Typography>
            <Stack direction="row" spacing={1} alignItems="center">
               <Typography variant="body2">Tracking enabled</Typography>
               <CustomSwitch disabled={readOnly} checked={form.trackingEnabled !== false}
                  onChange={(e: any) => set("trackingEnabled", e.target.checked)} />
            </Stack>
            {text("trackingUrlTemplate", "Tracking URL template", "Use {trackingId} as the placeholder.")}
            <Typography variant="subtitle2" fontWeight={700}>Status</Typography>
            <Stack direction="row" spacing={1} alignItems="center">
               <Typography variant="body2">Active</Typography>
               <CustomSwitch disabled={readOnly} checked={form.isActive !== false}
                  onChange={(e: any) => set("isActive", e.target.checked)} />
            </Stack>
            <SettingsField width="full" label="Sort order">
               <TextField size="small" fullWidth type="number" disabled={readOnly}
                  value={form.sortOrder ?? 0}
                  onChange={(e) => set("sortOrder", Number(e.target.value))} />
            </SettingsField>
            </>)}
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
