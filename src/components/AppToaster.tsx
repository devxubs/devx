"use client";

// Single global Sonner Toaster for the whole app. Position and
// duration follow the store's saved notification preferences
// (customConfig.notificationPrefs.toast); theme follows the MUI
// colour scheme so toasts match light/dark mode.

import { useColorScheme } from "@mui/material/styles";
import { Toaster } from "sonner";
import { useSettings } from "@src/lib/settingsContext";
import { resolveNotificationPrefs } from "@src/lib/notificationPrefs";

export default function AppToaster() {
   const { settings } = useSettings();
   const toastCfg = resolveNotificationPrefs(settings?.customConfig).toast;
   const { mode, systemMode } = useColorScheme();
   const resolved = mode === "system" ? systemMode : mode;

   return (
      <Toaster
         position={toastCfg.position}
         duration={toastCfg.durationMs ?? Infinity}
         theme={resolved === "dark" ? "dark" : "light"}
         richColors
         closeButton={toastCfg.showClose}
      />
   );
}
