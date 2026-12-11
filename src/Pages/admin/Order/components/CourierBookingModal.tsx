"use client";

import * as React from "react";
import {
   Button,
   Checkbox,
   FormControlLabel,
   MenuItem,
   Stack,
   TextField,
   Typography,
} from "@mui/material";
import CustomModal from "@src/components/Modal";
import { toast } from "sonner";
import { useCourierOptions } from "@src/lib/useCourierOptions";
import PickupLocationSelect from "./PickupLocationSelect";

// Phase C2: explicit API booking confirmation. Selecting a
// courier name elsewhere never books — this modal is the only
// booking entry point, and it requires an explicit confirm
// click. Providers appear only when the server reports them
// bookable (configured + admin switches on); otherwise the
// modal explains why booking is unavailable. Manual assignment
// remains the separate bulk dialog.

export interface BookingOrder {
   id: string;
   orderId: string;
   customerName: string;
   customerPhone: string;
   customerAddress: string;
   dueAmount: number;
}

export default function CourierBookingModal({
   order,
   onClose,
   onBooked,
}: {
   order: BookingOrder | null;
   onClose: () => void;
   onBooked?: () => void;
}) {
   const options = useCourierOptions();
   const [provider, setProvider] = React.useState("");
   const [weightKg, setWeightKg] = React.useState("1");
   const [ecCity, setEcCity] = React.useState("");
   const [ecThana, setEcThana] = React.useState("");
   const [ecArea, setEcArea] = React.useState("");
   const [ecZip, setEcZip] = React.useState("");
   const [ttArea, setTtArea] = React.useState("");
   const [pathaoCityId, setPathaoCityId] = React.useState("");
   const [pathaoZoneId, setPathaoZoneId] = React.useState("");
   const [pathaoAreaId, setPathaoAreaId] = React.useState("");
   const [pathaoCities, setPathaoCities] = React.useState<any[]>([]);
   const [pathaoZones, setPathaoZones] = React.useState<any[]>([]);
   const [pathaoAreas, setPathaoAreas] = React.useState<any[]>([]);
   const [pathaoLookupError, setPathaoLookupError] = React.useState<string | null>(null);
   const [note, setNote] = React.useState("");
   const [pickupLocationId, setPickupLocationId] = React.useState("");
   const [working, setWorking] = React.useState(false);
   const [error, setError] = React.useState<string | null>(null);
   const [result, setResult] = React.useState<any>(null);
   const [needsDeliveredConfirm, setNeedsDeliveredConfirm] =
      React.useState(false);
   const [deliveredConfirmed, setDeliveredConfirmed] = React.useState(false);
   const [recommendation, setRecommendation] = React.useState<any>(null);
   const idempotencyKey = React.useRef<string>("");

   React.useEffect(() => {
      if (order) {
         idempotencyKey.current =
            typeof crypto !== "undefined" && "randomUUID" in crypto
               ? crypto.randomUUID()
               : `book-${order.id}-${Date.now()}`;
         setError(null);
         setResult(null);
         setNeedsDeliveredConfirm(false);
         setDeliveredConfirmed(false);
         setRecommendation(null);
         setWeightKg(options.defaultParcelWeightKg != null ? String(options.defaultParcelWeightKg) : "1");
         setNote(options.defaultCourierNote ?? "");
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [order]);

   const loadPathaoLocations = React.useCallback(async (level: string, parentId?: string) => {
      try {
         const qs = new URLSearchParams({ provider: "pathao", level, ...(parentId ? { parentId } : {}) });
         const res = await fetch(`/api/courier/areas?${qs.toString()}`);
         const data = await res.json().catch(() => ({}));
         if (!res.ok) throw new Error(data?.error || "Pathao location lookup failed.");
         setPathaoLookupError(null);
         return Array.isArray(data.locations) ? data.locations : [];
      } catch (err) {
         setPathaoLookupError(err instanceof Error ? err.message : "Pathao location lookup failed.");
         return [];
      }
   }, []);

   React.useEffect(() => {
      if (provider === "pathao" && pathaoCities.length === 0) {
         loadPathaoLocations("city").then(setPathaoCities);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [provider]);

   React.useEffect(() => {
      if (!provider && options.bookableProviders.length > 0) {
         setProvider(options.bookableProviders[0]);
      }
   }, [options.bookableProviders, provider]);

   if (!order) return null;
   const cod = Math.max(0, Math.round(Number(order.dueAmount) || 0));
   const bookable = options.apiProviders.filter((p) =>
      options.bookableProviders.includes(p.provider),
   );

   const submit = async () => {
      setWorking(true);
      setError(null);
      try {
         const res = await fetch("/api/courier/book", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
               orderId: order.id,
               provider,
               idempotencyKey: idempotencyKey.current,
               weightKg: provider === "pathao" || provider === "redx" ? Number(weightKg) : null,
               ...(provider === "ecourier"
                  ? {
                       recipientCity: ecCity.trim(),
                       recipientThana: ecThana.trim(),
                       recipientArea: ecArea.trim(),
                       recipientZip: ecZip.trim(),
                    }
                  : {}),
               ...(provider === "taratari"
                  ? { recipientArea: ttArea.trim() }
                  : {}),
               ...(provider === "pathao"
                  ? {
                       recipientCityId: pathaoCityId ? Number(pathaoCityId) : null,
                       recipientZoneId: pathaoZoneId ? Number(pathaoZoneId) : null,
                       recipientAreaId: pathaoAreaId ? Number(pathaoAreaId) : null,
                    }
                  : {}),
               note: note.trim() || null,
               pickupLocationId: pickupLocationId || null,
               adminConfirmedRebook: deliveredConfirmed,
            }),
         });
         const data = await res.json().catch(() => ({}));
         if (!res.ok) {
            if (
               data?.code ===
               "COURIER_DELIVERED_REBOOK_CONFIRMATION_REQUIRED"
            ) {
               setNeedsDeliveredConfirm(true);
            }
            throw new Error(data?.error || "Booking failed.");
         }
         setResult(data.shipment);
         onBooked?.();
      } catch (err) {
         toast.error(err instanceof Error ? err.message : "Booking failed.");
      } finally {
         setWorking(false);
      }
   };

   return (
      <CustomModal
         open={!!order}
         onClose={onClose}
         size="sm"
         sx={{ borderRadius: 1 }}
         title={`Book courier (API) — ${order.orderId}`}
      >
         <Stack spacing={2}>
            <Stack spacing={0.5}>
               <Typography variant="body2">
                  <strong>Recipient:</strong> {order.customerName}
               </Typography>
               <Typography variant="body2">
                  <strong>Phone:</strong> {order.customerPhone || "—"}
               </Typography>
               <Typography variant="body2">
                  <strong>Address:</strong> {order.customerAddress || "—"}
               </Typography>
               <Typography variant="body2">
                  <strong>COD to collect:</strong> ৳{cod.toLocaleString()}
               </Typography>
               <Typography variant="caption" color="text.secondary">
                  COD includes the customer-facing delivery charge and
                  excludes any advance already paid.
               </Typography>
            </Stack>

            {result ? (
               <Typography variant="body2">
                  {result.bookingState === "BOOKED"
                     ? `Booked with ${result.provider}. Consignment ${result.consignmentId}.`
                     : result.bookingState === "BOOKING"
                       ? "The provider outcome is uncertain. Do not retry — reconcile from Courier Shipments."
                       : `Booking failed: ${result.failureReason || "provider rejected the request."}`}
               </Typography>
            ) : bookable.length === 0 ? (
               <Typography variant="body2" color="text.secondary">
                  {!options.moduleEnabled
                     ? "The courier module is disabled in Settings → Courier. Manual courier assignment remains available."
                     : "Live API booking is not enabled. An administrator must configure provider credentials and turn on the booking switches in Settings → Courier. Manual courier assignment remains available."}
               </Typography>
            ) : (
               <>
                  <Stack direction="row" spacing={1} alignItems="center">
                     <Button size="small" variant="outlined" onClick={async () => {
                        try {
                           const res = await fetch("/api/courier/recommend", {
                              method: "POST", headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                 destination: order.customerAddress,
                                 weightKg: Number(weightKg) || 1, codAmount: cod,
                                 recipientCity: ecCity || null, recipientThana: ecThana || null,
                                 recipientArea: ecArea || ttArea || null, recipientZip: ecZip || null,
                                 recipientCityId: pathaoCityId ? Number(pathaoCityId) : null,
                                 recipientZoneId: pathaoZoneId ? Number(pathaoZoneId) : null,
                                 recipientAreaId: pathaoAreaId ? Number(pathaoAreaId) : null,
                              }),
                           });
                           const data = await res.json().catch(() => ({}));
                           if (!res.ok) throw new Error(data?.error || "Recommendation failed.");
                           setRecommendation(data);
                           const top = data.recommendations?.find((r: any) => r.eligible);
                           if (top && bookable.some((p) => p.provider === top.provider)) setProvider(top.provider);
                        } catch (e: any) { toast.error(e?.message || "Recommendation failed."); }
                     }}>Recommend courier</Button>
                     <Typography variant="caption" color="text.secondary">
                        Advice only — never books. Change the provider below to override.
                     </Typography>
                  </Stack>
                  {recommendation && (
                     <Stack spacing={0.25}>
                        {recommendation.recommendations.slice(0, 5).map((r: any) => (
                           <Typography key={r.provider} variant="caption" color={r.eligible ? "text.primary" : "text.secondary"}>
                              {r.label}: {r.eligible ? `score ${r.score}` : "not eligible"} — {r.reasons.join(" ")}
                              {" "}Charge: {r.charge.available ? `৳${r.charge.deliveryCharge}` : "unavailable"}.
                              {" "}ETA: unavailable.
                           </Typography>
                        ))}
                     </Stack>
                  )}
                  <TextField
                     select
                     label="API courier"
                     value={provider}
                     onChange={(e) => setProvider(e.target.value)}
                     size="small"
                     fullWidth
                  >
                     {bookable.map((p) => (
                        <MenuItem key={p.provider} value={p.provider}>
                           {p.label}
                        </MenuItem>
                     ))}
                  </TextField>
                  <PickupLocationSelect value={pickupLocationId} onChange={setPickupLocationId} />
                  {(provider === "pathao" || provider === "redx") && (
                     <TextField
                        label="Parcel weight (kg)"
                        type="number"
                        value={weightKg}
                        onChange={(e) => setWeightKg(e.target.value)}
                        size="small"
                        fullWidth
                        inputProps={provider === "pathao" ? { min: 0.5, max: 10, step: 0.1 } : { min: 0.1, step: 0.1 }}
                        helperText={provider === "pathao" ? `Default ${options.defaultParcelWeightKg ?? 1} kg. Allowed range 0.5–10 kg.` : `Default ${options.defaultParcelWeightKg ?? 1} kg.`}
                     />
                  )}
                  {provider === "pathao" && (
                     <>
                        <Typography variant="caption" color="text.secondary">
                           Pathao recipient location (optional — leave
                           unselected to let Pathao resolve from the
                           address). Selecting city + zone also enables
                           the Pathao delivery-charge quote.
                        </Typography>
                        {pathaoLookupError && (
                           <Typography variant="caption" color="error">
                              {pathaoLookupError} You can still book without a selection.
                           </Typography>
                        )}
                        <TextField select label="Recipient city" size="small" fullWidth
                           value={pathaoCityId}
                           onChange={async (e) => {
                              const v = e.target.value;
                              setPathaoCityId(v); setPathaoZoneId(""); setPathaoAreaId("");
                              setPathaoAreas([]);
                              setPathaoZones(v ? await loadPathaoLocations("zone", v) : []);
                           }}>
                           <MenuItem value="">Auto-resolve from address</MenuItem>
                           {pathaoCities.map((c: any) => (
                              <MenuItem key={c.id} value={String(c.id)}>{c.name}</MenuItem>
                           ))}
                        </TextField>
                        <TextField select label="Recipient zone" size="small" fullWidth
                           value={pathaoZoneId} disabled={!pathaoCityId}
                           onChange={async (e) => {
                              const v = e.target.value;
                              setPathaoZoneId(v); setPathaoAreaId("");
                              setPathaoAreas(v ? await loadPathaoLocations("area", v) : []);
                           }}>
                           <MenuItem value="">Not selected</MenuItem>
                           {pathaoZones.map((z: any) => (
                              <MenuItem key={z.id} value={String(z.id)}>{z.name}</MenuItem>
                           ))}
                        </TextField>
                        <TextField select label="Recipient area" size="small" fullWidth
                           value={pathaoAreaId} disabled={!pathaoZoneId}
                           onChange={(e) => setPathaoAreaId(e.target.value)}>
                           <MenuItem value="">Not selected</MenuItem>
                           {pathaoAreas.map((a: any) => (
                              <MenuItem key={a.id} value={String(a.id)}>{a.name}</MenuItem>
                           ))}
                        </TextField>
                     </>
                  )}
                  {provider === "ecourier" && (
                     <>
                        <Typography variant="caption" color="text.secondary">
                           eCourier requires recipient city, thana, area and
                           zip (each max 40 characters), and the address
                           itself must be 40 characters or shorter.
                        </Typography>
                        <TextField label="Recipient city *" size="small" fullWidth
                           value={ecCity} onChange={(e) => setEcCity(e.target.value)}
                           inputProps={{ maxLength: 40 }} />
                        <TextField label="Recipient thana *" size="small" fullWidth
                           value={ecThana} onChange={(e) => setEcThana(e.target.value)}
                           inputProps={{ maxLength: 40 }} />
                        <TextField label="Recipient area *" size="small" fullWidth
                           value={ecArea} onChange={(e) => setEcArea(e.target.value)}
                           inputProps={{ maxLength: 40 }} />
                        <TextField label="Recipient zip *" size="small" fullWidth
                           value={ecZip} onChange={(e) => setEcZip(e.target.value)}
                           inputProps={{ maxLength: 20 }} />
                     </>
                  )}
                  {provider === "taratari" && (
                     <>
                        <Typography variant="caption" color="text.secondary">
                           Taratari Express requires the recipient area
                           name (from its area list) — it is never guessed
                           from the address. Create-only: there is no
                           status sync, so the shipment stays active until
                           resolved manually.
                        </Typography>
                        <TextField label="Recipient area *" size="small" fullWidth
                           value={ttArea} onChange={(e) => setTtArea(e.target.value)} />
                     </>
                  )}
                  <TextField
                     label="Note (optional)"
                     value={note}
                     onChange={(e) => setNote(e.target.value)}
                     size="small"
                     fullWidth
                     inputProps={{ maxLength: 480 }}
                  />
                  {needsDeliveredConfirm && (
                     <Typography variant="body2" color="text.secondary">
                        This order was already delivered by courier.
                        Rebooking creates a new consignment and requires
                        Admin confirmation.
                        <FormControlLabel
                           control={
                              <Checkbox
                                 checked={deliveredConfirmed}
                                 onChange={(e) =>
                                    setDeliveredConfirmed(e.target.checked)
                                 }
                              />
                           }
                           label="I am an Admin and confirm creating a new consignment"
                        />
                     </Typography>
                  )}
               </>
            )}



            <Stack direction="row" spacing={1} justifyContent="flex-end">
               <Button onClick={onClose} disabled={working}>
                  Close
               </Button>
               {!result && bookable.length > 0 && (
                  <Button
                     variant="contained"
                     onClick={submit}
                     disabled={
                        working ||
                        !provider ||
                        (provider === "ecourier" &&
                           (!ecCity.trim() || !ecThana.trim() || !ecArea.trim() || !ecZip.trim())) ||
                        (provider === "taratari" && !ttArea.trim()) ||
                        (needsDeliveredConfirm && !deliveredConfirmed)
                     }
                  >
                     {working ? "Booking…" : "Confirm booking"}
                  </Button>
               )}
            </Stack>
         </Stack>
      </CustomModal>
   );
}
