"use client";

import React, { useRef, useState } from "react";
import {
   Alert,
   Box,
   Button,
   Chip,
   CircularProgress,
   Stack,
   Tab,
   Tabs,
   TextField,
   Typography,
   useTheme,
} from "@mui/material";
import Icon from "@src/components/Icon";
import CustomModal from "@src/components/Modal";
import CustomAutocomplete from "@src/components/Autocomplete";
import SettingsField from "./SettingsField";
import { AccentSwatches, accentPresetName } from "./AccentSwatches";
import { settingsDesignSx } from "../Layout/settingsDesign";
import { INVOICE_TEMPLATES, SAMPLE_INVOICE_ORDER } from "@src/components/InvoiceTemplates/templates";
import InvoiceRenderer from "@src/components/InvoiceTemplates/InvoiceRenderer";
import type { ConversionNote, ImportedTemplateDraft } from "@src/lib/docxImport";

export interface ConfirmedImport {
   name: string;
   baseTemplateId: string;
   accentColor?: string;
   invoiceHeader?: string;
   invoiceFooter?: string;
   termsText?: string;
}

interface ImportTemplateModalProps {
   open: boolean;
   onClose: () => void;
   /** Current global accent — the preview's fallback colour. */
   globalAccent: string;
   /** Base layout to preselect (the active template when built-in). */
   defaultBaseTemplateId: string;
   /** Store identity fields for the preview render. */
   storeValues: any;
   onConfirm: (draft: ConfirmedImport) => void;
}

/**
 * Import an invoice design from Google Docs (share link) or an
 * uploaded .docx export. The document is parsed and mapped on
 * the SERVER (POST /api/settings/import-template) — nothing is
 * saved by importing; the user reviews the converted draft and
 * its conversion report here, adjusts the name, base layout
 * and accent, and only Confirm hands the draft to the Settings
 * form (which the header Save then persists, exactly like a
 * template built in the builder).
 */
