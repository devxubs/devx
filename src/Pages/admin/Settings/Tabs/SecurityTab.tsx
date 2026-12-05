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
 * Deliberately NOT here: an active-sessions list. DevX does
 * not track individual sessions (revocation is version-based),
 * so a session list would be fabricated.
 *
 * Two-Factor Authentication (Phase E5): the section below is
 * backed by /api/auth/2fa/* — enrollment with password
 * re-authentication, a QR + manual setup key, recovery codes
 * shown exactly once, and disable/regenerate behind password +
 * a current second factor.
 */

import React, { useEffect, useState } from "react";
import {
   Box,
   Button,
   Checkbox,
   FormControlLabel,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import AlertDialog from "@src/components/AlertDialog";
import SettingsField from "./SettingsField";
import { resolveSecurityAlertConfig } from "@src/lib/securityAlerts";

/** Section heading — compact variant for this tab only. */
function SectionHeader({
   title,
   description,
}: {
   title: string;
   description?: string;
}) {
   return (
      <Box>
         <Typography variant="subtitle2" fontWeight={700}>
            {title}
         </Typography>
         {description ? (
            <Typography
               variant="body2"
               color="text.secondary"
               sx={{ fontSize: 12.5, lineHeight: 1.45, mt: 0.25 }}
            >
               {description}
            </Typography>
         ) : null}
      </Box>
   );
}

/**
 * Compact density for THIS tab only (GitHub / VS Code-style
 * settings density), layered over the shared Settings design
 * layer without touching it or any other tab. Scoped by the
 * "security-compact" class on the tab root; the doubled class
 * selectors outrank the design layer's rules for descendants
 * of this tab only. MUI popups render in portals outside the
 * tab, so they are unaffected — same boundary as the design
 * layer itself.
 */
const securityCompactSx = {
   "&.security-compact .MuiOutlinedInput-root": {
      // Design layer pads Settings inputs 8px vertically
      // (~49px tall measured); 2px lands them at ~37px.
      paddingTop: "2px !important",
      paddingBottom: "2px !important",
      fontSize: "0.8125rem",
   },
   // SettingsField labels (13px in the shared component) —
   // the label is the first Typography child of its field
   // stack; shrink it here only.
   "&.security-compact .MuiStack-root > .MuiTypography-body2:first-child": {
      fontSize: 12,
   },
   // SettingsField helper text (caption in the shared
   // component) — the only captions rendered on this tab.
   "&.security-compact .MuiTypography-caption": {
      fontSize: 11,
      lineHeight: 1.4,
   },
   "&.security-compact .MuiFormControlLabel-label": {
      fontSize: 12.5,
   },
};

interface SecurityTabProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
   // Role-Based Settings Access: in the Basic experience (users
   // without the settings permission) only the self-service
   // sections render — Change Password and Sessions. The
   // administrative sections (Failed Sign-in Alerts configuration,
   // the 2FA administration surface and the Sign-in Activity
   // pointer) stay in the full Settings experience. Every action
   // shown here is self-scoped and enforced by its own endpoint.
   selfServiceOnly?: boolean;
}

