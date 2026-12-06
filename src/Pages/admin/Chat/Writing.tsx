import {
   Stack,
   IconButton,
   useTheme,
   alpha,
   Box,
   Button,
   CircularProgress,
   Paper,
   Popper,
   TextField,
   Typography,
   useMediaQuery,
   Fade,
} from "@mui/material";
import Icon from "@src/components/Icon";
import React, { useRef, useState, useEffect } from "react";
import { motion } from "framer-motion";
import { User } from "./handler/chatData";
import useChatState from "./handler/chatState";
import CustomPopover from "@src/components/CustomPopover";
import EmojiPicker, { Theme, EmojiStyle } from "emoji-picker-react";
import SendIcon from "@src/SvgIcon/SendIcon";
import {
   readChatDraft,
   useChatPrefs,
   writeChatDraft,
} from "@src/lib/chatPrefs";
import { useQuickReplies } from "@src/lib/quickRepliesStore";
import {
   detectSlashToken,
   filterQuickReplies,
} from "@src/lib/slashQuickReply";
import type { QuickReply } from "@src/lib/quickReplies";

interface WritingProps {
   user: User;
   imageUpload: any;
   attachmentUpload: any;
   onSendMessage?: (text: string) => void;
   // P2-9: true while an uploaded attachment is pending — Send must
   // work with an empty text body so the attachment can go alone.
   canSendWithoutText?: boolean;
   // Phase B: the open conversation — keys the per-conversation
   // draft storage (Preserve Unsent Drafts preference).
   conversationId?: string;
}

