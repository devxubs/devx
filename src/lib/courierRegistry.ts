/**
 * Bangladesh courier registry — single source of truth, client-safe.
 * Add a provider here and every picker/registry surface picks it up.
 * apiIntegrated means a real adapter exists in src/lib/courier and
 * booking/tracking run through it. Others are manual assignment only,
 * even where the provider offers a merchant API we have not integrated.
 */
export type CourierApiStatus = "integrated" | "api-available-not-integrated" | "manual";

export interface CourierRegistryEntry {
   id: string;
   label: string;
   /** String written to Order.courier for manual assignment. */
   assignmentName: string;
   apiStatus: CourierApiStatus;
   authNote: string;
}

export const COURIER_REGISTRY: CourierRegistryEntry[] = [
   { id: "steadfast", label: "Steadfast Courier", assignmentName: "Steadfast", apiStatus: "integrated", authNote: "API Key + Secret Key headers" },
   { id: "pathao", label: "Pathao Courier", assignmentName: "Pathao", apiStatus: "integrated", authNote: "OAuth client credentials + store ID" },
   { id: "redx", label: "RedX", assignmentName: "RedX", apiStatus: "api-available-not-integrated", authNote: "Merchant API exists; not integrated in DevX" },
   { id: "ecourier", label: "eCourier", assignmentName: "E-Courier", apiStatus: "api-available-not-integrated", authNote: "Merchant API exists; not integrated in DevX" },
   { id: "paperfly", label: "Paperfly", assignmentName: "Paperfly", apiStatus: "api-available-not-integrated", authNote: "Merchant API exists; not integrated in DevX" },
   { id: "carrybee", label: "CarryBee", assignmentName: "CarryBee", apiStatus: "api-available-not-integrated", authNote: "Merchant API exists; not integrated in DevX" },
   { id: "delivery-tiger", label: "Delivery Tiger", assignmentName: "Delivery Tiger", apiStatus: "api-available-not-integrated", authNote: "Merchant API exists; not integrated in DevX" },
   { id: "sundarban", label: "Sundarban Courier Service", assignmentName: "Sundarban", apiStatus: "manual", authNote: "No verified public merchant API" },
   { id: "sa-paribahan", label: "S.A. Paribahan", assignmentName: "SA Paribahan", apiStatus: "manual", authNote: "No verified public merchant API" },
   { id: "janani", label: "Janani Express", assignmentName: "Janani Express", apiStatus: "manual", authNote: "No verified public merchant API" },
   { id: "karatoa", label: "Karatoa Courier Service", assignmentName: "Karatoa Courier", apiStatus: "manual", authNote: "No verified public merchant API" },
   { id: "pandago", label: "PandaGo", assignmentName: "PandaGo", apiStatus: "api-available-not-integrated", authNote: "Partner API exists; not integrated in DevX" },
];

export const MANUAL_REGISTRY_NAMES = COURIER_REGISTRY
   .filter((entry) => entry.apiStatus !== "integrated")
   .map((entry) => entry.assignmentName);
