"use client";

import {
   Stack,
   useTheme,
   Typography,
   Box,
   useMediaQuery,
   Drawer,
   CircularProgress,
   alpha,
} from "@mui/material";
import React, { useState, useEffect, useRef } from "react";
import Sidebar from "./Sidebar";
import {
   LIMITED_SETTINGS_SEARCH_INDEX,
   type SettingsSearchEntry,
} from "./settingsSearchIndex";
import { pickLimitedSettings } from "@src/lib/limitedSettings";
import { pickNotificationSoundGlobals } from "@src/lib/notificationPrefs";
import Icon from "@src/components/Icon";
import useQueryParams from "@src/handler/useQueryParams";
import { usePathname, useRouter } from "next/navigation";
import Header from "./Header";
import CustomBox from "@src/components/CustomBox";
import { useSettings } from "@src/lib/settingsContext";
import { toast } from "sonner";
import { isSettingsFormDirty } from "@src/lib/settingsDirty";
import AlertDialog from "@src/components/AlertDialog";
import { settingsDesignSx } from "./settingsDesign";

import GeneralTab from "../Tabs/GeneralTab";
import PosTab from "../Tabs/PosTab";
import ProductsTab from "../Tabs/ProductsTab";
import CustomersTab from "../Tabs/CustomersTab";
import ExpensesTab from "../Tabs/ExpensesTab";
import InvoicesTab from "../Tabs/InvoicesTab";
import PermissionsTab from "../Tabs/PermissionsTab";
import AppearanceTab from "../Tabs/AppearanceTab";
import SystemTab from "../Tabs/SystemTab";
import CourierTab, { type CourierProviderEdit } from "../Tabs/CourierTab";
import ChatTab from "../Tabs/ChatTab";
import SecurityTab from "../Tabs/SecurityTab";
import ProfileTab from "../Tabs/ProfileTab";
import PrefixesTab from "../Tabs/PrefixesTab";

const tabMeta: Record<string, { title: string; subtitle: string; icon: string }> = {
   general: {
      title: "General Store",
      subtitle: "Configure business identity, contact details, currency, and locale.",
      icon: "solar:shop-bold",
   },
   pos: {
      title: "Sales & POS Terminal",
      subtitle: "Set tax/VAT rates, delivery fees, default payment methods, and invoice prefixes.",
      icon: "solar:cart-large-minimalistic-bold",
   },
   products: {
      title: "Products & Inventory",
      subtitle: "Manage low-stock alert limits and auto-generated SKU/barcodes.",
      icon: "solar:box-bold",
   },
   customers: {
      title: "Customers & Suppliers",
      subtitle: "Customer and supplier behaviour — currently no store-level settings.",
      icon: "solar:users-group-two-rounded-bold",
   },
   expenses: {
      title: "Purchases & Expenses",
      subtitle: "Set the default expense category.",
      icon: "solar:wallet-money-bold",
   },
   invoices: {
      title: "Invoice & Thermal Printing",
      subtitle: "Customize thermal paper size (80mm/58mm/A4), receipt headers, footers, and barcodes.",
      icon: "solar:printer-bold",
   },
   permissions: {
      title: "Users & Security Permissions",
      subtitle: "Role boundaries are managed in the role matrix.",
      icon: "solar:shield-user-bold",
   },
   prefixes: {
      title: "Entity ID Formats & Prefixes",
      subtitle: "Customize sequential identifier prefixes for employees, orders, products, and customers.",
      icon: "solar:tag-price-bold",
   },
   appearance: {
      title: "Appearance & Theme",
      subtitle: "Display preferences are edited in the header appearance drawer.",
      icon: "solar:palette-bold",
   },
   courier: {
      title: "Courier",
      subtitle: "Manage courier providers and delivery settings.",
      icon: "solar:delivery-bold",
   },
   system: {
      title: "Notifications & System Maintenance",
      subtitle: "Alerts, delivery preferences, and factory reset.",
      icon: "solar:settings-bold",
   },
   chat: {
      title: "Chat",
      subtitle: "Preferences for the team chat experience.",
      icon: "solar:chat-round-bold",
   },
   security: {
      title: "Security",
      subtitle: "Two-factor authentication, sign-in alerts and account security.",
      icon: "solar:shield-keyhole-bold",
   },
   // Limited Settings: the Profile tab exists only in the
   // limited experience (users without the settings permission)
   // — their own profile picture and password.
   profile: {
      title: "Profile",
      subtitle: "Your profile picture and password.",
      icon: "solar:shield-user-bold",
   },
};

