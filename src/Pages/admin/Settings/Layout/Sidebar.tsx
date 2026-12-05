"use client";
import React, { useEffect, useState } from "react";

import { Stack, useMediaQuery, useTheme } from "@mui/material";
import CustomList, { SidebarItem } from "@src/components/List";
import useQueryParams from "@src/handler/useQueryParams";

interface SidebarProps {
   onItemClick?: (tab: string) => void;
   // Controlled mode (full-screen Settings modal): the tab
   // state is owned by the Layout's local state, because the
   // page URL belongs to the app view underneath the modal.
   // When onSelectTab is provided, the ?tab= machinery below
   // is not used at all.
   activeTab?: string;
   onSelectTab?: (tab: string) => void;
   // Limited Settings: limited mode (the user has no settings
   // permission) lists only the five limited sections — Sales &
   // POS, Appearance & Theme, Notifications & System, Chat and
   // Profile. Restricted tabs are not rendered at all.
   limitedMode?: boolean;
}

const LIMITED_TABS = ["pos", "appearance", "system", "chat", "profile"];

const Sidebar = ({ onItemClick, activeTab, onSelectTab, limitedMode = false }: SidebarProps) => {
   const theme = useTheme();
   const query = useQueryParams();
   const [internalActive, setInternalActive] = useState<string>("general");
   const rawActive = onSelectTab ? activeTab ?? "general" : internalActive;
   // In limited mode any non-limited selection resolves to the
   // first limited section (the Layout applies the same mapping
   // to the content), so the highlight is correct even before
   // the mode resolves or when the URL names a restricted tab.
   const active = limitedMode
      ? LIMITED_TABS.includes(rawActive)
         ? rawActive
         : "pos"
      : rawActive;
   const setActive = onSelectTab ? onSelectTab : setInternalActive;
   // RP-5: icon-rail mode for the whole sm–lg band (600–1199px),
   // matching the Layout's sidebar width. Below sm the sidebar
   // lives in the 270px drawer, where full labels fit and stay.
   const isCompact = useMediaQuery(theme.breakpoints.between("sm", "lg"));

   // Mount-only initialization: read the initial ?tab= once (or
   // default it) when the Settings page first mounts. The empty
   // dependency array is INTENTIONAL (audit L-4): `query` is a
   // fresh object on every render (see handler/useQueryParams),
   // so adding it as a dependency would re-run this effect on
   // every render — and the else branch navigates via
   // query.set(), which would retrigger the effect. Tab changes
   // after mount flow through handleSelectTab, not this effect.
   useEffect(() => {
      if (onSelectTab) return; // controlled mode: no URL state
      const tab = query.get("tab");
      if (tab) {
         setInternalActive(tab);
      } else {
         query.set("tab", "general", false);
         setInternalActive("general");
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);

   const handleSelectTab = (tabKey: string) => {
      if (!onSelectTab) {
         query.set("tab", tabKey);
      }
      setActive(tabKey);
      if (onItemClick) {
         onItemClick(tabKey);
      }
   };

   const items: SidebarItem[] = limitedMode
      ? [
           {
              label: "Sales & POS",
              icon: "solar:cart-large-minimalistic-bold-duotone",
              selected: active === "pos",
              onItemClick: () => handleSelectTab("pos"),
           },
           {
              label: "Appearance & Theme",
              icon: "solar:palette-bold-duotone",
              selected: active === "appearance",
              onItemClick: () => handleSelectTab("appearance"),
           },
           {
              label: "Notifications & System",
              icon: "solar:settings-bold-duotone",
              selected: active === "system",
              onItemClick: () => handleSelectTab("system"),
           },
           {
              label: "Chat",
              icon: "solar:chat-round-bold-duotone",
              selected: active === "chat",
              onItemClick: () => handleSelectTab("chat"),
           },
           {
              label: "Profile",
              icon: "solar:shield-user-bold-duotone",
              selected: active === "profile",
              onItemClick: () => handleSelectTab("profile"),
           },
        ]
      : [
      {
         label: "General Store",
         icon: "solar:shop-bold-duotone",
         selected: active === "general",
         onItemClick: () => handleSelectTab("general"),
      },
      {
         label: "Sales & POS",
         icon: "solar:cart-large-minimalistic-bold-duotone",
         selected: active === "pos",
         onItemClick: () => handleSelectTab("pos"),
      },
      {
         label: "Products & Stock",
         icon: "solar:box-bold-duotone",
         selected: active === "products",
         onItemClick: () => handleSelectTab("products"),
      },
      {
         label: "Customers & Suppliers",
         icon: "solar:users-group-two-rounded-bold-duotone",
         selected: active === "customers",
         onItemClick: () => handleSelectTab("customers"),
      },
      {
         label: "Purchases & Expenses",
         icon: "solar:wallet-money-bold-duotone",
         selected: active === "expenses",
         onItemClick: () => handleSelectTab("expenses"),
      },
      {
         label: "Invoice & Printing",
         icon: "solar:printer-bold-duotone",
         selected: active === "invoices",
         onItemClick: () => handleSelectTab("invoices"),
      },
      {
         label: "Users & Permissions",
         icon: "solar:shield-user-bold-duotone",
         selected: active === "permissions",
         onItemClick: () => handleSelectTab("permissions"),
      },
      {
         label: "Entity ID Formats",
         icon: "solar:tag-price-bold-duotone",
         selected: active === "prefixes",
         onItemClick: () => handleSelectTab("prefixes"),
      },
      {
         label: "Appearance & Theme",
         icon: "solar:palette-bold-duotone",
         selected: active === "appearance",
         onItemClick: () => handleSelectTab("appearance"),
      },
      {
         label: "Courier",
         icon: "solar:delivery-bold-duotone",
         selected: active === "courier",
         onItemClick: () => handleSelectTab("courier"),
      },
      {
         label: "Notifications & System",
         icon: "solar:settings-bold-duotone",
         selected: active === "system",
         onItemClick: () => handleSelectTab("system"),
      },
      {
         label: "Chat",
         icon: "solar:chat-round-bold-duotone",
         selected: active === "chat",
         onItemClick: () => handleSelectTab("chat"),
      },
      {
         label: "Security",
         icon: "solar:shield-keyhole-bold-duotone",
         selected: active === "security",
         onItemClick: () => handleSelectTab("security"),
      },
      {
         // Profile is a shared self-service section: it is
         // listed for full-permission roles too (it is the
         // fifth limited section as well). It grants no
         // settings permission — the tab only ever touches
         // the signed-in user's own picture and password.
         label: "Profile",
         icon: "solar:user-bold-duotone",
         selected: active === "profile",
         onItemClick: () => handleSelectTab("profile"),
      },
        ];

   return (
      <Stack flex={1}>
         <CustomList items={items} fullMenu={!isCompact} />
      </Stack>
   );
};

export default Sidebar;
