"use client";

import React, { useEffect, useState } from "react";
import {
   Grid,
   Stack,
   TextField,
   Typography,
   Box,
   FormControlLabel,
   Card,
   Button,
   Alert,
   Chip,
   Collapse,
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
   BROWSER_PERMISSION_META,
   BrowserPermissionState,
   deriveBrowserPermissionState,
   NOTIFICATION_EVENTS,
   NOTIFICATION_EVENT_GROUPS,
   NOTIFICATION_PREFS_KEY,
   NOTIFICATION_SOUNDS,
   NotificationPrefs,
   RETENTION_OPTIONS,
   TOAST_DURATION_OPTIONS,
   TOAST_POSITION_OPTIONS,
   playNotificationSound,
   resolveNotificationPrefs,
   toastAnchorOrigin,
} from "@src/lib/notificationPrefs";
import SettingsField from "./SettingsField";

interface SystemTabProps {
   values: any;
   onChange: (field: string, value: any) => void;
   onConfigChange: (key: string, value: any) => void;
   onResetDefaults: () => Promise<boolean>;
   // Limited Settings: every control in this tab writes
   // store-wide notification configuration (notificationPrefs /
   // enableLowStockAlert) or is administrative (Factory Reset),
   // so for users without the settings permission nothing here
   // is theirs to change. Limited mode renders a minimal empty
   // state instead of the preferences — no disabled or read-only
   // controls, and the server rejects the writes regardless
   // (neither key is in the limited whitelist).
   limited?: boolean;
}

// Redesign (2026-12-02): this tab now follows the Appearance &
// Theme design language — subtitle1 section titles with a
// body2 description, Divider-separated sections, 1px borders
// everywhere, compact divider-separated switch rows inside one
// outlined group per section (title + description left, switch
// right), and shared components throughout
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

/** One compact settings row: title + description on the left,
 * switch aligned on the right. Rows carry no border of their
 * own — they sit inside a RowGroup whose dividers separate
 * them (UI Refinement, 2026-12-05). */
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
      <Box sx={{ py: 1.25 }}>
         <Stack
            direction="row"
            spacing={2}
            alignItems="center"
            justifyContent="space-between"
         >
            <Box sx={{ minWidth: 0 }}>
               <Typography variant="subtitle2" fontWeight={600}>
                  {title}
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  {description}
               </Typography>
            </Box>
            <CustomSwitch
               checked={checked}
               onChange={(e) => onChange(e.target.checked)}
            />
         </Stack>
      </Box>
   );
}

/** The single outlined container a section's rows live in —
 * one subtle 1px border around the group, dividers between
 * rows, instead of a bordered card per row. */
function RowGroup({ children }: { children: React.ReactNode }) {
   return (
      <Box
         sx={{
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            px: 2,
            py: 0.5,
         }}
      >
         {children}
      </Box>
   );
}

/** One delivery-channel status row (Delivery Channels section).
 * Status is reported honestly: a channel is only "Active" when
 * it genuinely works in this project. */
