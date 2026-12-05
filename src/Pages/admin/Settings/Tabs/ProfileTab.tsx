"use client";

// Profile — a shared self-service section for EVERY
// authenticated role (it is one of the five Limited Settings
// sections and is also listed for full-permission roles). It
// grants no settings permission: exactly two things are
// writable here, both self-scoped and enforced by their own
// endpoints:
//
//   - Profile picture: the file goes through POST /api/uploads
//     with ?purpose=profile-picture (active-session gate, the
//     usual image validation), then POST
//     /api/auth/profile-picture stores the path on the session
//     user's own User.image — the endpoint takes no user id, so
//     another account can never be targeted.
//   - Password: POST /api/auth/change-password, the existing
//     secure flow (current-password verification + the shared
//     password policy).
//
// Name, email and role are shown read-only from /api/auth/me —
// they are managed from Users by administrators and are not
// editable here.

import React, { useEffect, useRef, useState } from "react";
import {
   Alert,
   Avatar,
   Box,
   Button,
   ButtonBase,
   CircularProgress,
   Stack,
   TextField,
   Tooltip,
   Typography,
} from "@mui/material";
import SettingsField from "./SettingsField";

// Compact treatment (same approach and measurements as the
// Security tab's owner-approved compact pass, scoped to this
// tab only via the "profile-compact" class on the tab root):
// settings inputs ~49px → ~37px, field labels 13px → 12px,
// helper/caption text → 11px, alerts slimmer. Buttons use
// MUI size="small" (~30px) and the avatar is 56px.
const profileCompactSx = {
   "&.profile-compact .MuiOutlinedInput-root": {
      paddingTop: "2px !important",
      paddingBottom: "2px !important",
      fontSize: "0.8125rem",
   },
   "&.profile-compact .MuiStack-root > .MuiTypography-body2:first-child": {
      fontSize: 12,
   },
   "&.profile-compact .MuiTypography-caption": {
      fontSize: 11,
      lineHeight: 1.4,
   },
   "&.profile-compact .MuiAlert-root": {
      paddingTop: "4px",
      paddingBottom: "4px",
      fontSize: "0.8125rem",
   },
};

interface MeUser {
   name?: string | null;
   email?: string | null;
   image?: string | null;
   role?: { name?: string | null } | null;
}

