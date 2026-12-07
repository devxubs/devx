import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "events";
import {
   isCourierBaseUrlTrusted,
   validateCourierBaseUrl,
   validateCourierRequestUrl,
} from "@src/lib/courier/baseUrl";
import {
   isBlockedIp,
   resolveValidatedAddresses,
   secureCourierRequest,
} from "@src/lib/courier/outbound";

// Courier Phase 2: trusted-host policy + DNS/SSRF controls.
// Hermetic — DNS and HTTPS are injected fakes; no network.

describe("base URL trusted-host policy", () => {
   it("accepts the official provider endpoints", () => {
      expect(validateCourierBaseUrl("steadfast", "https://portal.packzy.com/api/v1")).toMatchObject({ ok: true, url: "https://portal.packzy.com/api/v1" });
      expect(validateCourierBaseUrl("steadfast", "https://portal.packzy.com/api/v1/")).toMatchObject({ ok: true });
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com")).toMatchObject({ ok: true, url: "https://api-hermes.pathao.com" });
      expect(validateCourierBaseUrl("pathao", "https://courier-api-sandbox.pathao.com")).toMatchObject({ ok: true });
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com:443")).toMatchObject({ ok: true });
   });

   it("rejects unapproved hostnames, including look-alikes", () => {
      expect(validateCourierBaseUrl("pathao", "https://evil.example.com").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com.evil.com").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://sub.api-hermes.pathao.com").ok).toBe(false);
      expect(validateCourierBaseUrl("steadfast", "https://api-hermes.pathao.com").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://portal.packzy.com/api/v1").ok).toBe(false);
   });

   it("rejects non-HTTPS, credentials, query, fragment and odd ports", () => {
      expect(validateCourierBaseUrl("pathao", "http://api-hermes.pathao.com").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://user:pass@api-hermes.pathao.com").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com/?x=1").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com/#frag").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com:8443").ok).toBe(false);
   });

   it("rejects IP literals and localhost", () => {
      expect(validateCourierBaseUrl("pathao", "https://127.0.0.1").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://192.168.1.10").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://[::1]").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://localhost").ok).toBe(false);
   });

   it("rejects paths outside the provider's allowed base", () => {
      expect(validateCourierBaseUrl("steadfast", "https://portal.packzy.com/api/v2").ok).toBe(false);
      expect(validateCourierBaseUrl("steadfast", "https://portal.packzy.com/").ok).toBe(false);
      expect(validateCourierBaseUrl("pathao", "https://api-hermes.pathao.com/api/v1").ok).toBe(false);
   });

   it("validates full request URLs under the same origin rules", () => {
      expect(validateCourierRequestUrl("pathao", "https://api-hermes.pathao.com/aladdin/api/v1/issue-token").ok).toBe(true);
      expect(validateCourierRequestUrl("steadfast", "https://portal.packzy.com/api/v1/create_order").ok).toBe(true);
      expect(validateCourierRequestUrl("steadfast", "https://portal.packzy.com/other/create_order").ok).toBe(false);
      expect(validateCourierRequestUrl("pathao", "https://evil.example.com/aladdin/api/v1/issue-token").ok).toBe(false);
      expect(isCourierBaseUrlTrusted("pathao", "https://api-hermes.pathao.com")).toBe(true);
      expect(isCourierBaseUrlTrusted("pathao", "https://example.com")).toBe(false);
   });
});

describe("blocked destination IPs", () => {
   it("blocks loopback, private, link-local, CGNAT and reserved IPv4", () => {
      for (const ip of [
         "127.0.0.1", "10.0.0.5", "172.16.0.9", "172.31.255.255", "192.168.1.1",
         "169.254.169.254", "169.254.0.1", "100.64.0.1", "100.127.255.255",
         "0.0.0.0", "192.0.2.10", "198.51.100.7", "203.0.113.9", "198.18.0.5",
         "224.0.0.1", "255.255.255.255",
      ]) {
         expect(isBlockedIp(ip), ip).toBe(true);
      }
   });

   it("allows ordinary public IPv4", () => {
      for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "193.168.1.1"]) {
         expect(isBlockedIp(ip), ip).toBe(false);
      }
   });

   it("blocks IPv6 loopback / link-local / ULA / multicast / mapped-private", () => {
      for (const ip of ["::1", "::", "fe80::1", "febf::ffff", "fd00::1", "fc00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.1.2.3", "2001:db8::1"]) {
         expect(isBlockedIp(ip), ip).toBe(true);
      }
      expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
      expect(isBlockedIp("::ffff:8.8.8.8")).toBe(false);
      expect(isBlockedIp("not-an-ip")).toBe(true);
   });
});

