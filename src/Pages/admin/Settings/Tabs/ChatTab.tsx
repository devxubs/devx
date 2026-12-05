"use client";

/**
 * Chat settings (Settings Phase B, 2026-12-05).
 *
 * Per-device chat preferences — the same immediate-apply,
 * localStorage-backed pattern as Appearance & Theme. Every
 * control here has a real consumer:
 *   - Enter to Send / Show Send Button / Preserve Drafts
 *       → the chat composer (Writing.tsx)
 *   - Conversation Sorting / pin & archive marks
 *       → the conversation list (Chat Sidebar)
 *   - Remember Last Opened Conversation → the Chat page
 *   - Timestamps / Avatars / Compact Layout → bubbles (ChatBox)
 *   - Chat Sounds / Chat Toasts → Header notification delivery
 *       (chat.new_message only, on top of the global prefs)
 *   - Message Notification Sound → the store-wide sound the
 *       Header plays for chat.new_message (moved here from
 *       Notifications & System, 2026-12-06). It stays a
 *       store-wide setting — same customConfig key, same
 *       settings-form write path — and renders only for users
 *       with the settings permission, the same users who could
 *       change it in its old home. Everyone else keeps only
 *       the device-local Chat Sounds gate above.
 *   - Quick Replies → managed here, inserted from the composer
 *
 * Pin/archive are device-local presentation marks — shared
 * conversation records are never modified. Presence, typing
 * indicators, message edit/delete, retention and per-user
 * read receipts are NOT offered: the polling chat APIs do
 * not support them.
 */

import React, { useState } from "react";
import {
   Box,
   Button,
   Divider,
   IconButton,
   Stack,
   TextField,
   Tooltip,
   Typography,
} from "@mui/material";
import CustomAutocomplete from "@src/components/Autocomplete";
import CustomSwitch from "@src/components/CustomSwitch";
import Icon from "@src/components/Icon";
import SettingsField from "./SettingsField";
import {
   deleteQuickReply,
   removeConversationMark,
   upsertQuickReply,
   useChatMarks,
   useChatPrefs,
   useQuickReplies,
   writeChatPrefs,
   type ConversationSorting,
} from "@src/lib/chatPrefs";
import {
   NOTIFICATION_PREFS_KEY,
   NOTIFICATION_SOUNDS,
   NotificationPrefs,
   playNotificationSound,
   resolveNotificationPrefs,
} from "@src/lib/notificationPrefs";

/** Section heading — same hierarchy as the System tab. */
function SectionHeader({
   title,
   description,
}: {
   title: string;
   description?: string;
}) {
   return (
      <Box>
         <Typography variant="subtitle1" fontWeight={700}>
            {title}
         </Typography>
         {description && (
            <Typography variant="body2" color="text.secondary" mt={0.25}>
               {description}
            </Typography>
         )}
      </Box>
   );
}

/** One compact settings row: title + description left,
 * switch right — same row pattern as the System tab. */
function SwitchRow({
   checked,
   onChange,
   title,
   description,
}: {
   checked: boolean;
   onChange: (checked: boolean) => void;
   title: string;
   description: string;
}) {
   return (
      <Box sx={{ py: 1.25 }}>
         <Stack
            direction="row"
            spacing={2}
            alignItems="center"
            justifyContent="space-between"
         >
            <Box sx={{ minWidth: 0 }}>
               <Typography variant="subtitle2" fontWeight={600}>
                  {title}
               </Typography>
               <Typography variant="body2" color="text.secondary">
                  {description}
               </Typography>
            </Box>
            <CustomSwitch
               checked={checked}
               onChange={(e) => onChange(e.target.checked)}
            />
         </Stack>
      </Box>
   );
}

/** The single outlined container a section's rows live in. */
function RowGroup({ children }: { children: React.ReactNode }) {
   return (
      <Box
         sx={{
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            px: 2,
            py: 0.5,
         }}
      >
         {children}
      </Box>
   );
}

const SORTING_OPTIONS: { value: ConversationSorting; name: string }[] = [
   { value: "latest", name: "Latest Activity" },
   { value: "unread", name: "Unread First" },
   { value: "alphabetical", name: "Alphabetical" },
];

