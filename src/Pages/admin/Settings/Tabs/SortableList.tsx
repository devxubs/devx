"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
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
 * an elevated style, and the OTHER rows glide out of the way
 * in real time (a ~200ms transform transition) so the
 * insertion position is visible during the drag. On release
 * the drop is applied through the SAME move helpers the
 * up/down buttons use — so both methods always write the same
 * order through the same settings save flow — and the dragged
 * row settles into its slot on the same glide, with no jump.
 * The scroll container auto-scrolls when the pointer nears
 * its top/bottom edge mid-drag. The up/down buttons (and
 * arrow keys on a focused grip) remain a fully usable
 * keyboard alternative.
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
   /** Latest clamped pointer travel of the dragged row. */
   dy: number;
   /** Last pointer Y seen (moves are coalesced per frame). */
   lastClientY: number;
   startY: number;
   startScrollTop: number;
   container: HTMLElement;
   /** Container rect cached at drag start (the modal does not
       move mid-drag), so moves need no layout reads. */
   rect: DOMRect;
   tops: number[];
   heights: number[];
   /** Dragged row height + the list gap: the distance a
       bystander row shifts when it moves one slot. */
   slotSize: number;
   /** Pending animation-frame callback, if any. */
   rafId: number | null;
}

interface SettleState {
   /** List position the dragged row settles into. */
   index: number;
   dy: number;
   animate: boolean;
}

// Bystander rows glide to their live positions and the
// dragged row settles into its slot on the same ~200ms
// ease-out curve, per the shared animation spec.
const GLIDE_TRANSITION = "transform 200ms cubic-bezier(0.2, 0, 0, 1)";