describe("DNS validation + connection pinning", () => {
   const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
   const privateLookup = async () => [{ address: "10.0.0.5", family: 4 }];
   const mixedLookup = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.169.254", family: 4 },
   ];

   it("rejects a host resolving to a private address (fail-closed)", async () => {
      await expect(
         resolveValidatedAddresses("pathao", "api-hermes.pathao.com", privateLookup),
      ).rejects.toThrow(/non-public/);
   });

   it("rejects when ANY resolved address is blocked (rebinding set)", async () => {
      await expect(
         resolveValidatedAddresses("pathao", "api-hermes.pathao.com", mixedLookup),
      ).rejects.toThrow(/non-public/);
   });

   it("rejects resolution failure and empty results", async () => {
      await expect(
         resolveValidatedAddresses("pathao", "api-hermes.pathao.com", async () => {
            throw new Error("ENOTFOUND");
         }),
      ).rejects.toThrow(/could not be resolved/);
      await expect(
         resolveValidatedAddresses("pathao", "api-hermes.pathao.com", async () => []),
      ).rejects.toThrow(/no addresses/);
   });

   function fakeRequestFactory(capture: { options?: any; calls: number }, statusCode = 200) {
      return ((options: any, cb: any) => {
         capture.calls += 1;
         capture.options = options;
         const req: any = new EventEmitter();
         req.setTimeout = vi.fn();
         req.write = vi.fn();
         req.destroy = vi.fn((err?: Error) => {
            if (err) req.emit("error", err);
         });
         req.end = vi.fn(() => {
            const res: any = new EventEmitter();
            res.statusCode = statusCode;
            cb(res);
            res.emit("data", Buffer.from(JSON.stringify({ ok: true })));
            res.emit("end");
         });
         return req;
      }) as any;
   }

   it("pins the connection to the validated address via a custom lookup", async () => {
      const capture: { options?: any; calls: number } = { calls: 0 };
      const res = await secureCourierRequest(
         "pathao",
         "https://api-hermes.pathao.com/aladdin/api/v1/issue-token",
         { method: "POST", body: "{}" },
         { lookupAll: publicLookup, requestImpl: fakeRequestFactory(capture) },
      );
      expect(res.status).toBe(200);
      expect(capture.calls).toBe(1);
      expect(capture.options.hostname).toBe("api-hermes.pathao.com");
      expect(capture.options.servername).toBe("api-hermes.pathao.com");
      expect(typeof capture.options.lookup).toBe("function");
      // The pinned lookup can only yield the validated address,
      // whatever hostname it is asked for — DNS cannot be
      // rebound between validation and connection.
      const pinned = await new Promise<{ address: string; family: number }>(
         (resolve) => {
            capture.options.lookup("anything.example", {}, (err: any, address: string, family: number) =>
               resolve({ address, family }),
            );
         },
      );
      expect(pinned).toEqual({ address: "93.184.216.34", family: 4 });
   });

   it("never opens a connection when DNS validation fails", async () => {
      const capture: { options?: any; calls: number } = { calls: 0 };
      await expect(
         secureCourierRequest(
            "pathao",
            "https://api-hermes.pathao.com/aladdin/api/v1/issue-token",
            { method: "POST", body: "{}" },
            { lookupAll: privateLookup, requestImpl: fakeRequestFactory(capture) },
         ),
      ).rejects.toThrow(/non-public/);
      expect(capture.calls).toBe(0);
   });

   it("blocks untrusted hosts before any DNS lookup", async () => {
      const lookupAll = vi.fn(publicLookup);
      await expect(
         secureCourierRequest(
            "pathao",
            "https://evil.example.com/aladdin/api/v1/issue-token",
            { method: "POST", body: "{}" },
            { lookupAll, requestImpl: fakeRequestFactory({ calls: 0 }) },
         ),
      ).rejects.toThrow(/blocked/);
      expect(lookupAll).not.toHaveBeenCalled();
   });

   it("does not follow redirects — a 3xx is returned, not chased", async () => {
      const capture: { options?: any; calls: number } = { calls: 0 };
      const res = await secureCourierRequest(
         "pathao",
         "https://api-hermes.pathao.com/aladdin/api/v1/issue-token",
         { method: "POST", body: "{}" },
         { lookupAll: publicLookup, requestImpl: fakeRequestFactory(capture, 302) },
      );
      expect(res.status).toBe(302);
      expect(res.ok).toBe(false);
      expect(capture.calls).toBe(1);
   });
});
