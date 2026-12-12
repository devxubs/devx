"use client";

import { Stack } from "@mui/material";
import Filter, { FilterData, ExportTableConfig } from "./Filter";

import { IconButton, alpha, useTheme, Chip, Palette, Tooltip } from "@mui/material";
import {
   DataGrid,
   GridColDef,
   GridRenderCellParams,
   GridRowsProp,
   GridRowSelectionModel,
   GridRowId,
   GridRowParams,
} from "@mui/x-data-grid";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import Icon from "../Icon";
import CustomPopover from "../CustomPopover";
import Menu, { MenuItem as MenuItemProps } from "../Menu";
import NoRows from "./NoRows";

export type MenuItem = Omit<MenuItemProps, "onClick"> & {
   onClick?: (params: GridRenderCellParams) => void;
   hidden?: (params: GridRenderCellParams) => boolean;
};

export type ColumnConfig = GridColDef & {
   chip?: boolean;
   color?: (params: GridRenderCellParams) => string;
   onClick?: (
      params: GridRenderCellParams,
      e: React.MouseEvent<HTMLDivElement, MouseEvent>,
   ) => void;
};

export interface TablePrintConfig {
   title?: string;
   isInvoiceModule?: boolean;
   metadata?: { label: string; value: string }[];
}

interface DataTableProps {
   rows: GridRowsProp;
   columns: ColumnConfig[];
   checkBox?: boolean;
   menuItems?: MenuItem[] | ((params: GridRenderCellParams) => MenuItem[]);
   filter?: (
      data: FilterData,
      onChange: (data: FilterData) => void,
   ) => React.ReactNode;
   onFilterChange?: (
      data: FilterData,
      setData: (f: FilterData) => void,
   ) => void;
   exportConfig?: ExportTableConfig;
   canPrint?: boolean;
   canExport?: boolean;
   printConfig?: TablePrintConfig;
   onSelectionChange?: (selectedRows: any[]) => void;
   hideSelectionToolbar?: boolean;
   showSelectionIndicators?: boolean;
   hideFooterSelectedRowCount?: boolean;
   hideSelectionActions?: boolean;
   customSelectionToolbar?: (
      selectedRows: any[],
      onClearSelection?: () => void,
   ) => React.ReactNode;
   // Phase 2 (roadmap 2.1 / §15): optional server-side pagination mode.
   // All props are optional — existing callers keep client pagination.
   // When `serverPagination` is set, the grid renders only the rows it
   // is given (one server page), reports `rowCount` as the total, and
   // reports page changes through `onPaginationModelChange`.
   // Phase B4b (P1-5): hide the toolbar search box (and its Keyword
   // chip) for tables that do not consume the shared `searchText`
   // term — see Filter's `hideSearch`. Default false: every existing
   // caller keeps the search box.
   hideSearch?: boolean;
   /**
    * Suppress active-filter chips inherited from the shared
    * filter store (order/customer/report/stock/role). For
    * tables whose filters are entirely local/server-side
    * (e.g. Courier Activity Logs) so an Order Status filter
    * set on the Orders page never appears here. Default
    * false: existing tables (Orders included) keep chips.
    */
   hideSharedFilterChips?: boolean;
   serverPagination?: boolean;
   rowCount?: number;
   paginationModel?: { page: number; pageSize: number };
   onPaginationModelChange?: (model: {
      page: number;
      pageSize: number;
   }) => void;
   loading?: boolean;
   getRowClassName?: (params: GridRowParams) => string;
}

