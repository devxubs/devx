"use client";

import React from "react";
import {
   Box,
   Chip,
   Paper,
   Stack,
   Typography,
   Tooltip,
   IconButton,
   useTheme,
   alpha,
} from "@mui/material";
import { useRouter } from "next/navigation";
import { useSettings } from "@src/lib/settingsContext";
import {
   resolveStatusInput,
   statusColorFor,
   statusLabelFor,
} from "@src/lib/orderStatusRegistry";
import Icon from "@src/components/Icon";
import Breadcrumbs from "@src/components/Breadcrumbs";

interface OrderHeaderProps {
   displayOrderId: string;
   status: string;
   invoiceNo?: string | null;
   orderDate: Date;
   onOpenQuickEdit: () => void;
   onPrintInvoice?: () => void;
   // OBS-C4: a direct cancel control on the details page (the
   // parent passes this only for statuses the transition policy
   // allows cancelling from).
   onCancelOrder?: () => void;
   orderId: string;
}

const statusColorMap: Record<
   string,
   | "default"
   | "primary"
   | "secondary"
   | "error"
   | "info"
   | "success"
   | "warning"
> = {
   PENDING: "warning",
   Pending: "warning",
   CONFIRMED: "info",
   Confirmed: "info",
   PROCESSING: "info",
   Processing: "info",
   SHIPPED: "primary",
   Shipped: "primary",
   OUT_FOR_DELIVERY: "primary",
   "Out for Delivery": "primary",
   DELIVERED: "success",
   Delivered: "success",
   COMPLETED: "success",
   Completed: "success",
   CANCELLED: "error",
   Cancelled: "error",
   FAILED: "error",
   Failed: "error",
   HOLD: "default",
   Hold: "default",
   RETURNED: "error",
   Returned: "error",
};

