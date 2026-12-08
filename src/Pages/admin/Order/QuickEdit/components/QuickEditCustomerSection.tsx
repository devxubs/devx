import React from "react";
import { Grid, Paper, Stack, TextField, Typography } from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import Icon from "@src/components/Icon";
import { QuickEditCustomerData } from "../types";
import { useSettings } from "@src/lib/settingsContext";
import { statusOptionsFor } from "@src/lib/orderStatusDisplay";
import {
   resolveStatusInput,
   statusLabelFor,
} from "@src/lib/orderStatusRegistry";
import { buildCourierOptions } from "@src/lib/courierSubmission";
import { useCourierOptions } from "@src/lib/useCourierOptions";

interface QuickEditCustomerSectionProps {
   customer: QuickEditCustomerData;
   onChangeCustomer: (field: keyof QuickEditCustomerData, value: string) => void;
   status: string;
   onChangeStatus: (status: string) => void;
   orderSource: string;
   onChangeOrderSource: (source: string) => void;
   courier: string;
   onChangeCourier: (courier: string) => void;
   disabled?: boolean;
}

interface StatusOption {
   label: string;
   value: string;
}

// Phase 2: the status options come from the central order-
// display config inside the component (statusOptionsFor with
// the "change" location — every status, in the global order).
// The previous local list silently omitted Out for Delivery
// and Failed; the central list cannot drift that way again.

const ORDER_SOURCES = [
   "Direct Sales",
   "Online Store",
   "Facebook",
   "WhatsApp",
   "Phone Call",
   "POS Counter",
   "Website",
   "Marketplace",
   "Other",
];

// Phase B: courier options come from the shared source
// (lib/courierSubmission + GET /api/courier/options) inside the
// component — configured API providers first, then manual
// names. New selections use the canonical "Steadfast" label;
// a historical stored value such as "Steadfast Courier" stays
// visible and unchanged (appended when missing, never
// rewritten).

export const QuickEditCustomerSection: React.FC<
   QuickEditCustomerSectionProps
