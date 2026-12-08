"use client";

import React, { useRef, useState } from "react";
import {
   Box,
   Button,
   ButtonBase,
   Chip,
   CircularProgress,
   Stack,
   TextField,
   Typography,
   useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import Icon from "@src/components/Icon";
import CustomModal from "@src/components/Modal";
import CustomAutocomplete from "@src/components/Autocomplete";
import SettingsField from "./SettingsField";
import { AccentSwatches, accentPresetName, shadeHex } from "./AccentSwatches";
import { settingsDesignSx } from "../Layout/settingsDesign";
import { INVOICE_TEMPLATES, SAMPLE_INVOICE_ORDER } from "@src/components/InvoiceTemplates/templates";
import InvoiceRenderer from "@src/components/InvoiceTemplates/InvoiceRenderer";
import type { ConversionNote, ImportedTemplateDraft } from "@src/lib/docxImport";
import { useSnackbar } from "@src/lib/snackbarContext";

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
   const { showSnackbar } = useSnackbar();
   React.useEffect(() => { if (error) showSnackbar(error, "error"); }, [error, showSnackbar]);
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
   // The modal's active colour: the selected invoice accent.
   const accent = globalAccent || theme.palette.primary.main;
   const canImport = method === "link" ? url.trim().length > 0 : file !== null;

   return (
      <CustomModal
         open={open}
         onClose={handleClose}
         title={step === "choose" ? "Import Invoice Template" : "Review Imported Template"}
         size={step === "choose" ? "md" : "lg"}
         closeIcon
      >
         <Box sx={{ ...settingsDesignSx(theme) }}>
            {step === "choose" ? (
               <Stack spacing={2}>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: -0.5 }}>
                     Import an invoice design into your templates.
                  </Typography>

                  {/* Method selector — two selectable cards. */}
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
                     {(
                        [
                           {
                              value: "link" as const,
                              icon: "logos:google-docs",
                              label: "Google Docs",
                              description: "Import using a share link.",
                           },
                           {
                              value: "upload" as const,
                              icon: "vscode-icons:file-type-word",
                              label: "Upload DOCX",
                              description: "Import a .docx file.",
                           },
                        ]
                     ).map((option) => {
                        const selected = method === option.value;
                        return (
                           <ButtonBase
                              key={option.value}
                              aria-pressed={selected}
                              onClick={() => {
                                 setMethod(option.value);
                                 setError("");
                              }}
                              sx={{
                                 flex: 1,
                                 justifyContent: "flex-start",
                                 textAlign: "left",
                                 borderRadius: 2,
                                 border: "1.5px solid",
                                 borderColor: selected ? accent : "divider",
                                 bgcolor: selected
                                    ? alpha(accent, theme.palette.mode === "dark" ? 0.16 : 0.07)
                                    : "transparent",
                                 px: 2,
                                 py: 1.75,
                                 transition: "border-color 0.15s ease, background-color 0.15s ease",
                                 "&:hover": {
                                    borderColor: selected ? accent : "text.secondary",
                                 },
                              }}
                           >
                              <Stack direction="row" spacing={1.5} alignItems="center">
                                 <Icon icon={option.icon} size="28px" />
                                 <Box>
                                    <Typography variant="subtitle2" fontWeight={700} lineHeight={1.3}>
                                       {option.label}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                       {option.description}
                                    </Typography>
                                 </Box>
                              </Stack>
                           </ButtonBase>
                        );
                     })}
                  </Stack>

                  {method === "link" ? (
                     <SettingsField label="Google Docs URL" helper="Set access to Anyone with the link.">
                        <TextField
                           fullWidth
                           size="small"
                           value={url}
                           onChange={(e) => setUrl(e.target.value)}
                           placeholder="Paste your Google Docs link"
                        />
                     </SettingsField>
                  ) : (
                     <Stack spacing={1.5}>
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
                              borderColor: dragOver ? accent : "divider",
                              borderRadius: 2,
                              bgcolor: dragOver ? alpha(accent, 0.08) : "background.default",
                              px: 3,
                              py: 3,
                              textAlign: "center",
                              transition: "border-color 0.15s ease, background-color 0.15s ease",
                           }}
                        >
                           <Icon icon="vscode-icons:file-type-word" size="36px" />
                           <Typography variant="body2" fontWeight={600} mt={1}>
                              Drop your DOCX file here
                           </Typography>
                           <Typography variant="body2" color="text.secondary">
                              or{" "}
                              <Box
                                 component="span"
                                 onClick={() => fileInputRef.current?.click()}
                                 sx={{
                                    color: accent,
                                    fontWeight: 600,
                                    cursor: "pointer",
                                    "&:hover": { textDecoration: "underline" },
                                 }}
                              >
                                 browse files
                              </Box>
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                              DOCX · Maximum 5 MB
                           </Typography>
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


                  <Stack
                     direction="row"
                     justifyContent="flex-end"
                     spacing={1.5}
                     pt={2}
                     borderTop="1px solid"
                     borderColor="divider"
                  >
                     <Button variant="outlined" color="inherit" onClick={handleClose} disabled={loading}>
                        Cancel
                     </Button>
                     {(canImport || loading) && (
                        <Button
                           variant="contained"
                           onClick={runImport}
                           disabled={loading}
                           startIcon={loading ? <CircularProgress size={16} color="inherit" /> : undefined}
                           sx={{
                              bgcolor: accent,
                              color: "#fff",
                              "&:hover": { bgcolor: shadeHex(accent, -12) },
                           }}
                        >
                           {loading ? "Importing…" : "Import Template"}
                        </Button>
                     )}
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