function ChannelRow({
   icon,
   name,
   description,
   status,
   statusColor,
}: {
   icon: string;
   name: string;
   description: string;
   status: string;
   statusColor: "success" | "default" | "warning";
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
         <Stack direction="row" spacing={1.5} alignItems="center" justifyContent="space-between">
            <Stack direction="row" spacing={1.5} alignItems="center">
               <Icon icon={icon} size="medium" />
               <Box>
                  <Typography variant="subtitle2" fontWeight={600}>
                     {name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                     {description}
                  </Typography>
               </Box>
            </Stack>
            <Chip
               size="small"
               color={statusColor}
               variant={statusColor === "success" ? "filled" : "outlined"}
               label={status}
               sx={{ height: 22, fontSize: 11, fontWeight: 600, flexShrink: 0 }}
            />
         </Stack>
      </Box>
   );
}

const TOAST_STYLE_OPTIONS: { key: NotificationPrefs["toast"]["style"]; name: string }[] = [
   { key: "standard", name: "Standard" },
   { key: "filled", name: "Filled" },
   { key: "outlined", name: "Outlined" },
];

export default function SystemTab({
   values,
   onChange,
   onConfigChange,
   onResetDefaults,
   limited = false,
}: SystemTabProps) {
   const [openResetDialog, setOpenResetDialog] = useState(false);
   const [isResetting, setIsResetting] = useState(false);
   const [previewToastOpen, setPreviewToastOpen] = useState(false);
   const [behaviorOpen, setBehaviorOpen] = useState(false);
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
   // Notification Management (2026-12-04): store-wide delivery
   // globals — master switch, sound gate, browser channel,
   // quiet hours, retention. Same customConfig key, same form.
   const globals = notifPrefs.globals;
   const setGlobals = (patch: Partial<NotificationPrefs["globals"]>) =>
      writePrefs({ ...notifPrefs, globals: { ...globals, ...patch } });
   const setQuietHours = (
      patch: Partial<NotificationPrefs["globals"]["quietHours"]>,
   ) =>
      setGlobals({
         quietHours: { ...globals.quietHours, ...patch },
      });
   // Browser permission is a browser-side fact, not a setting.
   // It is tracked LIVE — re-read on focus/visibility changes
   // and via the Permissions API where available — so the UI
   // never shows a stale state after the user changes it in
   // the browser's own settings. Five states are distinguished
   // (see deriveBrowserPermissionState): an insecure origin
   // (plain-HTTP LAN address) has no Notification API at all
   // and must not be reported as an unsupported browser.
   const [browserPermission, setBrowserPermission] =
      useState<BrowserPermissionState>("default");
   const [showPermissionGuide, setShowPermissionGuide] = useState(false);
   useEffect(() => {
      const read = () =>
         setBrowserPermission(
            deriveBrowserPermissionState({
               isSecureContext: window.isSecureContext,
               hasNotificationApi: "Notification" in window,
               permission:
                  "Notification" in window
                     ? window.Notification.permission
                     : null,
            }),
         );
      read();
      window.addEventListener("focus", read);
      document.addEventListener("visibilitychange", read);
      let permStatus: PermissionStatus | null = null;
      try {
         void navigator.permissions
            ?.query({ name: "notifications" as PermissionName })
            .then((status) => {
               permStatus = status;
               status.addEventListener?.("change", read);
            })
            .catch(() => {});
      } catch {
         // Permissions API unavailable — focus/visibility re-reads still apply.
      }
      return () => {
         window.removeEventListener("focus", read);
         document.removeEventListener("visibilitychange", read);
         permStatus?.removeEventListener?.("change", read);
      };
   }, []);
   const requestBrowserPermission = async () => {
      // Only ever called from an explicit click, and only in the
      // "default" state — a denied permission is never re-asked
      // (the browser would refuse the prompt anyway).
      try {
         const result = await window.Notification.requestPermission();
         setBrowserPermission(
            deriveBrowserPermissionState({
               isSecureContext: window.isSecureContext,
               hasNotificationApi: true,
               permission: result,
            }),
         );
         if (result === "granted") setGlobals({ browserEnabled: true });
      } catch {
         showSnackbar(
            "The browser blocked the permission request. Check the site settings in the address bar.",
            "error",
         );
      }
   };
   const handleMarkAllRead = async () => {
      try {
         await fetch("/api/notifications", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "mark_all_read" }),
         });
         showSnackbar("All notifications marked as read.", "success");
      } catch {
         showSnackbar("Failed to mark notifications as read.", "error");
      }
   };
   const handleClearRead = async () => {
      try {
         const res = await fetch("/api/notifications", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "clear_read" }),
         });
         const data = await res.json().catch(() => null);
         showSnackbar(
            `Cleared ${data?.count ?? 0} read notification(s).`,
            "success",
         );
      } catch {
         showSnackbar("Failed to clear read notifications.", "error");
      }
   };
   // Audit L-1: the factory reset is an administrator action
   // server-side (requireAdmin). The settings GET reports that
   // capability separately (canAdminSettings) so editors who
   // are not admins see it disabled instead of hitting a 403.
   const canAdmin = values?.canAdminSettings === true;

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

   // Limited mode: a clean, minimal empty state — the tab stays
   // available, but none of its preference controls render (see
   // the prop note above). Placed after every hook above.
   if (limited) {
      return (
         <Stack spacing={1} sx={{ maxWidth: 720, py: 2 }}>
            <Typography variant="subtitle1" fontWeight={600}>
               No settings available
            </Typography>
            <Typography variant="body2" color="text.secondary">
               This section has no options for your account.
            </Typography>
         </Stack>
      );
   }

   return (
      <Stack spacing={2.5} sx={{ maxWidth: 720 }}>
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
            <RowGroup>
               <SwitchRow
                  checked={Boolean(values.enableLowStockAlert)}
                  onChange={(checked) => onChange("enableLowStockAlert", checked)}
                  title="Low-Stock Level Warnings"
                  description="Trigger notification badge when any product stock drops below threshold."
               />
            </RowGroup>
         </Stack>

         {/* Notification Management (2026-12-04): store-wide
             delivery globals. These gate DELIVERY (pop-ups,
             sounds, browser alerts) — notification creation and
             the centre's records are never gated, so nothing is
             lost while delivery is off. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Global Preferences"
               description="Manage how notifications are delivered across your workspace. Notifications are always recorded in the notification centre, even when delivery is off."
            />
            <RowGroup>
            <SwitchRow
               checked={globals.enabled}
               onChange={(checked) => setGlobals({ enabled: checked })}
               title="Enable All Notifications"
               description="Master switch for pop-up, sound and browser delivery across every category."
            />
            <Divider />
            <SwitchRow
               checked={globals.toastEnabled}
               onChange={(checked) => setGlobals({ toastEnabled: checked })}
               title="In-App Toast Notifications"
               description="Show pop-up toasts for new notifications. Category toast choices still apply; the notification centre keeps every record either way."
            />
            <Divider />
            <SwitchRow
               checked={globals.soundEnabled}
               onChange={(checked) => setGlobals({ soundEnabled: checked })}
               title="Sound Notifications"
               description="Allow sounds for new notifications. Per-category sound choices still apply."
            />
            <Divider />
            <Box sx={{ py: 1.25 }}>
               <SettingsField
                  label="Default Notification Sound"
                  helper="Played for every notification event except chat messages."
               >
                  <Stack direction="row" spacing={1} alignItems="center">
                     <Box sx={{ flex: 1 }}>
                        <CustomAutocomplete
                           arrow
                           size="small"
                           placeholder="Choose a sound"
                           options={NOTIFICATION_SOUNDS}
                           getOptionLabel={(o: any) => o?.name || ""}
                           isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                           value={
                              NOTIFICATION_SOUNDS.find((s) => s.id === globals.defaultSoundId) ||
                              NOTIFICATION_SOUNDS[1]
                           }
                           onChange={(next: any) => {
                              // CustomAutocomplete is value-first.
                              if (next) setGlobals({ defaultSoundId: next.id });
                           }}
                        />
                     </Box>
                     <Tooltip disableInteractive title="Preview sound">
                        <span>
                           <IconButton
                              size="small"
                              disabled={globals.defaultSoundId === "none"}
                              onClick={() => playNotificationSound(globals.defaultSoundId)}
                              sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                           >
                              <Icon icon="solar:play-bold" size="small" />
                           </IconButton>
                        </span>
                     </Tooltip>
                  </Stack>
               </SettingsField>
            </Box>
            <Divider />
            <Box sx={{ py: 1.25 }}>
               <SettingsField
                  label="Message Notification Sound"
                  helper="Played only for new chat messages."
               >
                  <Stack direction="row" spacing={1} alignItems="center">
                     <Box sx={{ flex: 1 }}>
                        <CustomAutocomplete
                           arrow
                           size="small"
                           placeholder="Choose a sound"
                           options={NOTIFICATION_SOUNDS}
                           getOptionLabel={(o: any) => o?.name || ""}
                           isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                           value={
                              NOTIFICATION_SOUNDS.find((s) => s.id === globals.messageSoundId) ||
                              NOTIFICATION_SOUNDS[1]
                           }
                           onChange={(next: any) => {
                              // CustomAutocomplete is value-first.
                              if (next) setGlobals({ messageSoundId: next.id });
                           }}
                        />
                     </Box>
                     <Tooltip disableInteractive title="Preview sound">
                        <span>
                           <IconButton
                              size="small"
                              disabled={globals.messageSoundId === "none"}
                              onClick={() => playNotificationSound(globals.messageSoundId)}
                              sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                           >
                              <Icon icon="solar:play-bold" size="small" />
                           </IconButton>
                        </span>
                     </Tooltip>
                  </Stack>
               </SettingsField>
            </Box>
            <Divider />
            <Box sx={{ py: 1.25 }}>
               <Stack spacing={1.5}>
                  <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                     <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={600}>
                           Browser Notifications
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                           Show desktop notifications when the app tab is in the background.
                        </Typography>
                     </Box>
                     <CustomSwitch
                        checked={globals.browserEnabled}
                        onChange={(e) => setGlobals({ browserEnabled: e.target.checked })}
                     />
                  </Stack>
                  {/* Browser Notification Permission — a dedicated
                      panel with the live permission state, what it
                      means, and the one action that applies. Web
                      pages cannot open the browser's settings, so
                      the denied state's button reveals the manual
                      steps instead of pretending to open them. */}
                  <Box sx={{ borderTop: "1px solid", borderColor: "divider", pt: 1.5 }}>
                     <Stack spacing={1}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                           <Typography variant="subtitle2" fontWeight={600}>
                              Browser Notification Permission
                           </Typography>
                           <Chip
                              size="small"
                              label={BROWSER_PERMISSION_META[browserPermission].label}
                              color={
                                 browserPermission === "granted"
                                    ? "success"
                                    : browserPermission === "denied"
                                      ? "error"
                                      : browserPermission === "default"
                                        ? "warning"
                                        : "default"
                              }
                              variant={browserPermission === "granted" ? "filled" : "outlined"}
                              sx={{ height: 22, fontSize: 11, fontWeight: 600 }}
                           />
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                           {BROWSER_PERMISSION_META[browserPermission].helper}
                           {browserPermission === "granted" && !globals.browserEnabled
                              ? " Turn on the Browser Notifications switch above to use them."
                              : ""}
                        </Typography>
                        {browserPermission === "default" && (
                           <Box>
                              <Button
                                 variant="contained"
                                 size="small"
                                 onClick={requestBrowserPermission}
                              >
                                 Enable Browser Notifications
                              </Button>
                           </Box>
                        )}
                        {browserPermission === "granted" && (
                           <Box>
                              <Button
                                 variant="outlined"
                                 size="small"
                                 disabled
                                 startIcon={<Icon icon="solar:check-circle-bold" size="small" />}
                              >
                                 Permission Granted
                              </Button>
                           </Box>
                        )}
                        {browserPermission === "denied" && (
                           <Box>
                              <Button
                                 variant="outlined"
                                 size="small"
                                 onClick={() => setShowPermissionGuide((v) => !v)}
                              >
                                 Open Browser Settings
                              </Button>
                           </Box>
                        )}
                        {browserPermission === "denied" && showPermissionGuide && (
                           <Box
                              sx={{
                                 border: "1px solid",
                                 borderColor: "divider",
                                 borderRadius: 1,
                                 px: 2,
                                 py: 1.5,
                                 bgcolor: "background.default",
                              }}
                           >
                              <Stack spacing={0.75}>
                                 <Typography variant="body2">
                                    A web page cannot open the browser&apos;s settings for you — allow notifications manually:
                                 </Typography>
                                 <Typography variant="body2" color="text.secondary">
                                    1. Click the tune / lock icon at the left of the address bar.
                                 </Typography>
                                 <Typography variant="body2" color="text.secondary">
                                    2. Open <strong>Site settings</strong> for this DevX POS address.
                                 </Typography>
                                 <Typography variant="body2" color="text.secondary">
                                    3. Find <strong>Notifications</strong> and choose <strong>Allow</strong>.
                                 </Typography>
                                 <Typography variant="body2" color="text.secondary">
                                    4. Come back to this tab — the status above updates on its own.
                                 </Typography>
                              </Stack>
                           </Box>
                        )}
                     </Stack>
                  </Box>
               </Stack>
            </Box>
            <Divider />
            <SwitchRow
               checked={globals.quietHours.enabled}
               onChange={(checked) => setQuietHours({ enabled: checked })}
               title="Quiet Hours"
               description="During quiet hours, sounds and browser alerts are muted. Pop-ups still appear silently and everything is recorded."
            />
            {globals.quietHours.enabled && (
               <Stack spacing={2.5}>
                  <SettingsField label="Quiet Hours Start" helper="Local time when quiet hours begin.">
                     <TextField
                        type="time"
                        fullWidth
                        size="small"
                        value={globals.quietHours.start}
                        onChange={(e) => setQuietHours({ start: e.target.value })}
                     />
                  </SettingsField>
                  <SettingsField label="Quiet Hours End" helper="Local time when quiet hours end. May be earlier than the start (overnight).">
                     <TextField
                        type="time"
                        fullWidth
                        size="small"
                        value={globals.quietHours.end}
                        onChange={(e) => setQuietHours({ end: e.target.value })}
                     />
                  </SettingsField>
               </Stack>
            )}
            <Divider />
            <Stack direction="row" spacing={1.5} flexWrap="wrap" sx={{ py: 1.25 }}>
               <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Icon icon="solar:list-check-bold-duotone" size="small" />}
                  onClick={handleMarkAllRead}
               >
                  Mark All as Read
               </Button>
               <Button
                  variant="outlined"
                  size="small"
                  color="error"
                  startIcon={<Icon icon="solar:trash-bin-trash-bold-duotone" size="small" />}
                  onClick={handleClearRead}
               >
                  Clear Read Notifications
               </Button>
            </Stack>
            </RowGroup>
         </Stack>

         <Divider />

         {/* P2-20: the "Daily Sales & Revenue Digest" and "Order
             Void & Cancellation Alerts" toggles were removed —
             they were write-only customConfig keys: no mailer and
             no cancellation-notification producer exists, so the
             switches saved a value nothing ever read. */}

         <Divider />

         {/* Global Preferences upgrade (2026-12-05): per-event
             delivery preferences for the event registry. Only
             events with a real producer are listed (Final
             Cleanup, 2026-12-05 — unavailable events and their
             placeholder copy were removed from this page; the
             registry in the lib is unchanged). Global preferences
             always win over these per-event choices at delivery
             time. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Notification Categories"
               description="Choose how each event is delivered when it happens. Browser notifications are controlled once, globally, in Global Preferences above."
            />
            {NOTIFICATION_EVENT_GROUPS.map((group) => {
               const groupEvents = NOTIFICATION_EVENTS.filter((e) => e.group === group && e.available);
               return (
                  <Stack key={group} spacing={1}>
                     <Typography variant="subtitle2" fontWeight={700}>
                        {group}
                     </Typography>
                     <RowGroup>
                        {groupEvents.map((def, idx) => {
                           const pref = notifPrefs.events[def.key];
                           return (
                              <React.Fragment key={def.key}>
                                 {idx > 0 && <Divider />}
                                 <Box sx={{ py: 1.25 }}>
                                    <Stack
                                       direction="row"
                                       spacing={2}
                                       alignItems="center"
                                       justifyContent="space-between"
                                       flexWrap="wrap"
                                       useFlexGap
                                    >
                                       <Box sx={{ minWidth: 0, flex: "1 1 200px" }}>
                                          <Typography variant="subtitle2" fontWeight={600}>
                                             {def.label}
                                          </Typography>
                                          <Typography variant="caption" color="text.secondary" display="block">
                                             {def.desc}
                                          </Typography>
                                       </Box>
                                       <Stack
                                          direction="row"
                                          spacing={4}
                                          alignItems="center"
                                          useFlexGap
                                          sx={{ flexShrink: 0 }}
                                       >
                                          <FormControlLabel
                                             sx={{ gap: 1, ml: 0, mr: 0 }}
                                             control={
                                                <CustomSwitch
                                                   checked={pref.toast}
                                                   onChange={(e) => setEventPref(def.key, { toast: e.target.checked })}
                                                />
                                             }
                                             label={<Typography variant="body2">Toast</Typography>}
                                          />
                                          <FormControlLabel
                                             sx={{ gap: 1, ml: 0, mr: 0 }}
                                             control={
                                                <CustomSwitch
                                                   checked={pref.sound}
                                                   onChange={(e) => setEventPref(def.key, { sound: e.target.checked })}
                                                />
                                             }
                                             label={<Typography variant="body2">Sound</Typography>}
                                          />
                                       </Stack>
                                    </Stack>
                                 </Box>
                              </React.Fragment>
                           );
                        })}
                     </RowGroup>
                  </Stack>
               );
            })}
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
               <RowGroup>
                  <SwitchRow
                     checked={notifPrefs.toast.showClose}
                     onChange={(checked) => setToastCfg({ showClose: checked })}
                     title="Close button"
                     description="Show a close (×) button on pop-up messages."
                  />
                  <Divider />
                  <SwitchRow
                     checked={notifPrefs.toast.clickawayDismiss}
                     onChange={(checked) => setToastCfg({ clickawayDismiss: checked })}
                     title="Click-away dismisses"
                     description="Clicking anywhere else dismisses the pop-up immediately."
                  />
               </RowGroup>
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

         {/* Delivery Channels (2026-12-04): status is reported
             honestly. In-App is the working channel; Browser
             works only with the toggle on AND the browser's own
             permission; Email/SMS/WhatsApp have no provider in
             this project, so they are shown as Not configured —
             never as enabled. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Delivery Channels"
               description="Where new notifications are delivered. Channels without a configured provider cannot be enabled."
            />
            <Stack spacing={1.5}>
               <ChannelRow
                  icon="solar:bell-bold-duotone"
                  name="In-App Notifications"
                  description="Pop-ups, the notification centre and the unread badge inside DevX POS."
                  status="Active"
                  statusColor="success"
               />
               <ChannelRow
                  icon="solar:monitor-bold-duotone"
                  name="Browser Notifications"
                  description="Desktop notifications from this browser while the tab is in the background."
                  status={
                     !globals.browserEnabled
                        ? "Off"
                        : browserPermission === "granted"
                          ? "Active"
                          : browserPermission === "denied"
                            ? "Permission denied"
                            : browserPermission === "insecure"
                              ? "HTTPS required"
                              : browserPermission === "unsupported"
                                ? "Not supported"
                                : "Not requested"
                  }
                  statusColor={
                     globals.browserEnabled && browserPermission === "granted"
                        ? "success"
                        : "default"
                  }
               />
               <ChannelRow
                  icon="solar:letter-bold-duotone"
                  name="Email Notifications"
                  description="No email provider is connected in this project."
                  status="Not configured"
                  statusColor="default"
               />
               <ChannelRow
                  icon="solar:chat-round-bold-duotone"
                  name="SMS Notifications"
                  description="No SMS provider is connected in this project."
                  status="Not configured"
                  statusColor="default"
               />
               <ChannelRow
                  icon="solar:phone-bold-duotone"
                  name="WhatsApp Notifications"
                  description="No WhatsApp provider is connected in this project."
                  status="Not configured"
                  statusColor="default"
               />
            </Stack>
         </Stack>

         <Divider />

         {/* Advanced Rules (2026-12-04): only rules that genuinely
             exist are configurable or described here. */}
         <Stack spacing={2}>
            <SectionHeader
               title="Advanced Rules"
               description="Retention and the built-in safeguards against noisy or duplicate alerts."
            />
            <SettingsField
               label="Notification Retention Period"
               helper="Read notifications older than this are deleted automatically. Unread notifications are always kept."
            >
               <CustomAutocomplete
                  arrow
                  size="small"
                  options={RETENTION_OPTIONS}
                  getOptionLabel={(o: any) => o?.name || ""}
                  isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                  value={
                     RETENTION_OPTIONS.find((o) => o.value === globals.retentionDays) ||
                     RETENTION_OPTIONS[0]
                  }
                  onChange={(next: any) => {
                     if (next) setGlobals({ retentionDays: next.value });
                  }}
               />
            </SettingsField>
            {/* Notification Behavior: the built-in safeguards,
                as compact rows behind a collapsed-by-default
                header (UI redesign, 2026-12-05). Informational
                only — nothing here is a setting. */}
            <Box>
               <Stack
                  direction="row"
                  spacing={1}
                  alignItems="center"
                  role="button"
                  aria-expanded={behaviorOpen}
                  onClick={() => setBehaviorOpen((v) => !v)}
                  sx={{ cursor: "pointer", width: "fit-content", borderRadius: 1 }}
               >
                  <Box sx={{ display: "flex", color: "text.secondary" }}>
                     <Icon icon="solar:info-circle-bold" size="small" />
                  </Box>
                  <Typography variant="subtitle2" fontWeight={700}>
                     Notification Behavior
                  </Typography>
                  <Box
                     sx={{
                        display: "flex",
                        color: "text.secondary",
                        transform: behaviorOpen ? "rotate(180deg)" : "none",
                        transition: "transform 200ms ease",
                     }}
                  >
                     <Icon icon="solar:alt-arrow-down-bold" size="small" />
                  </Box>
               </Stack>
               <Collapse in={behaviorOpen}>
                  <Box sx={{ pt: 1.5 }}>
                     <RowGroup>
                        <Box sx={{ py: 1 }}>
                           <Typography variant="subtitle2" fontWeight={600}>
                              Duplicate Prevention
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block">
                              Prevents repeated low-stock alerts.
                           </Typography>
                        </Box>
                        <Divider />
                        <Box sx={{ py: 1 }}>
                           <Typography variant="subtitle2" fontWeight={600}>
                              Priority
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block">
                              Uses colors and icons to identify notification types.
                           </Typography>
                        </Box>
                        <Divider />
                        <Box sx={{ py: 1 }}>
                           <Typography variant="subtitle2" fontWeight={600}>
                              Grouping
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block">
                              Replaces simultaneous pop-ups instead of stacking.
                           </Typography>
                        </Box>
                        <Divider />
                        <Box sx={{ py: 1 }}>
                           <Typography variant="subtitle2" fontWeight={600}>
                              Stock Threshold
                           </Typography>
                           <Typography variant="caption" color="text.secondary" display="block">
                              Managed in Products &amp; Stock settings.
                           </Typography>
                        </Box>
                     </RowGroup>
                  </Box>
               </Collapse>
            </Box>
         </Stack>

         <Divider />

         {/* Courier settings moved to their own Settings section
             (Tabs/CourierTab.tsx, 2026-12-04) — the Default Courier
             Status field and the Courier Providers card now live
             there. Same customConfig keys and handlers. */}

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
                  p: 2,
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