interface ChatTabProps {
   values?: any;
   onConfigChange?: (key: string, value: any) => void;
   // The Message Notification Sound is a store-wide setting
   // (customConfig.notificationPrefs.globals.messageSoundId),
   // not a device preference. It renders only for users who
   // can save store settings — the same users who could change
   // it under Notifications & System.
   canUpdateSettings?: boolean;
}

export default function ChatTab({
   values,
   onConfigChange,
   canUpdateSettings = false,
}: ChatTabProps) {
   const prefs = useChatPrefs();
   const marks = useChatMarks();
   const quickReplies = useQuickReplies();

   // Message Notification Sound (moved from Notifications &
   // System): the same store-wide preference, resolved from
   // and written through the settings form exactly as the
   // System tab did, so saved values carry over untouched and
   // Save/Discard/dirty tracking apply unchanged.
   const notifPrefs: NotificationPrefs | null =
      canUpdateSettings && values
         ? resolveNotificationPrefs(values.customConfig)
         : null;
   const setMessageSoundId = (soundId: string) => {
      if (!notifPrefs || !onConfigChange) return;
      onConfigChange(NOTIFICATION_PREFS_KEY, {
         ...notifPrefs,
         globals: { ...notifPrefs.globals, messageSoundId: soundId },
      });
   };

   const [editingId, setEditingId] = useState<string | null>(null);
   const [formTitle, setFormTitle] = useState("");
   const [formText, setFormText] = useState("");

   const resetForm = () => {
      setEditingId(null);
      setFormTitle("");
      setFormText("");
   };

   const saveForm = () => {
      if (!formText.trim()) return;
      upsertQuickReply({
         id: editingId || undefined,
         title: formTitle,
         text: formText,
      });
      resetForm();
   };

   return (
      <Stack spacing={2.5} sx={{ maxWidth: 720 }}>
         <Stack spacing={2}>
            <SectionHeader
               title="General"
               description="How the chat composer and conversation list behave on this device. Changes apply immediately."
            />
            <RowGroup>
               <SwitchRow
                  title="Enter to Send"
                  description="Pressing Enter sends the message. Turn this off to add a new line with Enter and send with the send button."
                  checked={prefs.enterToSend}
                  onChange={(v) => writeChatPrefs({ enterToSend: v })}
               />
               <Divider />
               <SwitchRow
                  title="Show Send Button"
                  description="Show the send button beside the message box. When it is hidden, Enter always sends."
                  checked={prefs.showSendButton}
                  onChange={(v) => writeChatPrefs({ showSendButton: v })}
               />
               <Divider />
               <Box sx={{ py: 1.25 }}>
                  <SettingsField
                     label="Conversation Sorting"
                     helper="How the conversation list is ordered. Pinned conversations always stay on top."
                  >
                     <CustomAutocomplete
                        arrow
                        size="small"
                        options={SORTING_OPTIONS}
                        getOptionLabel={(o: any) => o?.name || ""}
                        isOptionEqualToValue={(a: any, b: any) => a?.value === b?.value}
                        value={
                           SORTING_OPTIONS.find(
                              (o) => o.value === prefs.conversationSorting,
                           ) || SORTING_OPTIONS[0]
                        }
                        onChange={(next: any) => {
                           if (next) {
                              writeChatPrefs({ conversationSorting: next.value });
                           }
                        }}
                     />
                  </SettingsField>
               </Box>
               <Divider />
               <SwitchRow
                  title="Remember Last Opened Conversation"
                  description="Reopen the conversation you were last reading when you return to the Chat page."
                  checked={prefs.rememberLastConversation}
                  onChange={(v) =>
                     writeChatPrefs({ rememberLastConversation: v })
                  }
               />
               <Divider />
               <SwitchRow
                  title="Preserve Unsent Drafts"
                  description="Keep what you typed per conversation when you switch away, and restore it when you come back. Sending clears the draft."
                  checked={prefs.preserveDrafts}
                  onChange={(v) => writeChatPrefs({ preserveDrafts: v })}
               />
            </RowGroup>
         </Stack>

         <Divider />

         <Stack spacing={2}>
            <SectionHeader title="Message Display" />
            <RowGroup>
               <SwitchRow
                  title="Compact Layout"
                  description="Tighter message spacing in conversations — smaller bubble padding and closer timestamps."
                  checked={prefs.compactLayout}
                  onChange={(v) => writeChatPrefs({ compactLayout: v })}
               />
               <Divider />
               <SwitchRow
                  title="Show Timestamps"
                  description="Show the time above each message."
                  checked={prefs.showTimestamps}
                  onChange={(v) => writeChatPrefs({ showTimestamps: v })}
               />
               <Divider />
               <SwitchRow
                  title="Show Avatars in Messages"
                  description="Show the sender's avatar beside incoming messages. Off keeps the current look."
                  checked={prefs.showAvatars}
                  onChange={(v) => writeChatPrefs({ showAvatars: v })}
               />
            </RowGroup>
         </Stack>

         <Divider />

         <Stack spacing={2}>
            <SectionHeader
               title="Notifications"
               description="These apply to chat messages only, on top of the global preferences in Notifications & System."
            />
            <RowGroup>
               <SwitchRow
                  title="Chat Sounds"
                  description="Play a sound when a new chat message arrives."
                  checked={prefs.soundEnabled}
                  onChange={(v) => writeChatPrefs({ soundEnabled: v })}
               />
               <Divider />
               <SwitchRow
                  title="Chat Toast Notifications"
                  description="Show the in-app pop-up when a new chat message arrives. Other notification types are unaffected."
                  checked={prefs.chatToasts}
                  onChange={(v) => writeChatPrefs({ chatToasts: v })}
               />
               {notifPrefs && (
                  <>
                     <Divider />
                     <Box sx={{ py: 1.25 }}>
                        <SettingsField
                           label="Message Notification Sound"
                           helper="Played only for new chat messages."
                        >
                           <Stack direction="row" spacing={1} alignItems="center">
                              <Box sx={{ flex: 1 }}>
                                 <CustomAutocomplete
                                    arrow
                                    size="small"
                                    placeholder="Choose a sound"
                                    options={NOTIFICATION_SOUNDS}
                                    getOptionLabel={(o: any) => o?.name || ""}
                                    isOptionEqualToValue={(a: any, b: any) => a?.id === b?.id}
                                    value={
                                       NOTIFICATION_SOUNDS.find((s) => s.id === notifPrefs.globals.messageSoundId) ||
                                       NOTIFICATION_SOUNDS[1]
                                    }
                                    onChange={(next: any) => {
                                       // CustomAutocomplete is value-first.
                                       if (next) setMessageSoundId(next.id);
                                    }}
                                 />
                              </Box>
                              <Tooltip disableInteractive title="Preview sound">
                                 <span>
                                    <IconButton
                                       size="small"
                                       disabled={notifPrefs.globals.messageSoundId === "none"}
                                       onClick={() => playNotificationSound(notifPrefs.globals.messageSoundId)}
                                       sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}
                                    >
                                       <Icon icon="solar:play-bold" size="small" />
                                    </IconButton>
                                 </span>
                              </Tooltip>
                           </Stack>
                        </SettingsField>
                     </Box>
                  </>
               )}
            </RowGroup>
         </Stack>

         <Divider />

         <Stack spacing={2}>
            <SectionHeader
               title="Quick Replies"
               description="Saved messages you can insert from the lightning button in the chat composer."
            />
            <RowGroup>
               {quickReplies.length === 0 && !editingId && (
                  <Box sx={{ py: 1 }}>
                     <Typography variant="body2" color="text.secondary">
                        No quick replies yet — add your first one below.
                     </Typography>
                  </Box>
               )}
               {quickReplies.map((q, i) => (
                  <React.Fragment key={q.id}>
                     {i > 0 && <Divider />}
                     <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        sx={{ py: 1 }}
                     >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                           {q.title && (
                              <Typography variant="subtitle2" fontWeight={600} noWrap>
                                 {q.title}
                              </Typography>
                           )}
                           <Typography
                              variant="body2"
                              color="text.secondary"
                              noWrap
                           >
                              {q.text}
                           </Typography>
                        </Box>
                        <Tooltip title="Edit" disableInteractive>
                           <IconButton
                              size="small"
                              onClick={() => {
                                 setEditingId(q.id);
                                 setFormTitle(q.title);
                                 setFormText(q.text);
                              }}
                           >
                              <Icon icon="solar:pen-new-square-linear" size="small" />
                           </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete" disableInteractive>
                           <IconButton
                              size="small"
                              onClick={() => {
                                 deleteQuickReply(q.id);
                                 if (editingId === q.id) resetForm();
                              }}
                           >
                              <Icon icon="solar:trash-bin-trash-bold" size="small" />
                           </IconButton>
                        </Tooltip>
                     </Stack>
                  </React.Fragment>
               ))}
               {(quickReplies.length > 0 || editingId) && <Divider />}
               <Stack spacing={1.5} sx={{ py: 1.5 }}>
                  <SettingsField label="Title (optional)">
                     <TextField
                        size="small"
                        fullWidth
                        placeholder="e.g. Delivery update"
                        value={formTitle}
                        onChange={(e) => setFormTitle(e.target.value)}
                     />
                  </SettingsField>
                  <SettingsField
                     label="Reply Text"
                     helper="Required — an empty reply cannot be saved."
                     width="wide"
                  >
                     <TextField
                        size="small"
                        fullWidth
                        multiline
                        minRows={2}
                        placeholder="Type the message to save…"
                        value={formText}
                        onChange={(e) => setFormText(e.target.value)}
                     />
                  </SettingsField>
                  <Stack direction="row" spacing={1}>
                     <Button
                        variant="contained"
                        size="small"
                        disabled={!formText.trim()}
                        onClick={saveForm}
                     >
                        {editingId ? "Save Quick Reply" : "Add Quick Reply"}
                     </Button>
                     {editingId && (
                        <Button variant="text" size="small" onClick={resetForm}>
                           Cancel Edit
                        </Button>
                     )}
                  </Stack>
               </Stack>
            </RowGroup>
         </Stack>

         {(marks.pinned.length > 0 || marks.archived.length > 0) && (
            <>
               <Divider />
               <Stack spacing={2}>
                  <SectionHeader
                     title="Pinned & Archived"
                     description="Conversations you pinned or archived from the Chat page list, on this device."
                  />
                  <RowGroup>
                     {marks.pinned.map((m, i) => (
                        <React.Fragment key={`p-${m.id}`}>
                           {i > 0 && <Divider />}
                           <Stack
                              direction="row"
                              spacing={1}
                              alignItems="center"
                              sx={{ py: 1 }}
                           >
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                 <Typography variant="subtitle2" fontWeight={600} noWrap>
                                    {m.name || m.id}
                                 </Typography>
                                 <Typography variant="caption" color="text.secondary" display="block">
                                    Pinned
                                 </Typography>
                              </Box>
                              <Button
                                 size="small"
                                 variant="text"
                                 onClick={() => removeConversationMark("pinned", m.id)}
                              >
                                 Unpin
                              </Button>
                           </Stack>
                        </React.Fragment>
                     ))}
                     {marks.pinned.length > 0 && marks.archived.length > 0 && <Divider />}
                     {marks.archived.map((m, i) => (
                        <React.Fragment key={`a-${m.id}`}>
                           {i > 0 && <Divider />}
                           <Stack
                              direction="row"
                              spacing={1}
                              alignItems="center"
                              sx={{ py: 1 }}
                           >
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                 <Typography variant="subtitle2" fontWeight={600} noWrap>
                                    {m.name || m.id}
                                 </Typography>
                                 <Typography variant="caption" color="text.secondary" display="block">
                                    Archived
                                 </Typography>
                              </Box>
                              <Button
                                 size="small"
                                 variant="text"
                                 onClick={() => removeConversationMark("archived", m.id)}
                              >
                                 Unarchive
                              </Button>
                           </Stack>
                        </React.Fragment>
                     ))}
                  </RowGroup>
               </Stack>
            </>
         )}

         <Divider />

         <Stack spacing={2}>
            <SectionHeader
               title="Inside the Chat Page"
               description="These already work in Chat itself, so they are not duplicated here."
            />
            <RowGroup>
               <Box sx={{ py: 1 }}>
                  <Typography variant="subtitle2" fontWeight={600}>
                     Mute a Conversation
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                     Silence one conversation from its menu in the Chat page.
                  </Typography>
               </Box>
               <Divider />
               <Box sx={{ py: 1 }}>
                  <Typography variant="subtitle2" fontWeight={600}>
                     Reactions & Replies
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                     React to or reply to any message from its hover actions.
                  </Typography>
               </Box>
               <Divider />
               <Box sx={{ py: 1 }}>
                  <Typography variant="subtitle2" fontWeight={600}>
                     Group Chats
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                     Create groups and manage members from the Chat page.
                  </Typography>
               </Box>
            </RowGroup>
         </Stack>
      </Stack>
   );
}