// The five sections available in the limited experience.
const LIMITED_TABS = ["pos", "appearance", "system", "chat", "profile"];

interface LayoutProps {
   // Embedded mode: the layout renders inside the full-screen
   // Settings modal (Layout/SettingsModal) instead of on the
   // /admin/settings page. Tab selection becomes local state
   // (the page's URL belongs to whatever app view is underneath
   // the modal, so the ?tab= machinery is not used), and the
   // root fills its container instead of the page-height calc.
   // The modal header carries no close button — the shell's
   // close requests (Escape) arrive via registerCloseHandler.
   embedded?: boolean;
   onClose?: () => void;
   // The modal shell routes its own close requests (Escape,
   // backdrop) through the handler registered here, so a dirty
   // form gets the same discard confirmation as the X button.
   registerCloseHandler?: (fn: () => void) => void;
}

const Layout = ({ embedded = false, onClose, registerCloseHandler }: LayoutProps) => {
   const theme = useTheme();
   const query = useQueryParams();
   const router = useRouter();
   const pathname = usePathname();
   // RP-1 (C6): an unknown ?tab= value used to render the General
   // tab silently under a wrong URL. Validate against tabMeta and
   // correct the URL (replace, so Back doesn't loop) to the tab
   // actually shown.
   const requestedTab = query.get("tab") || "general";
   const pageTab =
      requestedTab in tabMeta ? requestedTab : "general";
   const [embeddedTab, setEmbeddedTab] = useState("general");
   const selectedTab = embedded ? embeddedTab : pageTab;
   useEffect(() => {
      if (embedded) return;
      if (requestedTab !== pageTab) {
         const params = new URLSearchParams(query.toString());
         params.set("tab", pageTab);
         router.replace(`${pathname}?${params.toString()}`, {
            scroll: false,
         });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [requestedTab, pageTab]);
   const isSmDown = useMediaQuery((theme: any) => theme.breakpoints.down("sm"));

   const { settings, loading, updateSettings, getLastSaveError, resetSettings, refreshSettings } = useSettings();
   // The settings update permission (from the settings GET)
   // decides the experience: WITH it, the full Settings; WITHOUT
   // it, the limited five-section experience below. The server
   // enforces every write regardless of what the UI shows.
   const canUpdate = settings?.canUpdateSettings === true;
   // Limited Settings (corrected model): once settings have
   // loaded, a user without the update permission gets the
   // limited experience — exactly five sections (Sales & POS,
   // Appearance & Theme, Notifications & System, Chat, Profile)
   // — and any other selected tab (including a direct ?tab= URL
   // for a restricted tab) resolves to Sales & POS, the first
   // limited section. Users WITH the permission get the full
   // experience, which includes Profile as well: Profile is a
   // shared self-service section for every role (it only ever
   // touches the signed-in user's own picture and password, so
   // it needs no settings permission in either mode).
   const limitedMode = !loading && !canUpdate;
   const effectiveTab = limitedMode
      ? LIMITED_TABS.includes(selectedTab)
         ? selectedTab
         : "pos"
      : selectedTab;
   // Page mode: keep the URL honest in limited mode — a
   // restricted ?tab= is replaced with the tab actually shown.
   useEffect(() => {
      if (embedded || !limitedMode) return;
      if (!LIMITED_TABS.includes(pageTab)) {
         const params = new URLSearchParams(query.toString());
         params.set("tab", "pos");
         router.replace(`${pathname}?${params.toString()}`, {
            scroll: false,
         });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [limitedMode, pageTab]);
   const [formValues, setFormValues] = useState<any>({});
   // Courier accordion (per-provider Invoice Prefix) edits live
   // here, not in CourierTab, so unsaved changes survive panel
   // and tab switching and are written by the main Settings
   // Save below — one save operation, no autosave.
   const [courierProviderEdits, setCourierProviderEdits] =
      useState<Record<string, CourierProviderEdit>>({});
   const [isSaving, setIsSaving] = useState(false);
   const [searchQuery, setSearchQuery] = useState("");
   // Phase A (2026-12-05): settings search — selecting a
   // result switches to its tab and briefly highlights the
   // field whose rendered label matches the entry target.
   const contentRef = useRef<HTMLDivElement>(null);
   const highlightedElRef = useRef<HTMLElement | null>(null);
   const highlightTimerRef = useRef<number | null>(null);
   const [highlightRequest, setHighlightRequest] = useState<{
      tab: string;
      target: string;
      nonce: number;
   } | null>(null);

   const clearHighlight = () => {
      if (highlightTimerRef.current) {
         window.clearTimeout(highlightTimerRef.current);
         highlightTimerRef.current = null;
      }
      const el = highlightedElRef.current;
      if (el) {
         el.style.boxShadow = "";
         el.style.backgroundColor = "";
         el.style.borderRadius = "";
         highlightedElRef.current = null;
      }
   };

   const handleSearchSelect = (entry: SettingsSearchEntry) => {
      if (embedded) {
         setEmbeddedTab(entry.tab);
      } else if (entry.tab !== pageTab) {
         const params = new URLSearchParams(query.toString());
         params.set("tab", entry.tab);
         router.replace(`${pathname}?${params.toString()}`, {
            scroll: false,
         });
      }
      setHighlightRequest({
         tab: entry.tab,
         target: entry.target || entry.label,
         nonce: Date.now(),
      });
      setSearchQuery("");
   };

   useEffect(() => {
      if (!highlightRequest || effectiveTab !== highlightRequest.tab) return;
      const findLabel = (root: HTMLElement, text: string): HTMLElement | null => {
         const nodes = root.querySelectorAll("*");
         for (const node of Array.from(nodes)) {
            const el = node as HTMLElement;
            if (el.children.length === 0 && el.textContent?.trim() === text) {
               return el;
            }
         }
         return null;
      };
      const timer = window.setTimeout(() => {
         const root = contentRef.current;
         if (!root) return;
         const labelEl = findLabel(root, highlightRequest.target);
         if (!labelEl) return;
         let container: HTMLElement = labelEl;
         let node: HTMLElement | null = labelEl;
         for (let i = 0; i < 5 && node?.parentElement; i++) {
            node = node.parentElement;
            container = node;
            if (
               node.tagName === "LABEL" ||
               node.querySelector("input, .MuiSwitch-root, .MuiAutocomplete-root")
            ) {
               break;
            }
         }
         clearHighlight();
         container.scrollIntoView({ behavior: "smooth", block: "center" });
         container.style.transition =
            "box-shadow 300ms ease, background-color 300ms ease";
         container.style.borderRadius = "8px";
         container.style.boxShadow = `0 0 0 2px ${theme.palette.primary.main}`;
         container.style.backgroundColor = alpha(
            theme.palette.primary.main,
            0.08,
         );
         highlightedElRef.current = container;
         highlightTimerRef.current = window.setTimeout(clearHighlight, 2600);
      }, 300);
      return () => window.clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [highlightRequest, selectedTab]);
   // P3-2: feedback goes through Sonner toast.

   const [showSidebar, setShowSidebar] = useState(false);

   // RP-4: unsaved-changes tracking. `baseline` is a deep snapshot
   // of the last loaded/saved settings, taken in the same effect
   // that (re)populates the form — so initial load and hydration
   // are never dirty, a successful save re-baselines via the
   // context round-trip, and reverting every edit compares equal
   // again. The form state is single and global across tabs, so
   // edits survive tab switches and stay tracked.
   const [baseline, setBaseline] = useState<any>(null);
   const [discardOpen, setDiscardOpen] = useState(false);

   useEffect(() => {
      if (settings) {
         setFormValues({ ...settings });
         setBaseline(JSON.parse(JSON.stringify(settings)));
      }
   }, [settings]);

   const courierEditsDirty = Object.values(courierProviderEdits).some(
      (edit) =>
         edit.invoicePrefix.trim() !== edit.originalInvoicePrefix.trim(),
   );
   const isDirty =
      (canUpdate || limitedMode) &&
      !loading &&
      (isSettingsFormDirty(formValues, baseline) || courierEditsDirty);

   // RP-4: warn on refresh / tab close / hard navigation while
   // dirty (the browser's native beforeunload prompt). The
   // listener exists only while dirty, so a clean page never
   // prompts. In-app tab switches keep the form state and need
   // no warning — nothing is lost.
   useEffect(() => {
      if (!isDirty) return;
      const handler = (e: BeforeUnloadEvent) => {
         e.preventDefault();
         e.returnValue = "";
      };
      window.addEventListener("beforeunload", handler);
      return () => window.removeEventListener("beforeunload", handler);
   }, [isDirty]);

   const handleChange = (field: string, value: any) => {
      setFormValues((prev: any) => ({
         ...prev,
         [field]: value,
      }));
   };

   const handleConfigChange = (key: string, value: any) => {
      setFormValues((prev: any) => ({
         ...prev,
         customConfig: {
            ...(prev.customConfig || {}),
            [key]: value,
         },
      }));
   };

   const handleCourierProviderEdit = (
      provider: { id: string; name: string; deliveryConfig?: any },
      invoicePrefix: string,
   ) => {
      setCourierProviderEdits((prev) => {
         const existing = prev[provider.id];
         return {
            ...prev,
            [provider.id]: {
               invoicePrefix,
               originalInvoicePrefix:
                  existing?.originalInvoicePrefix ??
                  provider.deliveryConfig?.invoicePrefix ??
                  "",
               deliveryConfig:
                  existing?.deliveryConfig ?? provider.deliveryConfig ?? {},
               providerName: provider.name,
            },
         };
      });
   };

   // Writes only genuinely changed provider edits, sequentially,
   // as part of the main save. Successful entries re-baseline in
   // place (value stays visible, no longer dirty); failures stay
   // dirty so nothing is silently lost.
   const saveCourierProviderEdits = async (): Promise<string | null> => {
      const dirty = Object.entries(courierProviderEdits).filter(
         ([, edit]) =>
            edit.invoicePrefix.trim() !== edit.originalInvoicePrefix.trim(),
      );
      for (const [providerId, edit] of dirty) {
         const savedPrefix = edit.invoicePrefix.trim() || null;
         try {
            const res = await fetch(`/api/courier/providers/${providerId}`, {
               method: "PUT",
               headers: { "Content-Type": "application/json" },
               body: JSON.stringify({
                  deliveryConfig: {
                     ...edit.deliveryConfig,
                     invoicePrefix: savedPrefix,
                  },
               }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
               return data?.error || `Could not save ${edit.providerName} settings.`;
            }
         } catch {
            return `Could not save ${edit.providerName} settings.`;
         }
         setCourierProviderEdits((prev) => ({
            ...prev,
            [providerId]: {
               ...prev[providerId],
               invoicePrefix: savedPrefix ?? "",
               originalInvoicePrefix: savedPrefix ?? "",
               deliveryConfig: {
                  ...prev[providerId].deliveryConfig,
                  invoicePrefix: savedPrefix,
               },
            },
         }));
      }
      return null;
   };

   const handleSave = async () => {
      // RP-4: no duplicate submissions while a save is in flight.
      if (isSaving) return;
      setIsSaving(true);
      try {
         if (limitedMode) {
            // Limited save: only the whitelisted POS operational
            // subset leaves the browser (pickLimitedSettings),
            // and PUT /api/settings/limited enforces the same
            // whitelist server-side — any restricted key would
            // reject the whole write. On success the context
            // refresh re-populates the form and the baseline via
            // the sync effect, clearing the dirty state exactly
            // like the full save.
            const { data, config } = pickLimitedSettings(formValues);
            // The notificationPrefs sound carrier rides along
            // only when a sound global actually changed —
            // otherwise an unrelated limited save would rewrite
            // the stored prefs for no reason.
            if (config.notificationPrefs !== undefined) {
               const formSounds = pickNotificationSoundGlobals(
                  config.notificationPrefs,
               );
               const storedSounds = pickNotificationSoundGlobals(
                  (settings as any)?.customConfig?.notificationPrefs,
               );
               if (JSON.stringify(formSounds) === JSON.stringify(storedSounds)) {
                  delete config.notificationPrefs;
               }
            }
            const payload: Record<string, unknown> = { ...data };
            if (Object.keys(config).length > 0) payload.customConfig = config;
            const res = await fetch("/api/settings/limited", {
               method: "PUT",
               headers: { "Content-Type": "application/json" },
               body: JSON.stringify(payload),
            });
            const resData = await res.json().catch(() => null);
            if (!res.ok) {
               toast.error(resData?.message
                     ? `Failed to save settings: ${resData.message}`
                     : "Failed to save settings. Please try again.");
               return;
            }
            toast.success("Settings saved successfully!");
            await refreshSettings();
            return;
         }
         const formDirty = isSettingsFormDirty(formValues, baseline);
         const success = formDirty ? await updateSettings(formValues) : true;
         if (!success) {
            const serverError = getLastSaveError();
            toast.error(serverError
                  ? `Failed to save settings: ${serverError}`
                  : "Failed to save settings. Please try again.");
            return;
         }
         // Same save operation: courier accordion edits are
         // written now, under the main Save loading state. The
         // context round-trip re-baselines the form; courier
         // entries re-baseline in saveCourierProviderEdits.
         const courierError = await saveCourierProviderEdits();
         if (courierError) {
            toast.error(
               formDirty
                  ? `Settings saved, but courier settings failed: ${courierError}`
                  : `Failed to save courier settings: ${courierError}`,
            );
         } else {
            toast.success("Store settings saved and updated successfully!");
         }
      } catch {
         toast.error("An unexpected error occurred while saving.");
      } finally {
         setIsSaving(false);
      }
   };

   // RP-4: confirming the discard dialog restores the baseline
   // snapshot (the last saved values as loaded); the server is
   // never touched by a discard. (The header's old Discard /
   // Cancel button is gone — the dialog is reached through the
   // close flow: the header X or Escape while dirty.)
   const confirmDiscard = () => {
      if (baseline) {
         setFormValues(JSON.parse(JSON.stringify(baseline)));
      }
      setCourierProviderEdits({});
      setDiscardOpen(false);
      // Embedded close flow: a close requested while dirty runs
      // through this same confirmation; confirming completes it.
      if (closeAfterDiscardRef.current) {
         closeAfterDiscardRef.current = false;
         onClose?.();
      }
   };

   // Embedded (modal) close: with unsaved changes, ask first via
   // the RP-4 discard dialog; otherwise close immediately. The
   // modal shell's Escape/backdrop requests arrive through the
   // registered handler, so every close path behaves the same.
   const closeAfterDiscardRef = React.useRef(false);
   const requestClose = () => {
      if (!onClose) return;
      if (isDirty) {
         closeAfterDiscardRef.current = true;
         setDiscardOpen(true);
      } else {
         onClose();
      }
   };
   useEffect(() => {
      registerCloseHandler?.(requestClose);
   });

   const handleResetDefaults = async (): Promise<boolean> => {
      const ok = await resetSettings();
      if (ok) {
         setCourierProviderEdits({});
         toast.success("Settings reset to factory defaults.");
      }
      return ok;
   };

   const currentMeta = tabMeta[effectiveTab] || tabMeta.general;

   const renderTabContent = () => {
      if (loading) {
         return (
            <Stack alignItems="center" justifyContent="center" height="40vh">
               <CircularProgress />
            </Stack>
         );
      }

      switch (effectiveTab) {
         case "profile":
            return <ProfileTab />;
         case "general":
            return <GeneralTab values={formValues} onChange={handleChange} />;
         case "pos":
            return <PosTab values={formValues} onChange={handleChange} onConfigChange={handleConfigChange} limited={limitedMode} />;
         case "products":
            return <ProductsTab values={formValues} onChange={handleChange} onConfigChange={handleConfigChange} />;
         case "customers":
            return <CustomersTab values={formValues} onConfigChange={handleConfigChange} />;
         case "expenses":
            return <ExpensesTab values={formValues} onConfigChange={handleConfigChange} />;
         case "invoices":
            return <InvoicesTab values={formValues} onChange={handleChange} onConfigChange={handleConfigChange} />;
         case "permissions":
            return <PermissionsTab values={formValues} onConfigChange={handleConfigChange} />;
         case "prefixes":
            return <PrefixesTab values={formValues} onChange={handleChange} />;
         case "appearance":
            return <AppearanceTab values={formValues} onChange={handleChange} onConfigChange={handleConfigChange} />;
         case "courier":
            return <CourierTab values={formValues} onConfigChange={handleConfigChange} providerEdits={courierProviderEdits} onProviderEditChange={handleCourierProviderEdit} />;
         case "chat":
            // ChatTab hosts the device-local chat preferences
            // for every role, plus the store-wide notification
            // sound controls — changeable by every role. The
            // canUpdateSettings flag tells ChatTab whether the
            // user also has the System tab's sound surface
            // (full users) or needs the Default Sound control
            // here as well (limited users).
            return (
               <ChatTab
                  values={formValues}
                  onConfigChange={handleConfigChange}
                  canUpdateSettings={canUpdate}
               />
            );
         case "security":
            return <SecurityTab values={formValues} onConfigChange={handleConfigChange} />;
         case "system":
            // Limited mode: SystemTab renders its minimal empty
            // state — every control in the tab is restricted
            // store-wide configuration, so none of them render
            // for limited users (no disabled/read-only controls,
            // no permission notice).
            return (
               <SystemTab
                  values={formValues}
                  onChange={handleChange}
                  onConfigChange={handleConfigChange}
                  onResetDefaults={handleResetDefaults}
                  limited={limitedMode}
               />
            );
         default:
            return <GeneralTab values={formValues} onChange={handleChange} />;
      }
   };

   return (
      <Stack
         spacing={1}
         px={1}
         py={1}
         direction={"row"}
         bgcolor={"background.paper"}
         flex={1}
         borderRadius={2}
         height={embedded ? "100%" : "calc(100vh - 64px - 44px)"}
         // Settings UI design layer — every visual rule is
         // scoped to this subtree (see settingsDesign.ts).
         sx={settingsDesignSx(theme)}
      >
         {/* Sidebar */}
         {isSmDown ? (
            <Drawer
               open={showSidebar}
               onClose={() => setShowSidebar(false)}
               // Embedded: the tab drawer must sit above the
               // full-screen modal surface (MUI modal z-index
               // 1300; the drawer default is 1200).
               sx={embedded ? { zIndex: 1350 } : undefined}
            >
               <CustomBox
                  sx={{
                     width: 270,
                     height: "100%",
                     display: "flex",
                     flexDirection: "column",
                     justifyContent: "flex-start",
                     pt: 2,
                  }}
               >
                  <Stack
                     px={2}
                     direction={"column"}
                     width={270}
                     sx={{
                        overflowY: "auto",
                        scrollbarWidth: "none!important",
                        "&::-webkit-scrollbar": {
                           display: "none!important",
                        },
                     }}
                  >
                     <Sidebar
                        onItemClick={() => setShowSidebar(false)}
                        activeTab={embedded ? effectiveTab : undefined}
                        onSelectTab={embedded ? setEmbeddedTab : undefined}
                        limitedMode={limitedMode}
                     />
                  </Stack>
               </CustomBox>
            </Drawer>
         ) : (
            <Stack
               className="settings-nav"
               py={2}
               pl={{ sm: 1, md: 2 }}
               pr={1}
               bgcolor={"background.default"}
               borderRadius={2}
               // RP-5: the full 260px labelled sidebar applies from
               // lg up. Between sm and lg the admin shell's own nav
               // plus a 260px settings sidebar squeezed the content
               // column to ~330px at 905px (clipped labels/values);
               // the icon rail (140px) now covers that whole band.
               width={{
                  sm: 140,
                  lg: 260,
               }}
               height={"100%"}
               sx={{
                  overflowY: "auto",
                  scrollbarWidth: "none!important",
                  "&::-webkit-scrollbar": {
                     display: "none!important",
                  },
               }}
            >
               <Sidebar
                  activeTab={embedded ? effectiveTab : undefined}
                  onSelectTab={embedded ? setEmbeddedTab : undefined}
                  limitedMode={limitedMode}
               />
            </Stack>
         )}

         {/* Content Area — RP-5: minWidth 0 lets the flex column
             actually shrink to the space left by the two navs
             instead of being forced wide by its content. */}
         <Stack ref={contentRef} flex={1} minWidth={0} bgcolor={"background.default"} borderRadius={2} overflow="hidden">
            {/* Header — Cleanup Phase 1: the single save
                location; in modal mode it also carries the
                close (X) action, wired to requestClose. */}
            <Header
               onShowSidebar={() => setShowSidebar(true)}
               onSave={handleSave}
               onClose={onClose ? requestClose : undefined}
               isSaving={isSaving}
               canUpdate={canUpdate || limitedMode}
               isDirty={isDirty}
               searchQuery={searchQuery}
               onSearchChange={setSearchQuery}
               onSearchSelect={handleSearchSelect}
               searchEntries={limitedMode ? LIMITED_SETTINGS_SEARCH_INDEX : undefined}
            />

            {/* Scrollable Tab Body — content is capped at a
                readable measure (GitHub-style) instead of
                stretching fields across very wide screens, and
                the scrollbar is thinned to match. */}
            <Stack
               p={{ xs: 2, sm: 3 }}
               spacing={3}
               overflow={"auto"}
               flex={1}
               sx={{
                  scrollbarWidth: "thin",
                  scrollbarColor: `${alpha(theme.palette.text.primary, 0.22)} transparent`,
                  "&::-webkit-scrollbar": { width: 8 },
                  "&::-webkit-scrollbar-thumb": {
                     backgroundColor: alpha(theme.palette.text.primary, 0.18),
                     borderRadius: 8,
                  },
                  "&::-webkit-scrollbar-thumb:hover": {
                     backgroundColor: alpha(theme.palette.text.primary, 0.3),
                  },
               }}
            >
               {/* Section Title Banner — a soft tinted icon tile
                   (not a solid block), a quieter title, and a
                   hairline under the header row to separate it
                   from the form, GitHub-settings style. */}
               <Stack
                  direction={"row"}
                  alignItems={"center"}
                  spacing={2}
                  flexWrap={"wrap"}
                  sx={{
                     width: "100%",
                     maxWidth: 1120,
                     pb: 2.5,
                     borderBottom: 1,
                     borderColor: "divider",
                  }}
               >
                  <Box
                     sx={{
                        width: 44,
                        height: 44,
                        borderRadius: 1.5,
                        bgcolor: alpha(theme.palette.primary.main, 0.1),
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                     }}
                  >
                     <Icon
                        icon={currentMeta.icon}
                        size="large"
                        style={{
                           color: theme.palette.primary.main,
                        }}
                     />
                  </Box>
                  <Stack flex={1} spacing={0.25}>
                     <Typography variant="h5" fontWeight={650} fontSize={{ xs: "1.25rem", sm: "1.375rem" }} letterSpacing="-0.01em">
                        {currentMeta.title}
                     </Typography>
                     <Typography variant="body2" color="text.secondary">
                        {currentMeta.subtitle}
                     </Typography>
                  </Stack>
               </Stack>

               {/* Render Tab Component — the fieldset disables
                   every form control in the tab for roles with
                   no settings access at all (native fieldset
                   semantics; style reset so it adds no chrome of
                   its own). In limited mode the fieldset stays
                   enabled — the limited sections carry their own
                   restrictions (POS hides its restricted blocks,
                   Notifications & System renders a minimal empty
                   state). Cleanup Phase 1: the RP-1
                   bottom padding that cleared the old fixed
                   action bar is gone with the bar — the header
                   now carries Save, Discard and the dirty
                   indicator on every tab. */}
               <Box
                  component="fieldset"
                  disabled={!canUpdate && !limitedMode}
                  sx={{
                     pb: 2,
                     border: 0,
                     m: 0,
                     paddingTop: 0,
                     paddingInline: 0,
                     minInlineSize: "auto",
                     width: "100%",
                     maxWidth: 1120,
                  }}
               >
                  {renderTabContent()}
               </Box>
            </Stack>

            {/* RP-4: Discard confirmation. */}
            <AlertDialog
               open={discardOpen}
               onClose={() => {
                  // Cancelling a close-triggered discard keeps
                  // the user in the (modal) settings, edits intact.
                  closeAfterDiscardRef.current = false;
                  setDiscardOpen(false);
               }}
               type="warning"
               title="Cancel unsaved changes? Your edits will be replaced with the last saved values."
               onConfirm={confirmDiscard}
               confirmText="Cancel changes"
               cancelText="Keep editing"
            />
         </Stack>
      </Stack>
   );
};

export default Layout;
