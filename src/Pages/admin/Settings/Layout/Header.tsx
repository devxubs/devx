"use client";

import {
   Stack,
   IconButton,
   TextField,
   Button,
   Chip,
   useMediaQuery,
   useTheme,
   Slide,
   alpha,
   CircularProgress,
   Popper,
   Paper,
   List,
   ListItemButton,
   ListItemText,
   ClickAwayListener,
   Box,
} from "@mui/material";
import CustomBox from "@src/components/CustomBox";
import Icon from "@src/components/Icon";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
   searchSettings,
   type SettingsSearchEntry,
} from "./settingsSearchIndex";

interface HeaderProps {
   onShowSidebar: () => void;
   onSave: () => void;
   // Cleanup Phase 1: the header is the SINGLE save location
   // (the fixed bottom bar was removed). RP-4 dirty tracking is
   // unchanged; the header shows no unsaved-changes indicator
   // and no Cancel button (owner requests, 2026-11-30) —
   // discarding happens through the close flow below.
   // Embedded (modal) mode only: the close (X) action, wired
   // to the layout's dirty-aware close handler.
   onClose?: () => void;
   isSaving?: boolean;
   // RP-3 (U3): hide the Save action for read-only roles.
   canUpdate?: boolean;
   // RP-4: Save is enabled (prominent) only with unsaved changes.
   isDirty?: boolean;
   searchQuery?: string;
   onSearchChange?: (val: string) => void;
   // Phase A (2026-12-05): a search result was chosen — the
   // layout switches to its tab and highlights the field.
   onSearchSelect?: (entry: SettingsSearchEntry) => void;
   // Role-Based Settings Access: in basic mode the layout passes
   // the basic search index so restricted settings never appear
   // in a basic user's results. Undefined = the full index.
   searchEntries?: SettingsSearchEntry[];
}

/**
 * Search input with a results dropdown (Phase A). Shared by
 * the desktop header field and the mobile search slide.
 * Keyboard: ArrowUp/ArrowDown move, Enter selects, Escape
 * closes. Selecting reports the entry up via onSelect.
 */
