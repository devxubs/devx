import {
   Stack,
   Typography,
   IconButton,
   useTheme,
   Box,
   alpha,
   Fade,
   Avatar,
} from "@mui/material";
import Icon from "@src/components/Icon";
import {
   PdfIcon,
   AiIcon,
   AudioIcon,
   ExcelIcon,
   PowerPointIcon,
   PsdIcon,
   UnknownIcon,
   WordIcon,
   ZipIcon,
} from "@Icon/files";
import AlertDialog from "@src/components/AlertDialog";
import { useState } from "react";
import { Attachment } from "../handler/chatData";
import ImagePreview from "./ImagePreview";
import VideoPlayer from "./VideoPlayer";
import VoiceMessage from "./VoiceMessage";

import { Emoji, EmojiStyle } from "emoji-picker-react";
import CustomPopover from "@src/components/CustomPopover";
import Attachments from "./Attachments";
import { useChatPrefs } from "@src/lib/chatPrefs";

interface ChatBoxProps {
   id?: any;
   massage: string;
   time: string;
   me: boolean;
   onReply?: () => void;
   type?: "text" | "voice" | "attachments";
   replyTo?: {
      name: string;
      content: string;
   } | null;
   attachments?: Attachment;
   // P2-9: persisted reactions — the full stored map
   // ({ userId: unified }) and the current user's own reaction.
   // When onReact is provided the reaction is controlled by the
   // parent (which persists it through the messages API); without
   // it the bubble falls back to the old local-only behaviour.
   reactions?: Record<string, string> | null;
   myReaction?: string;
   onReact?: (unified: string) => void;
   // Phase B: sender identity for the optional bubble avatar
   // (shown only when the Show Avatars preference is on).
   senderName?: string;
   senderAvatar?: string;
}

