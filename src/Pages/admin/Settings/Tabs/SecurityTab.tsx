"use client";

/**
 * Security settings (Settings Phase C1, 2026-12-05; alert
 * configuration Phase C4).
 *
 * Working controls on this tab:
 *   - the self-service Change Password form, backed by
 *     POST /api/auth/change-password (current-password
 *     verification, the shared password policy, a
 *     PASSWORD_CHANGE audit row, and a notification to the
 *     account owner);
 *   - the Failed Sign-in Alerts configuration (threshold +
 *     window, stored in customConfig.securityAlerts through the
 *     settings form) that tunes the administrators' alert built
 *     on the LOGIN_FAILED audit events;
 *   - Log Out All Devices (Phase D2), backed by
 *     POST /api/auth/logout-all — it bumps the account's
 *     tokenVersion (Phase D1), ending every session, and this
 *     browser is signed out too.
 * The Sign-in Activity block is informational — the records
 * themselves live in Audit Logs, where successful (LOGIN) and
 * failed (LOGIN_FAILED) sign-ins are written by the auth API.
 *
 * Deliberately NOT here: an active-sessions list and
 * two-factor authentication. DevX does not track individual
 * sessions (revocation is version-based), so a session list
 * would be fabricated; 2FA still needs TOTP secret storage,
 * which has not been approved.
 */

import React, { useState } from "react";
import { Box, Button, Stack, TextField, Typography } from "@mui/material";
import AlertDialog from "@src/components/AlertDialog";
import SettingsField from "./SettingsField";
import { resolveSecurityAlertConfig } from "@src/lib/securityAlerts";

/** Section heading — same hierarchy as the System tab. */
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

interface SecurityTabProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
}