export default function CustomTable({
   rows,
   columns,
   checkBox = false,
   menuItems,
   filter,
   exportConfig,
   canPrint,
   canExport,
   printConfig,
   onSelectionChange,
   hideSelectionToolbar = false,
   showSelectionIndicators = true,
   hideFooterSelectedRowCount = false,
   hideSelectionActions = false,
   customSelectionToolbar,
   hideSearch = false,
   hideSharedFilterChips = false,
   serverPagination = false,
   rowCount,
   paginationModel: controlledPaginationModel,
   onPaginationModelChange,
   loading = false,
   getRowClassName,
}: DataTableProps) {
   const theme = useTheme();

   const [actionMenuOpen, setActionMenuOpen] = useState(
      null as null | HTMLElement,
   );
   const [internalPaginationModel, setInternalPaginationModel] = useState({
      pageSize: 10,
      page: 0,
   });
   const paginationModel = controlledPaginationModel ?? internalPaginationModel;
   const [selectedRowParams, setSelectedRowParams] =
      useState<GridRenderCellParams | null>(null);

   const [rowSelectionModel, setRowSelectionModel] =
      useState<GridRowSelectionModel>({
         type: "include",
         ids: new Set<GridRowId>(),
      });

   const selectedRows = useMemo(() => {
      if (!checkBox || !rowSelectionModel) return [];
      const rowsList = (rows || []) as any[];
      if (Array.isArray(rowSelectionModel)) {
         const idSet = new Set(rowSelectionModel);
         return rowsList.filter((r) => idSet.has(r.id));
      }
      if (rowSelectionModel.type === "include") {
         return rowsList.filter((r) => rowSelectionModel.ids.has(r.id));
      } else {
         return rowsList.filter((r) => !rowSelectionModel.ids.has(r.id));
      }
   }, [rows, rowSelectionModel, checkBox]);

   useEffect(() => {
      onSelectionChange?.(selectedRows);
   }, [selectedRows, onSelectionChange]);

   useEffect(() => {
      const currentRowIds = new Set((rows as any[]).map((r) => r.id));
      if (Array.isArray(rowSelectionModel)) {
         const validIds = rowSelectionModel.filter((id) =>
            currentRowIds.has(id),
         );
         if (validIds.length !== rowSelectionModel.length) {
            setRowSelectionModel({
               type: "include",
               ids: new Set<GridRowId>(validIds),
            });
         }
      } else if (
         rowSelectionModel?.type === "include" &&
         rowSelectionModel?.ids?.size > 0
      ) {
         const validIds = new Set<GridRowId>();
         rowSelectionModel.ids.forEach((id) => {
            if (currentRowIds.has(id)) {
               validIds.add(id);
            }
         });
         if (validIds.size !== rowSelectionModel.ids.size) {
            setRowSelectionModel({ type: "include", ids: validIds });
         }
      }
   }, [rows]);

   const handlePaginationChange = useCallback(
      (model: any) => {
         if (!controlledPaginationModel) {
            setInternalPaginationModel(model);
         }
         onPaginationModelChange?.(model);
      },
      [controlledPaginationModel, onPaginationModelChange],
   );

   const processedColumns = useMemo(() => {
      return columns.map((col) => {
         // * Action column
         if (col.field === "@actions") {
            return {
               ...col,
               headerName: "",
               sortable: false,
               filterable: false,
               headerAlign: "right",
               align: "right",
               flex: 0,
               width: 10,

               renderCell: (params: GridRenderCellParams) => {
                  return (
                     <>
                        <Tooltip title="Row actions" disableInteractive>
                           <IconButton
                              size="small"
                              aria-label="Row actions"
                              // OBS-D3 (Full Live QA Audit 2026-11-25):
                              // the first click on this button only
                              // showed the tooltip — the grid's own
                              // mousedown (cell focus/selection
                              // handling) swallowed the interaction, so
                              // the menu needed a second click. Keeping
                              // the mousedown inside the button lets
                              // the click open the menu first time.
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                 setSelectedRowParams(params);
                                 setActionMenuOpen(e.currentTarget);
                              }}
                           >
                              <Icon
                                 size="small"
                                 icon="eva:more-vertical-fill"
                                 style={{
                                    color: theme.palette.text.primary,
                                 }}
                              />
                           </IconButton>
                        </Tooltip>
                     </>
                  );
               },
            };
         }

         // * Chip column
         if (col.chip) {
            return {
               ...col,
               // flex: col.flex ? col.flex : 0.5,
               headerAlign: "left",
               align: "left",
               renderCell: (params: GridRenderCellParams) => {
                  const row = params.row;
                  const color = col.color
                     ? col.color(params)
                     : row.color || "primary";
                  const validChipColors = [
                     "primary",
                     "secondary",
                     "error",
                     "warning",
                     "info",
                     "success",
                  ];
                  const colorKey = validChipColors.includes(color)
                     ? (color as any)
                     : "primary";
                  const paletteColor: any = theme.palette[
                     colorKey as keyof Palette
                  ] ?? {
                     main: row.color || theme.palette.primary.main,
                  };

                  return (
                     <Chip
                        component="div" // Add this line
                        label={params.formattedValue ?? params.value}
                        size="small"
                        color={colorKey}
                        {...(col.onClick
                           ? {
                                onClick: (
                                   e: React.MouseEvent<HTMLDivElement>,
                                ) => {
                                   // Change event type to HTMLDivElement
                                   col.onClick && col.onClick(params, e);
                                },
                             }
                           : {})}
                        sx={{
                           borderRadius: 1,
                           fontWeight: 700,
                           fontSize: "0.75rem",
                           bgcolor: paletteColor.main
                              ? alpha(paletteColor.main, 0.1)
                              : alpha(theme.palette.primary.main, 0.1),
                           color: paletteColor.main,
                           userSelect: "none",
                           "&:hover": {
                              bgcolor: paletteColor.main
                                 ? alpha(paletteColor.main, 0.2)
                                 : alpha(theme.palette.primary.main, 0.2),
                           },
                        }}
                     />
                  );
               },
            };
         }

         const isIdColumn =
            col.field === "id" ||
            col.field === "customId" ||
            col.field === "orderId" ||
            col.field === "invoice" ||
            Boolean(
               col.headerName && col.headerName.toLowerCase().endsWith("id"),
            ) ||
            col.headerName?.toLowerCase() === "id" ||
            col.headerName?.toLowerCase() === "order id" ||
            col.headerName?.toLowerCase() === "purchase id" ||
            col.headerName?.toLowerCase() === "invoice";

         return {
            headerAlign: isIdColumn ? "center" : col.headerAlign || "left",
            align: isIdColumn ? "center" : col.align || "left",
            ...col,
            ...(isIdColumn ? { headerAlign: "center", align: "center" } : {}),
         };
      });
   }, [columns]);

   const [mount, setMount] = useState(false);
   const tableBoxRef = useRef<HTMLDivElement | null>(null);

   useEffect(() => {
      setMount(true);
   }, []);

   useEffect(() => {
      if (tableBoxRef.current) {
         tableBoxRef.current.scrollLeft = 0;
         const scroller = tableBoxRef.current.querySelector(
            ".MuiDataGrid-virtualScroller",
         );
         if (scroller) {
            scroller.scrollLeft = 0;
         }
      }
   }, [rows]);

   if (!mount) return null;

   return (
      <Stack
         ref={tableBoxRef}
         borderRadius={1}
         overflow={"hidden"}
         sx={{
            backgroundColor: theme.palette.background.paper + "!important",
            height: rows.length ? "100%" : 560,
            width: "100%",
            overflow: "auto",
         }}
      >
         <Filter
            customFilter={filter}
            rows={rows as any[]}
            columns={processedColumns as any[]}
            exportConfig={exportConfig}
            canPrint={canPrint}
            canExport={canExport}
            printConfig={printConfig}
            hideSearch={hideSearch}
            hideSharedFilterChips={hideSharedFilterChips}
            hideSelectionToolbar={hideSelectionToolbar}
            showSelectionIndicators={showSelectionIndicators}
            hideSelectionActions={hideSelectionActions}
            customSelectionToolbar={customSelectionToolbar}
            hasRowSelection={checkBox}
            selectedRows={selectedRows}
            onClearSelection={() =>
               setRowSelectionModel({
                  type: "include",
                  ids: new Set<GridRowId>(),
               })
            }
            onToggleSelectAll={() => {
               if (selectedRows.length >= rows.length && rows.length > 0) {
                  setRowSelectionModel({
                     type: "include",
                     ids: new Set<GridRowId>(),
                  });
               } else {
                  setRowSelectionModel({
                     type: "include",
                     ids: new Set<GridRowId>((rows as any[]).map((r) => r.id)),
                  });
               }
            }}
            isAllSelected={
               rows.length > 0 && selectedRows.length === rows.length
            }
         />

         <Stack
            sx={{
               maxHeight: 560,
               height: "100%",
            }}
         >
            <DataGrid
               rows={rows}
               columns={processedColumns as GridColDef[]}
               density="comfortable"
               checkboxSelection={checkBox}
               hideFooterSelectedRowCount={hideFooterSelectedRowCount}
               rowSelectionModel={rowSelectionModel}
               onRowSelectionModelChange={(newModel) =>
                  setRowSelectionModel(newModel)
               }
               // autoPageSize //* enable this to make Whichever one you show based on the height of the table
               pageSizeOptions={
                  serverPagination
                     ? [10, 25, 50, 100]
                     : [10, 25, 50, { value: -1, label: "All" }]
               }
               paginationMode={serverPagination ? "server" : "client"}
               {...(serverPagination ? { rowCount: rowCount ?? 0 } : {})}
               loading={loading}
               paginationModel={paginationModel}
               onPaginationModelChange={handlePaginationChange}
               getRowClassName={getRowClassName}
               disableColumnSorting
               disableColumnMenu
               disableColumnResize
               disableColumnFilter
               disableRowSelectionOnClick
               disableAutosize
               disableVirtualization
               disableColumnSelector
               disableDensitySelector
               slots={{
                  noRowsOverlay: NoRows, //no rows
                  noColumnsOverlay: NoRows,
               }}
               slotProps={{
                  loadingOverlay: {
                     variant: "skeleton",
                     noRowsVariant: "skeleton",
                  },
               }}
               initialState={{
                  pagination: { paginationModel: { pageSize: 5 } },
                  scroll: { top: 1000, left: 1000 },
               }}
               sx={{
                  border: "none",
                  borderRadius: 1,
                  bgcolor: "background.paper",

                  "& .MuiDataGrid-virtualScroller": {
                     overflowX: "auto",
                     scrollbarWidth: "none!important", // Firefox

                     "&::-webkit-scrollbar": {
                        width: "0px!important", // Chrome
                     },
                  },

                  "& .MuiDataGrid-toolbar": {
                     border: "none!important",
                  },

                  "& .MuiDataGrid-scrollbar > div": {
                     display: "none",
                     backgroundColor: "transparent",
                  },
                  "& .MuiDataGrid-filler": {
                     display: "none",
                  },
                  "& .MuiDataGrid-columnHeaders > div": {
                     width: "100%",
                     height: "60px!important",
                     p: 1,
                     py: checkBox ? 1 : 2,
                     pl: 0,
                     backgroundColor:
                        alpha(theme.palette.grey[600], 0.1) + "!important",
                     ...theme.applyStyles("dark", {
                        backgroundColor:
                           alpha(theme.palette.grey[700], 0.5) + "!important",
                     }),
                  },
                  "& .MuiDataGrid-columnHeader, & .MuiDataGrid-scrollbarFiller":
                     {
                        backgroundColor: "transparent!important",
                        border: "none!important",
                     },
                  "& .MuiDataGrid-columnHeader > .MuiDataGrid-columnSeparator":
                     {
                        display: "none",
                     },

                  "& .MuiDataGrid-columnHeader:focus": {
                     outline: "none",
                  },
                  "& .MuiDataGrid-columnHeader:focus-within": {
                     outline: "none",
                  },

                  /* column header  */
                  "& .MuiDataGrid-columnHeaderTitleContainer:focus": {
                     outline: "none",
                  },
                  "& .MuiDataGrid-row": {
                     borderBottom: "1px solid",
                     borderColor: "divider",
                     transition: "all 0.2s ease-in-out",
                     height: "fit-content !important",
                  },
                  "& .MuiDataGrid-row:hover": {
                     backgroundColor:
                        alpha(theme.palette.grey[700], 0.03) + "!important",
                     ...theme.applyStyles("dark", {
                        backgroundColor:
                           alpha(theme.palette.grey[700], 0.3) + "!important",
                     }),
                  },
                  "& .MuiDataGrid-row.Mui-selected": {
                     backgroundColor:
                        alpha(theme.palette.primary.dark, 0.05) + "!important",
                     ...theme.applyStyles("dark", {
                        backgroundColor:
                           alpha(theme.palette.primary.dark, 0.05) +
                           "!important",
                     }),
                  },
                  "& .MuiDataGrid-row.duplicate-order-row": {
                     backgroundColor:
                        alpha(theme.palette.warning.main, 0.08) + "!important",
                     ...theme.applyStyles("dark", {
                        backgroundColor:
                           alpha(theme.palette.warning.main, 0.16) +
                           "!important",
                     }),
                  },
                  "& .MuiDataGrid-row.duplicate-order-row:hover": {
                     backgroundColor:
                        alpha(theme.palette.warning.main, 0.14) + "!important",
                     ...theme.applyStyles("dark", {
                        backgroundColor:
                           alpha(theme.palette.warning.main, 0.24) +
                           "!important",
                     }),
                  },
                  "& .MuiDataGrid-row.duplicate-order-row.Mui-selected": {
                     backgroundColor:
                        alpha(theme.palette.warning.main, 0.18) + "!important",
                  },

                  "& .MuiDataGrid-cell": {
                     outline: "none !important",
                     border: 0,
                     alignItems: "center",
                     display: "flex",
                  },

                  // FOOTER STYLES
                  "& .MuiDataGrid-footerContainer": {
                     borderTop: "none!important",
                  },
               }}
            />
         </Stack>

         {/* action menu */}
         <CustomPopover
            anchorEl={actionMenuOpen}
            onClose={() => setActionMenuOpen(null)}
            anchorOrigin={{
               vertical: "bottom",
               horizontal: "right",
            }}
            transformOrigin={{
               vertical: "top",
               horizontal: "right",
            }}
         >
            <Menu
               item={
                  (typeof menuItems === "function"
                     ? selectedRowParams
                        ? menuItems(selectedRowParams)
                        : []
                     : menuItems?.filter(
                          (m) =>
                             !m.hidden ||
                             !selectedRowParams ||
                             !m.hidden(selectedRowParams),
                       ) ?? []
                  ).map((menuItem) => ({
                     ...menuItem,
                     onClick: () => {
                        menuItem.onClick?.(selectedRowParams!);
                        setActionMenuOpen(null);
                     },
                  }))
               }
               onClose={() => setActionMenuOpen(null)}
            />
         </CustomPopover>
      </Stack>
   );
}