const ChatBox = ({
   id,
   massage,
   me,
   time,
   attachments,
   onReply,
   replyTo,
   type,
   reactions,
   myReaction,
   onReact,
   senderName,
   senderAvatar,
}: ChatBoxProps) => {
   const theme = useTheme();
   // Chat Settings (Phase B): compact layout tightens the
   // bubble padding and timestamp spacing; the timestamps
   // and bubble avatars follow their own preferences.
   const { compactLayout, showTimestamps, showAvatars } = useChatPrefs();
   const [deleteChatOpen, setDeleteChatOpen] = useState(false);
   const [showImage, setShowImage] = useState(false);
   const [openReact, setOpenReact] = useState<null | HTMLElement>(null);
   const [localReact, setLocalReact] = useState("");
   const selectedReact = onReact ? myReaction || "" : localReact;
   // Other members' reactions shown as a small cluster next to mine.
   const otherReactions = reactions
      ? Object.entries(reactions)
           .filter(([, unified]) => unified && unified !== selectedReact)
           .map(([, unified]) => unified)
      : [];
   const pickReaction = (unified: string) => {
      setOpenReact(null);
      if (onReact) onReact(unified);
      else setLocalReact(unified === localReact ? "" : unified);
   };

   const attachmentName =
      (attachments && (attachments.name || "").split(".")) || [];

   return (
      <Stack
         direction="row"
         spacing={1}
         alignItems="flex-start"
         justifyContent={me ? "flex-end" : "flex-start"}
      >
         {!me && showAvatars && (
            <Avatar
               src={senderAvatar || undefined}
               sx={{ width: 28, height: 28, mt: 2.25, fontSize: 12 }}
            >
               {(senderName || "?").charAt(0).toUpperCase()}
            </Avatar>
         )}
         <Stack alignItems={me ? "flex-end" : "flex-start"} sx={{ minWidth: 0 }}>
         {/* Timestamp */}
         {showTimestamps && (
            <Typography
               variant="caption"
               fontSize={11}
               color="textSecondary"
               sx={{ mb: compactLayout ? 0.25 : 0.5 }}
            >
               {time}
            </Typography>
         )}

         {/* Message Bubble */}
         <Stack
            spacing={0.3}
            width="fit-content"
            maxWidth={{ xs: "90%", md: "70%" }}
            pb={0.5}
            alignItems={me ? "flex-end" : "flex-start"}
            sx={{
               "&:hover + .chat-box-action": {
                  visibility: "visible",
                  opacity: 1,
               },
            }}
         >
            {/* Replying To */}
            {replyTo && (
               <Stack
                  px={1.5}
                  py={1}
                  spacing={0.3}
                  borderRadius={1}
                  bgcolor={alpha(theme.palette.grey[500], 0.2)}
                  width={"fit-content"}
                  borderLeft={4}
                  borderColor={"primary.main"}
               >
                  <Typography
                     variant="caption"
                     color="textSecondary"
                     fontWeight={600}
                  >
                     Replying to {replyTo.name}
                  </Typography>
                  <Typography
                     variant="body2"
                     color="textSecondary"
                     noWrap
                     sx={{ maxWidth: "100%" }}
                  >
                     {replyTo.content}
                  </Typography>
               </Stack>
            )}

            {/* Main Message */}
            <Stack
               px={type === "attachments" || type === "voice" ? 0 : 1.5}
               py={type === "attachments" || type === "voice" ? 0 : compactLayout ? 0.5 : 1}
               spacing={attachments?.url ? 1 : 0.5}
               alignItems={me ? "flex-end" : "flex-start"}
               width={"fit-content"}
               bgcolor={
                  type === "attachments"
                     ? "transparent"
                     : type === "voice"
                     ? alpha(theme.palette.primary.main, 0.4)
                     : me
                     ? theme.palette.primary.main
                     : theme.palette.grey[700]
               }
               borderRadius={1.5}
               sx={{
                  position: "relative",
                  ...(type !== "voice" &&
                     (me
                        ? { borderBottomRightRadius: 0 }
                        : { borderBottomLeftRadius: 0 })),
                  color: me
                     ? theme.palette.primary.contrastText
                     : theme.palette.text.primary,
               }}
            >
               {/* Message Text */}
               {type === "text" && (
                  <Typography variant="body2">{massage}</Typography>
               )}

               {/* Attachments */}
               {attachments && type === "attachments" && (
                  <Stack spacing={1} mt={0.5}>
                     <Fade in={showImage}>
                        <Stack>
                           <ImagePreview
                              attachments={{
                                 url: Array.isArray(attachments.url)
                                    ? attachments.url[0]
                                    : attachments.url,
                              }}
                              onClose={() => {
                                 setShowImage(false);
                              }}
                              close={showImage}
                           />
                        </Stack>
                     </Fade>

                     {attachments.type === "image" ? (
                        <Box
                           component="img"
                           src={attachments.url as string}
                           onClick={() => setShowImage(true)}
                           sx={{
                              width: "100%",
                              maxWidth: 300,
                              borderRadius: 1,
                              objectFit: "cover",
                           }}
                        />
                     ) : attachments.type === "video" ? (
                        <VideoPlayer url={attachments.url} />
                     ) : (
                        <Attachments
                           attachments={attachments}
                           attachmentName={attachmentName}
                        />
                     )}
                     {/* P2-9: a message can carry text WITH its
                         attachment — show the caption too. */}
                     {massage && (
                        <Typography variant="body2" color="textPrimary">
                           {massage}
                        </Typography>
                     )}
                  </Stack>
               )}

               {/* Voice */}
               {type === "voice" && (
                  <VoiceMessage
                     url={attachments?.url as string}
                     name={attachments?.name || ""}
                  />
               )}
               {/* Reaction — P2-9: persisted reactions render from
                   the stored map: the current user's reaction plus
                   one badge per distinct reaction from others. */}
               {(selectedReact || otherReactions.length > 0) && (
                  <Stack
                     direction="row"
                     spacing={0.3}
                     sx={{ position: "absolute", bottom: -10, right: 0 }}
                  >
                     {Array.from(
                        new Set(
                           [selectedReact, ...otherReactions].filter(Boolean),
                        ),
                     ).map((unified) => (
                        <Stack
                           key={unified}
                           alignItems={"center"}
                           justifyContent={"center"}
                           sx={{
                              bgcolor: theme.palette.background.default,
                              width: 20,
                              height: 20,
                              borderRadius: "50%",
                           }}
                        >
                           <Emoji
                              unified={unified}
                              emojiStyle={EmojiStyle.GOOGLE}
                              size={15}
                           />
                        </Stack>
                     ))}
                  </Stack>
               )}
            </Stack>
         </Stack>

         {/* Hover Actions */}
         <Stack
            direction="row"
            alignItems="center"
            justifyContent={me ? "flex-end" : "flex-start"}
            className="chat-box-action"
            sx={{
               visibility: openReact ? "visible" : "hidden",
               opacity: openReact ? 1 : 0,
               transition: "opacity 0.3s ease-in-out",
               "&:hover": { visibility: "visible", opacity: 1 },
            }}
         >
            <IconButton size="small" onClick={onReply}>
               <Icon
                  size="small"
                  icon="solar:reply-bold"
                  style={{
                     width: 16,
                     height: 16,
                  }}
               />
            </IconButton>
            {/* <em-emoji id="+1" size="2em"></em-emoji> */}
            <CustomPopover
               anchorEl={openReact}
               onClose={() => setOpenReact(null)}
               anchorOrigin={{ horizontal: "right", vertical: "top" }}
               transformOrigin={{ horizontal: "right", vertical: "bottom" }}
            >
               <Stack spacing={0.5} direction={"row"}>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("2764-fe0f")}
                  >
                     <Emoji
                        unified={"2764-fe0f"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("1f606")}
                  >
                     <Emoji
                        unified={"1f606"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("1f62e")}
                  >
                     <Emoji
                        unified={"1f62e"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("1f622")}
                  >
                     <Emoji
                        unified={"1f622"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("1f621")}
                  >
                     <Emoji
                        unified={"1f621"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
                  <IconButton
                     size="small"
                     onClick={() => pickReaction("1f44d")}
                  >
                     <Emoji
                        unified={"1f44d"}
                        size={20}
                        emojiStyle={EmojiStyle.GOOGLE}
                     />
                  </IconButton>
               </Stack>
            </CustomPopover>
            <IconButton
               size="small"
               onClick={(e) => {
                  setOpenReact(e.currentTarget);
               }}
            >
               <Icon
                  size="small"
                  icon="eva:smiling-face-fill"
                  style={{
                     width: 16,
                     height: 16,
                  }}
               />
            </IconButton>
            <IconButton size="small" onClick={() => setDeleteChatOpen(true)}>
               <Icon
                  size="small"
                  icon="solar:trash-bin-trash-bold"
                  style={{
                     width: 16,
                     height: 16,
                  }}
               />
            </IconButton>

            <AlertDialog
               open={deleteChatOpen}
               onClose={() => setDeleteChatOpen(false)}
               type="delete"
               title={`Are you sure you want to delete this ${
                  attachments ? attachments?.type : "chat"
               }?`}
            />
         </Stack>
         </Stack>
      </Stack>
   );
};

export default ChatBox;
