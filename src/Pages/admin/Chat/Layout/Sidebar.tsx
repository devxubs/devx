"use client";

import React, { useState } from "react";
import {
   Stack,
   TextField,
   IconButton,
   useTheme,
   List,
   ListItem,
   ListItemButton,
   ListItemText,
   ListItemIcon,
   Typography,
   Avatar,
   Box,
   Tooltip,
   Divider,
} from "@mui/material";

import AnimatedAvatar from "@src/components/AnimateAvatar";
import Icon from "@src/components/Icon";
import { useRouter, useSearchParams } from "next/navigation";
import { User } from "../handler/chatData";
import { toRelativeTime } from "../handler/handler";
import Modal from "../GroupModal";
import {
   toggleConversationMark,
   useChatMarks,
   useChatPrefs,
} from "@src/lib/chatPrefs";

interface SidebarProps {
   conversations: any[];
   users: User[];
   activeId?: string;
   open?: Boolean;
   mobileMode?: Boolean;
   onClose?: (open: boolean) => void;
   onSelectConversation?: (id: string) => void;
   onGroupCreated?: (newConv: any) => void;
}

const Sidebar = ({
   conversations = [],
   users = [],
   activeId,
   mobileMode,
   open = true,
   onClose,
   onSelectConversation,
   onGroupCreated,
}: SidebarProps) => {
   const theme = useTheme();
   const router = useRouter();
   const params = useSearchParams();
   const [searchText, setSearchText] = useState("");
   const [openModal, setOpenModal] = useState(false);

   const currentId = activeId || params?.get("id");

   // Chat Settings (Phase B): device-local presentation —
   // the sorting preference plus pin/archive marks. Shared
   // conversation records are never modified.
   const chatPrefs = useChatPrefs();
   const marks = useChatMarks();
   const [showArchived, setShowArchived] = useState(false);
   const pinnedIds = new Set(marks.pinned.map((m) => m.id));
   const archivedIds = new Set(marks.archived.map((m) => m.id));

   // Filter conversations based on search text
   const filteredConversations = conversations.filter((c) => {
      const name = c.displayName || c.name || (c.type === "group" ? "Staff Group" : "Direct Message");
      return name.toLowerCase().includes(searchText.toLowerCase());
   });

   const visibleConversations = filteredConversations
      .filter((c) => (showArchived ? archivedIds.has(c.id) : !archivedIds.has(c.id)))
      .sort((a, b) => {
         const pa = pinnedIds.has(a.id) ? 0 : 1;
         const pb = pinnedIds.has(b.id) ? 0 : 1;
         if (pa !== pb) return pa - pb;
         if (chatPrefs.conversationSorting === "unread") {
            const ua = a.messages?.[0] && !a.messages[0].isRead ? 1 : 0;
            const ub = b.messages?.[0] && !b.messages[0].isRead ? 1 : 0;
            return ub - ua;
         }
         if (chatPrefs.conversationSorting === "alphabetical") {
            const na = (a.displayName || a.name || "").toLowerCase();
            const nb = (b.displayName || b.name || "").toLowerCase();
            return na.localeCompare(nb);
         }
         return 0; // "latest" keeps the server's updatedAt order
      });

   // Handle initiating a direct conversation with any employee
   const handleStartDirectChat = async (targetUser: User) => {
      try {
         const res = await fetch("/api/chat/conversations", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "direct", memberIds: [targetUser.id] }),
         });
         if (res.ok) {
            const conv = await res.json();
            if (onGroupCreated) onGroupCreated(conv);
            if (onSelectConversation) onSelectConversation(conv.id);
            else router.push(`/admin/chat?id=${conv.id}`);
         }
      } catch {}
   };

   // Employees who don't already have an active direct chat listed
   const existingDirectMemberIds = new Set(
      conversations.filter((c) => c.type === "direct").map((c) => c.otherUserId),
   );
   const otherStaffUsers = users.filter((u) => !existingDirectMemberIds.has(u.id));

   return (
      <Stack
         height="100%"
         width={open ? 300 : mobileMode ? 0 : 75}
         borderRight={mobileMode ? 0 : 1}
         borderColor="divider"
         py={2}
         sx={{
            transition: "width 0.3s ease-in-out",
            overflow: "hidden",
            position: "relative",
         }}
      >
         {/* Top controls */}
         <Stack px={2} pb={1} spacing={2}>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
               {open && (
                  <Stack direction="row" alignItems="center" spacing={1}>
                     <AnimatedAvatar src="/images/avatar-25.webp" />
                     <Typography variant="subtitle2" fontWeight={700}>
                        Chat & Team
                     </Typography>
                  </Stack>
               )}

               <Stack spacing={0.5} direction="row" alignItems="center">
                  {open && (
                     <Tooltip disableInteractive title="Create Group Chat">
                        <IconButton
                           data-testid="create-group-btn"
                           size="small"
                           onClick={() => setOpenModal(true)}
                           sx={{ color: "text.secondary" }}
                        >
                           <Icon icon="solar:users-group-two-rounded-bold-duotone" size="small" />
                        </IconButton>
                     </Tooltip>
                  )}
                  <Modal
                     open={openModal}
                     onClose={() => setOpenModal(false)}
                     users={users}
                     onGroupCreated={onGroupCreated}
                  />

                  <IconButton size="small" onClick={() => onClose?.(!open)}>
                     <Icon
                         icon="solar:alt-arrow-left-bold-duotone"
                        style={{ color: theme.palette.text.secondary }}
                        size="small"
                     />
                  </IconButton>
               </Stack>
            </Stack>

            {open && (
               <TextField
                  fullWidth
                  placeholder="Search chats..."
                  size="small"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  sx={{
                     "& .MuiOutlinedInput-root": {
                        borderRadius: 1.5,
                        fontSize: 13,
                     },
                  }}
               />
            )}
         </Stack>

         {/* Archived toggle (Phase B) — device-local view */}
         {open && (marks.archived.length > 0 || showArchived) && (
            <ListItemButton
               onClick={() => setShowArchived((v) => !v)}
               sx={{ py: 0.5, px: 2 }}
            >
               <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  {showArchived
                     ? "← Back to conversations"
                     : `Archived (${marks.archived.length})`}
               </Typography>
            </ListItemButton>
         )}

         {/* Conversation list */}
         <Stack overflow="auto" sx={{ scrollbarWidth: "none!important", flex: 1 }}>
            <List sx={{ p: 0 }}>
               {visibleConversations.map((c) => {
                  const isSelected = c.id === currentId;
                  const isGroup = c.type === "group";
                  const lastMsg = c.messages?.[0];
                  const timeStr = lastMsg?.createdAt
                     ? toRelativeTime(new Date(lastMsg.createdAt).getTime())
                     : toRelativeTime(new Date(c.updatedAt || c.createdAt).getTime());

                  const displayName = c.displayName || c.name || (isGroup ? "Staff Team" : "Direct Staff Chat");

                  return (
                     <ListItem
                        disablePadding
                        key={c.id}
                        secondaryAction={
                           open && (
                              <Stack direction="column" alignItems="flex-end" spacing={0.5}>
                                 <Typography variant="caption" fontSize={10} color="text.secondary">
                                    {timeStr}
                                 </Typography>
                                 {lastMsg && !lastMsg.isRead && (
                                    <Box
                                       component="span"
                                       sx={{
                                          width: 8,
                                          height: 8,
                                          bgcolor: "primary.main",
                                          borderRadius: "50%",
                                       }}
                                    />
                                 )}
                              </Stack>
                           )
                        }
                        sx={{
                           "& p": { fontSize: 12 },
                           "&:hover .conv-actions": { opacity: 1 },
                        }}
                     >
                        <ListItemButton
                           onClick={() => {
                              if (onSelectConversation) {
                                 onSelectConversation(c.id);
                              } else {
                                 router.push(`/admin/chat?id=${c.id}`);
                              }
                           }}
                           selected={isSelected}
                           sx={{ py: 1 }}
                        >
                           <ListItemIcon sx={{ minWidth: open ? 48 : 40 }}>
                              {isGroup ? (
                                 <Avatar sx={{ bgcolor: "primary.main", width: 36, height: 36 }}>
                                    <Icon icon="solar:users-group-two-rounded-bold-duotone" size="small" />
                                 </Avatar>
                              ) : (
                                 <AnimatedAvatar src={c.avatar || "/images/avatar-25.webp"} />
                              )}
                           </ListItemIcon>

                           {open && (
                              <ListItemText
                                 primary={
                                    <Stack direction="row" spacing={0.5} alignItems="center">
                                       <Typography variant="body2" fontWeight={isSelected ? 700 : 500} noWrap>
                                          {displayName}
                                       </Typography>
                                       {pinnedIds.has(c.id) && (
                                          <Icon
                                             icon="solar:pin-bold"
                                             size="small"
                                             style={{ color: theme.palette.primary.main, fontSize: 12, flexShrink: 0 }}
                                          />
                                       )}
                                    </Stack>
                                 }
                                 secondary={
                                    <Typography variant="caption" color="text.secondary" noWrap sx={{ maxWidth: 160, display: "block" }}>
                                       {lastMsg?.message || (isGroup ? `${c.members?.length || 0} members` : "Start conversation")}
                                    </Typography>
                                 }
                              />
                           )}
                           {open && (
                              <Stack
                                 direction="row"
                                 className="conv-actions"
                                 sx={{ opacity: 0, transition: "opacity 150ms ease", ml: 0.5, flexShrink: 0 }}
                              >
                                 <Tooltip title={pinnedIds.has(c.id) ? "Unpin" : "Pin"} disableInteractive>
                                    <IconButton
                                       size="small"
                                       onClick={(e) => {
                                          e.stopPropagation();
                                          toggleConversationMark("pinned", { id: c.id, name: displayName });
                                       }}
                                    >
                                       <Icon
                                          icon="solar:pin-bold"
                                          size="small"
                                          style={{
                                             fontSize: 14,
                                             color: pinnedIds.has(c.id)
                                                ? theme.palette.primary.main
                                                : theme.palette.text.secondary,
                                          }}
                                       />
                                    </IconButton>
                                 </Tooltip>
                                 <Tooltip title={showArchived ? "Unarchive" : "Archive"} disableInteractive>
                                    <IconButton
                                       size="small"
                                       onClick={(e) => {
                                          e.stopPropagation();
                                          toggleConversationMark("archived", { id: c.id, name: displayName });
                                       }}
                                    >
                                       <Icon
                                          icon="solar:archive-bold"
                                          size="small"
                                          style={{ fontSize: 14, color: theme.palette.text.secondary }}
                                       />
                                    </IconButton>
                                 </Tooltip>
                              </Stack>
                           )}
                        </ListItemButton>
                     </ListItem>
                  );
               })}

               {/* Authorized Staff Members without existing chat */}
               {otherStaffUsers.length > 0 && open && (
                  <>
                     <Divider sx={{ my: 1 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ px: 1 }}>
                           Team Members
                        </Typography>
                     </Divider>
                     {otherStaffUsers.map((u) => (
                        <ListItem disablePadding key={u.id}>
                           <ListItemButton onClick={() => handleStartDirectChat(u)} sx={{ py: 0.8 }}>
                              <ListItemIcon sx={{ minWidth: 44 }}>
                                 <AnimatedAvatar src={u.avatar || "/images/avatar-25.webp"} />
                              </ListItemIcon>
                              <ListItemText
                                 primary={<Typography variant="body2" fontWeight={500}>{u.name}</Typography>}
                                 secondary={<Typography variant="caption" color="text.secondary">Start chat</Typography>}
                              />
                           </ListItemButton>
                        </ListItem>
                     ))}
                  </>
               )}

               {filteredConversations.length === 0 && otherStaffUsers.length === 0 && open && (
                  <Box p={3} textAlign="center">
                     <Typography variant="caption" color="text.secondary">
                        No conversations found
                     </Typography>
                  </Box>
               )}
            </List>
         </Stack>
      </Stack>
   );
};

export default Sidebar;
