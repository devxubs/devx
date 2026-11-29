"use client";

import React, { useRef, useState } from "react";
import { Box, IconButton, Stack, Tooltip } from "@mui/material";
import Icon from "@src/components/Icon";

/**
 * Shared building blocks for the Settings editor modals
 * (Order Display + Payment Methods): the modal surface/scroll
 * presentation, the bordered row treatment, the up/down move
 * buttons, and pointer-based drag-and-drop sorting.
 *
 * Drag-and-drop is implemented on Pointer Events (mouse,
 * touch and pen through one code path) with NO new dependency:
 * only the grip handle starts a drag (the handle carries
 * `touch-action: none`, so a touch drag never scrolls the list
 * from the handle), the dragged row follows the pointer with
 * an elevated style, and on release the drop index is applied
 * through the SAME move helpers the up/down buttons use — so
 * both methods always write the same order through the same
 * settings save flow. The scroll container auto-scrolls when
 * the pointer nears its top/bottom edge mid-drag. The up/down
 * buttons (and arrow keys on a focused grip) remain a fully
 * usable keyboard alternative.
 */

// ── Modal presentation (shared by the editor modals) ────────
// The surface is capped to the viewport and laid out as a flex
// column, so the CustomModal title row and the modal footer
// stay fixed while only the row list scrolls. Width comes from
// the "md" size token (640px).
export const MODAL_SURFACE_SX = {
   maxHeight: "calc(100vh - 48px)",
   display: "flex",
   flexDirection: "column",
   overflow: "hidden",
} as const;

// The scrollable row region inside each modal.
export const MODAL_SCROLL_SX = {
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

// One sortable row: compact, subtle border, gentle hover. The
// left padding is exactly 8px so the drag grip sits at the
// row's left edge per the shared layout spec (grip 32px, then
// an 8px gap to the item name via the row's stack spacing).
export const MODAL_ROW_SX = {
   pl: 1,
   pr: 1.5,
   py: 0.75,
   border: 1,
   borderColor: "divider",
   borderRadius: "8px",
   transition: "background-color 0.15s ease",
   "&:hover": { bgcolor: "action.hover" },
} as const;

// ── Order helpers (the single source both sorting methods use) ──

/** Swap an item with its neighbour (the up/down buttons). */
export function moveItem<T>(list: T[], index: number, delta: number): T[] {
   const next = [...list];
   const target = index + delta;
   if (target < 0 || target >= next.length) return list;
   [next[index], next[target]] = [next[target], next[index]];
   return next;
}

/** Move an item to an absolute position (drag-and-drop). */
export function moveItemTo<T>(list: T[], from: number, to: number): T[] {
   if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) {
      return list;
   }
   const next = [...list];
   const [item] = next.splice(from, 1);
   next.splice(to, 0, item);
   return next;
}

// ── Up/down buttons (unchanged shared control) ──────────────

