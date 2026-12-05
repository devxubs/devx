"use client";

/**
 * Basic Business Settings (Role-Based Settings Access).
 *
 * The Settings experience for roles WITHOUT the general settings
 * permission: business identity, currency display, invoice and
 * receipt presentation, and the per-device appearance preferences.
 * This tab is deliberately NOT part of the shared settings form —
 * it keeps its own state and saves through PUT /api/settings/basic,
 * which enforces the basic whitelist server-side (see
 * src/lib/basicSettings.ts). Restricted settings are never
 * rendered here; users with the settings permission keep the full
 * Settings experience and never see this tab.
 *
 * Custom invoice templates can be SELECTED here (they are part of
 * the store's presentation) but not built, edited or imported —
 * template building stays in the full Invoice & Printing tab. The
 * stored template list is never sent back, so a basic save cannot
 * alter it.
 */
import React, { useRef, useState } from "react";

import {
   Box,
   Button,
   Divider,
   FormControlLabel,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import ColorPickerButton from "@src/components/ColorPickerButton";
import CustomSwitch from "@src/components/CustomSwitch";
import { INVOICE_TEMPLATES } from "@src/components/InvoiceTemplates/templates";
import { useSettings } from "@src/lib/settingsContext";
import { useSnackbar } from "@src/lib/snackbarContext";
import AppearanceTab from "./AppearanceTab";
import { AccentSwatches, accentColorPresets } from "./AccentSwatches";
import SettingsField from "./SettingsField";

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
         {description ? (
            <Typography variant="body2" color="text.secondary">
               {description}
            </Typography>
         ) : null}
      </Box>
   );
}

function SwitchRow({
   checked,
   onChange,
   title,
   description,
}: {
   checked: boolean;
   onChange: (next: boolean) => void;
   title: string;
   description?: string;
}) {
   return (
      <Stack
         direction="row"
         alignItems="center"
         justifyContent="space-between"
         spacing={2}
         sx={{ py: 1.25 }}
      >
         <Box>
            <Typography variant="body2" fontWeight={600}>
               {title}
            </Typography>
            {description ? (
               <Typography variant="body2" color="text.secondary">
                  {description}
               </Typography>
            ) : null}
         </Box>
         <FormControlLabel
            control={
               <CustomSwitch
                  checked={checked}
                  onChange={(e) => onChange(e.target.checked)}
               />
            }
            label=""
            sx={{ m: 0 }}
         />
      </Stack>
   );
}

function RowGroup({ children }: { children: React.ReactNode }) {
   const items = React.Children.toArray(children);
   return (
      <Box
         sx={{
            border: 1,
            borderColor: "divider",
            borderRadius: 1,
            px: 2,
            py: 0.5,
         }}
      >
         {items.map((child, i) => (
            <React.Fragment key={i}>
               {i > 0 ? <Divider /> : null}
               {child}
            </React.Fragment>
         ))}
      </Box>
   );
}

// The receipt visibility toggles — labels and descriptions match
// the full Invoice & Printing tab exactly (same config keys).
const VISIBILITY_FIELDS = [
   { key: "showLogoOnReceipt", label: "Print Store Logo", desc: "Render store brand logo at the top of invoices" },
   { key: "showBarcodeOnReceipt", label: "Print Barcode / QR Code", desc: "Generate scannable order barcode at bottom of receipt" },
   { key: "showCustomerOnReceipt", label: "Print Customer Details", desc: "Display customer name, phone number, and address" },
   { key: "showCashierOnReceipt", label: "Print Cashier / Server Name", desc: "Display staff member who handled checkout" },
   { key: "showCourierOnReceipt", label: "Print Courier & Tracking ID", desc: "Show logistics partner name and shipment tracking number" },
   { key: "showSkuColumn", label: "Print SKU Column", desc: "Include product code/SKU in the line item table" },
   { key: "showSignatureBox", label: "Print Signature Authorization Line", desc: "Render signature blocks for cashier and customer verification" },
   { key: "showTermsOnReceipt", label: "Print Return & Warranty Terms", desc: "Show legal store return and exchange terms" },
] as const;

const currencies = [
   { code: "BDT", symbol: "৳", label: "Bangladeshi Taka (BDT ৳)" },
   { code: "USD", symbol: "$", label: "US Dollar (USD $)" },
   { code: "EUR", symbol: "€", label: "Euro (EUR €)" },
   { code: "GBP", symbol: "£", label: "British Pound (GBP £)" },
   { code: "INR", symbol: "₹", label: "Indian Rupee (INR ₹)" },
   { code: "SAR", symbol: "﷼", label: "Saudi Riyal (SAR ﷼)" },
   { code: "AED", symbol: "د.إ", label: "UAE Dirham (AED)" },
];

