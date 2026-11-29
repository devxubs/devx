"use client";

import React, { useMemo, useRef, useState } from "react";
import {
   Box,
   Button,
   Chip,
   Grid,
   IconButton,
   Stack,
   Switch,
   TextField,
   Tooltip,
   Typography,
   useTheme,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomModal from "@src/components/Modal";
import AlertDialog from "@src/components/AlertDialog";
import SettingsField, {
   SETTINGS_FIELD_MAX_WIDTH,
} from "./SettingsField";
import { settingsDesignSx } from "../Layout/settingsDesign";
import Icon from "@src/components/Icon";
import { useSettings } from "@src/lib/settingsContext";
import { useSnackbar } from "@src/lib/snackbarContext";
import {
   ORDER_LIST_DEFAULT_STATUSES_KEY,
   ORDER_STATUS_HIDDEN_KEY,
   ORDER_STATUS_ORDER_KEY,
   ORDER_TABLE_COLUMNS_KEY,
   ORDER_TABLE_CONFIGURABLE_FIELDS,
   resolveHiddenStatuses,
   resolveOrderListDefaultStatuses,
   resolveOrderStatusOrder,
   resolveOrderTableColumns,
} from "@src/lib/orderStatusDisplay";
import {
   STATUS_COLOR_PALETTE,
   statusLabelFor,
   type OrderStatusDef,
   type StatusColor,
} from "@src/lib/orderStatusRegistry";

interface OrderDisplaySectionProps {
   values: any;
   onConfigChange: (key: string, value: any) => void;
}

const ALL_COLUMN_FIELDS = ORDER_TABLE_CONFIGURABLE_FIELDS.map((f) => f.field);

const COLOR_OPTIONS: Array<{ value: StatusColor; label: string }> =
   STATUS_COLOR_PALETTE.map((c) => ({
      value: c,
      label: c.charAt(0).toUpperCase() + c.slice(1),
   }));

function move<T>(list: T[], index: number, delta: number): T[] {
   const next = [...list];
   const target = index + delta;
   if (target < 0 || target >= next.length) return list;
   [next[index], next[target]] = [next[target], next[index]];
   return next;
}

function MoveButtons({
   index,
   count,
   onMove,
}: {
   index: number;
   count: number;
   onMove: (delta: number) => void;
}) {
   return (
      <Stack direction="row" spacing={0.5}>
         <Tooltip title="Move up">
            <span>
               <IconButton
                  size="small"
                  disabled={index === 0}
                  onClick={() => onMove(-1)}
                  aria-label="Move up"
               >
                  <Icon icon="solar:alt-arrow-up-bold-duotone" size="16px" />
               </IconButton>
            </span>
         </Tooltip>
         <Tooltip title="Move down">
            <span>
               <IconButton
                  size="small"
                  disabled={index === count - 1}
                  onClick={() => onMove(1)}
                  aria-label="Move down"
               >
                  <Icon icon="solar:alt-arrow-down-bold-duotone" size="16px" />
               </IconButton>
            </span>
         </Tooltip>
      </Stack>
   );
}

// Shared modal presentation (RP-7 C6 refinement): the surface
// is capped to the viewport and laid out as a flex column, so
// the CustomModal title row and the modal footer stay fixed
// while only the row list scrolls. Width comes from the "md"
// size token (640px) — a sensible measure for these row lists.
const MODAL_SURFACE_SX = {
   maxHeight: "calc(100vh - 48px)",
   display: "flex",
   flexDirection: "column",
   overflow: "hidden",
} as const;

// The scrollable row region inside each modal: it takes the
// leftover height, scrolls vertically with a thin scrollbar,
// and never causes horizontal overflow.
const MODAL_SCROLL_SX = {
   flex: 1,
   minHeight: 0,
   overflowY: "auto",
   overflowX: "hidden",
   pr: 0.5,
   scrollbarWidth: "thin",
   scrollbarColor: "rgba(128, 128, 128, 0.45) transparent",
   "&::-webkit-scrollbar": { width: 6 },
   "&::-webkit-scrollbar-thumb": {
      backgroundColor: "rgba(128, 128, 128, 0.35)",
      borderRadius: 3,
   },
} as const;

// One configuration row (status or column): compact, aligned,
// subtle border, gentle hover — shared by both modals.
const MODAL_ROW_SX = {
   px: 1.5,
   py: 0.75,
   border: 1,
   borderColor: "divider",
   borderRadius: "8px",
   transition: "background-color 0.15s ease",
   "&:hover": { bgcolor: "action.hover" },
} as const;

/**
 * Order Display & Sorting settings (Sales & POS tab), including
 * Custom Order Status management.
 *
 * Two kinds of state live here, deliberately separate:
 *  - DISPLAY config (status order, Create/Filters visibility,
 *    list default, table columns) writes through onConfigChange
 *    into customConfig and persists via the shared Settings
 *    Save flow; each modal snapshots only its own config keys.
 *  - STATUS DEFINITIONS (the registry) are managed through the
 *    /api/settings/order-statuses endpoints, effective
 *    immediately (create on Enter, rename, palette color,
 *    Active/Inactive, delete, reorder-on-Done) and mirrored
 *    into the settings context via refreshOrderStatusDefs —
 *    never through the form, so a mid-edit form is never
 *    clobbered. System statuses are protected: no rename,
 *    recolor, deactivate or delete controls are offered for
 *    them. Custom statuses are lifecycle-neutral by design.
 */
export default function OrderDisplaySection({
   values,
   onConfigChange,
}: OrderDisplaySectionProps) {
   const theme = useTheme();
   const config = values?.customConfig;
   const {
      orderStatusDefs: defs,
      refreshOrderStatusDefs,
      settings,
   } = useSettings();
   // Mirrors the old autocomplete's behaviour inside the
   // read-only fieldset: without the settings permission the
   // display chips are not removable.
   const canEdit = (settings as any)?.canUpdateSettings !== false;
   const { showSnackbar } = useSnackbar();

   // These derivations are MEMOISED on (config, defs): the
   // Default Statuses field and the modal autocompletes are
   // fed these option objects, and MUI clears an autocomplete's
   // text input whenever its value/options identities change —
   // rebuilding them on every render would erase typed text.
   const statusOrder = useMemo(
      () => resolveOrderStatusOrder(config, defs),
      [config, defs],
   );
   const hiddenInCreate = useMemo(
      () => resolveHiddenStatuses(config, "create", defs),
      [config, defs],
   );
   const hiddenInFilter = useMemo(
      () => resolveHiddenStatuses(config, "filter", defs),
      [config, defs],
   );
   const defaultStatuses = useMemo(
      () => resolveOrderListDefaultStatuses(config, defs),
      [config, defs],
   );
   const columnLayout = useMemo(
      () => resolveOrderTableColumns(config, ALL_COLUMN_FIELDS),
      [config],
   );

   const defByKey = useMemo(
      () => new Map(defs.map((d) => [d.key, d])),
      [defs],
   );
   const labelOf = (key: string) => statusLabelFor(key, defs);
   const statusOptions = useMemo(
      () => statusOrder.map((s) => ({ value: s, label: labelOf(s) })),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [statusOrder, defs],
   );

   const [statusEditOpen, setStatusEditOpen] = useState(false);
   const statusSnapshotRef = useRef<Record<string, any> | null>(null);
   const orderAtOpenRef = useRef<string[] | null>(null);
   const [columnsEditOpen, setColumnsEditOpen] = useState(false);
   const columnsSnapshotRef = useRef<Record<string, any> | null>(null);

   // ── Status management state ──────────────────────────────
   const [busyKey, setBusyKey] = useState<string | null>(null);
   const [createName, setCreateName] = useState("");
   const createHighlightRef = useRef<any>(null);
   const [editingKey, setEditingKey] = useState<string | null>(null);
   const [renameDraft, setRenameDraft] = useState("");
   const [deleteTarget, setDeleteTarget] = useState<OrderStatusDef | null>(
      null,
   );

   const apiCall = async (
      method: string,
      path: string,
      body?: unknown,
   ): Promise<any> => {
      const res = await fetch(path, {
         method,
         headers: { "Content-Type": "application/json" },
         body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
         throw new Error(
            (typeof data?.message === "string" && data.message) ||
               (typeof data?.error === "string" && data.error) ||
               "Request failed",
         );
      }
      return data;
   };

   const createStatus = async (rawName: string) => {
      const name = rawName.trim();
      if (!name || busyKey) return;
      setBusyKey("create");
      try {
         const data = await apiCall("POST", "/api/settings/order-statuses", {
            label: name,
         });
         await refreshOrderStatusDefs();
         showSnackbar(`Status "${data?.def?.label ?? name}" created`, "success");
         setCreateName("");
      } catch (err: any) {
         showSnackbar(err?.message || "Failed to create status", "error");
      } finally {
         setBusyKey(null);
      }
   };

   const patchStatus = async (
      def: OrderStatusDef,
      patch: Record<string, unknown>,
      successMessage?: string,
   ) => {
      setBusyKey(def.key);
      try {
         await apiCall(
            "PATCH",
            `/api/settings/order-statuses/${encodeURIComponent(def.key)}`,
            patch,
         );
         await refreshOrderStatusDefs();
         if (successMessage) showSnackbar(successMessage, "success");
      } catch (err: any) {
         showSnackbar(err?.message || "Failed to update status", "error");
      } finally {
         setBusyKey(null);
      }
   };

   const confirmDelete = async () => {
      const def = deleteTarget;
      setDeleteTarget(null);
      if (!def) return;
      setBusyKey(def.key);
      try {
         await apiCall(
            "DELETE",
            `/api/settings/order-statuses/${encodeURIComponent(def.key)}`,
         );
         await refreshOrderStatusDefs();
         showSnackbar(`Status "${def.label}" deleted`, "success");
      } catch (err: any) {
         // A 409 lands here with the server's message, which
         // carries the exact used-by count.
         showSnackbar(err?.message || "Failed to delete status", "error");
      } finally {
         setBusyKey(null);
      }
   };

   // Enter-to-create lives in the management modal only (the
   // page field above just selects/reorders existing
   // statuses). A highlighted option that DIFFERS from the
   // typed text is a selection in progress — let MUI complete
   // it. Anything else attempts the create: an exact match is
   // rejected by the server as a duplicate with a clear
   // message. On the create path the key is always swallowed
   // so Enter can never submit a form or close the modal.
   const handleModalCreateKeyDown = (e: React.KeyboardEvent) => {
      if (e.key !== "Enter") return;
      const text = createName.trim();
      if (!text || busyKey) return;
      const hl = createHighlightRef.current;
      if (hl && hl.label.trim().toLowerCase() !== text.toLowerCase())
         return;
      e.preventDefault();
      e.stopPropagation();
      void createStatus(text);
   };

   // Removing a chip on the page display writes the order
   // without that status; the resolver appends it at the end —
   // exactly what removing the chip from the old autocomplete
   // selection did.
   const removeStatusFromOrder = (status: string) =>
      onConfigChange(
         ORDER_STATUS_ORDER_KEY,
         statusOrder.filter((s) => s !== status),
      );

   // Rename commit shared by Enter and blur. The settled ref
   // guarantees at most one save per edit: Enter and Escape
   // mark the edit settled, so the blur that follows them
   // (focus leaving as the field unmounts or moves on) cannot
   // save a second time — or resurrect an Escape-cancelled
   // edit. An unchanged or empty draft just closes the editor.
   const renameSettledRef = useRef(false);
   const commitRename = (def: OrderStatusDef) => {
      renameSettledRef.current = true;
      setEditingKey(null);
      const next = renameDraft.trim();
      if (next && next !== def.label) {
         void patchStatus(def, { label: next }, "Status renamed");
      }
   };

   const restoreSnapshot = (snap: Record<string, any> | null) => {
      if (!snap) return;
      for (const key of Object.keys(snap)) {
         onConfigChange(key, snap[key]);
      }
   };

   const openStatusEdit = () => {
      statusSnapshotRef.current = {
         [ORDER_STATUS_ORDER_KEY]: config?.[ORDER_STATUS_ORDER_KEY],
         [ORDER_STATUS_HIDDEN_KEY]: config?.[ORDER_STATUS_HIDDEN_KEY],
      };
      orderAtOpenRef.current = [...statusOrder];
      setStatusEditOpen(true);
   };

   const cancelStatusEdit = () => {
      restoreSnapshot(statusSnapshotRef.current);
      setStatusEditOpen(false);
   };

   const doneStatusEdit = () => {
      setStatusEditOpen(false);
      // Persist the same order as the registry sortOrder, so
      // the registry's own ordering (used wherever no display
      // config exists) matches what the admin arranged here.
      // The display config above remains the primary source.
      const before = orderAtOpenRef.current ?? [];
      const changed =
         before.length !== statusOrder.length ||
         before.some((k, i) => k !== statusOrder[i]);
      if (changed) {
         apiCall("PUT", "/api/settings/order-statuses", {
            keys: statusOrder,
         })
            .then(() => refreshOrderStatusDefs())
            .catch((err: any) =>
               showSnackbar(
                  err?.message || "Failed to save status order",
                  "error",
               ),
            );
      }
   };

   const openColumnsEdit = () => {
      columnsSnapshotRef.current = {
         [ORDER_TABLE_COLUMNS_KEY]: config?.[ORDER_TABLE_COLUMNS_KEY],
      };
      setColumnsEditOpen(true);
   };

   const cancelColumnsEdit = () => {
      restoreSnapshot(columnsSnapshotRef.current);
      setColumnsEditOpen(false);
   };

   const writeHidden = (
      location: "create" | "filter",
      status: string,
      hidden: boolean,
   ) => {
      const current = {
         create: [...resolveHiddenStatuses(config, "create", defs)],
         filter: [...resolveHiddenStatuses(config, "filter", defs)],
      };
      const list = current[location];
      current[location] = hidden
         ? [...list, status]
         : list.filter((s) => s !== status);
      onConfigChange(ORDER_STATUS_HIDDEN_KEY, current);
   };

   const visibleColumns =
      columnLayout.order.length - columnLayout.hidden.length;

   return (
      <>
         {/* ── Section content on the page ── */}
         <Stack spacing={2}>
               <Box>
                  <Typography variant="h6" fontWeight={600}>
                     Order Display &amp; Sorting
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                     Status order, picker visibility, list defaults and
                     table columns for orders. Custom statuses are
                     created and managed via Edit — they are neutral
                     labels and never affect stock, delivery,
                     revenue or reports.
                  </Typography>
               </Box>

               {/* Status order — a display-only chip list that
                   mirrors the current order inside a container
                   styled like the old autocomplete field (same
                   border, radius and wrapping), with the Edit
                   button beside it opening the dedicated
                   reorder/manage modal. No input or dropdown
                   lives here: creating and precise reordering
                   happen in the modal. The order always covers
                   every status (the resolver appends any status
                   the saved order does not mention), so removing
                   a chip moves that status to the end. */}
               <Stack spacing={0.75}>
                  <Stack direction="row" alignItems="center" spacing={0.5}>
                     <Typography
                        variant="body2"
                        fontSize={13}
                        fontWeight={600}
                        color="textSecondary"
                     >
                        Status Order
                     </Typography>
                     <Tooltip title="Edit status order">
                        <IconButton
                           size="small"
                           aria-label="Edit status order"
                           onClick={openStatusEdit}
                        >
                           <Icon icon="solar:pen-2-bold-duotone" size="16px" />
                        </IconButton>
                     </Tooltip>
                  </Stack>
                  <Box
                     sx={{
                        width: "100%",
                        maxWidth: SETTINGS_FIELD_MAX_WIDTH,
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: 0.75,
                        px: 1,
                        py: 0.75,
                        minHeight: 36,
                        border: 1,
                        borderColor: (theme: any) =>
                           theme.palette.mode === "dark"
                              ? "rgba(255,255,255,0.23)"
                              : "rgba(0,0,0,0.23)",
                        borderRadius: "8px",
                     }}
                  >
                     {statusOrder.map((status) => (
                        <Chip
                           key={status}
                           size="small"
                           label={labelOf(status)}
                           onDelete={
                              canEdit
                                 ? () => removeStatusFromOrder(status)
                                 : undefined
                           }
                        />
                     ))}
                  </Box>
                  <Typography variant="caption" color="text.secondary">
                     Pickers and lists follow this order. Removing a
                     chip moves that status to the end — use Edit to
                     reorder precisely, set Create/Filters
                     visibility, and create or manage custom
                     statuses (
                     {hiddenInCreate.size} hidden in Create,{" "}
                     {hiddenInFilter.size} hidden in Filters).
                  </Typography>
               </Stack>

               {/* Order List — Default Statuses, edited directly
                   on the page: external label above the field,
                   helper text below, one field per row like
                   every other Settings field (global field
                   standard). */}
               <Grid container spacing={2}>
                  <Grid size={12}>
                     <Stack
                        spacing={0.75}
                        sx={{ width: "100%", maxWidth: SETTINGS_FIELD_MAX_WIDTH }}
                     >
                        <Typography
                           variant="body2"
                           fontSize={13}
                           fontWeight={600}
                           color="textSecondary"
                        >
                           Order List — Default Statuses
                        </Typography>
                        <CustomAutocomplete
                           size="small"
                           options={statusOptions}
                           getOptionLabel={(o: any) => o.label}
                           isOptionEqualToValue={(a: any, b: any) => a.value === b.value}
                           value={
                              statusOptions.find(
                                 (o) => o.value === defaultStatuses[0],
                              ) ?? null
                           }
                           onChange={(next: any) =>
                              // Single select: the stored value
                              // stays an array with at most one
                              // status. Only a picked option
                              // object with a known status value
                              // is written — typed freeSolo text
                              // is ignored, never stored.
                              onConfigChange(
                                 ORDER_LIST_DEFAULT_STATUSES_KEY,
                                 next &&
                                    typeof next === "object" &&
                                    statusOrder.includes(next.value)
                                    ? [next.value]
                                    : [],
                              )
                           }
                           placeholder="Select default status"
                        />
                        <Typography variant="caption" color="text.secondary">
                           The Order page opens with this status
                           selected as its filter. Leave empty to
                           show all orders.
                        </Typography>
                     </Stack>
                  </Grid>
               </Grid>

               {/* Columns — the label carries the Edit
                   IconButton; the visible count is the helper
                   caption. Edit opens the Columns modal. */}
               <Stack spacing={0.75}>
                  <Stack direction="row" alignItems="center" spacing={0.5}>
                     <Typography
                        variant="body2"
                        fontSize={13}
                        fontWeight={600}
                        color="textSecondary"
                     >
                        Order List — Columns
                     </Typography>
                     <Tooltip title="Edit columns">
                        <IconButton
                           size="small"
                           aria-label="Edit columns"
                           onClick={openColumnsEdit}
                        >
                           <Icon icon="solar:pen-2-bold-duotone" size="16px" />
                        </IconButton>
                     </Tooltip>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                     {visibleColumns} of {columnLayout.order.length}{" "}
                     columns visible in the order list.
                  </Typography>
               </Stack>
         </Stack>

         {/* ── Status Order & Visibility modal ── */}
         <CustomModal
            open={statusEditOpen}
            onClose={cancelStatusEdit}
            title="Status Order & Visibility"
            size="md"
            closeIcon
            sx={MODAL_SURFACE_SX}
         >
            {/* The shared Settings design layer is applied to
                this modal's content root: the modal renders in
                a portal OUTSIDE the Settings Layout subtree, so
                without this its fields would keep the app
                theme's taller/rounder metrics instead of the
                Settings field standard (36px height, 8px
                radius, 14px text, focus ring) that the tabs
                get from the same layer. */}
            <Stack
               spacing={2}
               sx={{
                  flex: 1,
                  minHeight: 0,
                  mt: 0.5,
                  ...settingsDesignSx(theme),
               }}
            >
               <Typography variant="body2" color="text.secondary">
                  One global order for statuses, applied to every status
                  selector. Hiding affects only the named picker —
                  status-change menus always offer every status.
                  Custom statuses are managed here and apply
                  immediately; system statuses are protected.
               </Typography>

               {/* Create a custom status — an autocomplete
                   whose options are the existing statuses (so a
                   duplicate name is visible before submitting);
                   Enter or Add creates via the management API,
                   which rejects duplicates with a message. */}
               <Stack spacing={0.75}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                     <Box
                        sx={{ flex: 1 }}
                        onKeyDownCapture={handleModalCreateKeyDown}
                     >
                        <CustomAutocomplete
                           size="small"
                           options={statusOptions}
                           getOptionLabel={(o: any) => o.label}
                           isOptionEqualToValue={(a: any, b: any) => a.value === b.value}
                           value={null}
                           inputValue={createName}
                           disabled={busyKey === "create"}
                           onInputChange={(_e: any, v: string) =>
                              setCreateName(v ?? "")
                           }
                           onHighlightChange={(_e: any, o: any) => {
                              createHighlightRef.current = o;
                           }}
                           placeholder="New status name"
                        />
                     </Box>
                     <Button
                        variant="contained"
                        disabled={!createName.trim() || busyKey === "create"}
                        onClick={() => void createStatus(createName)}
                     >
                        Add
                     </Button>
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                     Type a new name and press Enter to add a custom
                     status. Picking an existing name only fills it
                     in — creating a duplicate is rejected with a
                     message.
                  </Typography>
               </Stack>

               {/* Column captions, aligned with the rows below. */}
               <Stack
                  direction="row"
                  spacing={1}
                  sx={{ px: 1.5, color: "text.secondary" }}
               >
                  <Box sx={{ flex: 1 }}>
                     <Typography variant="caption">Status</Typography>
                  </Box>
                  <Box sx={{ width: 28 }} />
                  <Typography variant="caption" sx={{ width: 72, textAlign: "center" }}>
                     Create
                  </Typography>
                  <Typography variant="caption" sx={{ width: 72, textAlign: "center" }}>
                     Filters
                  </Typography>
                  <Box sx={{ width: 76 }} />
               </Stack>

               {/* Scrollable status list. */}
               <Box sx={MODAL_SCROLL_SX}>
                  <Stack spacing={1}>
                     {statusOrder.map((status, i) => {
                        const def = defByKey.get(status);
                        const isCustom = def ? !def.isSystem : false;
                        const isActive = def?.isActive ?? true;
                        const rowBusy = busyKey === status;
                        return (
                           <Stack key={status} spacing={0.75} sx={MODAL_ROW_SX}>
                              <Stack
                                 direction="row"
                                 alignItems="center"
                                 spacing={1}
                              >
                                 {editingKey === status ? (
                                    <TextField
                                       size="small"
                                       autoFocus
                                       value={renameDraft}
                                       disabled={rowBusy}
                                       onChange={(e) =>
                                          setRenameDraft(e.target.value)
                                       }
                                       onKeyDown={(e) => {
                                          if (e.key === "Enter" && def) {
                                             e.preventDefault();
                                             commitRename(def);
                                          }
                                          if (e.key === "Escape") {
                                             // Settle first so the
                                             // blur that follows
                                             // cannot save the
                                             // cancelled draft.
                                             renameSettledRef.current = true;
                                             setEditingKey(null);
                                          }
                                       }}
                                       onBlur={() => {
                                          if (!def) return;
                                          if (renameSettledRef.current) {
                                             renameSettledRef.current = false;
                                             return;
                                          }
                                          commitRename(def);
                                       }}
                                       inputProps={{
                                          "aria-label": "Status name",
                                       }}
                                       sx={{
                                          flex: 1,
                                          maxWidth: SETTINGS_FIELD_MAX_WIDTH,
                                       }}
                                    />
                                 ) : (
                                    <>
                                       <Typography
                                          variant="body2"
                                          sx={{
                                             opacity: isActive ? 1 : 0.55,
                                          }}
                                       >
                                          <Typography
                                             component="span"
                                             variant="body2"
                                             color="text.secondary"
                                          >
                                             {i + 1}.{" "}
                                          </Typography>
                                          {labelOf(status)}
                                          <Typography
                                             component="span"
                                             variant="caption"
                                             color="text.secondary"
                                          >
                                             {" "}
                                             · {def?.isSystem ? "System" : "Custom"}
                                             {!isActive ? " · Inactive" : ""}
                                          </Typography>
                                       </Typography>
                                       {isCustom && def && (
                                          <Tooltip title="Rename status">
                                             <span>
                                                <IconButton
                                                   size="small"
                                                   aria-label={`Rename ${def.label}`}
                                                   disabled={rowBusy}
                                                   onClick={() => {
                                                      renameSettledRef.current = false;
                                                      setEditingKey(status);
                                                      setRenameDraft(def.label);
                                                   }}
                                                >
                                                   <Icon icon="solar:pen-2-bold-duotone" size="16px" />
                                                </IconButton>
                                             </span>
                                          </Tooltip>
                                       )}
                                       <Box sx={{ flex: 1 }} />
                                    </>
                                 )}
                                 <Box sx={{ width: 28, textAlign: "center" }}>
                                    {isCustom && def && (
                                       <Tooltip title="Delete status">
                                          <span>
                                             <IconButton
                                                size="small"
                                                color="error"
                                                aria-label={`Delete ${def.label}`}
                                                disabled={rowBusy}
                                                onClick={() => setDeleteTarget(def)}
                                             >
                                                <Icon icon="solar:trash-bin-trash-bold-duotone" size="16px" />
                                             </IconButton>
                                          </span>
                                       </Tooltip>
                                    )}
                                 </Box>
                                 <Box sx={{ width: 72, textAlign: "center" }}>
                                    <Switch
                                       size="small"
                                       checked={!hiddenInCreate.has(status)}
                                       onChange={(e) =>
                                          writeHidden("create", status, !e.target.checked)
                                       }
                                       inputProps={{
                                          "aria-label": `Show ${labelOf(status)} in create pickers`,
                                       }}
                                    />
                                 </Box>
                                 <Box sx={{ width: 72, textAlign: "center" }}>
                                    <Switch
                                       size="small"
                                       checked={!hiddenInFilter.has(status)}
                                       onChange={(e) =>
                                          writeHidden("filter", status, !e.target.checked)
                                       }
                                       inputProps={{
                                          "aria-label": `Show ${labelOf(status)} in filters`,
                                       }}
                                    />
                                 </Box>
                                 <MoveButtons
                                    index={i}
                                    count={statusOrder.length}
                                    onMove={(delta) =>
                                       onConfigChange(
                                          ORDER_STATUS_ORDER_KEY,
                                          move(statusOrder, i, delta),
                                       )
                                    }
                                 />
                              </Stack>

                              {/* Custom-status management area:
                                  the palette color as a standard
                                  Settings field on its own row
                                  (shared SettingsField — label
                                  above, control capped at the
                                  shared 440px width), then the
                                  color preview chip and the
                                  Active toggle on their own row.
                                  Rename sits beside the name
                                  above and delete in the row's
                                  control line. System statuses
                                  are protected and get no
                                  management controls. */}
                              {isCustom && def && (
                                 <Stack spacing={1} sx={{ pl: 3.5 }}>
                                    <SettingsField label="Color">
                                       <Box sx={{ width: 130, maxWidth: 130 }}>
                                       <CustomAutocomplete
                                          size="small"
                                          options={COLOR_OPTIONS}
                                          getOptionLabel={(o: any) => o.label}
                                          isOptionEqualToValue={(a: any, b: any) =>
                                             a.value === b.value
                                          }
                                          value={
                                             COLOR_OPTIONS.find(
                                                (o) =>
                                                   o.value ===
                                                   (def.color ?? "default"),
                                             ) ?? null
                                          }
                                          disabled={rowBusy}
                                          onChange={(next: any) => {
                                             if (next && typeof next === "object") {
                                                void patchStatus(def, {
                                                   color: next.value,
                                                });
                                             }
                                          }}
                                          placeholder="Color"
                                       />
                                       </Box>
                                    </SettingsField>
                                    <Stack
                                       direction="row"
                                       alignItems="center"
                                       spacing={1}
                                    >
                                       <Chip
                                          size="small"
                                          label={def.label}
                                          color={def.color ?? "default"}
                                          variant="outlined"
                                       />
                                       <Stack
                                          direction="row"
                                          alignItems="center"
                                          spacing={0.5}
                                       >
                                          <Switch
                                             size="small"
                                             checked={isActive}
                                             disabled={rowBusy}
                                             onChange={(e) =>
                                                void patchStatus(def, {
                                                   isActive: e.target.checked,
                                                })
                                             }
                                             inputProps={{
                                                "aria-label": `Status ${def.label} active`,
                                             }}
                                          />
                                          <Typography variant="caption" color="text.secondary">
                                             Active
                                          </Typography>
                                       </Stack>
                                    </Stack>
                                 </Stack>
                              )}
                           </Stack>
                        );
                     })}
                  </Stack>
               </Box>

               {/* Footer — stays visible while the list scrolls. */}
               <Stack
                  direction="row"
                  justifyContent="flex-end"
                  spacing={1.5}
                  sx={{ pt: 2, borderTop: 1, borderColor: "divider" }}
               >
                  <Button
                     variant="outlined"
                     color="inherit"
                     onClick={cancelStatusEdit}
                  >
                     Cancel
                  </Button>
                  <Button variant="contained" onClick={doneStatusEdit}>
                     Done
                  </Button>
               </Stack>
            </Stack>
         </CustomModal>

         {/* Delete confirmation. */}
         <AlertDialog
            open={deleteTarget !== null}
            onClose={() => setDeleteTarget(null)}
            type="delete"
            title={
               deleteTarget
                  ? `Delete status "${deleteTarget.label}"? This cannot be undone.`
                  : ""
            }
            onConfirm={confirmDelete}
            confirmText="Delete"
            cancelText="Cancel"
         />

         {/* ── Order List — Columns modal ── */}
         <CustomModal
            open={columnsEditOpen}
            onClose={cancelColumnsEdit}
            title="Order List — Columns"
            size="md"
            closeIcon
            sx={MODAL_SURFACE_SX}
         >
            <Stack spacing={2} sx={{ flex: 1, minHeight: 0, mt: 0.5 }}>
               <Typography variant="body2" color="text.secondary">
                  Reorder or hide table columns. The actions column is
                  required and always stays at the end.
               </Typography>

               {/* Scrollable column list. */}
               <Box sx={MODAL_SCROLL_SX}>
                  <Stack spacing={1}>
                     {columnLayout.order.map((field, i) => {
                        const meta = ORDER_TABLE_CONFIGURABLE_FIELDS.find(
                           (f) => f.field === field,
                        );
                        if (!meta) return null;
                        const visible = !columnLayout.hidden.includes(field);
                        return (
                           <Stack
                              key={field}
                              direction="row"
                              alignItems="center"
                              spacing={1}
                              sx={MODAL_ROW_SX}
                           >
                              <Typography variant="body2" sx={{ flex: 1 }}>
                                 {meta.label}
                              </Typography>
                              <Switch
                                 size="small"
                                 checked={visible}
                                 onChange={(e) =>
                                    onConfigChange(ORDER_TABLE_COLUMNS_KEY, {
                                       order: columnLayout.order,
                                       hidden: e.target.checked
                                          ? columnLayout.hidden.filter((f) => f !== field)
                                          : [...columnLayout.hidden, field],
                                    })
                                 }
                                 inputProps={{ "aria-label": `Show ${meta.label} column` }}
                              />
                              <MoveButtons
                                 index={i}
                                 count={columnLayout.order.length}
                                 onMove={(delta) =>
                                    onConfigChange(ORDER_TABLE_COLUMNS_KEY, {
                                       order: move(columnLayout.order, i, delta),
                                       hidden: columnLayout.hidden,
                                    })
                                 }
                              />
                           </Stack>
                        );
                     })}
                  </Stack>
               </Box>

               {/* Footer — stays visible while the list scrolls. */}
               <Stack
                  direction="row"
                  justifyContent="flex-end"
                  spacing={1.5}
                  sx={{ pt: 2, borderTop: 1, borderColor: "divider" }}
               >
                  <Button
                     variant="outlined"
                     color="inherit"
                     onClick={cancelColumnsEdit}
                  >
                     Cancel
                  </Button>
                  <Button
                     variant="contained"
                     onClick={() => setColumnsEditOpen(false)}
                  >
                     Done
                  </Button>
               </Stack>
            </Stack>
         </CustomModal>
      </>
   );
}
