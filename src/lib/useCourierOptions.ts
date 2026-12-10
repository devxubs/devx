"use client";

import { useEffect, useState } from "react";
import { MANUAL_COURIER_NAMES } from "@src/lib/courierSubmission";

// Shared courier selection options (Phase B), loaded from the
// minimal GET /api/courier/options endpoint by every courier
// picker: bulk assignment, order create, Quick Edit.
//
// Safe fallback contract: manual courier names are available
// immediately and on any fetch failure, so assignment is never
// blocked. API providers start EMPTY and only appear when the
// server confirms they are configured — availability is never
// invented client-side.

export interface CourierOptionsState {
   apiProviders: { provider: string; label: string }[];
   manualCouriers: string[];
   defaultCourierName: string | null;
   defaultCourierStatus: string | null;
   liveBookingEnabled: boolean;
   moduleEnabled: boolean;
   defaultCourierNote: string | null;
   defaultCodChargePercent: number | null;
   defaultParcelWeightKg: number | null;
   bookableProviders: string[];
   loading: boolean;
   error: boolean;
}

const FALLBACK: CourierOptionsState = {
   apiProviders: [],
   manualCouriers: [...MANUAL_COURIER_NAMES],
   defaultCourierName: null,
   defaultCourierStatus: null,
   liveBookingEnabled: false,
   moduleEnabled: true,
   defaultCourierNote: null,
   defaultCodChargePercent: null,
   defaultParcelWeightKg: null,
   bookableProviders: [],
   loading: true,
   error: false,
};

export function useCourierOptions(): CourierOptionsState {
   const [state, setState] = useState<CourierOptionsState>(FALLBACK);

   useEffect(() => {
      let cancelled = false;
      (async () => {
         try {
            const res = await fetch("/api/courier/options");
            if (!res.ok) throw new Error("options failed");
            const data = await res.json();
            if (cancelled) return;
            setState({
               apiProviders: Array.isArray(data?.apiProviders)
                  ? data.apiProviders.filter(
                       (p: any) =>
                          p && typeof p.provider === "string" &&
                          typeof p.label === "string",
                    )
                  : [],
               manualCouriers:
                  Array.isArray(data?.manualCouriers) &&
                  data.manualCouriers.length > 0
                     ? data.manualCouriers.map(String)
                     : [...MANUAL_COURIER_NAMES],
               defaultCourierName:
                  typeof data?.defaultCourierName === "string"
                     ? data.defaultCourierName
                     : null,
               defaultCourierStatus:
                  typeof data?.defaultCourierStatus === "string"
                     ? data.defaultCourierStatus
                     : null,
               liveBookingEnabled: data?.liveBookingEnabled === true,
               moduleEnabled: data?.moduleEnabled !== false,
               defaultCourierNote: typeof data?.defaultCourierNote === "string" ? data.defaultCourierNote : null,
               defaultCodChargePercent: typeof data?.defaultCodChargePercent === "number" ? data.defaultCodChargePercent : null,
               defaultParcelWeightKg: typeof data?.defaultParcelWeightKg === "number" ? data.defaultParcelWeightKg : null,
               bookableProviders: Array.isArray(data?.bookableProviders)
                  ? data.bookableProviders.map(String)
                  : [],
               loading: false,
               error: false,
            });
         } catch {
            if (!cancelled) {
               setState({ ...FALLBACK, loading: false, error: true });
            }
         }
      })();
      return () => {
         cancelled = true;
      };
   }, []);

   return state;
}
