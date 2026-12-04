import { describe, expect, it } from "vitest";
import { orderStatusNotification } from "../src/lib/notify";

describe("orderStatusNotification", () => {
   it("maps real transitions to their events", () => {
      expect(orderStatusNotification("CONFIRMED", "PENDING")?.category).toBe("order.confirmed");
      expect(orderStatusNotification("DELIVERED", "SHIPPED")?.category).toBe("order.delivered");
      expect(orderStatusNotification("CANCELLED", "PROCESSING")?.category).toBe("order.cancelled");
   });
   it("never fires for same-status saves, custom statuses, or junk", () => {
      expect(orderStatusNotification("PENDING", "PENDING")).toBeNull();
      expect(orderStatusNotification("CONFIRMED", "CONFIRMED")).toBeNull();
      expect(orderStatusNotification("READY_FOR_PICKUP", "PENDING")).toBeNull();
      expect(orderStatusNotification(undefined, "PENDING")).toBeNull();
      expect(orderStatusNotification("", "PENDING")).toBeNull();
   });
});