const currencySymbols = currencies.map((c) => ({
   symbol: c.symbol,
   label: `${c.symbol} (${c.code})`,
}));

// The store-logo upload uses the uploads route's purpose-scoped
// session gate (see src/app/api/uploads/route.ts): basic settings
// are available to every active account, while product-image
// uploads keep their permission gate. Same response contract as
// uploadImageFile.
async function uploadLogoFile(file: File): Promise<string> {
   const formData = new FormData();
   formData.append("file", file);
   const res = await fetch("/api/uploads?purpose=store-logo", {
      method: "POST",
      body: formData,
   });
   const data = await res.json().catch(() => ({}));
   if (!res.ok || !data.url) {
      throw new Error(data.error || "Image upload failed. Please try again.");
   }
   return data.url as string;
}

export default function BasicSettingsTab() {
   const { settings, refreshSettings } = useSettings();
   const { showSnackbar } = useSnackbar();
   const cfg = ((settings as any)?.customConfig ?? {}) as Record<string, any>;

   const [form, setForm] = useState(() => ({
      storeName: (settings as any)?.storeName ?? "",
      tagline: (settings as any)?.tagline ?? "",
      logoUrl: (settings as any)?.logoUrl ?? "",
      email: (settings as any)?.email ?? "",
      phone: (settings as any)?.phone ?? "",
      address: (settings as any)?.address ?? "",
      currency: (settings as any)?.currency ?? "BDT",
      currencySymbol: (settings as any)?.currencySymbol ?? "৳",
      invoiceHeader: (settings as any)?.invoiceHeader ?? "",
      invoiceFooter: (settings as any)?.invoiceFooter ?? "",
      invoiceTemplateId: cfg.invoiceTemplateId || "classic-pro",
      accentColor: cfg.accentColor || "#0F766E",
      termsText: cfg.termsText ?? "",
      toggles: Object.fromEntries(
         VISIBILITY_FIELDS.map((f) => [f.key, Boolean(cfg[f.key] ?? true)]),
      ) as Record<string, boolean>,
   }));
   const [initial, setInitial] = useState(() => JSON.stringify(form));
   const dirty = JSON.stringify(form) !== initial;

   const [saving, setSaving] = useState(false);
   const [error, setError] = useState<string | null>(null);
   const [uploading, setUploading] = useState(false);
   const [uploadError, setUploadError] = useState<string | null>(null);
   const fileInputRef = useRef<HTMLInputElement>(null);

   const setField = (key: string, value: unknown) =>
      setForm((prev) => ({ ...prev, [key]: value }));
   const setToggle = (key: string, value: boolean) =>
      setForm((prev) => ({ ...prev, toggles: { ...prev.toggles, [key]: value } }));

   const handleLogoFile = async (file: File | undefined) => {
      if (!file) return;
      setUploading(true);
      setUploadError(null);
      try {
         const url = await uploadLogoFile(file);
         setField("logoUrl", url);
      } catch (err) {
         setUploadError(
            err instanceof Error ? err.message : "Image upload failed. Please try again.",
         );
      } finally {
         setUploading(false);
      }
   };

   const handleSave = async () => {
      setSaving(true);
      setError(null);
      try {
         const res = await fetch("/api/settings/basic", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
               storeName: form.storeName,
               tagline: form.tagline,
               logoUrl: form.logoUrl,
               email: form.email,
               phone: form.phone,
               address: form.address,
               currency: form.currency,
               currencySymbol: form.currencySymbol,
               invoiceHeader: form.invoiceHeader,
               invoiceFooter: form.invoiceFooter,
               customConfig: {
                  invoiceTemplateId: form.invoiceTemplateId,
                  accentColor: form.accentColor,
                  termsText: form.termsText,
                  ...form.toggles,
               },
            }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) {
            throw new Error(data.message || data.error || "Could not save settings.");
         }
         setInitial(JSON.stringify(form));
         await refreshSettings();
         showSnackbar("Basic business settings saved.", "success");
      } catch (err) {
         setError(err instanceof Error ? err.message : "Could not save settings.");
      } finally {
         setSaving(false);
      }
   };

   const customTemplates: any[] = Array.isArray(cfg.customInvoiceTemplates)
      ? cfg.customInvoiceTemplates
      : [];
   const templateOptions = [
      ...INVOICE_TEMPLATES.map((t) => ({ id: t.id, name: t.name })),
      ...customTemplates.map((t) => ({ id: t.id, name: t.name })),
   ];
   const currencySymbolValue =
      currencySymbols.find((s) => s.symbol === form.currencySymbol) ??
      form.currencySymbol;

   return (
      <Stack spacing={2.5} sx={{ maxWidth: 720 }}>
         <Box>
            <SectionHeader
               title="Business Information"
               description="The store identity shown across the app, invoices and receipts."
            />
            <Stack spacing={2} sx={{ mt: 2 }}>
               <SettingsField label="Store Name" helper="Business name shown across the app and documents.">
                  <TextField
                     fullWidth
                     value={form.storeName}
                     onChange={(e) => setField("storeName", e.target.value)}
                     placeholder="Your store name"
                  />
               </SettingsField>
               <SettingsField label="Store Tagline / Slogan">
                  <TextField
                     fullWidth
                     value={form.tagline}
                     onChange={(e) => setField("tagline", e.target.value)}
                     placeholder="Your store tagline"
                  />
               </SettingsField>
               <SettingsField label="Store Logo" helper="Shown in the app header and on printed documents. PNG, JPG, WebP, GIF or AVIF, up to 5 MB.">
                  <Stack direction="row" spacing={2} alignItems="center">
                     <Box
                        sx={{
                           width: 96,
                           height: 64,
                           border: 1,
                           borderColor: "divider",
                           borderRadius: 1,
                           display: "flex",
                           alignItems: "center",
                           justifyContent: "center",
                           overflow: "hidden",
                           bgcolor: "background.default",
                           flexShrink: 0,
                        }}
                     >
                        {form.logoUrl ? (
                           // eslint-disable-next-line @next/next/no-img-element
                           <img
                              src={form.logoUrl}
                              alt="Store logo"
                              style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                           />
                        ) : (
                           <Typography variant="caption" color="text.secondary">
                              No logo
                           </Typography>
                        )}
                     </Box>
                     <Stack spacing={0.5}>
                        <Box>
                           <Button
                              variant="outlined"
                              size="small"
                              disabled={uploading}
                              onClick={() => fileInputRef.current?.click()}
                           >
                              {uploading
                                 ? "Uploading…"
                                 : form.logoUrl
                                   ? "Replace store logo"
                                   : "Upload store logo"}
                           </Button>
                           {form.logoUrl ? (
                              <Button
                                 size="small"
                                 color="error"
                                 onClick={() => setField("logoUrl", "")}
                              >
                                 Remove store logo
                              </Button>
                           ) : null}
                        </Box>
                        {uploadError ? (
                           <Typography variant="body2" color="error">
                              {uploadError}
                           </Typography>
                        ) : null}
                     </Stack>
                     <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                        hidden
                        onChange={(e) => {
                           handleLogoFile(e.target.files?.[0]);
                           e.target.value = "";
                        }}
                     />
                  </Stack>
               </SettingsField>
               <SettingsField label="Store Email">
                  <TextField
                     fullWidth
                     value={form.email}
                     onChange={(e) => setField("email", e.target.value)}
                     placeholder="store@example.com"
                  />
               </SettingsField>
               <SettingsField label="Store Phone / Hotline">
                  <TextField
                     fullWidth
                     value={form.phone}
                     onChange={(e) => setField("phone", e.target.value)}
                     placeholder="+880 1XXX-XXXXXX"
                  />
               </SettingsField>
               <SettingsField label="Business Address">
                  <TextField
                     fullWidth
                     multiline
                     minRows={2}
                     value={form.address}
                     onChange={(e) => setField("address", e.target.value)}
                     placeholder="Store address"
                  />
               </SettingsField>
            </Stack>
         </Box>

         <Box>
            <SectionHeader
               title="Currency Display"
               description="How amounts are labelled across the app and on documents."
            />
            <Stack spacing={2} sx={{ mt: 2 }}>
               <SettingsField label="Default Currency" helper="The currency your prices and totals are recorded in.">
                  <CustomAutocomplete
                     size="small"
                     options={currencies}
                     getOptionLabel={(o: any) => (typeof o === "string" ? o : o?.label || "")}
                     isOptionEqualToValue={(a: any, b: any) =>
                        (typeof a === "string" ? a : a?.code) ===
                        (typeof b === "string" ? b : b?.code)
                     }
                     value={currencies.find((c) => c.code === form.currency) ?? null}
                     onChange={(next: any) => {
                        if (next) setField("currency", typeof next === "string" ? next : next.code);
                     }}
                     placeholder="Select currency"
                  />
               </SettingsField>
               <SettingsField
                  label="Currency Symbol"
                  helper="The symbol shown before amounts. Pick a known symbol or type a custom one."
               >
                  <CustomAutocomplete
                     size="small"
                     options={currencySymbols}
                     getOptionLabel={(o: any) => (typeof o === "string" ? o : o?.label || "")}
                     isOptionEqualToValue={(a: any, b: any) =>
                        (typeof a === "string" ? a : a?.symbol) ===
                        (typeof b === "string" ? b : b?.symbol)
                     }
                     value={currencySymbolValue}
                     onChange={(next: any) => {
                        if (next == null) return;
                        setField("currencySymbol", typeof next === "string" ? next : next.symbol);
                     }}
                     onInputChange={(_e: any, inputValue: string, reason: string) => {
                        // Mirror GeneralTab: this MUI version's
                        // freeSolo does not commit typed text on
                        // blur — commit keystrokes directly.
                        if (reason === "input" || reason === "clear") {
                           setField("currencySymbol", inputValue);
                        }
                     }}
                     placeholder="e.g. ৳"
                  />
               </SettingsField>
            </Stack>
         </Box>

         <Box>
            <SectionHeader
               title="Invoice & Receipt"
               description="The layout, accent and content printed on invoices and receipts."
            />
            <Stack spacing={2} sx={{ mt: 2 }}>
               <SettingsField label="Invoice Template" helper="The layout used for printed invoices and receipts.">
                  <CustomAutocomplete
                     size="small"
                     options={templateOptions}
                     getOptionLabel={(o: any) => (typeof o === "string" ? o : o?.name || "")}
                     isOptionEqualToValue={(a: any, b: any) =>
                        (typeof a === "string" ? a : a?.id) ===
                        (typeof b === "string" ? b : b?.id)
                     }
                     value={templateOptions.find((t) => t.id === form.invoiceTemplateId) ?? null}
                     onChange={(next: any) => {
                        if (next) setField("invoiceTemplateId", typeof next === "string" ? next : next.id);
                     }}
                     placeholder="Select template"
                  />
               </SettingsField>
               <SettingsField label="Invoice Accent Color" helper="The accent colour used by the selected template.">
                  <Stack direction="row" spacing={1.5} flexWrap="wrap" gap={1.5} alignItems="center">
                     <AccentSwatches
                        value={form.accentColor}
                        onPick={(hex) => setField("accentColor", hex)}
                     />
                     <ColorPickerButton
                        value={/^#[0-9A-Fa-f]{6}$/.test(form.accentColor) ? form.accentColor : "#0F766E"}
                        onChange={(hex) => setField("accentColor", hex)}
                     />
                     <Typography variant="body2" fontWeight={600}>
                        {accentColorPresets.find((c) => c.hex === form.accentColor)?.name || form.accentColor}
                     </Typography>
                  </Stack>
               </SettingsField>
               <SettingsField label="Invoice Header" helper="Printed at the top of invoices.">
                  <TextField
                     fullWidth
                     value={form.invoiceHeader}
                     onChange={(e) => setField("invoiceHeader", e.target.value)}
                     placeholder="Invoice header text"
                  />
               </SettingsField>
               <SettingsField label="Invoice Footer" helper="Printed at the bottom of invoices.">
                  <TextField
                     fullWidth
                     value={form.invoiceFooter}
                     onChange={(e) => setField("invoiceFooter", e.target.value)}
                     placeholder="Invoice footer text"
                  />
               </SettingsField>
               <SettingsField
                  label="Terms & Conditions"
                  helper="Warranty and return terms, printed when 'Print Return & Warranty Terms' is on below."
                  width="wide"
               >
                  <TextField
                     fullWidth
                     multiline
                     minRows={3}
                     value={form.termsText}
                     onChange={(e) => setField("termsText", e.target.value)}
                     placeholder="Your warranty and return terms"
                  />
               </SettingsField>
               <Box>
                  <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>
                     Receipt Content
                  </Typography>
                  <RowGroup>
                     {VISIBILITY_FIELDS.map((f) => (
                        <SwitchRow
                           key={f.key}
                           title={f.label}
                           description={f.desc}
                           checked={Boolean(form.toggles[f.key])}
                           onChange={(next) => setToggle(f.key, next)}
                        />
                     ))}
                  </RowGroup>
               </Box>
            </Stack>
         </Box>

         <Box>
            <SectionHeader
               title="Appearance"
               description="Theme, colour and layout preferences for this device — they apply only to this browser."
            />
            <Box sx={{ mt: 2 }}>
               <AppearanceTab
                  values={{}}
                  onChange={() => undefined}
                  onConfigChange={() => undefined}
               />
            </Box>
         </Box>

         <Stack direction="row" spacing={2} alignItems="center">
            <Button
               variant="contained"
               disabled={!dirty || saving}
               onClick={handleSave}
            >
               {saving ? "Saving…" : "Save Changes"}
            </Button>
            {error ? (
               <Typography variant="body2" color="error">
                  {error}
               </Typography>
            ) : null}
         </Stack>
      </Stack>
   );
}