export default function SecurityTab({ values, onConfigChange }: SecurityTabProps) {
   const alertConfig = resolveSecurityAlertConfig(values?.customConfig);
   // Local text state for the two numeric fields: the text is
   // free while typing, and a parsed value is written to the
   // settings form only when it is a valid integer (the resolver
   // clamps it again on every read, on both client and server).
   const [thresholdText, setThresholdText] = useState(
      String(alertConfig.failedLoginThreshold),
   );
   const [windowText, setWindowText] = useState(
      String(alertConfig.failedLoginWindowMinutes),
   );

   const commitAlerts = (thresholdRaw: string, windowRaw: string) => {
      const t = parseInt(thresholdRaw, 10);
      const w = parseInt(windowRaw, 10);
      onConfigChange("securityAlerts", {
         failedLoginThreshold: Number.isFinite(t)
            ? t
            : alertConfig.failedLoginThreshold,
         failedLoginWindowMinutes: Number.isFinite(w)
            ? w
            : alertConfig.failedLoginWindowMinutes,
      });
   };

   const [currentPassword, setCurrentPassword] = useState("");
   const [newPassword, setNewPassword] = useState("");
   const [confirmPassword, setConfirmPassword] = useState("");
   const [error, setError] = useState<string | null>(null);
   const [success, setSuccess] = useState<string | null>(null);
   const [submitting, setSubmitting] = useState(false);

   // Log Out All Devices (Phase D2): on success the server has
   // cleared this browser's cookie too, so the only honest
   // "success feedback" is the sign-in page — the same flow as
   // the sidebar logout. Errors stay here, inline.
   const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
   const [loggingOutAll, setLoggingOutAll] = useState(false);
   const [logoutAllError, setLogoutAllError] = useState<string | null>(null);

   const handleLogoutAll = async () => {
      setLogoutAllError(null);
      setLoggingOutAll(true);
      try {
         const res = await fetch("/api/auth/logout-all", { method: "POST" });
         if (!res.ok) {
            const data = await res.json().catch(() => null);
            setConfirmLogoutAll(false);
            setLogoutAllError(
               data?.error || "Could not sign out all devices",
            );
            return;
         }
         window.location.href = "/auth";
      } catch {
         setConfirmLogoutAll(false);
         setLogoutAllError("Could not sign out all devices");
      } finally {
         setLoggingOutAll(false);
      }
   };

   const canSubmit =
      currentPassword.length > 0 &&
      newPassword.length > 0 &&
      confirmPassword.length > 0 &&
      !submitting;

   const handleSubmit = async () => {
      setError(null);
      setSuccess(null);
      // Instant feedback for the two mistakes that need no
      // server round-trip; the API re-validates everything.
      if (newPassword !== confirmPassword) {
         setError("New password and confirmation do not match");
         return;
      }
      if (newPassword.length < 12) {
         setError("Password must be at least 12 characters");
         return;
      }
      setSubmitting(true);
      try {
         const res = await fetch("/api/auth/change-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
               currentPassword,
               newPassword,
               confirmPassword,
            }),
         });
         const data = await res.json().catch(() => null);
         if (!res.ok) {
            setError(data?.error || "Could not change your password");
            return;
         }
         setCurrentPassword("");
         setNewPassword("");
         setConfirmPassword("");
         setSuccess("Your password has been changed.");
      } catch {
         setError("Could not change your password");
      } finally {
         setSubmitting(false);
      }
   };

   return (
      <Stack spacing={2.5} sx={{ maxWidth: 720 }}>
         <Box>
            <SectionHeader
               title="Change Password"
               description="Change the password for your own account. Your current password is required — an administrator can reset another account's password from Users, but nobody can change yours without it."
            />
            <Stack spacing={2} sx={{ mt: 2 }}>
               <SettingsField label="Current Password">
                  <TextField
                     fullWidth
                     type="password"
                     value={currentPassword}
                     onChange={(e) => setCurrentPassword(e.target.value)}
                     placeholder="Your current password"
                     autoComplete="current-password"
                  />
               </SettingsField>
               <SettingsField
                  label="New Password"
                  helper="At least 12 characters."
               >
                  <TextField
                     fullWidth
                     type="password"
                     value={newPassword}
                     onChange={(e) => setNewPassword(e.target.value)}
                     placeholder="Your new password"
                     autoComplete="new-password"
                  />
               </SettingsField>
               <SettingsField label="Confirm New Password">
                  <TextField
                     fullWidth
                     type="password"
                     value={confirmPassword}
                     onChange={(e) => setConfirmPassword(e.target.value)}
                     placeholder="Repeat the new password"
                     autoComplete="new-password"
                  />
               </SettingsField>
               {error ? (
                  <Typography variant="body2" color="error">
                     {error}
                  </Typography>
               ) : null}
               {success ? (
                  <Typography variant="body2" color="success.main">
                     {success}
                  </Typography>
               ) : null}
               <Box>
                  <Button
                     variant="contained"
                     disabled={!canSubmit}
                     onClick={handleSubmit}
                  >
                     {submitting ? "Changing…" : "Change Password"}
                  </Button>
               </Box>
            </Stack>
         </Box>

         <Box>
            <SectionHeader
               title="Failed Sign-in Alerts"
               description="Administrators are notified when one account fails sign-in repeatedly — one alert per account per window, never one per attempt. These two fields are saved with the settings form above."
            />
            <Stack spacing={2} sx={{ mt: 2 }}>
               <SettingsField
                  label="Failed Sign-in Threshold"
                  helper="Failed attempts for one account that trigger the alert (2–50)."
               >
                  <TextField
                     fullWidth
                     type="number"
                     value={thresholdText}
                     onChange={(e) => {
                        setThresholdText(e.target.value);
                        commitAlerts(e.target.value, windowText);
                     }}
                     onBlur={() =>
                        setThresholdText(String(alertConfig.failedLoginThreshold))
                     }
                     placeholder="5"
                  />
               </SettingsField>
               <SettingsField
                  label="Alert Window (minutes)"
                  helper="How far back attempts are counted, and the minimum time between two alerts for the same account (5–240)."
               >
                  <TextField
                     fullWidth
                     type="number"
                     value={windowText}
                     onChange={(e) => {
                        setWindowText(e.target.value);
                        commitAlerts(thresholdText, e.target.value);
                     }}
                     onBlur={() =>
                        setWindowText(String(alertConfig.failedLoginWindowMinutes))
                     }
                     placeholder="15"
                  />
               </SettingsField>
            </Stack>
         </Box>

         <Box>
            <SectionHeader
               title="Sessions"
               description="DevX signs you in on each browser and device separately. If a device is lost or you suspect someone else has access, end every session at once."
            />
            <Box
               sx={{
                  mt: 1.5,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  px: 2,
                  py: 1.25,
               }}
            >
               <Stack
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                  spacing={2}
               >
                  <Box sx={{ minWidth: 0 }}>
                     <Typography variant="body2" fontWeight={600}>
                        Log Out All Devices
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        Ends every session for your account — every
                        browser and device, including this one.
                        You&apos;ll need to sign in again.
                     </Typography>
                  </Box>
                  <Button
                     variant="outlined"
                     color="error"
                     sx={{ flexShrink: 0 }}
                     disabled={loggingOutAll}
                     onClick={() => setConfirmLogoutAll(true)}
                  >
                     Log Out All Devices
                  </Button>
               </Stack>
               {logoutAllError ? (
                  <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                     {logoutAllError}
                  </Typography>
               ) : null}
            </Box>
         </Box>

         <Box>
            <SectionHeader title="Sign-in Activity" />
            <Box
               sx={{
                  mt: 1.5,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  px: 2,
                  py: 1.25,
               }}
            >
               <Typography variant="body2" fontWeight={600}>
                  Audit Logs
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  Successful and failed sign-in attempts — with the IP
                  address and device — are recorded in Audit Logs.
                  Password changes are recorded there too.
               </Typography>
            </Box>
         </Box>

         <AlertDialog
            open={confirmLogoutAll}
            onClose={() => {
               if (!loggingOutAll) setConfirmLogoutAll(false);
            }}
            type="warning"
            title="Log out of all devices? Every session for your account will end, including this one, and you'll need to sign in again."
            confirmText={loggingOutAll ? "Signing Out…" : "Log Out All Devices"}
            onConfirm={handleLogoutAll}
         />
      </Stack>
   );
}
