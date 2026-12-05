/**
 * Quick Replies — client store for the server-backed list.
 *
 * One module-level cache shared by every consumer (Settings →
 * Chat management and the chat composer's popover), following
 * the same subscribe/notify shape as chatPrefs: the first hook
 * mount fetches GET /api/chat/quick-replies; management calls
 * (Admin only — the API enforces it) replace the cache with
 * the list the server returns, so every open view stays in
 * sync without refetching.
 */

import { useEffect, useState } from "react";
import type { QuickReply } from "./quickReplies";

export interface QuickRepliesState {
   replies: QuickReply[];
   loading: boolean;
   error: string | null;
}

const API_URL = "/api/chat/quick-replies";

let state: QuickRepliesState = { replies: [], loading: false, error: null };
let started = false;
let inFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(next: QuickRepliesState) {
   state = next;
   listeners.forEach((fn) => fn());
}

function subscribe(callback: () => void): () => void {
   listeners.add(callback);
   return () => {
      listeners.delete(callback);
   };
}

async function fetchList(): Promise<void> {
   if (inFlight) return inFlight;
   emit({ ...state, loading: true, error: null });
   inFlight = (async () => {
      try {
         const res = await fetch(API_URL);
         if (!res.ok) throw new Error(`HTTP ${res.status}`);
         const data = await res.json();
         const replies = Array.isArray(data?.quickReplies)
            ? (data.quickReplies as QuickReply[])
            : [];
         emit({ replies, loading: false, error: null });
      } catch {
         emit({
            ...state,
            loading: false,
            error: "Could not load quick replies.",
         });
      } finally {
         inFlight = null;
      }
   })();
   return inFlight;
}

/** (Re)load the list from the server. */
export function refreshQuickReplies(): Promise<void> {
   started = true;
   return fetchList();
}

async function mutate(
   method: "POST" | "PUT" | "DELETE",
   body: unknown,
): Promise<{ ok: boolean; message?: string }> {
   try {
      const res = await fetch(API_URL, {
         method,
         headers: { "Content-Type": "application/json" },
         body: JSON.stringify(body ?? {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
         return {
            ok: false,
            message:
               typeof data?.message === "string"
                  ? data.message
                  : "Something went wrong. Please try again.",
         };
      }
      if (Array.isArray(data?.quickReplies)) {
         emit({
            replies: data.quickReplies as QuickReply[],
            loading: false,
            error: null,
         });
      } else {
         await fetchList();
      }
      return { ok: true };
   } catch {
      return { ok: false, message: "Network error. Please try again." };
   }
}

export function createQuickReply(input: {
   title: string;
   text: string;
}): Promise<{ ok: boolean; message?: string }> {
   return mutate("POST", input);
}

export function updateQuickReply(
   id: string,
   input: { title: string; text: string },
): Promise<{ ok: boolean; message?: string }> {
   return mutate("PUT", { id, ...input });
}

export function deleteQuickReplyById(
   id: string,
): Promise<{ ok: boolean; message?: string }> {
   return mutate("DELETE", { id });
}

/** React hook: the shared quick-reply list + load state. */
export function useQuickReplies(): QuickRepliesState & {
   refresh: () => Promise<void>;
} {
   const [snapshot, setSnapshot] = useState<QuickRepliesState>(state);
   useEffect(() => subscribe(() => setSnapshot(state)), []);
   useEffect(() => {
      if (!started) {
         started = true;
         void fetchList();
      }
   }, []);
   return { ...snapshot, refresh: refreshQuickReplies };
}
