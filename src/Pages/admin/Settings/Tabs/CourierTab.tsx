"use client";

import React from "react";
import { Box, Divider, Stack, Typography } from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CourierProvidersCard from "./CourierProvidersCard";
import SettingsField from "./SettingsField";
import {
   COURIER_STATUSES,
   resolveDefaultCourierStatus,
} from "@src/lib/courierSubmission";

interface CourierTabProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
}

const COURIER_STATUS_OPTIONS: { value: string; name: string }[] = [
   { value: "", name: "— No default —" },
   ...COURIER_STATUSES.map((s) => ({ value: s, name: s })),
];

// Courier settings got their own Settings section (2026-12-04).
// Everything here MOVED from the Notifications & System tab —
// the same customConfig keys, options, handlers and provider
// status detection, so stored values and the bulk courier
// workflow are untouched. This tab intentionally contains only
// the courier configuration that exists in the project today:
// the default courier status and the (env-configured) provider
// status. There are no credential fields by design — courier
// API credentials live in server environment variables (D4).
export default function CourierTab({ values, onConfigChange }: CourierTabProps) {
   return (
      <Stack spacing={3}>
         {/* Default Courier Status (O4) — persisted in customConfig
             via the same mechanism as Default Expense Category;
             applied by the bulk courier submission when no explicit
             status is chosen. */}
         <Stack spacing={2}>
            <Box>
               <Typography variant="subtitle1" fontWeight={700}>
                  Delivery Defaults
               </Typography>
               <Typography variant="body2" color="text.secondary" mt={0.25}>
                  Choose the courier status new bulk courier submissions start
                  with. Leave it unset to keep the current behaviour.
               </Typography>
            </Box>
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

         <Divider />

         {/* Courier Providers (Phase 4, D4) — env-credential status */}
         <CourierProvidersCard />
      </Stack>
   );
}