export default function SecurityTab({ values, onConfigChange, selfServiceOnly = false }: SecurityTabProps) {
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

   // Two-Factor Authentication (Phase E5). The enabled flag
   // comes from /api/auth/me (the owner's own account state);
   // every mutation goes to /api/auth/2fa/* and reports through
   // tfError / tfSuccess.
   const [twoFactorEnabled, setTwoFactorEnabled] = useState<boolean | null>(null);
   const [tfStep, setTfStep] = useState<"idle" | "enroll-password" | "enroll-verify" | "codes">("idle");
   const [tfPassword, setTfPassword] = useState("");
   const [tfCode, setTfCode] = useState("");
   const [tfUseRecovery, setTfUseRecovery] = useState(false);
   const [tfEnrollData, setTfEnrollData] = useState<{ qrDataUrl: string; manualSetupKey: string } | null>(null);
   const [tfRecoveryCodes, setTfRecoveryCodes] = useState<string[]>([]);
   const [tfCodesSaved, setTfCodesSaved] = useState(false);
   const [tfBusy, setTfBusy] = useState(false);
   const [tfError, setTfError] = useState<string | null>(null);
   const [tfSuccess, setTfSuccess] = useState<string | null>(null);

   useEffect(() => {
      // The 2FA section is hidden in the self-service-only view —
      // its enabled flag is not needed there.
      if (selfServiceOnly) return;
      let cancelled = false;
      fetch("/api/auth/me")
         .then((res) => (res.ok ? res.json() : null))
         .then((data) => {
            if (!cancelled && data?.user) {
               setTwoFactorEnabled(Boolean(data.user.twoFactorEnabled));
            }
         })
         .catch(() => {});
      return () => {
         cancelled = true;
      };
   }, [selfServiceOnly]);

   const post2fa = async (path: string, payload: Record<string, unknown>) => {
      const res = await fetch(path, {
         method: "POST",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
         throw new Error(data?.error || "Something went wrong");
      }
      return data;
   };

   const resetTfFlow = () => {
      setTfStep("idle");
      setTfPassword("");
      setTfCode("");
      setTfUseRecovery(false);
      setTfEnrollData(null);
      setTfRecoveryCodes([]);
      setTfCodesSaved(false);
   };

   const handleTfSetup = async () => {
      setTfError(null);
      setTfSuccess(null);
      setTfBusy(true);
      try {
         const data = await post2fa("/api/auth/2fa/setup", { currentPassword: tfPassword });
         setTfEnrollData({ qrDataUrl: data.qrDataUrl, manualSetupKey: data.manualSetupKey });
         setTfPassword("");
         setTfStep("enroll-verify");
      } catch (e) {
         setTfError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
         setTfBusy(false);
      }
   };

   const handleTfVerifySetup = async () => {
      setTfError(null);
      setTfBusy(true);
      try {
         const data = await post2fa("/api/auth/2fa/verify-setup", { code: tfCode });
         setTfRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);
         setTfCode("");
         setTwoFactorEnabled(true);
         setTfStep("codes");
      } catch (e) {
         setTfError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
         setTfBusy(false);
      }
   };

   const handleTfDisable = async () => {
      setTfError(null);
      setTfSuccess(null);
      setTfBusy(true);
      try {
         await post2fa("/api/auth/2fa/disable", {
            currentPassword: tfPassword,
            ...(tfUseRecovery ? { recoveryCode: tfCode } : { code: tfCode }),
         });
         setTwoFactorEnabled(false);
         resetTfFlow();
         setTfSuccess("Two-factor authentication is now off.");
      } catch (e) {
         setTfError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
         setTfBusy(false);
      }
   };

   const handleTfRegenerate = async () => {
      setTfError(null);
      setTfSuccess(null);
      setTfBusy(true);
      try {
         const data = await post2fa("/api/auth/2fa/regenerate-recovery-codes", {
            currentPassword: tfPassword,
            ...(tfUseRecovery ? { recoveryCode: tfCode } : { code: tfCode }),
         });
         setTfRecoveryCodes(Array.isArray(data.recoveryCodes) ? data.recoveryCodes : []);
         setTfPassword("");
         setTfCode("");
         setTfUseRecovery(false);
         setTfStep("codes");
      } catch (e) {
         setTfError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
         setTfBusy(false);
      }
   };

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
      <Stack
         spacing={2}
         className="security-compact"
         sx={{ maxWidth: 720, ...securityCompactSx }}
      >
         <Box>
            <SectionHeader
               title="Change Password"
               description="Change the password for your own account. Your current password is required — an administrator can reset another account's password from Users, but nobody can change yours without it."
            />
            <Stack spacing={1.5} sx={{ mt: 1.25 }}>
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
                  <Typography variant="body2" color="error" sx={{ fontSize: 12.5 }}>
                     {error}
                  </Typography>
               ) : null}
               {success ? (
                  <Typography variant="body2" color="success.main" sx={{ fontSize: 12.5 }}>
                     {success}
                  </Typography>
               ) : null}
               <Box>
                  <Button
                     variant="contained"
                     size="small"
                     disabled={!canSubmit}
                     onClick={handleSubmit}
                  >
                     {submitting ? "Changing…" : "Change Password"}
                  </Button>
               </Box>
            </Stack>
         </Box>

         {!selfServiceOnly && (
         <Box>
            <SectionHeader
               title="Failed Sign-in Alerts"
               description="Administrators are notified when one account fails sign-in repeatedly — one alert per account per window, never one per attempt. These two fields are saved with the settings form above."
            />
            <Stack spacing={1.5} sx={{ mt: 1.25 }}>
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
         )}

         <Box>
            <SectionHeader
               title="Sessions"
               description="DevX signs you in on each browser and device separately. If a device is lost or you suspect someone else has access, end every session at once."
            />
            <Box
               sx={{
                  mt: 1.25,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  px: 1.5,
                  py: 1,
               }}
            >
               <Stack
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                  spacing={2}
               >
                  <Box sx={{ minWidth: 0 }}>
                     <Typography variant="body2" fontWeight={600} sx={{ fontSize: 13 }}>
                        Log Out All Devices
                     </Typography>
                     <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                        Ends every session for your account — every
                        browser and device, including this one.
                        You&apos;ll need to sign in again.
                     </Typography>
                  </Box>
                  <Button
                     variant="outlined"
                     color="error"
                     size="small"
                     sx={{ flexShrink: 0 }}
                     disabled={loggingOutAll}
                     onClick={() => setConfirmLogoutAll(true)}
                  >
                     Log Out All Devices
                  </Button>
               </Stack>
               {logoutAllError ? (
                  <Typography variant="body2" color="error" sx={{ mt: 0.75, fontSize: 12.5 }}>
                     {logoutAllError}
                  </Typography>
               ) : null}
            </Box>
         </Box>

         {!selfServiceOnly && (
         <>
         <Box>
            <SectionHeader
               title="Two-Factor Authentication"
               description="Require a six-digit code from an authenticator app, in addition to your password, when signing in."
            />
            <Box sx={{ mt: 1.25 }}>
               {tfStep === "codes" ? (
                  <Stack spacing={1.25}>
                     <Typography variant="subtitle2" fontWeight={600}>
                        Save your recovery codes
                     </Typography>
                     <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                        Each code signs you in once if you lose your authenticator
                        app. These codes are shown only once — they cannot be
                        displayed again.
                     </Typography>
                     <Box
                        sx={{
                           border: 1,
                           borderColor: "divider",
                           borderRadius: 1,
                           px: 1.5,
                           py: 1,
                           display: "grid",
                           gridTemplateColumns: "1fr 1fr",
                           gap: 0.5,
                        }}
                     >
                        {tfRecoveryCodes.map((code) => (
                           <Typography key={code} variant="body2" sx={{ fontFamily: "monospace", fontSize: 12.5 }}>
                              {code}
                           </Typography>
                        ))}
                     </Box>
                     <FormControlLabel
                        control={
                           <Checkbox
                              size="small"
                              checked={tfCodesSaved}
                              onChange={(e) => setTfCodesSaved(e.target.checked)}
                           />
                        }
                        label="I have saved these recovery codes"
                     />
                     <Box>
                        <Button
                           variant="contained"
                           size="small"
                           disabled={!tfCodesSaved}
                           onClick={() => {
                              resetTfFlow();
                              setTfSuccess("Two-factor authentication is on.");
                           }}
                        >
                           Done
                        </Button>
                     </Box>
                  </Stack>
               ) : twoFactorEnabled === null ? (
                  <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                     Loading…
                  </Typography>
               ) : twoFactorEnabled === false ? (
                  tfStep === "enroll-password" ? (
                     <Stack spacing={1.25}>
                        <SettingsField
                           label="Current Password"
                           helper="Re-enter your password to start enrollment."
                        >
                           <TextField
                              fullWidth
                              type="password"
                              autoComplete="current-password"
                              value={tfPassword}
                              onChange={(e) => setTfPassword(e.target.value)}
                           />
                        </SettingsField>
                        <Stack direction="row" spacing={1}>
                           <Button
                              variant="contained"
                              size="small"
                              disabled={tfBusy || !tfPassword}
                              onClick={handleTfSetup}
                           >
                              Continue
                           </Button>
                           <Button size="small" disabled={tfBusy} onClick={resetTfFlow}>
                              Cancel
                           </Button>
                        </Stack>
                     </Stack>
                  ) : tfStep === "enroll-verify" && tfEnrollData ? (
                     <Stack spacing={1.25}>
                        <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                           Scan this QR code with your authenticator app, or enter
                           the setup key manually.
                        </Typography>
                        <Box
                           component="img"
                           src={tfEnrollData.qrDataUrl}
                           alt="Two-factor enrollment QR code"
                           sx={{ width: 156, height: 156, borderRadius: 1, bgcolor: "#fff", p: 0.75 }}
                        />
                        <SettingsField label="Setup Key" helper="Use this key if you cannot scan the QR code.">
                           <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all", fontSize: 12.5 }}>
                              {tfEnrollData.manualSetupKey}
                           </Typography>
                        </SettingsField>
                        <SettingsField
                           label="Authentication Code"
                           helper="Enter the six-digit code the app shows for DevX POS."
                        >
                           <TextField
                              fullWidth
                              value={tfCode}
                              onChange={(e) => setTfCode(e.target.value)}
                              autoComplete="one-time-code"
                              inputProps={{ inputMode: "numeric" }}
                           />
                        </SettingsField>
                        <Stack direction="row" spacing={1}>
                           <Button
                              variant="contained"
                              size="small"
                              disabled={tfBusy || tfCode.trim().length !== 6}
                              onClick={handleTfVerifySetup}
                           >
                              Verify and Enable
                           </Button>
                           <Button size="small" disabled={tfBusy} onClick={resetTfFlow}>
                              Cancel
                           </Button>
                        </Stack>
                     </Stack>
                  ) : (
                     <Box
                        sx={{
                           border: 1,
                           borderColor: "divider",
                           borderRadius: 1,
                           px: 1.5,
                           py: 1,
                        }}
                     >
                        <Stack
                           direction="row"
                           alignItems="center"
                           justifyContent="space-between"
                           spacing={2}
                        >
                           <Box sx={{ minWidth: 0 }}>
                              <Typography variant="body2" fontWeight={600} sx={{ fontSize: 13 }}>
                                 Two-factor authentication is off
                              </Typography>
                              <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                                 Add a second step to your sign-in with an
                                 authenticator app.
                              </Typography>
                           </Box>
                           <Button
                              variant="outlined"
                              size="small"
                              sx={{ flexShrink: 0 }}
                              onClick={() => {
                                 setTfError(null);
                                 setTfSuccess(null);
                                 setTfStep("enroll-password");
                              }}
                           >
                              Enable 2FA
                           </Button>
                        </Stack>
                     </Box>
                  )
               ) : (
                  <Stack spacing={1.25}>
                     <Typography variant="subtitle2" fontWeight={600}>
                        Two-factor authentication is on
                     </Typography>
                     <SettingsField
                        label="Current Password"
                        helper="Required to disable 2FA or regenerate recovery codes."
                     >
                        <TextField
                           fullWidth
                           type="password"
                           autoComplete="current-password"
                           value={tfPassword}
                           onChange={(e) => setTfPassword(e.target.value)}
                        />
                     </SettingsField>
                     <SettingsField
                        label={tfUseRecovery ? "Recovery Code" : "Authentication Code"}
                        helper={
                           tfUseRecovery
                              ? "Enter one of your unused recovery codes."
                              : "Enter the current six-digit code from your authenticator app."
                        }
                     >
                        <TextField
                           fullWidth
                           value={tfCode}
                           onChange={(e) => setTfCode(e.target.value)}
                           autoComplete="one-time-code"
                           inputProps={{ inputMode: tfUseRecovery ? "text" : "numeric" }}
                        />
                     </SettingsField>
                     <Button
                        variant="text"
                        size="small"
                        sx={{ alignSelf: "flex-start", px: 0, fontSize: 12.5, minHeight: 26 }}
                        onClick={() => {
                           setTfUseRecovery(!tfUseRecovery);
                           setTfCode("");
                        }}
                     >
                        {tfUseRecovery ? "Use an authenticator code instead" : "Use a recovery code instead"}
                     </Button>
                     <Stack direction="row" spacing={1}>
                        <Button
                           variant="outlined"
                           size="small"
                           disabled={tfBusy || !tfPassword || !tfCode.trim()}
                           onClick={handleTfRegenerate}
                        >
                           Regenerate Recovery Codes
                        </Button>
                        <Button
                           variant="outlined"
                           color="error"
                           size="small"
                           disabled={tfBusy || !tfPassword || !tfCode.trim()}
                           onClick={handleTfDisable}
                        >
                           Disable 2FA
                        </Button>
                     </Stack>
                  </Stack>
               )}
               {tfError ? (
                  <Typography variant="body2" color="error" sx={{ mt: 0.75, fontSize: 12.5 }}>
                     {tfError}
                  </Typography>
               ) : null}
               {tfSuccess ? (
                  <Typography variant="body2" color="success.main" sx={{ mt: 0.75, fontSize: 12.5 }}>
                     {tfSuccess}
                  </Typography>
               ) : null}
            </Box>
         </Box>

         <Box>
            <SectionHeader title="Sign-in Activity" />
            <Box
               sx={{
                  mt: 1.25,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1,
                  px: 1.5,
                  py: 1,
               }}
            >
               <Typography variant="body2" fontWeight={600} sx={{ fontSize: 13 }}>
                  Audit Logs
               </Typography>
               <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                  Successful and failed sign-in attempts — with the IP
                  address and device — are recorded in Audit Logs.
                  Password changes are recorded there too.
               </Typography>
            </Box>
         </Box>
         </>
         )}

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