export default function ImportTemplateModal({
   open,
   onClose,
   globalAccent,
   defaultBaseTemplateId,
   storeValues,
   onConfirm,
}: ImportTemplateModalProps) {
   const theme = useTheme();
   const [step, setStep] = useState<"choose" | "preview">("choose");
   const [method, setMethod] = useState<"link" | "upload">("link");
   const [url, setUrl] = useState("");
   const [file, setFile] = useState<File | null>(null);
   const [dragOver, setDragOver] = useState(false);
   const [loading, setLoading] = useState(false);
   const [error, setError] = useState("");
   const [notes, setNotes] = useState<ConversionNote[]>([]);
   const [name, setName] = useState("");
   const [baseTemplateId, setBaseTemplateId] = useState(defaultBaseTemplateId);
   const [accentColor, setAccentColor] = useState<string>("");
   const [texts, setTexts] = useState({ invoiceHeader: "", invoiceFooter: "", termsText: "" });
   const fileInputRef = useRef<HTMLInputElement>(null);

   const reset = () => {
      setStep("choose");
      setUrl("");
      setFile(null);
      setError("");
      setNotes([]);
      setLoading(false);
   };

   const handleClose = () => {
      reset();
      onClose();
   };

   const pickFile = (f: File | null) => {
      setError("");
      if (!f) return;
      if (!/\.docx$/i.test(f.name)) {
         setError("Only .docx files are supported. In Google Docs use File → Download → Microsoft Word (.docx).");
         return;
      }
      if (f.size > 5 * 1024 * 1024) {
         setError("The file is larger than 5 MB. Please choose a smaller .docx document.");
         return;
      }
      setFile(f);
   };

   const runImport = async () => {
      setError("");
      setLoading(true);
      try {
         let res: Response;
         if (method === "link") {
            res = await fetch("/api/settings/import-template", {
               method: "POST",
               headers: { "Content-Type": "application/json" },
               body: JSON.stringify({ googleDocsUrl: url }),
            });
         } else {
            if (!file) {
               setError("Choose a .docx file first.");
               setLoading(false);
               return;
            }
            const form = new FormData();
            form.append("file", file);
            res = await fetch("/api/settings/import-template", {
               method: "POST",
               body: form,
            });
         }
         const data = await res.json().catch(() => null);
         if (!res.ok || !data?.draft) {
            setError(data?.error || "The document could not be imported. Please try again.");
            return;
         }
         const draft = data.draft as ImportedTemplateDraft;
         setName(draft.name || "Imported Template");
         setBaseTemplateId(defaultBaseTemplateId);
         setAccentColor(draft.accentColor || "");
         setTexts({
            invoiceHeader: draft.invoiceHeader || "",
            invoiceFooter: draft.invoiceFooter || "",
            termsText: draft.termsText || "",
         });
         setNotes(Array.isArray(data.notes) ? data.notes : []);
         setStep("preview");
      } catch {
         setError("The import request failed (network error). Please try again.");
      } finally {
         setLoading(false);
      }
   };

   const base = INVOICE_TEMPLATES.find((t) => t.id === baseTemplateId) || INVOICE_TEMPLATES[0];
   const previewAccent = accentColor || globalAccent || base.accent;

   return (
      <CustomModal
         open={open}
         onClose={handleClose}
         title={step === "choose" ? "Import Invoice Template" : "Review Imported Template"}
         size="lg"
         closeIcon
      >
         <Box sx={{ ...settingsDesignSx(theme) }}>
            {step === "choose" ? (
               <Stack spacing={2}>
                  <Typography variant="body2" color="text.secondary">
                     Import an invoice design from Google Docs. The document is converted into an
                     editable DevX template — a base layout plus the header, footer, terms and accent
                     colour recognised in the document. You review everything before anything is added.
                  </Typography>
                  <Tabs
                     value={method}
                     onChange={(_, v) => {
                        setMethod(v);
                        setError("");
                     }}
                     sx={{ borderBottom: 1, borderColor: "divider" }}
                  >
                     <Tab value="link" label="Google Docs Link" sx={{ textTransform: "none", fontWeight: 600 }} />
                     <Tab value="upload" label="Upload .docx" sx={{ textTransform: "none", fontWeight: 600 }} />
                  </Tabs>

                  {method === "link" ? (
                     <Stack spacing={1.5}>
                        <Typography variant="body2" color="text.secondary">
                           In Google Docs, open your invoice design and choose{" "}
                           <strong>Share → General access → “Anyone with the link” → Viewer</strong>,
                           then copy the link and paste it here. Private documents cannot be fetched —
                           export those as .docx and use the Upload tab instead. No Google password is
                           ever asked for.
                        </Typography>
                        <SettingsField label="Google Docs Link">
                           <TextField
                              fullWidth
                              size="small"
                              value={url}
                              onChange={(e) => setUrl(e.target.value)}
                              placeholder="https://docs.google.com/document/d/…/edit?usp=sharing"
                           />
                        </SettingsField>
                     </Stack>
                  ) : (
                     <Stack spacing={1.5}>
                        <Typography variant="body2" color="text.secondary">
                           In Google Docs use <strong>File → Download → Microsoft Word (.docx)</strong>,
                           then drop the file here. Maximum 5 MB.
                        </Typography>
                        <Box
                           onDragOver={(e) => {
                              e.preventDefault();
                              setDragOver(true);
                           }}
                           onDragLeave={() => setDragOver(false)}
                           onDrop={(e) => {
                              e.preventDefault();
                              setDragOver(false);
                              pickFile(e.dataTransfer.files?.[0] || null);
                           }}
                           sx={{
                              border: "1.5px dashed",
                              borderColor: dragOver ? "primary.main" : "divider",
                              borderRadius: 2,
                              bgcolor: dragOver ? "action.hover" : "background.default",
                              p: 3,
                              textAlign: "center",
                              transition: "all 0.15s ease",
                           }}
                        >
                           <Typography variant="body2" fontWeight={600} mb={0.5}>
                              Drag &amp; drop your .docx file here
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block" mb={1.5}>
                              or
                           </Typography>
                           <Button
                              variant="outlined"
                              size="small"
                              onClick={() => fileInputRef.current?.click()}
                           >
                              Browse File
                           </Button>
                           <input
                              ref={fileInputRef}
                              type="file"
                              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                              hidden
                              onChange={(e) => {
                                 pickFile(e.target.files?.[0] || null);
                                 e.target.value = "";
                              }}
                           />
                        </Box>
                        {file && (
                           <Stack direction="row" spacing={1} alignItems="center">
                              <Chip
                                 icon={<Icon icon="solar:bill-list-bold-duotone" size="small" />}
                                 label={`${file.name} · ${(file.size / 1024).toFixed(0)} KB`}
                                 onDelete={() => setFile(null)}
                                 variant="outlined"
                              />
                           </Stack>
                        )}
                     </Stack>
                  )}

                  {error && <Alert severity="error">{error}</Alert>}

                  <Stack direction="row" justifyContent="flex-end" spacing={1.5}>
                     <Button variant="outlined" color="inherit" onClick={handleClose} disabled={loading}>
                        Cancel
                     </Button>
                     <Button
                        variant="contained"
                        onClick={runImport}
                        disabled={loading || (method === "link" ? !url.trim() : !file)}
                        startIcon={loading ? <CircularProgress size={16} color="inherit" /> : undefined}
                     >
                        {loading ? "Converting…" : "Fetch & Convert"}
                     </Button>
                  </Stack>
               </Stack>
            ) : (
               <Stack spacing={2}>
                  <Box
                     sx={{
                        maxHeight: "62vh",
                        overflowY: "auto",
                        pr: 0.5,
                     }}
                  >
                     <Stack spacing={2}>
                        <SettingsField
                           label="Template Name"
                           helper="The name shown in the Custom Templates list."
                        >
                           <TextField
                              fullWidth
                              size="small"
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              placeholder="e.g. Imported Invoice"
                           />
                        </SettingsField>
                        <SettingsField
                           label="Base Layout"
                           helper={`The built-in design the imported texts and colour are applied to. Paper size follows the base layout (${base.paperSize}).`}
                        >
                           <CustomAutocomplete
                              arrow
                              size="small"
                              options={INVOICE_TEMPLATES}
                              getOptionLabel={(o: any) => o?.name || ""}
                              isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                              value={base}
                              onChange={(next: any) => next && setBaseTemplateId(next.id)}
                              placeholder="Select base layout"
                           />
                        </SettingsField>
                        <Box>
                           <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.75}>
                              Accent Color
                           </Typography>
                           <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" gap={1.5}>
                              <AccentSwatches value={accentColor} onPick={setAccentColor} />
                              <Typography variant="body2" fontWeight={600}>
                                 {accentColor ? accentPresetName(accentColor) : "Store accent"}
                              </Typography>
                           </Stack>
                           <Typography variant="caption" color="text.secondary" display="block" mt={0.75}>
                              {accentColor
                                 ? "Recognised from the document. Pick another swatch to override it."
                                 : "No colour was recognised in the document — the store's current accent will be used."}
                           </Typography>
                        </Box>
                        {texts.invoiceHeader && (
                           <SettingsField label="Invoice Header Subtitle" helper="Recognised from the document title. Editable later in the template builder.">
                              <TextField
                                 fullWidth
                                 size="small"
                                 value={texts.invoiceHeader}
                                 onChange={(e) => setTexts({ ...texts, invoiceHeader: e.target.value })}
                              />
                           </SettingsField>
                        )}
                        {texts.invoiceFooter && (
                           <SettingsField label="Closing Thank-You Note" helper="Recognised from the document. Editable later in the template builder.">
                              <TextField
                                 fullWidth
                                 size="small"
                                 value={texts.invoiceFooter}
                                 onChange={(e) => setTexts({ ...texts, invoiceFooter: e.target.value })}
                              />
                           </SettingsField>
                        )}
                        {texts.termsText && (
                           <SettingsField label="Warranty Terms & Conditions" helper="Recognised from the document's terms section." width="wide">
                              <TextField
                                 fullWidth
                                 size="small"
                                 multiline
                                 rows={2}
                                 value={texts.termsText}
                                 onChange={(e) => setTexts({ ...texts, termsText: e.target.value })}
                              />
                           </SettingsField>
                        )}
                        <Box>
                           <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.75}>
                              Live Preview
                           </Typography>
                           <Box
                              sx={{
                                 maxHeight: 380,
                                 overflow: "auto",
                                 borderRadius: 1,
                                 border: "1px solid",
                                 borderColor: "divider",
                                 bgcolor: "#fff",
                                 p: 2,
                              }}
                           >
                              <Box sx={{ width: 680, mx: "auto", maxWidth: "100%" }}>
                                 <InvoiceRenderer
                                    order={SAMPLE_INVOICE_ORDER}
                                    templateId={base.id}
                                    customization={{
                                       templateId: base.id,
                                       accentColor: previewAccent,
                                       invoiceHeader: texts.invoiceHeader || undefined,
                                       invoiceFooter: texts.invoiceFooter || undefined,
                                       termsText: texts.termsText || undefined,
                                       storeName: storeValues.storeName,
                                       phone: storeValues.phone,
                                       address: storeValues.address,
                                       paperSize: base.paperSize as any,
                                    }}
                                 />
                              </Box>
                           </Box>
                        </Box>
                        <Box>
                           <Typography variant="body2" fontSize={13} fontWeight={600} color="textSecondary" mb={0.75}>
                              Conversion Report
                           </Typography>
                           <Stack spacing={0.75}>
                              {notes.map((note, i) => (
                                 <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                                    <Box
                                       sx={{
                                          mt: 0.55,
                                          width: 8,
                                          height: 8,
                                          borderRadius: "50%",
                                          flexShrink: 0,
                                          bgcolor:
                                             note.kind === "mapped"
                                                ? "success.main"
                                                : note.kind === "unmapped"
                                                  ? "warning.main"
                                                  : "info.main",
                                       }}
                                    />
                                    <Typography variant="body2">{note.text}</Typography>
                                 </Stack>
                              ))}
                           </Stack>
                        </Box>
                     </Stack>
                  </Box>
                  <Stack
                     direction="row"
                     justifyContent="space-between"
                     spacing={1.5}
                     pt={2}
                     borderTop="1px solid"
                     borderColor="divider"
                  >
                     <Button variant="text" color="inherit" onClick={() => setStep("choose")}>
                        Back
                     </Button>
                     <Stack direction="row" spacing={1.5}>
                        <Button variant="outlined" color="inherit" onClick={handleClose}>
                           Cancel
                        </Button>
                        <Button
                           variant="contained"
                           disabled={!name.trim()}
                           onClick={() => {
                              onConfirm({
                                 name: name.trim(),
                                 baseTemplateId: base.id,
                                 accentColor: accentColor || undefined,
                                 invoiceHeader: texts.invoiceHeader || undefined,
                                 invoiceFooter: texts.invoiceFooter || undefined,
                                 termsText: texts.termsText || undefined,
                              });
                              reset();
                           }}
                        >
                           Confirm Import
                        </Button>
                     </Stack>
                  </Stack>
               </Stack>
            )}
         </Box>
      </CustomModal>
   );
}
