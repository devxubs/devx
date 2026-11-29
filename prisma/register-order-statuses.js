// DevX POS — Order Status Registration (Custom Order Status, Phase A)
//
// Registers the 10 system order statuses in the OrderStatusDef
// table. Run manually, AFTER `prisma db push` has created the
// table and `prisma generate` has refreshed the client:
//
//   node prisma/register-order-statuses.js
//
// IDEMPOTENCY: registration is create-if-missing ONLY. The
// script reads the keys already present and creates just the
// missing system definitions — it never updates or deletes an
// existing row, so re-running it can neither duplicate a
// status nor overwrite data (system or custom). It verifies at
// the end that exactly the 10 system definitions are present
// and exits non-zero otherwise.
//
// The definition table below mirrors SYSTEM_STATUS_DEFS in
// src/lib/orderStatusRegistry.ts (keys/labels from
// src/lib/orderStatus.ts + orderStatusDisplay.ts, colors from
// the canonical UI color map). tests/order-status-registry
// .test.ts asserts the two stay identical — if they ever
// disagree, the test suite fails.
const { PrismaClient } = require("@prisma/client");

const SYSTEM_STATUS_DEFS = [
   { key: "PENDING", label: "Pending", sortOrder: 0, isSystem: true, isActive: true, color: "warning" },
   { key: "CONFIRMED", label: "Confirmed", sortOrder: 1, isSystem: true, isActive: true, color: "info" },
   { key: "PROCESSING", label: "Processing", sortOrder: 2, isSystem: true, isActive: true, color: "info" },
   { key: "SHIPPED", label: "Shipped", sortOrder: 3, isSystem: true, isActive: true, color: "primary" },
   { key: "OUT_FOR_DELIVERY", label: "Out for Delivery", sortOrder: 4, isSystem: true, isActive: true, color: "primary" },
   { key: "DELIVERED", label: "Delivered", sortOrder: 5, isSystem: true, isActive: true, color: "success" },
   { key: "COMPLETED", label: "Completed", sortOrder: 6, isSystem: true, isActive: true, color: "success" },
   { key: "HOLD", label: "Hold", sortOrder: 7, isSystem: true, isActive: true, color: "default" },
   { key: "CANCELLED", label: "Cancelled", sortOrder: 8, isSystem: true, isActive: true, color: "error" },
   { key: "FAILED", label: "Failed", sortOrder: 9, isSystem: true, isActive: true, color: "error" },
];

// Pure decision, mirroring planSystemStatusRegistration in
// src/lib/orderStatusRegistry.ts: which system definitions are
// missing given the keys already in the table.
function planRegistration(existingKeys) {
   const existing = new Set(
      (existingKeys || []).map((k) => String(k).trim().toUpperCase()),
   );
   return SYSTEM_STATUS_DEFS.filter((def) => !existing.has(def.key));
}

async function main() {
   const prisma = new PrismaClient();
   try {
      // Identify the target database WITHOUT printing any
      // credential: host + database name only.
      const url = process.env.DATABASE_URL || "";
      const target =
         url.replace(/^[a-z]+:\/\//i, "").split("@").pop() || "(unknown)";
      console.log(`Registering system order statuses on: ${target}`);

      const existing = await prisma.orderStatusDef.findMany({
         select: { key: true },
      });
      const missing = planRegistration(existing.map((row) => row.key));

      if (missing.length === 0) {
         console.log("All 10 system statuses are already registered — nothing to do.");
      } else {
         for (const def of missing) {
            await prisma.orderStatusDef.create({ data: { ...def } });
            console.log(`  created ${def.key} (${def.label})`);
         }
      }

      const systemRows = await prisma.orderStatusDef.findMany({
         where: { isSystem: true },
         orderBy: { sortOrder: "asc" },
      });
      const keys = systemRows.map((row) => row.key);
      const expected = SYSTEM_STATUS_DEFS.map((def) => def.key);
      const ok =
         keys.length === expected.length &&
         expected.every((key) => keys.includes(key));
      if (!ok) {
         console.error(
            `Verification FAILED: expected system keys [${expected.join(", ")}], found [${keys.join(", ")}].`,
         );
         process.exitCode = 1;
         return;
      }
      console.log(
         `Verified: exactly the 10 system statuses are registered (${keys.join(", ")}).`,
      );
   } finally {
      await prisma.$disconnect();
   }
}

if (require.main === module) {
   main().catch((err) => {
      console.error("Registration failed:", err);
      process.exit(1);
   });
}

module.exports = { SYSTEM_STATUS_DEFS, planRegistration };