> = ({
   customer,
   onChangeCustomer,
   status,
   onChangeStatus,
   orderSource,
   onChangeOrderSource,
   courier,
   onChangeCourier,
   disabled = false,
}) => {
   const { settings, orderStatusDefs } = useSettings();
   const courierOptionsState = useCourierOptions();
   const courierGroups = buildCourierOptions(
      courierOptionsState.apiProviders.map((p) => p.label),
      courierOptionsState.manualCouriers,
   );
   const COURIER_OPTIONS = [
      "None",
      ...courierGroups.api,
      ...courierGroups.manual,
      ...(courier &&
      courier !== "None" &&
      !courierGroups.api.includes(courier) &&
      !courierGroups.manual.includes(courier)
         ? [courier]
         : []),
   ];
   const STATUS_OPTIONS: StatusOption[] = statusOptionsFor(
      "change",
      settings?.customConfig,
      orderStatusDefs,
   );
   // Match current status with formatted label option
   const selectedStatusOption =
      STATUS_OPTIONS.find(
         (opt) => opt.value.toUpperCase() === String(status || "").toUpperCase(),
      ) ||
      STATUS_OPTIONS.find(
         (opt) => opt.label.toUpperCase() === String(status || "").toUpperCase(),
      ) ||
      (status
         ? (() => {
              // An order already IN an inactive custom status
              // keeps it as its (only) selectable value, shown
              // with its registry label — re-saving unchanged
              // must always work.
              const key = resolveStatusInput(status, orderStatusDefs);
              return {
                 label: key
                    ? statusLabelFor(key, orderStatusDefs)
                    : status,
                 value: key ?? status.toUpperCase(),
              };
           })()
         : STATUS_OPTIONS[0]);

   return (
      <Paper
         variant="outlined"
         sx={{
            p: { xs: 2, sm: 2.5 },
            borderRadius: 1,
            bgcolor: "background.paper",
            borderColor: "divider",
         }}
      >
         <Stack spacing={2}>
            {/* Section Header */}
            <Stack direction="row" spacing={1} alignItems="center">
               <Icon
                  icon="solar:user-bold"
                  size="small"
                  style={{ color: "var(--mui-palette-primary-main, #00A76F)" }}
               />
               <Typography variant="subtitle2" fontWeight={700}>
                  Customer & Order Info
               </Typography>
            </Stack>

            {/* Fields Grid */}
            <Grid container spacing={2}>
               {/* Customer Name */}
               <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                  <TextField
                     label="Customer Name"
                     size="small"
                     fullWidth
                     disabled={disabled}
                     value={customer.name}
                     onChange={(e) => onChangeCustomer("name", e.target.value)}
                     placeholder="Customer full name"
                  />
               </Grid>

               {/* Customer Phone */}
               <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                  <TextField
                     label="Phone Number"
                     size="small"
                     fullWidth
                     disabled={disabled}
                     value={customer.phone}
                     onChange={(e) => onChangeCustomer("phone", e.target.value)}
                     placeholder="+8801XXXXXXXXX"
                  />
               </Grid>

               {/* Order Status using CustomAutocomplete */}
               <Grid size={{ xs: 12, sm: 6, md: 4 }}>
                  <CustomAutocomplete
                     size="small"
                     arrow
                     label="Order Status"
                     placeholder="Select status..."
                     options={STATUS_OPTIONS}
                     disabled={disabled}
                     value={selectedStatusOption}
                     onChange={(val: any) => {
                        if (val) {
                           const nextVal =
                              typeof val === "string"
                                 ? val.toUpperCase()
                                 : val.value || val.label;
                           onChangeStatus(nextVal);
                        }
                     }}
                     getOptionLabel={(opt: any) =>
                        typeof opt === "string" ? opt : opt?.label || ""
                     }
                     isOptionEqualToValue={(opt: any, val: any) => {
                        if (!opt || !val) return false;
                        const optVal =
                           typeof opt === "string" ? opt : opt.value;
                        const curVal =
                           typeof val === "string" ? val : val.value;
                        return optVal.toUpperCase() === curVal.toUpperCase();
                     }}
                  />
               </Grid>

               {/* Delivery Address */}
               <Grid size={{ xs: 12, sm: 12, md: 6 }}>
                  <TextField
                     label="Delivery Address"
                     size="small"
                     fullWidth
                     disabled={disabled}
                     value={customer.address}
                     onChange={(e) =>
                        onChangeCustomer("address", e.target.value)
                     }
                     placeholder="Street address, city, district"
                  />
               </Grid>

               {/* Order Source using CustomAutocomplete */}
               <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <CustomAutocomplete
                     size="small"
                     arrow
                     label="Sales Channel / Source"
                     placeholder="Select source..."
                     options={ORDER_SOURCES}
                     disabled={disabled}
                     value={orderSource || "Direct Sales"}
                     onChange={(val: any) => {
                        if (val) {
                           const nextVal =
                              typeof val === "string"
                                 ? val
                                 : val.label || val.value || val;
                           onChangeOrderSource(nextVal);
                        }
                     }}
                     getOptionLabel={(opt: any) =>
                        typeof opt === "string" ? opt : opt?.label || ""
                     }
                     isOptionEqualToValue={(opt: any, val: any) => {
                        if (!opt || !val) return false;
                        const optStr =
                           typeof opt === "string"
                              ? opt
                              : opt.label || opt.value;
                        const valStr =
                           typeof val === "string"
                              ? val
                              : val.label || val.value;
                        return optStr === valStr;
                     }}
                  />
               </Grid>

               {/* Courier Method using CustomAutocomplete */}
               <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                  <CustomAutocomplete
                     size="small"
                     arrow
                     label="Fulfillment / Courier"
                     placeholder="Select courier..."
                     options={COURIER_OPTIONS}
                     disabled={disabled}
                     value={courier || "None"}
                     onChange={(val: any) => {
                        if (val) {
                           const nextVal =
                              typeof val === "string"
                                 ? val
                                 : val.label || val.value || val;
                           onChangeCourier(nextVal);
                        }
                     }}
                     getOptionLabel={(opt: any) =>
                        typeof opt === "string" ? opt : opt?.label || ""
                     }
                     isOptionEqualToValue={(opt: any, val: any) => {
                        if (!opt || !val) return false;
                        const optStr =
                           typeof opt === "string"
                              ? opt
                              : opt.label || opt.value;
                        const valStr =
                           typeof val === "string"
                              ? val
                              : val.label || val.value;
                        return optStr === valStr;
                     }}
                  />
               </Grid>
            </Grid>
         </Stack>
      </Paper>
   );
};

export default QuickEditCustomerSection;
