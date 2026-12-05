"use client";

// Profile — the Limited Settings section for the signed-in
// user's OWN account. Exactly two things are writable here, both
// self-scoped and enforced by their own endpoints:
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
   CircularProgress,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import SettingsField from "./SettingsField";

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
      <Stack spacing={3} sx={{ maxWidth: 720 }}>
         <Box>
            <Typography variant="h6" fontWeight={600}>
               Profile Picture
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
               Your photo is shown next to your name across the app. Only you can
               change it.
            </Typography>
            {loadFailed ? (
               <Alert severity="error">Could not load your profile.</Alert>
            ) : (
               <Stack direction="row" spacing={2} alignItems="center">
                  <Avatar
                     src={me?.image || undefined}
                     alt={displayName}
                     sx={{ width: 72, height: 72, fontSize: 28 }}
                  >
                     {displayName.charAt(0).toUpperCase()}
                  </Avatar>
                  <Box>
                     <Typography variant="subtitle1" fontWeight={600}>
                        {displayName}
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        {me?.email || ""}
                        {me?.role?.name ? ` · ${me.role.name}` : ""}
                     </Typography>
                     <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                        <Button
                           variant="contained"
                           size="small"
                           disabled={uploading || !me}
                           onClick={() => fileInputRef.current?.click()}
                           startIcon={
                              uploading ? <CircularProgress size={14} color="inherit" /> : undefined
                           }
                        >
                           {me?.image ? "Replace Photo" : "Upload Photo"}
                        </Button>
                        {me?.image && (
                           <Button
                              variant="outlined"
                              size="small"
                              color="error"
                              disabled={uploading}
                              onClick={() => void handleRemovePicture()}
                           >
                              Remove
                           </Button>
                        )}
                     </Stack>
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
               <Alert severity="error" sx={{ mt: 1.5 }}>
                  {pictureError}
               </Alert>
            )}
            {pictureSuccess && (
               <Alert severity="success" sx={{ mt: 1.5 }}>
                  {pictureSuccess}
               </Alert>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
               Name, email and role are managed by an administrator from Users and
               cannot be changed here.
            </Typography>
         </Box>

         <Box>
            <Typography variant="h6" fontWeight={600}>
               Change Password
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 1.5 }}>
               Change the password for your own account. Your current password is
               required.
            </Typography>
            <Stack spacing={2.5}>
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
               <Alert severity="error" sx={{ mt: 1.5 }}>
                  {pwError}
               </Alert>
            )}
            {pwSuccess && (
               <Alert severity="success" sx={{ mt: 1.5 }}>
                  {pwSuccess}
               </Alert>
            )}
            <Box sx={{ mt: 2 }}>
               <Button
                  variant="contained"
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