export function useDragSort({
   containerRef,
   onMoveTo,
}: {
   containerRef: React.RefObject<HTMLElement | null>;
   onMoveTo: (from: number, to: number) => void;
}) {
   const [dragIndex, setDragIndex] = useState<number | null>(null);
   const [dropIndex, setDropIndex] = useState<number | null>(null);
   const [targetPos, setTargetPos] = useState(0);
   const [orderState, setOrderState] = useState<number[]>([]);
   const [slotSize, setSlotSize] = useState(0);
   const [settle, setSettle] = useState<SettleState | null>(null);
   const rowsRef = useRef(new Map<number, HTMLElement>());
   const sessionRef = useRef<DragSession | null>(null);
   const settleIdRef = useRef(0);

   const registerRow = (index: number) => (node: HTMLElement | null) => {
      if (node) rowsRef.current.set(index, node);
      else rowsRef.current.delete(index);
   };

   // Performance model: a drag produces NO React state updates
   // per pointer event. Pointer moves only record the latest
   // Y; a single requestAnimationFrame per frame then (a)
   // applies edge auto-scroll, (b) recomputes travel/drop
   // position from geometry cached at drag start — no layout
   // reads — and (c) writes the dragged row's transform
   // DIRECTLY to its DOM node as a GPU-friendly translate3d,
   // bypassing React entirely. React state changes only when
   // the drop position actually changes (a handful of times
   // per drag), which is what re-renders the bystander rows
   // into their glided positions.
   const computeDrag = (session: DragSession) => {
      const container = session.container;
      // Edge auto-scroll so long lists can be reordered in
      // one gesture (one step per frame).
      if (session.lastClientY < session.rect.top + 44) container.scrollTop -= 12;
      else if (session.lastClientY > session.rect.bottom - 44) container.scrollTop += 12;

      const travel =
         session.lastClientY - session.startY +
         (container.scrollTop - session.startScrollTop);
      const from = session.fromPos;
      // Travel is clamped so the dragged row's CENTER can
      // reach the outer edge of the first/last row (half a
      // row past its center). Clamping at the end rows'
      // centers instead would make the first/last drop
      // positions unreachable: the drop test counts rows
      // whose center is strictly above the dragged center.
      const minTravel =
         session.tops[0] - session.tops[from] - session.heights[from] / 2;
      const last = session.tops.length - 1;
      const maxTravel =
         session.tops[last] + session.heights[last] -
         (session.tops[from] + session.heights[from]) +
         session.heights[from] / 2;
      const dy = Math.max(minTravel, Math.min(maxTravel, travel));
      const center = session.tops[from] + session.heights[from] / 2 + dy;
      let target = 0;
      session.tops.forEach((top, j) => {
         if (j !== from && top + session.heights[j] / 2 < center) target += 1;
      });
      session.dy = dy;
      if (target !== session.targetPos) {
         session.targetPos = target;
         setTargetPos(target);
         setDropIndex(session.order[target]);
      }
      const node = rowsRef.current.get(session.fromItem);
      if (node) {
         node.style.transform = `translate3d(0, ${dy}px, 0)`;
      }
   };

   const scheduleFrame = (session: DragSession) => {
      if (session.rafId !== null) return;
      session.rafId = requestAnimationFrame(() => {
         session.rafId = null;
         if (sessionRef.current === session) computeDrag(session);
      });
   };

   const endSession = (apply: boolean) => {
      const session = sessionRef.current;
      if (!session) return;
      // Settle from the freshest pointer position even if its
      // frame has not run yet.
      if (session.rafId !== null) {
         cancelAnimationFrame(session.rafId);
         session.rafId = null;
      }
      computeDrag(session);
      sessionRef.current = null;
      const moved = apply && session.targetPos !== session.fromPos;
      // Where the dragged row visually is, relative to the
      // natural top of the slot it ends in — it starts its
      // settle exactly there, so the drop has no jump.
      const settleDy = moved
         ? session.dy -
            (session.tops[session.targetPos] - session.tops[session.fromPos])
         : session.dy;
      const settleIndex = moved ? session.targetPos : session.fromPos;
      if (moved) {
         onMoveTo(session.fromItem, session.order[session.targetPos]);
      }
      setDragIndex(null);
      setDropIndex(null);
      setTargetPos(0);
      setOrderState([]);
      setSlotSize(0);
      // Settle in two phases: first render the row at its
      // current visual offset with no transition (batched with
      // the reorder, so nothing jumps), then flip on the glide
      // and let it ease to rest.
      const id = ++settleIdRef.current;
      setSettle({ index: settleIndex, dy: settleDy, animate: false });
      requestAnimationFrame(() => {
         requestAnimationFrame(() => {
            if (settleIdRef.current !== id) return;
            setSettle((s) => (s ? { ...s, dy: 0, animate: true } : s));
         });
      });
      window.setTimeout(() => {
         if (settleIdRef.current === id) setSettle(null);
      }, 300);
   };

   // Drop handoff: the dragged row's transform was written
   // directly to its DOM node during the drag. Once the
   // reorder + settle render commits, clear those inline
   // transforms BEFORE paint (layout effect) so the settle
   // transform from rowSx takes over at the exact same visual
   // position — no stale offset, no flicker.
   useLayoutEffect(() => {
      if (!settle) return;
      rowsRef.current.forEach((node) => {
         if (node.style.transform) node.style.transform = "";
      });
   }, [settle]);

   const handleProps = (index: number) => ({
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
         if (e.pointerType === "mouse" && e.button !== 0) return;
         const container = containerRef.current;
         if (!container) return;
         const indexes = [...rowsRef.current.keys()].sort((a, b) => a - b);
         if (!indexes.includes(index)) return;
         // A new gesture supersedes any settle still running.
         settleIdRef.current += 1;
         setSettle(null);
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
         const fromPos = indexes.indexOf(index);
         let gap = 0;
         if (indexes.length > 1) {
            gap =
               fromPos < indexes.length - 1
                  ? tops[fromPos + 1] - tops[fromPos] - heights[fromPos]
                  : tops[fromPos] - tops[fromPos - 1] - heights[fromPos - 1];
         }
         sessionRef.current = {
            fromItem: index,
            fromPos,
            order: indexes,
            targetPos: fromPos,
            dy: 0,
            lastClientY: e.clientY,
            startY: e.clientY,
            startScrollTop: container.scrollTop,
            container,
            rect: containerRect,
            tops,
            heights,
            slotSize: heights[fromPos] + Math.max(0, gap),
            rafId: null,
         };
         // The dragged row's transform is owned by direct DOM
         // writes from here until the drop handoff.
         const node = rowsRef.current.get(index);
         if (node) node.style.transform = "translate3d(0, 0px, 0)";
         try {
            e.currentTarget.setPointerCapture(e.pointerId);
         } catch {
            /* capture is a progressive enhancement */
         }
         e.preventDefault();
         e.stopPropagation();
         setDragIndex(index);
         setDropIndex(index);
         setTargetPos(fromPos);
         setOrderState(indexes);
         setSlotSize(sessionRef.current.slotSize);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
         const session = sessionRef.current;
         if (!session) return;
         // Record only — all computation and DOM writes are
         // coalesced into one animation frame.
         session.lastClientY = e.clientY;
         scheduleFrame(session);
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

   /** Extra sx for a row at `index` while dragging/settling. */
   const rowSx = (index: number): Record<string, any> => {
      if (settle && index === settle.index) {
         return {
            transform: `translate3d(0, ${settle.dy}px, 0)`,
            position: "relative",
            zIndex: 3,
            bgcolor: "background.paper",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.20)",
            cursor: "grabbing",
            transition: settle.animate ? GLIDE_TRANSITION : "none",
            "&:hover": { bgcolor: "background.paper" },
         };
      }
      if (dragIndex === null) return {};
      if (index === dragIndex) {
         // Elevated dragged-row styling. The transform itself
         // is written directly to the DOM node per animation
         // frame (see the performance note above), so it is
         // deliberately absent here; transition stays "none"
         // so class updates can never animate the tracking.
         return {
            position: "relative",
            zIndex: 3,
            bgcolor: "background.paper",
            boxShadow: "0 8px 24px rgba(0, 0, 0, 0.20)",
            cursor: "grabbing",
            transition: "none",
            "&:hover": { bgcolor: "background.paper" },
         };
      }
      // Live reordering: rows between the dragged row's origin
      // and its current drop position shift one slot toward the
      // origin, gliding on the shared transition — the insertion
      // gap is visible while dragging, not only after release.
      const pos = orderState.indexOf(index);
      const fromPos = orderState.indexOf(dragIndex);
      let shift = 0;
      if (pos !== -1 && fromPos !== -1) {
         if (fromPos < targetPos && pos > fromPos && pos <= targetPos) {
            shift = -slotSize;
         } else if (fromPos > targetPos && pos < fromPos && pos >= targetPos) {
            shift = slotSize;
         }
      }
      return {
         transform: `translate3d(0, ${shift}px, 0)`,
         transition: GLIDE_TRANSITION,
      };
   };

   return { dragIndex, dropIndex, registerRow, handleProps, rowSx };
}
