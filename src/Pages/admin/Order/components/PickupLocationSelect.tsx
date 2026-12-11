"use client";

import * as React from "react";
import { MenuItem, TextField, Typography } from "@mui/material";

/**
 * Batch 3 pickup selector for booking dialogs. Empty value =
 * legacy booking (credential defaults). The default location
 * is preselected when one exists; staff can clear it. Missing
 * required provider IDs fail server-side with a clear error.
 */
export default function PickupLocationSelect({
   value,
   onChange,
}: {
   value: string;
   onChange: (id: string) => void;
}) {
   const [locations, setLocations] = React.useState<any[]>([]);
   const [unavailable, setUnavailable] = React.useState(false);
   React.useEffect(() => {
      let cancelled = false;
      fetch("/api/courier/pickup-locations")
         .then(async (r) => {
            const d = await r.json().catch(() => null);
            if (cancelled) return;
            if (!r.ok) { setUnavailable(true); return; }
            const list = Array.isArray(d?.pickupLocations) ? d.pickupLocations : [];
            setLocations(list);
            const def = list.find((l: any) => l.isDefault);
            if (def && !value) onChange(def.id);
         })
         .catch(() => { if (!cancelled) setUnavailable(true); });
      return () => { cancelled = true; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, []);
   if (unavailable)
      return (
         <Typography variant="caption" color="text.secondary">
            Pickup locations unavailable (database update pending) — legacy booking defaults apply.
         </Typography>
      );
   if (locations.length === 0) return null;
   return (
      <TextField
         select
         label="Pickup location"
         size="small"
         fullWidth
         value={value}
         onChange={(e) => onChange(e.target.value)}
         helperText="Pathao/REDX store IDs come from the selected location; missing IDs fail clearly."
      >
         <MenuItem value="">— Legacy defaults (no pickup location) —</MenuItem>
         {locations.map((l: any) => (
            <MenuItem key={l.id} value={l.id}>
               {l.name}{l.isDefault ? " (default)" : ""}
            </MenuItem>
         ))}
      </TextField>
   );
}