const SearchField = ({
   value,
   onChange,
   onSelect,
   autoFocus = false,
   fullWidth = false,
   searchEntries,
}: {
   value: string;
   onChange?: (val: string) => void;
   onSelect?: (entry: SettingsSearchEntry) => void;
   autoFocus?: boolean;
   fullWidth?: boolean;
   searchEntries?: SettingsSearchEntry[];
}) => {
   const anchorRef = useRef<HTMLDivElement>(null);
   const [open, setOpen] = useState(false);
   const [activeIndex, setActiveIndex] = useState(0);
   const results = useMemo(
      () => searchSettings(value, 8, searchEntries),
      [value, searchEntries],
   );
   const showDropdown = open && value.trim().length > 0;

   useEffect(() => {
      setActiveIndex(0);
   }, [value]);

   const choose = (entry: SettingsSearchEntry) => {
      setOpen(false);
      onSelect?.(entry);
   };

   const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === "ArrowDown") {
         e.preventDefault();
         setOpen(true);
         setActiveIndex((i) => Math.min(i + 1, results.length - 1));
      } else if (e.key === "ArrowUp") {
         e.preventDefault();
         setActiveIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
         if (showDropdown && results[activeIndex]) {
            e.preventDefault();
            choose(results[activeIndex]);
         }
      } else if (e.key === "Escape") {
         // Stop the Settings modal itself from closing —
         // Escape here only dismisses the results dropdown.
         e.stopPropagation();
         setOpen(false);
      }
   };

   return (
      <Box ref={anchorRef} sx={fullWidth ? { flex: 1 } : undefined}>
         <TextField
            variant="outlined"
            size="small"
            // type="search" is the semantic fix for the
            // credential-autofill bug: browsers never treat a
            // search input as a login username field, whereas a
            // plain text input sitting in a document that also
            // renders password fields (Profile's change-password
            // form) gets adopted as the username field and
            // filled with the saved email — autocomplete="off"
            // alone did not stop that heuristic.
            type="search"
            placeholder="Search settings..."
            value={value}
            autoFocus={autoFocus}
            onChange={(e) => {
               onChange?.(e.target.value);
               setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={handleKeyDown}
            slotProps={{
               htmlInput: {
                  role: "combobox",
                  "aria-expanded": showDropdown,
                  "aria-label": "Search settings",
                  // The search box is NOT a credential field.
                  // Without autocomplete="off", browsers treat
                  // the text input nearest a password form (the
                  // Profile and Security tabs render one) as a
                  // username field and offer the signed-in
                  // user's saved email as an autofill suggestion
                  // in the search box. Off + a non-credential
                  // name + the password-manager ignore flags
                  // keep personal data out of search entirely.
                  autoComplete: "off",
                  name: "settings-search",
                  "data-lpignore": "true",
                  "data-1p-ignore": "true",
               },
            }}
            sx={
               fullWidth
                  ? { width: "100%" }
                  : { width: { sm: 220, md: 320 } }
            }
         />
         <Popper
            open={showDropdown}
            anchorEl={anchorRef.current}
            placement="bottom-start"
            sx={{ zIndex: 1500 }}
         >
            <ClickAwayListener onClickAway={() => setOpen(false)}>
               <Paper
                  elevation={8}
                  sx={{
                     mt: 1,
                     width: { xs: "calc(100vw - 32px)", sm: 340 },
                     maxHeight: 360,
                     overflowY: "auto",
                     borderRadius: 1,
                  }}
               >
                  {results.length === 0 ? (
                     <Box sx={{ px: 2, py: 1.5 }}>
                        <ListItemText
                           primary={`No settings match "${value.trim()}"`}
                           secondary="Try a setting name, like “currency” or “stock”."
                        />
                     </Box>
                  ) : (
                     <List dense disablePadding>
                        {results.map((entry, i) => (
                           <ListItemButton
                              key={`${entry.tab}:${entry.label}`}
                              selected={i === activeIndex}
                              onMouseEnter={() => setActiveIndex(i)}
                              onMouseDown={(e) => {
                                 e.preventDefault();
                                 choose(entry);
                              }}
                           >
                              <ListItemText
                                 primary={entry.label}
                                 secondary={entry.hint || entry.tabLabel}
                                 slotProps={{
                                    primary: { variant: "body2", fontWeight: 500 },
                                    secondary: { variant: "caption" },
                                 }}
                              />
                           </ListItemButton>
                        ))}
                     </List>
                  )}
               </Paper>
            </ClickAwayListener>
         </Popper>
      </Box>
   );
};

const Header = ({
   onShowSidebar,
   onSave,
   onClose,
   isSaving = false,
   canUpdate = true,
   isDirty = false,
   searchQuery = "",
   onSearchChange,
   onSearchSelect,
   searchEntries,
}: HeaderProps) => {
   const theme = useTheme();
   const isSmDown = useMediaQuery((theme: any) => theme.breakpoints.down("sm"));
   const [openSearch, setOpenSearch] = useState(false);

   return (
      <Stack
         px={2}
         py={1.5}
         borderBottom={1}
         borderColor={"divider"}
         direction={"row"}
         alignItems={"center"}
         justifyContent={"space-between"}
         position={"relative"}
         overflow={"hidden"}
      >
         {isSmDown ? (
            <Stack direction={"row"} alignItems={"center"} spacing={1}>
               <IconButton size="small" onClick={onShowSidebar}>
                  <Icon icon="solar:hamburger-menu-broken" />
               </IconButton>
               <IconButton size="small" onClick={() => setOpenSearch(true)}>
                  <Icon icon="eva:search-fill" />
               </IconButton>
            </Stack>
         ) : (
            <SearchField
               value={searchQuery}
               onChange={onSearchChange}
               onSelect={onSearchSelect}
               searchEntries={searchEntries}
            />
         )}

         {canUpdate ? (
            <Stack
               direction="row"
               spacing={1}
               alignItems="center"
               sx={{ flexShrink: 0 }}
            >
               <Button
                  variant="contained"
                  color="primary"
                  startIcon={
                     isSaving ? (
                        <CircularProgress size={16} color="inherit" />
                     ) : (
                        <Icon icon="solar:diskette-bold" size={isSmDown ? "small" : "medium"} />
                     )
                  }
                  size={isSmDown ? "small" : "medium"}
                  onClick={onSave}
                  disabled={isSaving || !isDirty}
                  sx={{ whiteSpace: "nowrap", flexShrink: 0 }}
               >
                  {isSaving ? "Saving..." : "Save Changes"}
               </Button>
               {onClose && (
                  <IconButton
                     aria-label="Close settings"
                     onClick={onClose}
                     size={isSmDown ? "small" : "medium"}
                  >
                     <Icon icon="eva:close-fill" />
                  </IconButton>
               )}
            </Stack>
         ) : (
            // RP-3 (U3): read-only roles get the chip the removed
            // bottom bar used to show; the close action stays
            // available to every role in modal mode.
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
               <Chip label="Read-only" size="small" variant="outlined" />
               {onClose && (
                  <IconButton
                     aria-label="Close settings"
                     onClick={onClose}
                     size={isSmDown ? "small" : "medium"}
                  >
                     <Icon icon="eva:close-fill" />
                  </IconButton>
               )}
            </Stack>
         )}
         {/* The full-screen Settings modal closes from this
             header's X (and with Escape) — both route through
             the layout's registered close handler, so the
             dirty-state discard confirmation still applies. */}

         {/* Search Slide Sm screen */}
         <Slide direction="down" in={openSearch} mountOnEnter unmountOnExit>
            <CustomBox
               sx={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  zIndex: 1300,
                  px: 2,
                  py: 1,
                  bgcolor: "background.paper",
                  borderBottom: (theme) =>
                     `1px solid ${alpha(theme.palette.divider, 0.2)}`,
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  borderTopRightRadius: 16,
                  borderTopLeftRadius: 16,
               }}
            >
               <SearchField
                  fullWidth
                  autoFocus
                  value={searchQuery}
                  onChange={onSearchChange}
                  onSelect={(entry) => {
                     setOpenSearch(false);
                     onSearchSelect?.(entry);
                  }}
                  searchEntries={searchEntries}
               />
               <IconButton onClick={() => setOpenSearch(false)}>
                  <Icon icon="carbon:close" />
               </IconButton>
            </CustomBox>
         </Slide>
      </Stack>
   );
};

export default Header;