const Writing = ({ attachmentUpload, imageUpload, user, onSendMessage, canSendWithoutText, conversationId }: WritingProps) => {
   const theme = useTheme();
   const chatPrefs = useChatPrefs();
   // Quick replies are store-wide and server-backed: every
   // role can view/search/insert them here; only admins manage
   // the list (Settings → Chat, enforced by the API).
   const {
      replies: quickReplies,
      loading: qrLoading,
      error: qrError,
      refresh: qrRefresh,
   } = useQuickReplies();
   const [qrAnchor, setQrAnchor] = useState<null | HTMLElement>(null);
   const [qrQuery, setQrQuery] = useState("");
   const visibleReplies = filterQuickReplies(quickReplies, qrQuery);

   // Slash Quick Replies (Phase A): typing "/" at the start
   // of the message or after whitespace opens suggestions
   // inline; the text after the "/" is the filter query.
   // slashQuery === null means no active slash token. The
   // popup is a non-focusable Popper, so the editor keeps
   // focus (and its caret) the whole time — keyboard handling
   // stays in the editor's own keydown handler below.
   const [slashQuery, setSlashQuery] = useState<string | null>(null);
   const [slashIndex, setSlashIndex] = useState(0);
   const slashItems =
      slashQuery === null ? [] : filterQuickReplies(quickReplies, slashQuery);
   // Programmatic insertions (⚡ popover, slash selection)
   // must not re-run trigger detection for the text they
   // insert — a trigger is something the user typed.
   const insertingRef = useRef(false);
   const state = useChatState();
   const [emojiAnchor, setEmojiAnchor] = useState<null | HTMLElement>(null);
   const [messageHTML, setMessageHTML] = useState("");
   const isSmDown = useMediaQuery(theme.breakpoints.down("sm"));
   const [fullField, setFullField] = useState(false);
   const ref = useRef<HTMLDivElement>(null);

   // 🧠 Input handler — mirrors the HTML into a ref (the
   // draft logic reads it outside the input event) and, when
   // the Preserve Unsent Drafts preference is on, saves the
   // draft for this conversation as the user types.
   const messageHTMLRef = useRef("");

   // Slash trigger detection: run after every user edit.
   // Reads the caret's text node (the composer is a
   // contentEditable; a token never spans nodes because it
   // contains no whitespace and lines start new nodes) and
   // opens/closes the suggestions accordingly. Runs only on
   // real input — caret clicks and programmatic inserts do
   // not open the popup.
   const updateSlashFromCaret = () => {
      if (insertingRef.current) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
         setSlashQuery(null);
         return;
      }
      const range = selection.getRangeAt(0);
      const node = range.startContainer;
      if (!ref.current || !ref.current.contains(node) || node.nodeType !== Node.TEXT_NODE) {
         setSlashQuery(null);
         return;
      }
      const before = (node.textContent || "").slice(0, range.startOffset);
      const found = detectSlashToken(before);
      if (!found) {
         setSlashQuery(null);
         return;
      }
      if (found.query !== slashQuery) setSlashIndex(0);
      setSlashQuery(found.query);
   };

   const handleInput = () => {
      const html = ref.current?.innerHTML || "";
      messageHTMLRef.current = html;
      setMessageHTML(html);
      if (chatPrefs.preserveDrafts && conversationId) {
         writeChatDraft(conversationId, html);
      }
      updateSlashFromCaret();
   };

   // Insert text (with <br> for newlines) at a range,
   // leaving the caret right after the inserted content.
   // Shared by the ⚡ popover and the slash suggestions.
   const insertTextAtRange = (range: Range, text: string) => {
      range.deleteContents();
      let last: Node | null = null;
      text.split("\n").forEach((part, i) => {
         if (i > 0) {
            const br = document.createElement("br");
            range.insertNode(br);
            last = br;
            range.setStartAfter(br);
            range.setEndAfter(br);
         }
         if (part) {
            const node = document.createTextNode(part);
            range.insertNode(node);
            last = node;
            range.setStartAfter(node);
            range.setEndAfter(node);
         }
      });
      if (last) {
         const selection = window.getSelection();
         selection?.removeAllRanges();
         selection?.addRange(range);
      }
   };

   // Slash selection: replace ONLY the active "/query"
   // token at the caret with the reply's full text. Text
   // before and after the token is untouched, the caret
   // lands after the inserted reply, and nothing is sent —
   // the user sends with the normal action afterwards.
   const insertSlashReply = (reply: QuickReply) => {
      if (!ref.current) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      const node = range.startContainer;
      if (node.nodeType !== Node.TEXT_NODE || !ref.current.contains(node)) return;
      const before = (node.textContent || "").slice(0, range.startOffset);
      const found = detectSlashToken(before);
      if (!found) return;
      const tokenRange = document.createRange();
      tokenRange.setStart(node, range.startOffset - found.tokenLength);
      tokenRange.setEnd(node, range.startOffset);
      insertingRef.current = true;
      insertTextAtRange(tokenRange, reply.text);
      setSlashQuery(null);
      handleInput();
      insertingRef.current = false;
   };

   // Phase B drafts: when the open conversation changes, the
   // outgoing text is kept as that conversation's draft (or
   // discarded when the preference is off — previously the
   // text silently carried into the next conversation), and
   // the incoming conversation's draft is restored.
   const prevConversationRef = useRef<string | undefined>(undefined);
   useEffect(() => {
      const prev = prevConversationRef.current;
      if (prev && prev !== conversationId && chatPrefs.preserveDrafts) {
         writeChatDraft(prev, messageHTMLRef.current);
      }
      prevConversationRef.current = conversationId;
      setSlashQuery(null);
      const draft =
         chatPrefs.preserveDrafts && conversationId
            ? readChatDraft(conversationId)
            : "";
      messageHTMLRef.current = draft;
      setMessageHTML(draft);
      if (ref.current) ref.current.innerHTML = draft;
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [conversationId]);

   // 😀 Emoji insertion
   const handleEmojiClick = (emoji: any) => {
      if (!ref.current) return;
      ref.current.focus();
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;

      const range = selection.getRangeAt(0);
      range.deleteContents();

      const img = document.createElement("img");
      img.src = emoji.getImageUrl(EmojiStyle.GOOGLE);
      img.alt = emoji.emoji;
      img.style.width = "20px";
      img.style.height = "20px";
      img.style.verticalAlign = "middle";

      range.insertNode(img);
      range.setStartAfter(img);
      range.setEndAfter(img);
      selection.removeAllRanges();
      selection.addRange(range);

      // Keep the ref (the composer's source of truth outside
      // input events) in sync — submitMessage restores from it.
      messageHTMLRef.current = ref.current.innerHTML;
      setMessageHTML(ref.current.innerHTML);
   };

   // 🔄 Auto focus
   useEffect(() => {
      ref.current?.focus();
   }, []);

   // Keep the keyboard-highlighted slash suggestion visible
   // when the list scrolls.
   useEffect(() => {
      if (slashQuery === null) return;
      document
         .querySelector('[data-slash-active="true"]')
         ?.scrollIntoView({ block: "nearest" });
   }, [slashIndex, slashQuery]);

   // ⏎ Handle Enter — Chat Settings (Phase B): when the
   // "Enter to Send" preference is off, Enter adds a new line
   // and the message is sent with the send button instead.
   const submitMessage = () => {
      // The editor's blur handler rewrites the DOM to a
      // truncated one-line preview (see onBlur below), and
      // clicking the Send button blurs the editor first — so
      // the DOM at this point may hold the preview, not the
      // message. Restore the full content from the ref (kept
      // current by handleInput, quick-reply insertion and the
      // emoji handler) before reading the text, otherwise any
      // message over 30 characters is sent truncated with a
      // literal "..." appended.
      if (ref.current && messageHTMLRef.current) {
         ref.current.innerHTML = messageHTMLRef.current;
      }
      const text = ref.current?.innerText.trim() || "";
      if (text || canSendWithoutText) {
         if (onSendMessage) onSendMessage(text);
         if (ref.current) ref.current.innerHTML = "";
         messageHTMLRef.current = "";
         setMessageHTML("");
         setSlashQuery(null);
         // A sent message clears the conversation's draft.
         if (conversationId) writeChatDraft(conversationId, "");
      }
   };

   const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      // Slash suggestions are open: the editor keeps focus,
      // so navigation/selection keys are handled here and
      // never reach the send logic. Enter selects (and
      // never sends) only when a reply is highlighted; with
      // no selectable item it falls through to normal Enter
      // behavior below.
      if (slashQuery !== null) {
         if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (slashItems.length > 0) {
               e.preventDefault();
               setSlashIndex((i) =>
                  e.key === "ArrowDown"
                     ? (i + 1) % slashItems.length
                     : (i - 1 + slashItems.length) % slashItems.length,
               );
            } else {
               setSlashQuery(null);
            }
            return;
         }
         if (e.key === "Enter" && !e.shiftKey) {
            const item = slashItems[slashIndex];
            if (item) {
               e.preventDefault();
               insertSlashReply(item);
               return;
            }
         }
         if (e.key === "Escape") {
            e.preventDefault();
            setSlashQuery(null);
            return;
         }
         if (
            e.key === "ArrowLeft" ||
            e.key === "ArrowRight" ||
            e.key === "Home" ||
            e.key === "End"
         ) {
            // The caret is leaving the token — close without
            // intercepting the key.
            setSlashQuery(null);
         }
      }
      // When the send button is hidden, Enter must always
      // send — otherwise there would be no way to send.
      const enterSends = chatPrefs.enterToSend || !chatPrefs.showSendButton;
      if (e.key === "Enter" && !e.shiftKey && enterSends) {
         e.preventDefault();
         submitMessage();
      }
   };

   // Quick Replies (Phase B): insert the saved text at the
   // cursor when the selection is inside the editor, else
   // append it; keep the draft in sync either way. The
   // insertion is deferred until the popover has closed:
   // the popover restores focus to its anchor button when it
   // closes, and the composer's focus/blur handlers rewrite
   // innerHTML from state — inserting in the same tick as
   // the close gets wiped by that restore.
   const insertQuickReply = (text: string) => {
      setQrAnchor(null);
      setQrQuery("");
      window.setTimeout(() => {
         if (!ref.current) return;
         ref.current.focus();
         let inserted = false;
         try {
            const selection = window.getSelection();
            if (selection && selection.rangeCount > 0) {
               const range = selection.getRangeAt(0);
               if (ref.current.contains(range.startContainer)) {
                  insertTextAtRange(range, text);
                  inserted = true;
               }
            }
         } catch {
            inserted = false;
         }
         if (!inserted) {
            const range = document.createRange();
            range.selectNodeContents(ref.current);
            range.collapse(false);
            insertTextAtRange(range, text);
         }
         insertingRef.current = true;
         handleInput();
         insertingRef.current = false;
      }, 60);
   };

   return (
      <>
         {/* 🧱 Main Input Bar */}
         <Stack
            direction="row"
            alignItems="center"
            justifyContent="space-between"
            spacing={0.4}
            sx={{
               width: "100%",
               p: isSmDown ? 0.5 : 1,
               backgroundColor: theme.palette.background.paper,
               position: "sticky",
               bottom: 0,
               zIndex: 10,
               transition: "all 0.3s ease",
            }}
         >
            {/* 📎 Left Buttons */}
            <Fade in={!isSmDown || !fullField}>
               <Stack
                  direction="row"
                  alignItems="center"
                  spacing={isSmDown ? 0 : 0.5}
                  sx={{
                     flexShrink: 0,
                     transition: "all 0.3s ease",
                     opacity: !isSmDown || !fullField ? 1 : 0,
                     width: !isSmDown || !fullField ? "auto" : 0,
                     overflow: "hidden",
                  }}
               >
                  <IconButton
                     size="small"
                     {...imageUpload.getRootProps()}
                     disabled={!user.id}
                  >
                     <input {...imageUpload.getInputProps()} />
                     <Icon
                        size="small"
                        icon="solar:gallery-add-bold"
                        style={{ color: theme.palette.text.secondary }}
                     />
                  </IconButton>

                  <IconButton
                     size="small"
                     {...attachmentUpload.getRootProps()}
                     disabled={!user.id}
                  >
                     <input {...attachmentUpload.getInputProps()} />
                     <Icon
                        size="small"
                        icon="eva:attach-2-fill"
                        style={{ color: theme.palette.text.secondary }}
                     />
                  </IconButton>

                  <IconButton
                     size="small"
                     onClick={() => {
                        state.set("isRecording", true);
                        state.set("showRecord", true);
                     }}
                     disabled={!user.id}
                  >
                     <Icon
                        size="small"
                        icon="solar:microphone-bold"
                        style={{ color: theme.palette.text.secondary }}
                     />
                  </IconButton>
               </Stack>
            </Fade>

            {/* 📝 Editable Input (Animated) */}
            <motion.div
               layout
               transition={{ type: "spring", stiffness: 300, damping: 25 }}
               style={{
                  flexGrow: 1,
                  display: "flex",
                  justifyContent: "center",
               }}
            >
               <Box
                  ref={ref}
                  contentEditable={!!user.id}
                  suppressContentEditableWarning
                  onInput={handleInput}
                  onKeyDown={handleKeyDown}
                  onFocus={(e) => {
                     setFullField(true);
                     e.target.innerHTML = messageHTML;
                  }}
                  onBlur={(e) => {
                     setFullField(false);
                     // The slash popup never takes focus, so
                     // any blur is a real focus loss — close it.
                     setSlashQuery(null);
                     e.target.innerHTML =
                        messageHTML.length >= 7
                           ? isSmDown
                              ? messageHTML.slice(0, 7) + "..."
                              : messageHTML.slice(0, 30) + "..."
                           : messageHTML;
                  }}
                  sx={{
                     flex: 1,
                     minHeight: 40,
                     maxHeight: 120,
                     overflowY: "auto",
                     padding: isSmDown ? "10px 14px" : "8px 14px",
                     borderRadius: 25,
                     outline: "none",
                     wordBreak: "break-word",
                     backgroundColor: alpha(
                        theme.palette.background.default,
                        0.9
                     ),
                     color: theme.palette.text.primary,
                     fontSize: 15,
                     lineHeight: 1.4,
                     transition: "all 0.3s ease",
                     width: fullField && isSmDown ? "100%" : "auto",
                     border: 1,
                     borderColor: "transparent",
                     "&:empty:before": {
                        content: isSmDown ? '"Message"' : '"Type a message..."',
                        color: theme.palette.text.disabled,
                     },
                     "&:focus": !user.id
                        ? {}
                        : {
                             backgroundColor: theme.palette.background.paper,
                             border: `1px solid ${alpha(
                                theme.palette.primary.main,
                                0.5
                             )}`,
                             boxShadow: `0 0 0 2px ${alpha(
                                theme.palette.primary.main,
                                0.15
                             )}`,
                             borderRadius: 1,
                          },
                  }}
               />
            </motion.div>

            {/* 😀 & 🚀 Buttons */}
            <Stack direction="row" alignItems="center" spacing={0.5}>
               <IconButton
                  size="small"
                  onClick={(e) =>
                     emojiAnchor
                        ? setEmojiAnchor(null)
                        : setEmojiAnchor(e.currentTarget)
                  }
                  disabled={!user.id}
               >
                  <Icon
                     size="small"
                     icon="eva:smiling-face-fill"
                     style={{ color: theme.palette.text.secondary }}
                  />
               </IconButton>
               <IconButton
                  size="small"
                  onClick={(e) =>
                     qrAnchor ? setQrAnchor(null) : setQrAnchor(e.currentTarget)
                  }
                  disabled={!user.id}
                  title="Quick replies"
               >
                  <Icon
                     size="small"
                     icon="solar:bolt-bold"
                     style={{ color: theme.palette.text.secondary }}
                  />
               </IconButton>
               {chatPrefs.showSendButton && (
                  <IconButton size="small" disabled={!user.id} onClick={submitMessage}>
                     <SendIcon />
                  </IconButton>
               )}
            </Stack>
         </Stack>

         {/* 🌐 Universal Emoji Picker (CustomPopover works for both desktop + mobile) */}
         <CustomPopover
            anchorEl={emojiAnchor}
            onClose={() => setEmojiAnchor(null)}
            anchorOrigin={{
               vertical: "top",
               horizontal: isSmDown ? "center" : "right",
            }}
            transformOrigin={{
               vertical: "bottom",
               horizontal: isSmDown ? "center" : "right",
            }}
            sx={{
               p: 0,
               overflow: "auto",
               width: {
                  xs: 320,
                  sm: 350,
               },
               maxHeight: 400,
               "& aside": {
                  backgroundColor: "transparent !important",
                  boxShadow: theme.shadows[4],
                  borderRadius: 2,
                  width: "100%",
               },
               "& aside .epr-header > div": {
                  p: isSmDown ? "6px!important" : 1,
               },
               "& aside .epr-emoji-category-label": {
                  height: isSmDown ? "30px!important" : 40,
                  paddingRight: "0px!important",
               },
            }}
         >
            <EmojiPicker
               onEmojiClick={(e) => {
                  handleEmojiClick(e);
                  setEmojiAnchor(null);
               }}
               theme={theme.palette.mode === "dark" ? Theme.DARK : Theme.LIGHT}
               emojiStyle={EmojiStyle.GOOGLE}
               skinTonesDisabled
               lazyLoadEmojis
               width={isSmDown ? 320 : 350}
               height={400}
               previewConfig={{
                  showPreview: false,
               }}
            />
         </CustomPopover>

         {/* ⚡ Quick Replies (Phase B) — saved in Settings →
             Chat; clicking one inserts it into the composer. */}
         <CustomPopover
            anchorEl={qrAnchor}
            onClose={() => {
               setQrAnchor(null);
               setQrQuery("");
            }}
            anchorOrigin={{
               vertical: "top",
               horizontal: isSmDown ? "center" : "right",
            }}
            transformOrigin={{
               vertical: "bottom",
               horizontal: isSmDown ? "center" : "right",
            }}
            sx={{ p: 1, width: { xs: 300, sm: 320 }, maxHeight: 360, overflowY: "auto" }}
         >
            <Stack spacing={1}>
               <TextField
                  size="small"
                  fullWidth
                  placeholder="Search quick replies…"
                  value={qrQuery}
                  onChange={(e) => setQrQuery(e.target.value)}
               />
               {qrLoading ? (
                  <Stack
                     direction="row"
                     spacing={1.5}
                     alignItems="center"
                     sx={{ px: 1, py: 1 }}
                  >
                     <CircularProgress size={18} />
                     <Typography variant="body2" color="text.secondary">
                        Loading quick replies…
                     </Typography>
                  </Stack>
               ) : qrError ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="error">
                        {qrError}
                     </Typography>
                     <Button
                        size="small"
                        sx={{ mt: 0.5 }}
                        onClick={() => void qrRefresh()}
                     >
                        Retry
                     </Button>
                  </Box>
               ) : quickReplies.length === 0 ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="text.secondary">
                        No quick replies yet.
                     </Typography>
                  </Box>
               ) : visibleReplies.length === 0 ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="text.secondary">
                        No quick replies match your search.
                     </Typography>
                  </Box>
               ) : (
               <Stack spacing={0.5}>
                  {visibleReplies.map((q) => (
                     <Box
                        key={q.id}
                        onClick={() => insertQuickReply(q.text)}
                        sx={{
                           px: 1.5,
                           py: 1,
                           borderRadius: 1,
                           cursor: "pointer",
                           "&:hover": {
                              bgcolor: alpha(theme.palette.primary.main, 0.08),
                           },
                        }}
                     >
                        {q.title && (
                           <Typography variant="subtitle2" fontWeight={600} noWrap>
                              {q.title}
                           </Typography>
                        )}
                        <Typography variant="body2" color="text.secondary" noWrap>
                           {q.text}
                        </Typography>
                     </Box>
                  ))}
               </Stack>
               )}
            </Stack>
         </CustomPopover>

         {/* ⌨️ Slash Quick Replies (Phase A) — suggestions for
             the active "/" token in the editor. A Popper (not
             a Popover): it never takes focus, so the editor
             keeps its caret and all keys keep flowing to the
             editor's keydown handler. Mouse selection uses
             onMouseDown + preventDefault for the same reason —
             the editor never blurs, so the saved caret and the
             long-draft content are never at risk. */}
         <Popper
            open={slashQuery !== null}
            anchorEl={ref.current}
            placement="top-start"
            sx={{ zIndex: 1300 }}
            modifiers={[{ name: "offset", options: { offset: [0, 8] } }]}
         >
            <Paper
               elevation={8}
               sx={{
                  width: { xs: 300, sm: 320 },
                  maxHeight: 360,
                  overflowY: "auto",
                  p: 1,
               }}
            >
               {qrLoading ? (
                  <Stack
                     direction="row"
                     spacing={1.5}
                     alignItems="center"
                     sx={{ px: 1, py: 1 }}
                  >
                     <CircularProgress size={18} />
                     <Typography variant="body2" color="text.secondary">
                        Loading quick replies…
                     </Typography>
                  </Stack>
               ) : qrError ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="error">
                        {qrError}
                     </Typography>
                     <Button
                        size="small"
                        sx={{ mt: 0.5 }}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void qrRefresh()}
                     >
                        Retry
                     </Button>
                  </Box>
               ) : quickReplies.length === 0 ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="text.secondary">
                        No quick replies yet.
                     </Typography>
                  </Box>
               ) : slashItems.length === 0 ? (
                  <Box sx={{ px: 1, py: 1 }}>
                     <Typography variant="body2" color="text.secondary">
                        No quick replies match your search.
                     </Typography>
                  </Box>
               ) : (
                  <Stack spacing={0.5}>
                     {slashItems.map((q, i) => (
                        <Box
                           key={q.id}
                           data-slash-active={i === slashIndex}
                           aria-selected={i === slashIndex}
                           onMouseDown={(e) => {
                              e.preventDefault();
                              insertSlashReply(q);
                           }}
                           onMouseEnter={() => setSlashIndex(i)}
                           sx={{
                              px: 1.5,
                              py: 1,
                              borderRadius: 1,
                              cursor: "pointer",
                              bgcolor:
                                 i === slashIndex
                                    ? alpha(theme.palette.primary.main, 0.12)
                                    : "transparent",
                              "&:hover": {
                                 bgcolor: alpha(theme.palette.primary.main, 0.08),
                              },
                           }}
                        >
                           {q.title && (
                              <Typography variant="subtitle2" fontWeight={600} noWrap>
                                 {q.title}
                              </Typography>
                           )}
                           <Typography variant="body2" color="text.secondary" noWrap>
                              {q.text}
                           </Typography>
                        </Box>
                     ))}
                  </Stack>
               )}
            </Paper>
         </Popper>
      </>
   );
};

export default Writing;
