"use client";

import React, { useState } from "react";
import {
   Grid,
   Stack,
   Typography,
   Box,
   FormControlLabel,
   Card,
   CardContent,
   Button,
   Alert,
   CircularProgress,
   Divider,
   IconButton,
   Snackbar,
   Tooltip,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import Icon from "@src/components/Icon";
import { useSnackbar } from "@src/lib/snackbarContext";
import CustomSwitch from "@src/components/CustomSwitch";
import CustomAutocomplete from "@src/components/Autocomplete";
import AlertDialog from "@src/components/AlertDialog";
import {
   NOTIFICATION_EVENT_ROWS,
   NOTIFICATION_PREFS_KEY,
   NOTIFICATION_SOUNDS,
   NotificationPrefs,
   TOAST_DURATION_OPTIONS,
   TOAST_POSITION_OPTIONS,
   playNotificationSound,
   resolveNotificationPrefs,
   toastAnchorOrigin,
} from "@src/lib/notificationPrefs";
import CourierProvidersCard from "./CourierProvidersCard";
import SettingsField from "./SettingsField";
import {
   COURIER_STATUSES,
   resolveDefaultCourierStatus,
} from "@src/lib/courierSubmission";

interface SystemTabProps {
   values: any;
   onChange: (field: string, value: any) => void;
   onConfigChange: (key: string, value: any) => void;
   onResetDefaults: () => Promise<boolean>;
}

// Redesign (2026-12-02): this tab now follows the Appearance &
// Theme design language — subtitle1 section titles with a
// body2 description, Divider-separated sections, 1px borders
// everywhere, compact bordered switch rows (switch first, then
// title + description), and shared components throughout
// (CustomAutocomplete value-first, AntSwitch, SettingsField).
// The Settings Layout already renders the page heading, so the
// tab no longer repeats it. Presentation only — every setting
// key, option list, and handler below is unchanged.

/** Section heading in the Appearance tab's hierarchy. */
function SectionHeader({
   title,
   description,
   color,
}: {
   title: string;
   description?: string;
   color?: string;
}) {
   return (
      <Box>
         <Typography variant="subtitle1" fontWeight={700} color={color}>
            {title}
         </Typography>
         {description && (
            <Typography variant="body2" color="text.secondary" mt={0.25}>
               {description}
            </Typography>
         )}
      </Box>
   );
}

/** One compact bordered settings row: switch on the left,
 * title + description beside it (Automated Alerts, Toast
 * Display toggles). */
function SwitchRow({
   checked,
   onChange,
   title,
   description,
}: {
   checked: boolean;
   onChange: (checked: boolean) => void;
   title: string;
   description: string;
}) {
   return (
      <Box
         sx={{
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            px: 2,
            py: 1.5,
         }}
      >
         <Stack direction="row" spacing={1.5} alignItems="center">
            <CustomSwitch
               checked={checked}
               onChange={(e) => onChange(e.target.checked)}
            />
            <Box>
               <Typography variant="subtitle2" fontWeight={600}>
                  {title}
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  {description}
               </Typography>
            </Box>
         </Stack>
      </Box>
   );
}

const TOAST_STYLE_OPTIONS: { key: NotificationPrefs["toast"]["style"]; name: string }[] = [
   { key: "standard", name: "Standard" },
   { key: "filled", name: "Filled" },
   { key: "outlined", name: "Outlined" },
];

const COURIER_STATUS_OPTIONS: { value: string; name: string }[] = [
   { value: "", name: "— No default —" },
   ...COURIER_STATUSES.map((s) => ({ value: s, name: s })),
];

export default function SystemTab({
   values,
   onChange,
   onConfigChange,
   onResetDefaults,
}: SystemTabProps) {
   const [openResetDialog, setOpenResetDialog] = useState(false);
   const [isExporting, setIsExporting] = useState(false);
   const [isResetting, setIsResetting] = useState(false);
   const [previewToastOpen, setPreviewToastOpen] = useState(false);
   const { showSnackbar } = useSnackbar();

   // Cleanup Phase 3: notification presentation preferences
   // (customConfig.notificationPrefs) — per-event toast/sound
   // and the shared toast display configuration. Edited through
   // the settings form like everything else on this tab, so
   // Save/Discard/dirty tracking apply unchanged.
   const notifPrefs = resolveNotificationPrefs(values.customConfig);
   const writePrefs = (next: NotificationPrefs) =>
      onConfigChange(NOTIFICATION_PREFS_KEY, next);
   const setEventPref = (key: string, patch: Partial<NotificationPrefs["events"][string]>) =>
      writePrefs({
         ...notifPrefs,
         events: {
            ...notifPrefs.events,
            [key]: { ...notifPrefs.events[key], ...patch },
         },
      });
   const setToastCfg = (patch: Partial<NotificationPrefs["toast"]>) =>
      writePrefs({ ...notifPrefs, toast: { ...notifPrefs.toast, ...patch } });
   // Audit L-1: factory reset and data export are administrator
   // actions server-side (requireAdmin). The settings GET reports
   // that capability separately (canAdminSettings) so editors who
   // are not admins see them disabled instead of hitting a 403.
   const canAdmin = values?.canAdminSettings === true;

   const handleExportData = async () => {
      setIsExporting(true);
      try {
         const res = await fetch("/api/system/export");
         if (!res.ok) throw new Error("Export failed");
         const blob = await res.blob();
         const url = window.URL.createObjectURL(blob);
         const a = document.createElement("a");
         a.href = url;
         a.download = `devx_pos_export_${new Date().toISOString().slice(0, 10)}.json`;
         document.body.appendChild(a);
         a.click();
         a.remove();
         window.URL.revokeObjectURL(url);
         showSnackbar("Data export downloaded successfully!", "success");
      } catch {
         showSnackbar("Failed to generate data export.", "error");
      } finally {
         setIsExporting(false);
      }
   };

   const handleConfirmReset = async () => {
      setIsResetting(true);
      try {
         const ok = await onResetDefaults();
         if (ok) {
            showSnackbar("Settings restored to factory defaults.", "success");
         } else {
            showSnackbar("Failed to reset settings.", "error");
         }
      } catch {
         showSnackbar("An error occurred while resetting.", "error");
      } finally {
         setIsResetting(false);
         setOpenResetDialog(false);
      }
   };

   return (
      <Stack spacing={3}>
         {/* No page heading inside the tab: the Settings layout
             already renders the "Notifications & System" heading
             above the tab content, so a second one here would
             duplicate it. */}

         {/* RP-6 (D9): the "System Notification Email" field was
             removed — nothing ever read StoreSetting.notifyEmail
             (the app has no mailer; alerts are in-app only). The
             column and its stored value are untouched. */}

         <Stack spacing={2}>
            <SectionHeader
               title="Automated Alert Triggers"
               description="Choose which events trigger proactive alerts in the notification drawer."
            />
            <SwitchRow
               checked={Boolean(values.enableLowStockAlert)}
               onChange={(checked) => onChange("enableLowStockAlert", checked)}
               title="Low-Stock Level Warnings"
               description="Trigger notification badge when any product stock drops below threshold."
            />
         </Stack>

         {/* P2-20: the "Daily Sales & Revenue Digest" and "Order
             Void & Cancellation Alerts" toggles were removed —
             they were write-only customConfig keys: no mailer and
             no cancellation-notification producer exists, so the
             switches saved a value nothing ever read. */}

         <Divider />

         {/* Cleanup Phase 3: per-event presentation preferences.
             Rows exist only for producers that actually create
             notifications (stock engine, chat, and a fallback for
             any other category) — see lib/notificationPrefs. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Notification Preferences"
               description="Choose how each event is presented when it arrives. Turning a toast off never deletes the notification — it still appears in the notification drawer."
            />
            <Stack spacing={1.5}>
               {NOTIFICATION_EVENT_ROWS.map((row) => {
                  const pref = notifPrefs.events[row.key];
                  const soundOption =
                     NOTIFICATION_SOUNDS.find((s) => s.id === pref.soundId) ||
                     NOTIFICATION_SOUNDS[1];
                  return (
                     <Card key={row.key} variant="outlined" sx={{ borderRadius: 1 }}>
                        <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
                           <Grid container spacing={2} alignItems="center">
                              <Grid size={{ xs: 12, md: 4 }}>
                                 <Typography variant="subtitle2" fontWeight={600}>
                                    {row.label}
                                 </Typography>
                                 <Typography variant="caption" color="text.secondary">
                                    {row.desc}
                                 </Typography>
                              </Grid>
                              <Grid size={{ xs: 6, md: 2 }}>
                                 <FormControlLabel
                                    control={
                                       <CustomSwitch
                                          checked={pref.toast}
                                          onChange={(e) => setEventPref(row.key, { toast: e.target.checked })}
                                       />
                                    }
                                    label={<Typography variant="body2">Toast</Typography>}
                                 />
                              </Grid>
                              <Grid size={{ xs: 6, md: 2 }}>
                                 <FormControlLabel
                                    control={
                                       <CustomSwitch
                                          checked={pref.sound}
                                          onChange={(e) => setEventPref(row.key, { sound: e.target.checked })}
                                       />
                                    }
                                    label={<Typography variant="body2">Sound</Typography>}
                                 />
                              </Grid>
                              <Grid size={{ xs: 10, md: 3 }}>
                                 <CustomAutocomplete
                                    arrow
                                    size="small"
                                    placeholder="Choose a sound"
                                    options={NOTIFICATION_SOUNDS}
                                    getOptionLabel={(o: any) => o?.name || ""}
                                    isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                                    value={soundOption}
                                    onChange={(next: any) => {
                                       // CustomAutocomplete is value-first (Phase 1 lesson).
                                       if (next) setEventPref(row.key, { soundId: next.id });
                                    }}
                                 />
                              </Grid>
                              <Grid size={{ xs: 2, md: 1 }}>
                                 <Tooltip disableInteractive title="Preview sound">
                                    <span>
                                       <IconButton
                                          size="small"
                                          disabled={pref.soundId === "none"}
                                          onClick={() => playNotificationSound(pref.soundId)}
                                          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                       >
                                          <Icon icon="solar:play-bold" size="small" />
                                       </IconButton>
                                    </span>
                                 </Tooltip>
                              </Grid>
                           </Grid>
                        </CardContent>
                     </Card>
                  );
               })}
            </Stack>
         </Stack>

         <Divider />

         {/* Cleanup Phase 3: toast display configuration — read
             by the global snackbar and the notification toast
             from the SAVED settings; the preview below renders
             the values currently in this form. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Toast Display"
               description="Applies to pop-up messages across the app (action feedback and new-notification toasts) once saved."
            />
            {/* Global field standard: one field per row, label
                above, helper below; selects are the shared
                CustomAutocomplete (value-first onChange). */}
            <Stack spacing={2.5}>
               <SettingsField
                  label="Position"
                  helper="Where pop-up messages appear on the screen."
               >
                  <CustomAutocomplete
                     arrow
                     size="small"
                     options={TOAST_POSITION_OPTIONS}
                     getOptionLabel={(o: any) => o?.name || ""}
                     isOptionEqualToValue={(a: any, b: any) => a?.key === b?.key}
                     value={
                        TOAST_POSITION_OPTIONS.find((o) => o.key === notifPrefs.toast.position) ||
                        TOAST_POSITION_OPTIONS[0]
                     }
                     onChange={(next: any) => {
                        if (next) setToastCfg({ position: next.key });
                     }}
                  />
               </SettingsField>
               <SettingsField
                  label="Duration"
                  helper="How long a pop-up stays visible before it dismisses itself."
               >
                  <CustomAutocomplete
                     arrow
                     size="small"
                     options={TOAST_DURATION_OPTIONS}
                     getOptionLabel={(o: any) => o?.name || ""}
                     isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                     value={
                        TOAST_DURATION_OPTIONS.find((o) => o.value === notifPrefs.toast.durationMs) ||
                        TOAST_DURATION_OPTIONS[0]
                     }
                     onChange={(next: any) => {
                        if (next) setToastCfg({ durationMs: next.value });
                     }}
                  />
               </SettingsField>
               <SettingsField
                  label="Style"
                  helper="The visual style pop-up messages are rendered in."
               >
                  <CustomAutocomplete
                     arrow
                     size="small"
                     options={TOAST_STYLE_OPTIONS}
                     getOptionLabel={(o: any) => o?.name || ""}
                     isOptionEqualToValue={(a: any, b: any) => a?.key === b?.key}
                     value={
                        TOAST_STYLE_OPTIONS.find((o) => o.key === notifPrefs.toast.style) ||
                        TOAST_STYLE_OPTIONS[0]
                     }
                     onChange={(next: any) => {
                        if (next) setToastCfg({ style: next.key });
                     }}
                  />
               </SettingsField>
               <SwitchRow
                  checked={notifPrefs.toast.showClose}
                  onChange={(checked) => setToastCfg({ showClose: checked })}
                  title="Close button"
                  description="Show a close (×) button on pop-up messages."
               />
               <SwitchRow
                  checked={notifPrefs.toast.clickawayDismiss}
                  onChange={(checked) => setToastCfg({ clickawayDismiss: checked })}
                  title="Click-away dismisses"
                  description="Clicking anywhere else dismisses the pop-up immediately."
               />
               <Box>
                  <Button
                     variant="outlined"
                     size="small"
                     startIcon={<Icon icon="solar:eye-bold" size="small" />}
                     onClick={() => setPreviewToastOpen(true)}
                  >
                     Preview Toast
                  </Button>
                  <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                     Simultaneous toasts: pop-ups replace each other (a new one dismisses the previous) — queueing is not supported by the toast design.
                  </Typography>
               </Box>
            </Stack>
         </Stack>

         {/* Live preview of the toast configuration AS EDITED in
             the form (the app-wide systems read the saved values). */}
         <Snackbar
            open={previewToastOpen}
            autoHideDuration={notifPrefs.toast.durationMs}
            onClose={(_e, reason) => {
               if (reason === "clickaway" && !notifPrefs.toast.clickawayDismiss) return;
               setPreviewToastOpen(false);
            }}
            anchorOrigin={toastAnchorOrigin(notifPrefs.toast.position)}
         >
            <Alert
               severity="success"
               variant={notifPrefs.toast.style}
               onClose={notifPrefs.toast.showClose ? () => setPreviewToastOpen(false) : undefined}
               sx={{ width: "100%" }}
            >
               Preview — this is how toasts will look with the selected configuration.
            </Alert>
         </Snackbar>

         <Divider />

         {/* Data Export (P2-5: this feature is a partial export, not
             a backup — the copy below states its exact scope, in
             line with the deployment guide §7.) */}
         <Stack spacing={2}>
            <SectionHeader
               title="Data Export"
               description="Download a partial JSON export of store data for snapshots, migration, or support evidence."
            />
            <Card variant="outlined" sx={{ p: 2.5, borderRadius: 1 }}>
               <Stack spacing={2}>
                  <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={2}>
                     <Stack spacing={0.5}>
                        <Typography variant="subtitle1" fontWeight={700}>
                           Export Store Data (Partial)
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                           Generates a JSON export containing: settings, products, categories, units, orders (with items and customer), customers, suppliers, expenses, assets, and roles.
                        </Typography>
                        {!canAdmin && (
                           <Typography variant="caption" color="text.secondary">
                              Administrator only.
                           </Typography>
                        )}
                     </Stack>
                     <Button
                        variant="contained"
                        color="primary"
                        startIcon={isExporting ? <CircularProgress size={18} color="inherit" /> : <Icon icon="solar:download-square-bold-duotone" size="small" />}
                        onClick={handleExportData}
                        disabled={isExporting || !canAdmin}
                        sx={{ whiteSpace: "nowrap" }}
                     >
                        {isExporting ? "Exporting..." : "Download Data Export"}
                     </Button>
                  </Stack>
                  <Alert severity="warning" sx={{ borderRadius: 1, border: "1px solid", borderColor: "warning.main" }}>
                     This is NOT a complete backup. It does not include users/passwords, purchases, supplier payments, purchase returns, stock movements, product variants, warehouses, notifications, chat, or audit logs, and there is no restore option for this file. A full backup requires a database dump (mysqldump) run by the administrator — see the deployment guide, §7.
                  </Alert>
               </Stack>
            </Card>
         </Stack>

         <Divider />

         {/* Default Courier Status (O4) — persisted in customConfig
             via the same mechanism as Default Expense Category;
             applied by the bulk courier submission when no explicit
             status is chosen. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Courier"
               description="Choose the courier status new bulk courier submissions start with. Leave it unset to keep the current behaviour."
            />
            <SettingsField
               label="Default Courier Status"
               helper="Pre-selected in the bulk courier dialog and applied automatically on submission."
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
         </Stack>

         {/* Courier Providers (Phase 4, D4) — env-credential status */}
         <CourierProvidersCard />

         <Divider />

         {/* Factory Reset — a visually distinct danger panel; the
             action still runs only through the confirmation
             dialog below and the original reset API. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Factory Reset Settings"
               description="Reset store configuration back to initial default values (currency BDT ৳, default taxes, 80mm thermal receipt)."
               color="error.main"
            />
            <Card
               variant="outlined"
               sx={{
                  p: 2.5,
                  borderRadius: 1,
                  borderColor: "error.main",
                  bgcolor: (theme) => alpha(theme.palette.error.main, 0.04),
               }}
            >
               <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={2}>
                  <Stack spacing={0.5}>
                     <Typography variant="subtitle1" fontWeight={700} color="error.main">
                        Restore Factory Default Configuration
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        This resets tax rates, currency, store metadata, receipt templates, and defaults without deleting orders or products.
                     </Typography>
                     {!canAdmin && (
                        <Typography variant="caption" color="text.secondary">
                           Administrator only.
                        </Typography>
                     )}
                  </Stack>
                  <Button
                     variant="outlined"
                     color="error"
                     startIcon={<Icon icon="solar:restart-bold" size="small" />}
                     onClick={() => setOpenResetDialog(true)}
                     disabled={!canAdmin}
                     sx={{ whiteSpace: "nowrap" }}
                  >
                     Reset Defaults
                  </Button>
               </Stack>
            </Card>
         </Stack>

         {/* Reset Confirmation Dialog */}
         <AlertDialog
            open={openResetDialog}
            onClose={() => setOpenResetDialog(false)}
            type="warning"
            title="Reset store settings to factory defaults? Standard BDT currency, delivery rates, and thermal layout will be restored."
            confirmText={isResetting ? "Resetting..." : "Confirm Reset"}
            cancelText="Cancel"
            onConfirm={handleConfirmReset}
         />
      </Stack>
   );
}
