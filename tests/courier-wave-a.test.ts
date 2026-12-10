import { describe, it, expect, vi } from "vitest";
import { EventEmitter } from "events";
import {
   resolveValidatedAddresses,
   secureCourierRequest,
   MAX_COURIER_REQUEST_BODY_BYTES,
   MAX_COURIER_RESPONSE_BODY_BYTES,
} from "@src/lib/courier/outbound";
import {
   fetchJsonWithTimeout,
   providerMessage,
} from "@src/lib/courier/http";
import { SENSITIVE_CREDENTIAL_KEYS } from "@src/lib/courier/credentials";

// Phase 2 Wave A security regression tests. Hermetic: injected
// DNS/HTTPS/fetch fakes only; no network, no real credentials.

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

function fakeRequestFactory(capture: { calls: number }, body: string) {
   return ((_options: any, cb: any) => {
      capture.calls += 1;
      const req: any = new EventEmitter();
      req.setTimeout = vi.fn();
      req.write = vi.fn();
      req.destroy = vi.fn((err?: Error) => {
         if (err) req.emit("error", err);
      });
      req.end = vi.fn(() => {
         const res: any = new EventEmitter();
         res.statusCode = 200;
         res.destroy = vi.fn();
         cb(res);
         res.emit("data", Buffer.from(body));
         res.emit("end");
      });
      return req;
   }) as any;
}

describe("Wave A task 1: Steadfast API key masking", () => {
   it("API key is in the never-reveal sensitive set", () => {
      expect(SENSITIVE_CREDENTIAL_KEYS.has("STEADFAST_API_KEY")).toBe(true);
      expect(SENSITIVE_CREDENTIAL_KEYS.has("STEADFAST_SECRET_KEY")).toBe(true);
   });
});

describe("Wave A task 2: SSRF hardening", () => {
   it("rejects oversized outbound request bodies before DNS/connect", async () => {
      const capture = { calls: 0 };
      const lookupAll = vi.fn(publicLookup);
      await expect(
         secureCourierRequest(
            "steadfast",
            "https://portal.packzy.com/api/v1/create_order",
            { method: "POST", body: "x".repeat(MAX_COURIER_REQUEST_BODY_BYTES + 1) },
            { lookupAll, requestImpl: fakeRequestFactory(capture, "{}") },
         ),
      ).rejects.toThrow(/request body exceeds/);
      expect(lookupAll).not.toHaveBeenCalled();
      expect(capture.calls).toBe(0);
   });

   it("DNS resolution timeout fails safe", async () => {
      await expect(
         resolveValidatedAddresses(
            "pathao",
            "api-hermes.pathao.com",
            () => new Promise(() => {}),
            20,
         ),
      ).rejects.toThrow(/could not be resolved/);
   });

   it("rejects oversized provider responses while streaming", async () => {
      const capture = { calls: 0 };
      await expect(
         secureCourierRequest(
            "pathao",
            "https://api-hermes.pathao.com/aladdin/api/v1/issue-token",
            { method: "POST", body: "{}" },
            {
               lookupAll: publicLookup,
               requestImpl: fakeRequestFactory(
                  capture,
                  "x".repeat(MAX_COURIER_RESPONSE_BODY_BYTES + 1),
               ),
            },
         ),
      ).rejects.toThrow(/response exceeded/);
   });
});

describe("Wave A task 4: error sanitization and response limits", () => {
   it("providerMessage redacts URLs, bearer tokens and credential values", () => {
      const msg = providerMessage({
         message:
            "Failed at https://internal.example/hook?k=1 Bearer abcdefghij api_key=supersecretvalue123",
      });
      expect(msg).not.toContain("internal.example");
      expect(msg).not.toContain("abcdefghij");
      expect(msg).not.toContain("supersecretvalue123");
   });

   it("providerMessage redacts JSON-quoted and short labeled secrets", () => {
      const msg = providerMessage({
         message:
            'Rejected {"api_key": "sh0rt!", "token": "abc123"} token=xyz9 secret=hunter2 authorization: Basic dXNlcjpwYXNz',
      });
      expect(msg).not.toContain("sh0rt!");
      expect(msg).not.toContain("abc123");
      expect(msg).not.toContain("xyz9");
      expect(msg).not.toContain("hunter2");
      expect(msg).not.toContain("dXNlcjpwYXNz");
   });

   it("providerMessage redacts JWT-shaped strings with short segments", () => {
      const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturepart";
      const msg = providerMessage({ message: `Invalid session ${jwt} retry` });
      expect(msg).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(msg).not.toContain("signaturepart");
      expect(msg).toContain("retry");
   });

   it("providerMessage caps length and strips control characters", () => {
      const msg = providerMessage({ message: `bad\u0007${"a ".repeat(300)}` });
      expect(msg!.length).toBeLessThanOrEqual(200);
      expect(msg).not.toContain("\u0007");
   });

   it("fetchJsonWithTimeout rejects oversized request and response bodies", async () => {
      const fetchImpl = vi.fn(async () => ({
         status: 200,
         ok: true,
         text: async () => "x".repeat(MAX_COURIER_RESPONSE_BODY_BYTES + 1),
      })) as any;
      await expect(
         fetchJsonWithTimeout("steadfast", fetchImpl, "https://x", {
            method: "POST",
            body: "x".repeat(MAX_COURIER_REQUEST_BODY_BYTES + 1),
         }, 1000),
      ).rejects.toThrow(/request body exceeds/);
      expect(fetchImpl).not.toHaveBeenCalled();
      await expect(
         fetchJsonWithTimeout("steadfast", fetchImpl, "https://x", {}, 1000),
      ).rejects.toThrow(/response exceeded/);
   });
});