export default function ProfileTab() {
   const [me, setMe] = useState<MeUser | null>(null);
   const [loadFailed, setLoadFailed] = useState(false);

   const fileInputRef = useRef<HTMLInputElement | null>(null);
   const [uploading, setUploading] = useState(false);
   const [pictureError, setPictureError] = useState<string | null>(null);
   const [pictureSuccess, setPictureSuccess] = useState<string | null>(null);

   const [currentPassword, setCurrentPassword] = useState("");
   const [newPassword, setNewPassword] = useState("");
   const [confirmPassword, setConfirmPassword] = useState("");
   const [submitting, setSubmitting] = useState(false);
   const [pwError, setPwError] = useState<string | null>(null);
   const [pwSuccess, setPwSuccess] = useState<string | null>(null);

   useEffect(() => {
      let cancelled = false;
      fetch("/api/auth/me")
         .then((res) => (res.ok ? res.json() : null))
         .then((data) => {
            if (cancelled) return;
            if (data?.user) setMe(data.user);
            else setLoadFailed(true);
         })
         .catch(() => {
            if (!cancelled) setLoadFailed(true);
         });
      return () => {
         cancelled = true;
      };
   }, []);

   const savePicture = async (image: string) => {
      const res = await fetch("/api/auth/profile-picture", {
         method: "POST",
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify({ image }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
         throw new Error(data?.message || data?.error || "Could not save the profile picture.");
      }
      setMe((prev) => (prev ? { ...prev, image: data?.image ?? null } : prev));
   };

   const handleFile = async (file: File) => {
      setPictureError(null);
      setPictureSuccess(null);
      setUploading(true);
      try {
         const formData = new FormData();
         formData.append("file", file);
         const res = await fetch("/api/uploads?purpose=profile-picture", {
            method: "POST",
            body: formData,
         });
         const data = await res.json().catch(() => null);
         if (!res.ok || !data?.url) {
            throw new Error(data?.error || "Upload failed. Please use a PNG, JPG, WEBP or GIF image.");
         }
         await savePicture(String(data.url));
         setPictureSuccess("Profile picture updated.");
      } catch (err: any) {
         setPictureError(err?.message || "Could not update the profile picture.");
      } finally {
         setUploading(false);
      }
   };

   const handleRemovePicture = async () => {
      setPictureError(null);
      setPictureSuccess(null);
      setUploading(true);
      try {
         await savePicture("");
         setPictureSuccess("Profile picture removed.");
      } catch (err: any) {
         setPictureError(err?.message || "Could not remove the profile picture.");
      } finally {
         setUploading(false);
      }
   };

   const canSubmit =
      currentPassword.length > 0 &&
      newPassword.length > 0 &&
      confirmPassword.length > 0 &&
      !submitting;

   const handlePasswordSubmit = async () => {
      setPwError(null);
      setPwSuccess(null);
      // Instant feedback for the two mistakes that need no server
      // round-trip; the API re-validates everything (same flow
      // as Settings → Security).
      if (newPassword !== confirmPassword) {
         setPwError("New password and confirmation do not match");
         return;
      }
      if (newPassword.length < 12) {
         setPwError("Password must be at least 12 characters");
         return;
      }
      setSubmitting(true);
      try {
         const res = await fetch("/api/auth/change-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
         });
         const data = await res.json().catch(() => null);
         if (!res.ok) {
            setPwError(data?.error || "Could not change your password");
            return;
         }
         setCurrentPassword("");
         setNewPassword("");
         setConfirmPassword("");
         setPwSuccess("Your password has been changed.");
      } catch {
         setPwError("Could not change your password");
      } finally {
         setSubmitting(false);
      }
   };

   const displayName = me?.name || me?.email || "Your account";

   return (
      <Stack spacing={2} className="profile-compact" sx={{ maxWidth: 720, ...profileCompactSx }}>
         <Box>
            <Typography variant="subtitle1" fontWeight={600} sx={{ fontSize: 14 }}>
               Profile Picture
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, mb: 1.25, fontSize: 13 }}>
               Your photo is shown next to your name across the app. Only you can
               change it.
            </Typography>
            {loadFailed ? (
               <Alert severity="error">Could not load your profile.</Alert>
            ) : (
               <Stack direction="row" spacing={1.5} alignItems="center">
                  {/* The picture itself is the upload control
                      (same pattern as the store logo): clicking
                      it opens the image picker. ButtonBase keeps
                      it keyboard-accessible (Tab + Enter/Space);
                      the spinner overlays the picture while the
                      upload runs. There is no separate Upload
                      button, and nothing else in this section
                      opens the picker. */}
                  <Tooltip title="Change profile picture">
                     <span style={{ display: "inline-flex" }}>
                        <ButtonBase
                           onClick={() => fileInputRef.current?.click()}
                           disabled={uploading || !me}
                           aria-label="Change profile picture"
                           sx={{
                              borderRadius: "50%",
                              "&:focus-visible": {
                                 outline: "2px solid",
                                 outlineColor: "primary.main",
                                 outlineOffset: 2,
                              },
                           }}
                        >
                           <Avatar
                              src={me?.image || undefined}
                              alt={displayName}
                              sx={{ width: 56, height: 56, fontSize: 22 }}
                           >
                              {displayName.charAt(0).toUpperCase()}
                           </Avatar>
                           {uploading && (
                              <Box
                                 sx={{
                                    position: "absolute",
                                    inset: 0,
                                    borderRadius: "50%",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    bgcolor: "rgba(0, 0, 0, 0.35)",
                                 }}
                              >
                                 <CircularProgress size={22} sx={{ color: "#fff" }} />
                              </Box>
                           )}
                        </ButtonBase>
                     </span>
                  </Tooltip>
                  <Box>
                     <Typography variant="subtitle2" fontWeight={600}>
                        {displayName}
                     </Typography>
                     <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
                        {me?.email || ""}
                        {me?.role?.name ? ` · ${me.role.name}` : ""}
                     </Typography>
                     <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
                        Click the photo to change it.
                     </Typography>
                     {me?.image && (
                        <Box sx={{ mt: 0.75 }}>
                           <Button
                              variant="outlined"
                              size="small"
                              color="error"
                              disabled={uploading}
                              onClick={() => void handleRemovePicture()}
                           >
                              Remove
                           </Button>
                        </Box>
                     )}
                  </Box>
               </Stack>
            )}
            <input
               ref={fileInputRef}
               type="file"
               accept="image/png,image/jpeg,image/webp,image/gif"
               hidden
               onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void handleFile(file);
               }}
            />
            {pictureError && (
               <Alert severity="error" sx={{ mt: 1.25 }}>
                  {pictureError}
               </Alert>
            )}
            {pictureSuccess && (
               <Alert severity="success" sx={{ mt: 1.25 }}>
                  {pictureSuccess}
               </Alert>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
               Name, email and role are managed by an administrator from Users and
               cannot be changed here.
            </Typography>
         </Box>

         <Box>
            <Typography variant="subtitle1" fontWeight={600} sx={{ fontSize: 14 }}>
               Change Password
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, mb: 1.25, fontSize: 13 }}>
               Change the password for your own account. Your current password is
               required.
            </Typography>
            <Stack spacing={2}>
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
               <SettingsField label="New Password" helper="At least 12 characters.">
                  <TextField
                     fullWidth
                     type="password"
                     value={newPassword}
                     onChange={(e) => setNewPassword(e.target.value)}
                     placeholder="At least 12 characters"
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
            </Stack>
            {pwError && (
               <Alert severity="error" sx={{ mt: 1.25 }}>
                  {pwError}
               </Alert>
            )}
            {pwSuccess && (
               <Alert severity="success" sx={{ mt: 1.25 }}>
                  {pwSuccess}
               </Alert>
            )}
            <Box sx={{ mt: 1.5 }}>
               <Button
                  variant="contained"
                  size="small"
                  disabled={!canSubmit}
                  onClick={() => void handlePasswordSubmit()}
               >
                  {submitting ? "Changing…" : "Change Password"}
               </Button>
            </Box>
         </Box>
      </Stack>
   );
}