export function MoveButtons({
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

// ── Drag grip handle ────────────────────────────────────────
// Exactly 32×32px with an 18×18px six-dot glyph (inline SVG,
// so the size is exact and independent of the icon font).
// Subtle neutral by default, the Settings hover treatment on
// hover, grab/grabbing cursors.
export function GripHandle({
   label,
   dragging,
   ...handlers
}: {
   label: string;
   dragging?: boolean;
} & React.HTMLAttributes<HTMLDivElement>) {
   return (
      <Box
         role="button"
         tabIndex={0}
         aria-label={label}
         title={label}
         {...handlers}
         sx={{
            width: 32,
            height: 32,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "8px",
            color: "text.secondary",
            cursor: dragging ? "grabbing" : "grab",
            touchAction: "none",
            userSelect: "none",
            WebkitUserSelect: "none",
            transition: "color 0.15s ease, background-color 0.15s ease",
            "&:hover": { color: "text.primary", bgcolor: "action.hover" },
            "&:focus-visible": { color: "text.primary", bgcolor: "action.hover" },
         }}
      >
         <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
            <circle cx="6" cy="3.5" r="1.7" fill="currentColor" />
            <circle cx="12" cy="3.5" r="1.7" fill="currentColor" />
            <circle cx="6" cy="9" r="1.7" fill="currentColor" />
            <circle cx="12" cy="9" r="1.7" fill="currentColor" />
            <circle cx="6" cy="14.5" r="1.7" fill="currentColor" />
            <circle cx="12" cy="14.5" r="1.7" fill="currentColor" />
         </svg>
      </Box>
   );
}

// ── Pointer drag-sort hook ──────────────────────────────────

interface DragSession {
   /** Item index being dragged, and its position in list order. */
   fromItem: number;
   fromPos: number;
   /** Item indexes in current list order (position → item). */
   order: number[];
   /** Latest drop position (in list-order positions). */
   targetPos: number;
   startY: number;
   startScrollTop: number;
   container: HTMLElement;
   tops: number[];
   heights: number[];
}

export function useDragSort({
   containerRef,
   onMoveTo,
}: {
   containerRef: React.RefObject<HTMLElement | null>;
   onMoveTo: (from: number, to: number) => void;
}) {
   const [dragIndex, setDragIndex] = useState<number | null>(null);
   const [dropIndex, setDropIndex] = useState<number | null>(null);
   const [dragDy, setDragDy] = useState(0);
   const rowsRef = useRef(new Map<number, HTMLElement>());
   const sessionRef = useRef<DragSession | null>(null);

   const registerRow = (index: number) => (node: HTMLElement | null) => {
      if (node) rowsRef.current.set(index, node);
      else rowsRef.current.delete(index);
   };

   const endSession = (apply: boolean) => {
      const session = sessionRef.current;
      if (session && apply && session.targetPos !== session.fromPos) {
         onMoveTo(session.fromItem, session.order[session.targetPos]);
      }
      sessionRef.current = null;
      setDragIndex(null);
      setDropIndex(null);
      setDragDy(0);
   };

   const handleProps = (index: number) => ({
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
         if (e.pointerType === "mouse" && e.button !== 0) return;
         const container = containerRef.current;
         if (!container) return;
         const indexes = [...rowsRef.current.keys()].sort((a, b) => a - b);
         if (!indexes.includes(index)) return;
         const containerRect = container.getBoundingClientRect();
         const tops: number[] = [];
         const heights: number[] = [];
         indexes.forEach((i) => {
            const rect = rowsRef.current.get(i)!.getBoundingClientRect();
            tops.push(rect.top - containerRect.top + container.scrollTop);
            heights.push(rect.height);
         });
         // Geometry is captured in list order; the session works
         // with POSITIONS in that order, mapped back to item
         // indexes at drop time.
         sessionRef.current = {
            fromItem: index,
            fromPos: indexes.indexOf(index),
            order: indexes,
            targetPos: indexes.indexOf(index),
            startY: e.clientY,
            startScrollTop: container.scrollTop,
            container,
            tops,
            heights,
         };
         try {
            e.currentTarget.setPointerCapture(e.pointerId);
         } catch {
            /* capture is a progressive enhancement */
         }
         e.preventDefault();
         e.stopPropagation();
         setDragIndex(index);
         setDropIndex(index);
         setDragDy(0);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
         const session = sessionRef.current;
         if (!session) return;
         const container = session.container;
         // Edge auto-scroll so long lists can be reordered in
         // one gesture.
         const rect = container.getBoundingClientRect();
         if (e.clientY < rect.top + 44) container.scrollTop -= 12;
         else if (e.clientY > rect.bottom - 44) container.scrollTop += 12;

         const travel =
            e.clientY - session.startY + (container.scrollTop - session.startScrollTop);
         const from = session.fromPos;
         const minTravel = session.tops[0] - session.tops[from];
         const last = session.tops.length - 1;
         const maxTravel =
            session.tops[last] + session.heights[last] -
            (session.tops[from] + session.heights[from]);
         const dy = Math.max(minTravel, Math.min(maxTravel, travel));
         const center = session.tops[from] + session.heights[from] / 2 + dy;
         let target = 0;
         session.tops.forEach((top, j) => {
            if (j !== from && top + session.heights[j] / 2 < center) target += 1;
         });
         session.targetPos = target;
         setDragDy(dy);
         setDropIndex(session.order[target]);
      },
      onPointerUp: () => endSession(true),
      onPointerCancel: () => endSession(false),
      onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
         if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const to = index + (e.key === "ArrowUp" ? -1 : 1);
            onMoveTo(index, to);
         }
      },
   });

   /** Extra sx for a row at `index` while a drag is active. */
   const rowSx = (index: number): Record<string, any> => {
      if (dragIndex === null) return {};
      if (index === dragIndex) {
         return {
            transform: `translateY(${dragDy}px)`,
            position: "relative",
            zIndex: 3,
            bgcolor: "background.paper",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.20)",
            cursor: "grabbing",
            transition: "none",
            "&:hover": { bgcolor: "background.paper" },
         };
      }
      if (index === dropIndex) {
         return { borderColor: "primary.main" };
      }
      return {};
   };

   return { dragIndex, dropIndex, registerRow, handleProps, rowSx };
}
