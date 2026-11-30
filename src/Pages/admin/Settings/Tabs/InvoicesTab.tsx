"use client";

import React, { memo, useState } from "react";
import {
   Grid,
   Stack,
   TextField,
   Typography,
   Box,
   ButtonBase,
   FormControlLabel,
   Card,
   CardContent,
   Divider,
   Button,
   Chip,
   Tabs,
   Tab,
   IconButton,
   Tooltip,
   useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import Icon from "@src/components/Icon";
import SettingsField from "./SettingsField";
import CustomSwitch from "@src/components/CustomSwitch";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import AlertDialog from "@src/components/AlertDialog";
import { INVOICE_TEMPLATES, SAMPLE_INVOICE_ORDER } from "@src/components/InvoiceTemplates/templates";
import InvoiceRenderer from "@src/components/InvoiceTemplates/InvoiceRenderer";
import type { InvoiceTemplateMeta } from "@src/components/InvoiceTemplates/types";
import {
   CUSTOM_INVOICE_TEMPLATES_KEY,
   CUSTOM_TEMPLATE_VISIBILITY_KEYS,
   CustomInvoiceTemplate,
   applyInvoiceTemplateSelection,
   findCustomInvoiceTemplate,
   newCustomInvoiceTemplateId,
   resolveCustomInvoiceTemplates,
} from "@src/lib/customInvoiceTemplates";
import { settingsDesignSx } from "../Layout/settingsDesign";
import { AccentSwatches, accentColorPresets, shadeHex } from "./AccentSwatches";
import ImportTemplateModal from "./ImportTemplateModal";

interface InvoicesTabProps {
   values: any;
   onChange: (field: string, value: any) => void;
   onConfigChange: (key: string, value: any) => void;
}

// RP-6 (D5): the Paper Size select was removed — nothing ever
// read StoreSetting.receiptPaperSize (paper behaviour comes from
// the selected invoice template). The column and its stored
// value are untouched.

const DEFAULT_TERMS =
   "Goods once sold can be exchanged within 7 days with original invoice. Preserve this receipt for warranty claims.";

const VISIBILITY_FIELDS: {
   key: (typeof CUSTOM_TEMPLATE_VISIBILITY_KEYS)[number];
   label: string;
   desc: string;
}[] = [
   { key: "showLogoOnReceipt", label: "Print Store Logo", desc: "Render store brand logo at the top of invoices" },
   { key: "showBarcodeOnReceipt", label: "Print Barcode / QR Code", desc: "Generate scannable order barcode at bottom of receipt" },
   { key: "showCustomerOnReceipt", label: "Print Customer Details", desc: "Display customer name, phone number, and address" },
   { key: "showCashierOnReceipt", label: "Print Cashier / Server Name", desc: "Display staff member who handled checkout" },
   { key: "showCourierOnReceipt", label: "Print Courier & Tracking ID", desc: "Show logistics partner name and shipment tracking number" },
   { key: "showSkuColumn", label: "Print SKU Column", desc: "Include product code/SKU in the line item table" },
   { key: "showSignatureBox", label: "Print Signature Authorization Line", desc: "Render signature blocks for cashier and customer verification" },
   { key: "showTermsOnReceipt", label: "Print Return & Warranty Terms", desc: "Show legal store return and exchange terms" },
];

// RP-7 (C4): card thumbnail — the ACTUAL template rendered with
// the shared sample order at design width, scaled down and
// centre-cropped. No image assets: it reuses InvoiceRenderer, so
// a thumbnail can never drift from the real design. The
// thumbnail renders with the SELECTED accent colour (the same
// value the print path spreads into the customization), so
// changing the accent updates every card live; the memo
// re-renders exactly when that accent prop changes.
const TemplateThumbnail = memo(function TemplateThumbnail({
   template,
   accentColor,
}: {
   template: InvoiceTemplateMeta;
   accentColor?: string;
}) {
   return (
      <Box
         aria-hidden
         sx={{
            position: "relative",
            height: 148,
            overflow: "hidden",
            borderRadius: 1.5,
            border: "1px solid",
            borderColor: "divider",
            bgcolor: "#fff",
            boxShadow: (theme) => theme.shadows[1],
         }}
      >
         <Box
            className="tpl-thumb-inner"
            sx={{
               position: "absolute",
               top: 0,
               left: "50%",
               width: 680,
               transform: "translateX(-50%) scale(0.38)",
               transformOrigin: "top center",
               transition: "transform 0.45s ease",
               pointerEvents: "none",
               userSelect: "none",
            }}
         >
            <InvoiceRenderer
               order={SAMPLE_INVOICE_ORDER}
               templateId={template.id}
               customization={{
                  templateId: template.id,
                  accentColor: accentColor || template.accent,
                  paperSize: template.paperSize as any,
               }}
            />
         </Box>
      </Box>
   );
});

// Cleanup Phase 2: a custom template's thumbnail renders its
// BASE layout with the template's own overrides applied — the
// same resolution the print path uses. Memoized on the custom
// template's serialized shape.
const CustomTemplateThumbnail = memo(function CustomTemplateThumbnail({
   template,
   cacheKey,
   accentColor,
}: {
   template: CustomInvoiceTemplate;
   cacheKey: string;
   accentColor?: string;
}) {
   void cacheKey;
   const base = INVOICE_TEMPLATES.find((t) => t.id === template.baseTemplateId);
   // Fallback chain mirrors the print path: the template's own
   // accent wins; otherwise the selected global accent; otherwise
   // the base layout's own accent (the renderer's own fallback).
   const customization = applyInvoiceTemplateSelection(
      { templateId: template.id, accentColor: accentColor || base?.accent },
      { [CUSTOM_INVOICE_TEMPLATES_KEY]: [template] },
   );
   return (
      <Box
         aria-hidden
         sx={{
            position: "relative",
            height: 148,
            overflow: "hidden",
            borderRadius: 1.5,
            border: "1px solid",
            borderColor: "divider",
            bgcolor: "#fff",
            boxShadow: (theme) => theme.shadows[1],
         }}
      >
         <Box
            className="tpl-thumb-inner"
            sx={{
               position: "absolute",
               top: 0,
               left: "50%",
               width: 680,
               transform: "translateX(-50%) scale(0.38)",
               transformOrigin: "top center",
               transition: "transform 0.45s ease",
               pointerEvents: "none",
               userSelect: "none",
            }}
         >
            <InvoiceRenderer
               order={SAMPLE_INVOICE_ORDER}
               templateId={customization.templateId}
               customization={{
                  ...customization,
                  paperSize: base?.paperSize as any,
               }}
            />
         </Box>
      </Box>
   );
});

interface BuilderDraft {
   id: string | null;
   name: string;
   baseTemplateId: string;
   accentColor: string;
   invoiceHeader: string;
   invoiceFooter: string;
   termsText: string;
   visibility: Record<string, boolean>;
}

export default function InvoicesTab({ values, onChange, onConfigChange }: InvoicesTabProps) {
   const theme = useTheme();
   const customConfig = values.customConfig || {};
   const activeTemplateId = customConfig.invoiceTemplateId || values.invoiceTemplateId || "classic-pro";
   // The selected invoice accent: drives the swatch selector,
   // every built-in card's top strip and thumbnail, and the
   // selected card's border — one value, applied live.
   const selectedAccent = customConfig.accentColor || "#0F766E";
   const selectedAccentName =
      accentColorPresets.find((c) => c.hex === selectedAccent)?.name ||
      selectedAccent;
   const customTemplates = resolveCustomInvoiceTemplates(customConfig);
   const activeCustom = findCustomInvoiceTemplate(customConfig, activeTemplateId);

   const [categoryFilter, setCategoryFilter] = useState<string>("All");
   const [previewModalOpen, setPreviewModalOpen] = useState(false);
   const [previewTemplateId, setPreviewTemplateId] = useState<string>(activeTemplateId);
   const [builder, setBuilder] = useState<BuilderDraft | null>(null);
   const [builderError, setBuilderError] = useState<string>("");
   const [deleteTarget, setDeleteTarget] = useState<CustomInvoiceTemplate | null>(null);
   const [importOpen, setImportOpen] = useState(false);

   const filteredTemplates = INVOICE_TEMPLATES.filter((t) => {
      if (categoryFilter === "All") return true;
      return t.category === categoryFilter;
   });

   const handleSelectDefaultTemplate = (templateId: string) => {
      onConfigChange("invoiceTemplateId", templateId);
   };

   const handleOpenPreview = (templateId: string) => {
      setPreviewTemplateId(templateId);
      setPreviewModalOpen(true);
   };

   // ── Builder (Cleanup Phase 2) ─────────────────────────────
   // The builder edits a LOCAL draft; nothing reaches the
   // settings form until "Save Template", so cancelling the
   // builder never dirties the form. Saving writes the list
   // through onConfigChange — from there the normal Settings
   // Save/Discard flow owns persistence.
   const globalVisibility = (key: string) =>
      Boolean(customConfig[key] ?? true);

   const draftFromGlobals = (
      baseTemplateId: string,
      accent: string,
   ): BuilderDraft => ({
      id: null,
      name: "",
      baseTemplateId,
      accentColor: customConfig.accentColor || accent,
      invoiceHeader: values.invoiceHeader || "",
      invoiceFooter: values.invoiceFooter || "",
      termsText: customConfig.termsText || "",
      visibility: Object.fromEntries(
         CUSTOM_TEMPLATE_VISIBILITY_KEYS.map((k) => [k, globalVisibility(k)]),
      ),
   });

   const openCreate = () => {
      const base =
         INVOICE_TEMPLATES.find((t) => t.id === activeTemplateId) ||
         INVOICE_TEMPLATES[0];
      const draft = draftFromGlobals(base.id, base.accent);
      draft.name = "Custom Template";
      setBuilderError("");
      setBuilder(draft);
   };

   const openEditCustom = (ct: CustomInvoiceTemplate) => {
      const base = INVOICE_TEMPLATES.find((t) => t.id === ct.baseTemplateId);
      const draft = draftFromGlobals(ct.baseTemplateId, base?.accent || "#0F766E");
      draft.id = ct.id;
      draft.name = ct.name;
      if (ct.accentColor !== undefined) draft.accentColor = ct.accentColor;
      if (ct.invoiceHeader !== undefined) draft.invoiceHeader = ct.invoiceHeader;
      if (ct.invoiceFooter !== undefined) draft.invoiceFooter = ct.invoiceFooter;
      if (ct.termsText !== undefined) draft.termsText = ct.termsText;
      for (const k of CUSTOM_TEMPLATE_VISIBILITY_KEYS) {
         if (ct[k] !== undefined) draft.visibility[k] = ct[k] as boolean;
      }
      setBuilderError("");
      setBuilder(draft);
   };

   const openDuplicateCustom = (ct: CustomInvoiceTemplate) => {
      openEditCustom(ct);
      setBuilder((d) =>
         d ? { ...d, id: null, name: `${ct.name} Copy` } : d,
      );
   };

   const saveBuilder = () => {
      if (!builder) return;
      const name = builder.name.trim();
      if (!name) {
         setBuilderError("Give the template a name.");
         return;
      }
      if (
         customTemplates.some(
            (t) => t.id !== builder.id && t.name.toLowerCase() === name.toLowerCase(),
         )
      ) {
         setBuilderError("A custom template with this name already exists.");
         return;
      }
      const entry: CustomInvoiceTemplate = {
         id: builder.id ?? newCustomInvoiceTemplateId(),
         name,
         baseTemplateId: builder.baseTemplateId,
         accentColor: builder.accentColor || undefined,
         invoiceHeader: builder.invoiceHeader,
         invoiceFooter: builder.invoiceFooter,
         termsText: builder.termsText,
         ...Object.fromEntries(
            CUSTOM_TEMPLATE_VISIBILITY_KEYS.map((k) => [
               k,
               builder.visibility[k] !== false,
            ]),
         ),
      };
      const next = builder.id
         ? customTemplates.map((t) => (t.id === builder.id ? entry : t))
         : [...customTemplates, entry];
      onConfigChange(CUSTOM_INVOICE_TEMPLATES_KEY, next);
      setBuilder(null);
   };

   // Import confirm: the modal has already collected the user's
   // reviewed draft; convert it into a stored entry exactly the
   // way saveBuilder does (visibility seeded from the current
   // globals), with a unique name. Persistence still flows
   // through the header Save, like every other template change.
   const confirmImport = (draft: {
      name: string;
      baseTemplateId: string;
      accentColor?: string;
      invoiceHeader?: string;
      invoiceFooter?: string;
      termsText?: string;
   }) => {
      let name = draft.name.trim() || "Imported Template";
      if (customTemplates.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
         let n = 2;
         while (
            customTemplates.some(
               (t) => t.name.toLowerCase() === `${name} (${n})`.toLowerCase(),
            )
         ) {
            n++;
         }
         name = `${name} (${n})`;
      }
      const entry: CustomInvoiceTemplate = {
         id: newCustomInvoiceTemplateId(),
         name,
         baseTemplateId: draft.baseTemplateId,
         accentColor: draft.accentColor || undefined,
         invoiceHeader: draft.invoiceHeader || "",
         invoiceFooter: draft.invoiceFooter || "",
         termsText: draft.termsText || "",
         ...Object.fromEntries(
            CUSTOM_TEMPLATE_VISIBILITY_KEYS.map((k) => [k, globalVisibility(k)]),
         ),
      };
      onConfigChange(CUSTOM_INVOICE_TEMPLATES_KEY, [...customTemplates, entry]);
      setImportOpen(false);
   };

   const confirmDeleteCustom = () => {
      if (!deleteTarget) return;
      onConfigChange(
         CUSTOM_INVOICE_TEMPLATES_KEY,
         customTemplates.filter((t) => t.id !== deleteTarget.id),
      );
      // Deleting the ACTIVE template clears the selection — the
      // renderer falls back to the default built-in design
      // instead of pointing at a template that no longer exists.
      if (activeTemplateId === deleteTarget.id) {
         onConfigChange("invoiceTemplateId", undefined);
      }
      setDeleteTarget(null);
   };

   // Preview resolution shared by built-in and custom ids.
   const previewCustom = findCustomInvoiceTemplate(customConfig, previewTemplateId);
   const previewBase = INVOICE_TEMPLATES.find(
      (t) => t.id === (previewCustom?.baseTemplateId || previewTemplateId),
   );
   const previewCustomization = applyInvoiceTemplateSelection(
      {
         ...values,
         ...customConfig,
         templateId: previewTemplateId,
         accentColor:
            customConfig.accentColor ||
            (previewCustom ? undefined : previewBase?.accent),
      },
      customConfig,
   );
   const previewName =
      previewCustom?.name || previewBase?.name || "Template";

   const builderBase = builder
      ? INVOICE_TEMPLATES.find((t) => t.id === builder.baseTemplateId)
      : undefined;
   const builderPreviewCustomization = builder
      ? {
           templateId: builder.baseTemplateId,
           accentColor: builder.accentColor || undefined,
           invoiceHeader: builder.invoiceHeader || undefined,
           invoiceFooter: builder.invoiceFooter || undefined,
           termsText: builder.termsText || undefined,
           storeName: values.storeName,
           phone: values.phone,
           address: values.address,
           ...Object.fromEntries(
              CUSTOM_TEMPLATE_VISIBILITY_KEYS.map((k) => [
                 k,
                 builder.visibility[k] !== false,
              ]),
           ),
        }
      : null;

   return (
      <Stack spacing={3}>
         {/* 1. SECTION: INVOICE SETTINGS (global) */}
         <Box>
            <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} mb={1.5} sx={{ flexWrap: "wrap", columnGap: 2 }}>
               <Typography variant="h6" fontWeight={700}>
                  Invoice Settings
               </Typography>
            </Stack>

            {/* RP-7 (C7): store phone, address and language are
                edited only in the General Store tab; invoices
                keep reading the same saved values. */}
            <Typography variant="caption" color="text.secondary" display="block" mb={2}>
               Store phone, address and language are set once in the General Store tab and used on invoices automatically.
            </Typography>

            {/* Global field standard: one field per row, label
                above, placeholder inside, helper below. */}
            <Stack spacing={2.5}>
               <SettingsField
                  label="Invoice Header Subtitle"
                  helper="Printed under the store name at the top of invoices."
               >
                  <TextField
                     fullWidth
                     size="small"
                     value={values.invoiceHeader || ""}
                     onChange={(e) => onChange("invoiceHeader", e.target.value)}
                     placeholder="Official Sales Invoice & Receipt"
                  />
               </SettingsField>
               <SettingsField
                  label="Closing Thank-You Note"
                  helper="Printed at the bottom of every invoice."
               >
                  <TextField
                     fullWidth
                     size="small"
                     value={values.invoiceFooter || "Thank you for shopping with us! Please come again."}
                     onChange={(e) => onChange("invoiceFooter", e.target.value)}
                     placeholder="Thank you for shopping with us! Please come again."
                  />
               </SettingsField>
               <SettingsField
                  label="Invoice Accent Color"
                  helper="The accent colour the selected invoice template is rendered with."
               >
                  <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap" gap={1.5}>
                     <AccentSwatches
                        value={selectedAccent}
                        onPick={(hex) => onConfigChange("accentColor", hex)}
                     />
                     <Typography variant="body2" fontWeight={600}>
                        {selectedAccentName}
                     </Typography>
                  </Stack>
               </SettingsField>
               <SettingsField
                  label="Warranty Terms & Conditions"
                  helper="Shown on invoices while 'Print Return & Warranty Terms' is switched on below."
                  width="wide"
               >
                  <TextField
                     fullWidth
                     size="small"
                     multiline
                     rows={2}
                     value={customConfig.termsText || DEFAULT_TERMS}
                     onChange={(e) => onConfigChange("termsText", e.target.value)}
                     placeholder="Enter the terms printed on invoices"
                  />
               </SettingsField>
            </Stack>

            {/* Visibility toggles — RP-2 (D6/D7): all eight persist
                to customConfig; the two of the same name that used
                to be StoreSetting columns are not read anywhere. */}
            <Typography variant="subtitle2" fontWeight={700} mt={2.5} mb={0.5}>
               Invoice Elements
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
               Choose what prints on every invoice. Changes apply to the selected template and previews immediately.
            </Typography>
            {/* Divided panel: one surface, the switch LEADS each
                row, followed by the title and description group.
                The keys, defaults and write path are unchanged. */}
            <Box
               sx={{
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 2,
                  overflow: "hidden",
                  bgcolor: "background.paper",
               }}
            >
               {VISIBILITY_FIELDS.map((item, index) => {
                  const isChecked = Boolean(customConfig[item.key] ?? true);
                  return (
                     <React.Fragment key={item.key}>
                        {index > 0 && <Divider />}
                        <Stack
                           direction="row"
                           alignItems="center"
                           spacing={1.75}
                           sx={{ px: 2, py: 1.5 }}
                        >
                           <CustomSwitch
                              checked={isChecked}
                              onChange={(e) =>
                                 onConfigChange(item.key, e.target.checked)
                              }
                           />
                           <Box minWidth={0}>
                              <Typography variant="subtitle2" fontWeight={600}>
                                 {item.label}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" display="block">
                                 {item.desc}
                              </Typography>
                           </Box>
                        </Stack>
                     </React.Fragment>
                  );
               })}
            </Box>
         </Box>

         <Divider />

         {/* 2. SECTION: BUILT-IN TEMPLATES */}
         <Box>
            <Typography variant="h6" fontWeight={700}>
               Built-in Templates
            </Typography>
            <Typography variant="body2" color="text.secondary" mb={1}>
               Select the default invoice template, or click a card to preview it with sample data. Every preview renders live with the selected accent colour.
               {activeCustom && (
                  <>
                     {" "}Currently active: the custom template{" "}
                     <strong>{activeCustom.name}</strong> (see below).
                  </>
               )}
            </Typography>

            <Tabs
               value={categoryFilter}
               onChange={(_, val) => setCategoryFilter(val)}
               variant="scrollable"
               scrollButtons="auto"
               sx={{ mb: 2, borderBottom: 1, borderColor: "divider" }}
            >
               {["All", "Standard A4", "Thermal POS", "Compact A5", "Specialized"].map((cat) => (
                  <Tab key={cat} label={cat === "All" ? `All Templates (18)` : cat} value={cat} sx={{ textTransform: "none", fontWeight: 600 }} />
               ))}
            </Tabs>

            <Grid container spacing={2}>
               {filteredTemplates.map((template) => {
                  const isSelected = activeTemplateId === template.id;
                  return (
                     // RP-5: three-across only from lg up.
                     <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={template.id}>
                        <Box sx={{ position: "relative", height: "100%", display: "flex", flexDirection: "column", pt: "13px" }}>
                           {/* Category ribbon — a folder-style tab
                               sitting on the card's top edge: soft
                               accent tint, accent dot, uppercase
                               category, slanted right edge. */}
                           <Box
                              sx={{
                                 position: "absolute",
                                 top: 0,
                                 left: 20,
                                 zIndex: 2,
                                 height: 26,
                                 display: "flex",
                                 alignItems: "center",
                                 gap: 0.75,
                                 pl: 1.25,
                                 pr: 2.5,
                                 bgcolor: (theme) =>
                                    alpha(selectedAccent, theme.palette.mode === "dark" ? 0.28 : 0.14),
                                 color: (theme) =>
                                    theme.palette.mode === "dark"
                                       ? shadeHex(selectedAccent, 48)
                                       : shadeHex(selectedAccent, -10),
                                 clipPath: "polygon(0 0, 100% 0, calc(100% - 10px) 100%, 0 100%)",
                              }}
                           >
                              <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: selectedAccent, flexShrink: 0 }} />
                              <Typography sx={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", lineHeight: 1, whiteSpace: "nowrap" }}>
                                 {template.category}
                              </Typography>
                           </Box>
                        <Card
                           variant="outlined"
                           onClick={() => handleOpenPreview(template.id)}
                           sx={{
                              flexGrow: 1,
                              display: "flex",
                              flexDirection: "column",
                              borderRadius: 2.5,
                              transition: "transform 0.25s ease, box-shadow 0.25s ease, border-color 0.25s ease",
                              borderWidth: isSelected ? 2 : 1,
                              borderColor: isSelected ? selectedAccent : "divider",
                              bgcolor: "background.paper",
                              position: "relative",
                              overflow: "hidden",
                              cursor: "pointer",
                              "&:hover": {
                                 transform: "translateY(-4px)",
                                 borderColor: selectedAccent,
                                 boxShadow: `0 12px 32px ${alpha(selectedAccent, 0.25)}`,
                                 "& .tpl-thumb-inner": {
                                    transform: "translateX(-50%) scale(0.42)",
                                 },
                                 "& .tpl-badge": {
                                    boxShadow: (theme) =>
                                       `${theme.shadows[3]}, 0 0 0 4px ${alpha(selectedAccent, 0.25)}`,
                                 },
                              },
                              "@media (prefers-reduced-motion: reduce)": {
                                 transition: "none",
                                 "&:hover": {
                                    transform: "none",
                                    "& .tpl-thumb-inner": {
                                       transform: "translateX(-50%) scale(0.38)",
                                    },
                                 },
                              },
                           }}
                        >
                           {isSelected && (
                              <Chip
                                 label="Active"
                                 size="small"
                                 color="primary"
                                 sx={{
                                    position: "absolute",
                                    top: 10,
                                    left: 10,
                                    zIndex: 3,
                                    height: 22,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    boxShadow: (theme) => theme.shadows[3],
                                 }}
                              />
                           )}
                           {/* Preview block — the live-rendered
                               template, with the circular badge
                               overlapping its lower edge. */}
                           <Box sx={{ position: "relative", mx: 1.5, mt: 1.5 }}>
                              <TemplateThumbnail template={template} accentColor={selectedAccent} />
                              <Box
                                 className="tpl-badge"
                                 sx={{
                                    position: "absolute",
                                    left: 16,
                                    bottom: -21,
                                    zIndex: 2,
                                    width: 42,
                                    height: 42,
                                    borderRadius: "50%",
                                    bgcolor: "background.paper",
                                    border: "1px solid",
                                    borderColor: "divider",
                                    boxShadow: (theme) => theme.shadows[3],
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    color: selectedAccent,
                                    transition: "box-shadow 0.25s ease",
                                 }}
                              >
                                 {/* Paper-size badge: the circle
                                     carries the template's actual
                                     paper size, read from its own
                                     configuration — never a fixed
                                     label. */}
                                 <Typography
                                    sx={{
                                       fontWeight: 800,
                                       lineHeight: 1,
                                       fontSize:
                                          (template.paperSize || "Custom").length <= 2
                                             ? 13
                                             : (template.paperSize || "Custom").length <= 4
                                               ? 10.5
                                               : 9,
                                    }}
                                 >
                                    {template.paperSize || "Custom"}
                                 </Typography>
                              </Box>
                           </Box>
                           {/* Content panel — centred title with
                               the paper-size chip beside it, the
                               accent rule, and the default action
                               centred on the card surface. */}
                           <Box
                              sx={{
                                 px: 2,
                                 pt: 3.75,
                                 pb: 2,
                                 display: "flex",
                                 flexDirection: "column",
                                 alignItems: "center",
                                 flexGrow: 1,
                              }}
                           >
                              <Stack direction="row" justifyContent="center" alignItems="center" spacing={1}>
                                 <Typography variant="subtitle1" fontWeight={700} textAlign="center">
                                    {template.name}
                                 </Typography>
                                 <Chip
                                    label={template.paperSize}
                                    size="small"
                                    color={template.paperSize.includes("mm") ? "warning" : "default"}
                                    sx={{ fontWeight: 700, fontSize: "10px", height: 20 }}
                                 />
                              </Stack>
                              <Box sx={{ width: 36, height: 3, borderRadius: 1, bgcolor: selectedAccent, mt: 1.25 }} />
                              <Box sx={{ flexGrow: 1 }} />
                              <Button
                                 variant={isSelected ? "contained" : "outlined"}
                                 size="small"
                                 sx={{
                                    mt: 1.75,
                                    minWidth: 150,
                                    ...(isSelected
                                       ? {
                                            bgcolor: selectedAccent,
                                            color: "#fff",
                                            "&:hover": { bgcolor: shadeHex(selectedAccent, -12) },
                                         }
                                       : {
                                            borderColor: alpha(selectedAccent, 0.55),
                                            color: "text.primary",
                                            "&:hover": {
                                               borderColor: selectedAccent,
                                               bgcolor: alpha(selectedAccent, 0.08),
                                            },
                                         }),
                                 }}
                                 onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectDefaultTemplate(template.id);
                                 }}
                              >
                                 {isSelected ? "Selected" : "Set As Default"}
                              </Button>
                           </Box>
                        </Card>
                        </Box>
                     </Grid>
                  );
               })}
            </Grid>
         </Box>

         <Divider />

         {/* 3. SECTION: CUSTOM TEMPLATES */}
         <Box>
            <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} mb={1.5} sx={{ flexWrap: "wrap", columnGap: 2 }}>
               <Box>
                  <Typography variant="h6" fontWeight={700}>
                     Custom Templates
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                     Your own designs, based on a built-in layout with your colours, texts and element visibility.
                  </Typography>
               </Box>
               <Stack direction="row" spacing={1} sx={{ mt: { xs: 1, sm: 0 }, alignSelf: { xs: "flex-start", sm: "center" }, flexShrink: 0 }}>
                  <Button
                     variant="outlined"
                     size="small"
                     startIcon={<Icon icon="solar:bill-list-bold-duotone" size="small" />}
                     onClick={() => setImportOpen(true)}
                     sx={{ whiteSpace: "nowrap" }}
                  >
                     Import Template
                  </Button>
                  <Button
                     variant="contained"
                     size="small"
                     startIcon={<Icon icon="solar:add-circle-bold" size="small" />}
                     onClick={openCreate}
                     sx={{ whiteSpace: "nowrap" }}
                  >
                     Create Custom Invoice
                  </Button>
               </Stack>
            </Stack>

            {customTemplates.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  No custom templates yet. Create one with the button above — you can base it on any built-in layout.
               </Typography>
            ) : (
               <Grid container spacing={2}>
                  {customTemplates.map((ct) => {
                     const base = INVOICE_TEMPLATES.find((t) => t.id === ct.baseTemplateId);
                     const isSelected = activeTemplateId === ct.id;
                     // The card's accent identity: the template's own
                     // accent when it has one, else the selected
                     // global accent (mirrors the preview fallback).
                     const cardAccent = ct.accentColor || selectedAccent;
                     const paperSize = base?.paperSize || "Custom";
                     return (
                        <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={ct.id}>
                        <Box sx={{ position: "relative", height: "100%", display: "flex", flexDirection: "column", pt: "13px" }}>
                           {/* Category ribbon — same folder-tab as the
                               built-in cards, tinted with this
                               template's accent. */}
                           <Box
                              sx={{
                                 position: "absolute",
                                 top: 0,
                                 left: 20,
                                 zIndex: 2,
                                 height: 26,
                                 display: "flex",
                                 alignItems: "center",
                                 gap: 0.75,
                                 pl: 1.25,
                                 pr: 2.5,
                                 bgcolor: alpha(cardAccent, theme.palette.mode === "dark" ? 0.28 : 0.14),
                                 color: shadeHex(cardAccent, theme.palette.mode === "dark" ? 48 : -10),
                                 clipPath: "polygon(0 0, 100% 0, calc(100% - 10px) 100%, 0 100%)",
                              }}
                           >
                              <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: cardAccent, flexShrink: 0 }} />
                              <Typography sx={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", lineHeight: 1, whiteSpace: "nowrap" }}>
                                 Custom Template
                              </Typography>
                           </Box>
                           <Card
                              variant="outlined"
                              onClick={() => handleOpenPreview(ct.id)}
                              sx={{
                                 position: "relative",
                                 flexGrow: 1,
                                 display: "flex",
                                 flexDirection: "column",
                                 borderRadius: 2.5,
                                 borderWidth: isSelected ? 2 : 1,
                                 borderColor: isSelected ? cardAccent : "divider",
                                 cursor: "pointer",
                                 transition: "transform 0.25s ease, box-shadow 0.25s ease, border-color 0.25s ease",
                                 "&:hover": {
                                    transform: "translateY(-4px)",
                                    borderColor: cardAccent,
                                    boxShadow: `0 12px 32px ${alpha(cardAccent, 0.25)}`,
                                    "& .tpl-thumb-inner": {
                                       transform: "translateX(-50%) scale(0.42)",
                                    },
                                    "& .tpl-badge": {
                                       boxShadow: (theme) =>
                                          `${theme.shadows[3]}, 0 0 0 4px ${alpha(cardAccent, 0.25)}`,
                                    },
                                 },
                                 "@media (prefers-reduced-motion: reduce)": {
                                    transition: "none",
                                    "&:hover": {
                                       transform: "none",
                                       "& .tpl-thumb-inner": {
                                          transform: "translateX(-50%) scale(0.38)",
                                       },
                                    },
                                 },
                              }}
                           >
                              {isSelected && (
                                 <Chip
                                    label="Active"
                                    color="success"
                                    size="small"
                                    sx={{
                                       position: "absolute",
                                       top: 10,
                                       left: 10,
                                       zIndex: 3,
                                       fontWeight: 700,
                                       height: 22,
                                       fontSize: 11,
                                    }}
                                 />
                              )}
                              <Box sx={{ position: "relative", mx: 1.5, mt: 1.5 }}>
                                 <CustomTemplateThumbnail template={ct} cacheKey={JSON.stringify(ct)} accentColor={customConfig.accentColor} />
                                 {/* Paper-size badge: the circular seam
                                     badge carries the template's actual
                                     paper size (from its base layout),
                                     not an icon. */}
                                 <Box
                                    className="tpl-badge"
                                    sx={{
                                       position: "absolute",
                                       left: 16,
                                       bottom: -21,
                                       zIndex: 2,
                                       width: 42,
                                       height: 42,
                                       borderRadius: "50%",
                                       bgcolor: "background.paper",
                                       border: "1px solid",
                                       borderColor: "divider",
                                       boxShadow: (theme) => theme.shadows[3],
                                       display: "flex",
                                       alignItems: "center",
                                       justifyContent: "center",
                                       color: cardAccent,
                                       transition: "box-shadow 0.25s ease",
                                    }}
                                 >
                                    <Typography
                                       sx={{
                                          fontWeight: 800,
                                          lineHeight: 1,
                                          fontSize:
                                             paperSize.length <= 2
                                                ? 13
                                                : paperSize.length <= 4
                                                  ? 10.5
                                                  : 9,
                                       }}
                                    >
                                       {paperSize}
                                    </Typography>
                                 </Box>
                              </Box>
                              <Box
                                 sx={{
                                    px: 2,
                                    pt: 3.75,
                                    pb: 2,
                                    display: "flex",
                                    flexDirection: "column",
                                    alignItems: "center",
                                    flexGrow: 1,
                                 }}
                              >
                                 <Stack direction="row" spacing={0.75} alignItems="center" justifyContent="center">
                                    <Typography variant="subtitle1" fontWeight={700} textAlign="center">
                                       {ct.name}
                                    </Typography>
                                    <Chip label={paperSize} size="small" variant="outlined" sx={{ height: 20, fontSize: 11 }} />
                                 </Stack>
                                 <Typography variant="caption" color="text.secondary" textAlign="center" display="block" mt={0.25}>
                                    Based on {base?.name || ct.baseTemplateId}
                                 </Typography>
                                 <Box sx={{ width: 36, height: 3, borderRadius: 1, bgcolor: cardAccent, mt: 1.25 }} />
                                 <Box sx={{ flexGrow: 1 }} />
                                 <Button
                                    size="small"
                                    variant={isSelected ? "contained" : "outlined"}
                                    sx={{
                                       mt: 1.75,
                                       minWidth: 150,
                                       ...(isSelected
                                          ? {
                                               bgcolor: cardAccent,
                                               color: "#fff",
                                               "&:hover": { bgcolor: shadeHex(cardAccent, -12) },
                                            }
                                          : {
                                               borderColor: alpha(cardAccent, 0.55),
                                               color: "text.primary",
                                               "&:hover": {
                                                  borderColor: cardAccent,
                                                  bgcolor: alpha(cardAccent, 0.08),
                                               },
                                            }),
                                    }}
                                    onClick={(e) => {
                                       e.stopPropagation();
                                       handleSelectDefaultTemplate(ct.id);
                                    }}
                                 >
                                    {isSelected ? "Selected" : "Set As Default"}
                                 </Button>
                                 <Stack direction="row" spacing={0.75} mt={1.25} justifyContent="center">
                                    <Tooltip disableInteractive title="Preview">
                                       <IconButton
                                          size="small"
                                          color="primary"
                                          onClick={(e) => {
                                             e.stopPropagation();
                                             handleOpenPreview(ct.id);
                                          }}
                                          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                       >
                                          <Icon icon="solar:eye-bold" size="small" />
                                       </IconButton>
                                    </Tooltip>
                                    <Tooltip disableInteractive title="Edit template">
                                       <IconButton
                                          size="small"
                                          onClick={(e) => {
                                             e.stopPropagation();
                                             openEditCustom(ct);
                                          }}
                                          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                       >
                                          <Icon icon="solar:pen-2-bold-duotone" size="small" />
                                       </IconButton>
                                    </Tooltip>
                                    <Tooltip disableInteractive title="Duplicate">
                                       <IconButton
                                          size="small"
                                          onClick={(e) => {
                                             e.stopPropagation();
                                             openDuplicateCustom(ct);
                                          }}
                                          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                       >
                                          <Icon icon="solar:copy-bold" size="small" />
                                       </IconButton>
                                    </Tooltip>
                                    <Tooltip disableInteractive title="Delete">
                                       <IconButton
                                          size="small"
                                          color="error"
                                          onClick={(e) => {
                                             e.stopPropagation();
                                             setDeleteTarget(ct);
                                          }}
                                          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                       >
                                          <Icon icon="solar:trash-bin-trash-bold-duotone" size="small" />
                                       </IconButton>
                                    </Tooltip>
                                 </Stack>
                              </Box>
                           </Card>
                        </Box>
                        </Grid>
                     );
                  })}
               </Grid>
            )}
         </Box>

         {/* 4. PREVIEW MODAL (built-in + custom) — the preview
             area is the only scroll region; the actions stay
             pinned beneath it, and the modal keeps the shared
             CustomModal padding instead of the old p:0 override
             that left the title flush against the edges. */}
         <CustomModal
            open={previewModalOpen}
            onClose={() => setPreviewModalOpen(false)}
            title={`Invoice Preview — ${previewName}`}
            closeIcon
            sx={{ width: { xs: "95%", sm: "85%", md: 850 }, borderRadius: 2 }}
         >
            <Box
               sx={{
                  maxHeight: "72vh",
                  overflow: "auto",
                  borderRadius: 1,
                  bgcolor: "background.default",
                  p: 2,
               }}
            >
               <InvoiceRenderer
                  order={SAMPLE_INVOICE_ORDER}
                  customization={previewCustomization}
                  templateId={previewCustomization.templateId}
               />
            </Box>
            <Stack direction="row" justifyContent="space-between" mt={2}>
               <Button onClick={() => setPreviewModalOpen(false)} color="inherit">
                  Close Preview
               </Button>
               <Button
                  variant="contained"
                  color="primary"
                  startIcon={<Icon icon="solar:check-circle-bold" size="small" />}
                  onClick={() => {
                     handleSelectDefaultTemplate(previewTemplateId);
                     setPreviewModalOpen(false);
                  }}
               >
                  Set as Active Default
               </Button>
            </Stack>
         </CustomModal>

         {/* 5. CUSTOM TEMPLATE BUILDER — shared CustomModal; the
             form/preview area scrolls on its own (the modal
             renders in a portal, so the Settings design layer is
             spread onto the scroll root for the standard field
             metrics), and the actions stay pinned beneath it
             instead of scrolling away or leaving a gap. */}
         <CustomModal
            open={builder !== null}
            onClose={() => setBuilder(null)}
            title={builder?.id ? "Edit Custom Template" : "Custom Invoice Builder"}
            size="lg"
            closeIcon
         >
            {builder && builderPreviewCustomization && (
               <>
               <Box
                  sx={{
                     maxHeight: "72vh",
                     overflowY: "auto",
                     pr: 0.5,
                     ...settingsDesignSx(theme),
                  }}
               >
               <Grid container spacing={2.5}>
                  <Grid size={{ xs: 12, md: 6 }}>
                     <Stack spacing={2}>
                        <SettingsField
                           label="Template Name"
                           helper="The name shown in the Custom Templates list."
                           error={builderError || null}
                        >
                           <TextField
                              fullWidth
                              size="small"
                              value={builder.name}
                              onChange={(e) => setBuilder({ ...builder, name: e.target.value })}
                              error={!!builderError}
                              placeholder="e.g. Corporate Copy"
                           />
                        </SettingsField>
                        <SettingsField
                           label="Base Layout"
                           helper={`The built-in design this template is based on. Paper size follows the base layout${builderBase ? ` (${builderBase.paperSize})` : ""} — the renderer designs each layout at its own size.`}
                        >
                           <CustomAutocomplete
                              arrow
                              size="small"
                              options={INVOICE_TEMPLATES}
                              getOptionLabel={(o: any) => o?.name || ""}
                              isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                              value={builderBase || null}
                              onChange={(next: any) =>
                                 next &&
                                 setBuilder({ ...builder, baseTemplateId: next.id })
                              }
                              placeholder="Select base layout"
                           />
                        </SettingsField>
                        <Box>
                           <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.75}>
                              Accent Color
                           </Typography>
                           <Stack direction="row" spacing={1.5} flexWrap="wrap" gap={1.5} alignItems="center">
                              <AccentSwatches
                                 value={builder.accentColor}
                                 onPick={(hex) => setBuilder({ ...builder, accentColor: hex })}
                              />
                              <Box
                                 component="input"
                                 type="color"
                                 aria-label="Custom accent colour"
                                 value={/^#[0-9A-Fa-f]{6}$/.test(builder.accentColor) ? builder.accentColor : "#0F766E"}
                                 onChange={(e: any) => setBuilder({ ...builder, accentColor: e.target.value })}
                                 sx={{ width: 40, height: 40, p: 0, border: "1px solid", borderColor: "divider", borderRadius: "50%", bgcolor: "transparent", cursor: "pointer", overflow: "hidden" }}
                              />
                              <Typography variant="body2" fontWeight={600}>
                                 {accentColorPresets.find((c) => c.hex === builder.accentColor)?.name || builder.accentColor}
                              </Typography>
                           </Stack>
                           <Typography variant="caption" color="text.secondary" display="block" mt={0.75}>
                              Overrides the base layout&apos;s accent colour for this template only. Use the round colour well for a custom shade.
                           </Typography>
                        </Box>
                        <SettingsField
                           label="Invoice Header Subtitle"
                           helper="Printed under the store name on this template. Leave empty to use the invoice-wide subtitle."
                        >
                           <TextField
                              fullWidth
                              size="small"
                              value={builder.invoiceHeader}
                              onChange={(e) => setBuilder({ ...builder, invoiceHeader: e.target.value })}
                              placeholder="Official Sales Invoice & Receipt"
                           />
                        </SettingsField>
                        <SettingsField
                           label="Closing Thank-You Note"
                           helper="Printed at the bottom of this template's invoices."
                        >
                           <TextField
                              fullWidth
                              size="small"
                              value={builder.invoiceFooter}
                              onChange={(e) => setBuilder({ ...builder, invoiceFooter: e.target.value })}
                              placeholder="Thank you for shopping with us! Please come again."
                           />
                        </SettingsField>
                        <SettingsField
                           label="Warranty Terms & Conditions"
                           helper="Terms text printed by this template when terms are shown."
                           width="wide"
                        >
                           <TextField
                              fullWidth
                              size="small"
                              multiline
                              rows={2}
                              value={builder.termsText}
                              onChange={(e) => setBuilder({ ...builder, termsText: e.target.value })}
                              placeholder="Enter the terms printed on invoices"
                           />
                        </SettingsField>
                        <Box>
                           <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.5}>
                              Elements
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                              Choose which elements this template prints.
                           </Typography>
                           <Grid container spacing={0.5}>
                              {VISIBILITY_FIELDS.map((item) => (
                                 <Grid size={{ xs: 12, sm: 6 }} key={item.key}>
                                    <FormControlLabel
                                       sx={{ gap: 1.25, m: 0 }}
                                       control={
                                          <CustomSwitch
                                             checked={builder.visibility[item.key] !== false}
                                             onChange={(e) =>
                                                setBuilder({
                                                   ...builder,
                                                   visibility: { ...builder.visibility, [item.key]: e.target.checked },
                                                })
                                             }
                                          />
                                       }
                                       label={<Typography variant="body2">{item.label}</Typography>}
                                    />
                                 </Grid>
                              ))}
                           </Grid>
                        </Box>
                        <Stack direction="row" spacing={1} alignItems="center">
                           <Typography variant="body2" color="text.secondary">
                              Font
                           </Typography>
                           <Chip label="Not yet supported" size="small" variant="outlined" />
                           <Typography variant="caption" color="text.secondary">
                              Fonts follow the base layout design — the print renderer has no per-template font setting yet.
                           </Typography>
                        </Stack>
                     </Stack>
                  </Grid>
                  <Grid size={{ xs: 12, md: 6 }}>
                     <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.75}>
                        Live Preview
                     </Typography>
                     <Box
                        sx={{
                           position: "relative",
                           height: 420,
                           overflow: "hidden",
                           borderRadius: 1,
                           border: "1px solid",
                           borderColor: "divider",
                           bgcolor: "#fff",
                        }}
                     >
                        <Box
                           sx={{
                              position: "absolute",
                              top: 0,
                              left: "50%",
                              width: 680,
                              transform: "translateX(-50%) scale(0.55)",
                              transformOrigin: "top center",
                              pointerEvents: "none",
                              userSelect: "none",
                           }}
                        >
                           <InvoiceRenderer
                              order={SAMPLE_INVOICE_ORDER}
                              templateId={builder.baseTemplateId}
                              customization={{
                                 ...builderPreviewCustomization,
                                 paperSize: builderBase?.paperSize as any,
                              }}
                           />
                        </Box>
                     </Box>
                     <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                        Preview uses sample data. Saving adds the template to the settings form — press Save Changes in the header to persist it.
                     </Typography>
                  </Grid>
               </Grid>
               </Box>
               <Stack
                  direction="row"
                  justifyContent="flex-end"
                  spacing={1.5}
                  mt={2}
                  pt={2}
                  borderTop="1px solid"
                  borderColor="divider"
               >
                  <Button variant="outlined" color="inherit" onClick={() => setBuilder(null)}>
                     Cancel
                  </Button>
                  <Button variant="contained" onClick={saveBuilder}>
                     Save Template
                  </Button>
               </Stack>
               </>
            )}
         </CustomModal>

         {/* Delete custom template confirmation */}
         <AlertDialog
            open={deleteTarget !== null}
            onClose={() => setDeleteTarget(null)}
            type="error"
            title={`Delete the custom template "${deleteTarget?.name}"? This cannot be undone.`}
            confirmText="Delete Template"
            cancelText="Cancel"
            onConfirm={confirmDeleteCustom}
         />

         {/* Import from Google Docs / .docx — parses server-side,
             saves nothing until the user confirms and then uses
             the header Save like any other template change. */}
         <ImportTemplateModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            globalAccent={selectedAccent}
            defaultBaseTemplateId={
               INVOICE_TEMPLATES.some((t) => t.id === activeTemplateId)
                  ? activeTemplateId
                  : INVOICE_TEMPLATES[0].id
            }
            storeValues={values}
            onConfirm={confirmImport}
         />

      </Stack>
   );
}