export default function OrderHeader({
   displayOrderId,
   status,
   invoiceNo,
   orderDate,
   onOpenQuickEdit,
   onPrintInvoice,
   onCancelOrder,
   orderId,
}: OrderHeaderProps) {
   const theme = useTheme();
   const router = useRouter();

   const { orderStatusDefs } = useSettings();
   // Custom Order Status: resolve the incoming status (key or
   // label form) through the registry so custom statuses show
   // their label and color; system statuses keep the local map
   // (identical values), unknown values display as-is.
   const statusKey = resolveStatusInput(status, orderStatusDefs);
   const statusLabel = statusKey
      ? statusLabelFor(statusKey, orderStatusDefs)
      : status;
   const statusColor =
      statusColorMap[status] ||
      statusColorFor(statusKey ?? status, orderStatusDefs);

   return (
      <Box sx={{ "@media print": { display: "none" } }}>
         {/* Top Navigation Row */}
         <Stack direction="row" alignItems="center" spacing={1} mb={1.5}>
            <Breadcrumbs
               href="/admin/order"
               label={displayOrderId}
               parentLabel="Back to Orders"
               parentHref="/admin/order"
            />
         </Stack>

         {/* Main Header Row */}
         <Stack
            direction={{ xs: "column", md: "row" }}
            justifyContent="space-between"
            alignItems={{ xs: "flex-start", md: "center" }}
            spacing={2}
         >
            {/* Left: Prominent Order ID, Status, Invoice, and Timestamp */}
            <Stack spacing={0.75}>
               <Stack
                  direction="row"
                  spacing={1.5}
                  alignItems="center"
                  flexWrap="wrap"
               >
                  <Typography
                     variant="h4"
                     fontWeight={800}
                     letterSpacing="-0.02em"
                     color="text.primary"
                     sx={{ fontSize: { xs: "1.5rem", sm: "1.75rem" } }}
                  >
                     {displayOrderId}
                  </Typography>

                  <Chip
                     label={statusLabel}
                     color={statusColor}
                     size="small"
                     sx={{
                        fontWeight: 700,
                        fontSize: "0.75rem",
                        height: 24,
                        px: 0.5,
                        textTransform: "uppercase",
                        letterSpacing: "0.03em",
                     }}
                  />

                  {invoiceNo && (
                     <Chip
                        label={`Invoice: ${invoiceNo}`}
                        variant="outlined"
                        size="small"
                        sx={{
                           fontWeight: 600,
                           fontFamily: "monospace",
                           fontSize: "0.75rem",
                           height: 24,
                           bgcolor: alpha(theme.palette.text.primary, 0.03),
                        }}
                     />
                  )}
               </Stack>

               {/* Date & Time metadata */}
               <Stack
                  direction="row"
                  spacing={1.5}
                  alignItems="center"
                  flexWrap="wrap"
               >
                  <Stack direction="row" spacing={0.75} alignItems="center">
                     <Icon
                        icon="solar:calendar-date-bold"
                        size="15px"
                        color="primary"
                     />
                     <Typography
                        variant="body2"
                        color="text.secondary"
                        fontWeight={500}
                        sx={{ fontSize: "0.85rem" }}
                     >
                        Placed on{" "}
                        {orderDate.toLocaleDateString(undefined, {
                           year: "numeric",
                           month: "short",
                           day: "numeric",
                        })}
                     </Typography>
                  </Stack>

                  <Typography
                     variant="caption"
                     color="text.disabled"
                     sx={{ fontSize: "0.9rem" }}
                  >
                     •
                  </Typography>

                  <Stack direction="row" spacing={0.75} alignItems="center">
                     <Icon
                        icon="solar:clock-circle-bold"
                        size="15px"
                        color="primary"
                     />
                     <Typography
                        variant="body2"
                        color="text.secondary"
                        fontWeight={500}
                        sx={{ fontSize: "0.85rem" }}
                     >
                        {orderDate.toLocaleTimeString([], {
                           hour: "2-digit",
                           minute: "2-digit",
                        })}
                     </Typography>
                  </Stack>
               </Stack>
            </Stack>

            {/* Right: Compact Icon-only Actions Toolbar */}
            <Paper
               variant="outlined"
               sx={{
                  p: 0.5,
                  borderRadius: 1,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.75,
                  flexWrap: "wrap",
                  bgcolor: "background.paper",
                  borderColor: "divider",
               }}
            >
               {/* Quick Edit in Modal */}
               <Tooltip disableInteractive title="Quick Edit" arrow>
                  <IconButton
                     color="inherit"
                     onClick={onOpenQuickEdit}
                     aria-label="Quick Edit"
                  >
                     <Icon icon="solar:pen-new-square-bold" size="18px" />
                  </IconButton>
               </Tooltip>

               {/* Full Order Edit */}
               <Tooltip disableInteractive title="Edit Order" arrow>
                  <IconButton
                     color="inherit"
                     onClick={() =>
                        router.push(`/admin/order/publish?id=${orderId}`)
                     }
                     aria-label="Edit Order"
                  >
                     <Icon icon="solar:pen-bold" size="18px" />
                  </IconButton>
               </Tooltip>

               {/* Print Invoice */}
               <Tooltip disableInteractive title="Print Invoice" arrow>
                  <IconButton
                     color="primary"
                     onClick={onPrintInvoice}
                     aria-label="Print Invoice"
                  >
                     <Icon icon="solar:printer-bold" size="18px" />
                  </IconButton>
               </Tooltip>

               {/* Cancel Order (OBS-C4) — rendered only when the
                   parent offers it for the order's status. */}
               {onCancelOrder && (
                  <Tooltip disableInteractive title="Cancel Order" arrow>
                     <IconButton
                        color="error"
                        onClick={onCancelOrder}
                        aria-label="Cancel Order"
                     >
                        <Icon icon="solar:close-circle-bold" size="18px" />
                     </IconButton>
                  </Tooltip>
               )}
            </Paper>
         </Stack>
      </Box>
   );
}
