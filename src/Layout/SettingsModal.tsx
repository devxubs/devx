"use client";

// Full-screen Settings modal — opened from the sidebar account
// popup ("devx:open-settings" window event, the same pattern
// the appearance drawer uses). It renders the EXISTING Settings
// layout in embedded mode inside the shared CustomModal's
// full-screen variant: same tabs, same form state machinery,
// same save/discard/permissions — only the presentation shell
// differs from the /admin/settings page (which keeps working
// unchanged for direct links, e.g. from the header search).
//
// The settings tree is loaded lazily (next/dynamic) so it costs
// nothing until the modal is first opened. It reads and writes
// through the app-wide SettingsProvider, so there is no second
// settings fetch and no duplicated server state.
//
// Open/close motion: CustomModal's Fade owns opacity (300ms);
// the wrapper below adds a short rise + scale so opening and
// closing read as one continuous gesture. Closing is a
// two-step lifecycle — `open` flips first (Fade + exit keyframes
// run while the layout is STILL mounted), and the layout
// unmounts only after the exit finishes. Unmounting in the
// same commit as the close would cut the fade short and the
// content would vanish abruptly. Reopening during the exit
// cancels the pending unmount and reverses the motion in
// place, so rapid open/close is safe.

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Box, keyframes } from "@mui/material";
import CustomModal from "@src/components/Modal";

const SettingsLayout = dynamic(
   () => import("@src/Pages/admin/Settings/Layout"),
   { ssr: false },
);

const modalIn = keyframes`
   from { transform: translateY(10px) scale(0.995); }
   to { transform: translateY(0) scale(1); }
`;
const modalOut = keyframes`
   from { transform: translateY(0) scale(1); }
   to { transform: translateY(6px) scale(0.995); }
`;
// Just past CustomModal's 300ms Fade timeout.
const EXIT_MS = 320;

export default function SettingsModal() {
   const [open, setOpen] = useState(false);
   const [rendered, setRendered] = useState(false);
   const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

   const beginClose = () => {
      setOpen(false);
      if (exitTimer.current) clearTimeout(exitTimer.current);
      exitTimer.current = setTimeout(() => {
         exitTimer.current = null;
         setRendered(false);
      }, EXIT_MS);
   };

   // The embedded layout registers its own close handler (it
   // owns the dirty state): Escape, the header X and any other
   // shell-level close request run through it, so a dirty form
   // gets the discard confirmation before the modal closes.
   // Until it registers, closing falls back to beginClose.
   const closeHandlerRef = useRef<() => void>(() => beginClose());

   useEffect(() => {
      const openModal = () => {
         // Reopen during the exit: cancel the pending unmount
         // and reverse the animations — no flicker, no remount.
         if (exitTimer.current) {
            clearTimeout(exitTimer.current);
            exitTimer.current = null;
         }
         setRendered(true);
         setOpen(true);
      };
      window.addEventListener("devx:open-settings", openModal);
      return () => {
         window.removeEventListener("devx:open-settings", openModal);
         if (exitTimer.current) clearTimeout(exitTimer.current);
      };
   }, []);

   return (
      <CustomModal
         open={open}
         onClose={() => closeHandlerRef.current()}
         fullScreen
         hideBackdrop
      >
         {rendered && (
            <Box
               sx={{
                  flex: 1,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  animation: `${open ? modalIn : modalOut} ${open ? 280 : 220}ms cubic-bezier(0.22, 1, 0.36, 1) both`,
               }}
            >
               <SettingsLayout
                  embedded
                  onClose={beginClose}
                  registerCloseHandler={(fn) => {
                     closeHandlerRef.current = fn;
                  }}
               />
            </Box>
         )}
      </CustomModal>
   );
}
