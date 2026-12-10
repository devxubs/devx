/**
 * Secure outbound transport for courier provider calls
 * (Phase 2) — SERVER-SIDE ONLY.
 *
 * Every live courier API call goes through this module. It
 * enforces, in order, before any byte is sent:
 *
 *  1. TRUSTED HOST: the request URL must pass the exact-host
 *     allowlist in baseUrl.ts for the provider. Calls to a URL
 *     whose base is untrusted are blocked, always.
 *  2. DNS VALIDATION: the hostname is resolved and EVERY
 *     returned address is checked. Loopback, private, link-local,
 *     CGNAT, multicast, documentation and other reserved ranges
 *     — including the cloud metadata address 169.254.169.254 —
 *     are rejected. One bad address fails the whole call
 *     (fail-closed).
 *  3. CONNECTION PINNING: the HTTPS request is opened with a
 *     custom DNS lookup that can only return the addresses
 *     validated in step 2, so the destination cannot be swapped
 *     by a DNS change between validation and connection
 *     (rebinding). TLS still verifies the certificate against
 *     the real hostname (SNI + peer verification are untouched).
 *  4. NO REDIRECTS: responses are returned as-is; a 3xx is data
 *     for the caller to reject, never a Location to follow.
 *
 * The default provider clients (pathao.ts / steadfast.ts) use
 * this transport unless a caller injects a different fetch —
 * which only tests do.
 */
import dns from "dns";
import https from "https";
import { isIP } from "net";
import type { CourierProviderId } from "./config";
import { validateCourierRequestUrl } from "./baseUrl";
import { CourierApiError } from "./errors";

export interface ResolvedAddress {
   address: string;
   family: number;
}

export type LookupAllFn = (hostname: string) => Promise<ResolvedAddress[]>;

/** Hard caps (Wave A): courier payloads are small JSON documents. */
export const MAX_COURIER_REQUEST_BODY_BYTES = 64 * 1024;
export const MAX_COURIER_RESPONSE_BODY_BYTES = 1024 * 1024;
export const DNS_RESOLUTION_TIMEOUT_MS = 5_000;

/** Default resolver: all A/AAAA records, in resolver order. */
export const defaultLookupAll: LookupAllFn = async (hostname) => {
   const records = await dns.promises.lookup(hostname, {
      all: true,
      verbatim: true,
   });
   return records.map((r) => ({ address: r.address, family: r.family }));
};

function ipv4Octets(ip: string): number[] | null {
   const parts = ip.split(".");
   if (parts.length !== 4) return null;
   const octets = parts.map((p) => Number(p));
   if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
   return octets;
}

export function isBlockedIpv4(ip: string): boolean {
   const o = ipv4Octets(ip);
   if (!o) return true; // unparseable → fail closed
   const [a, b, c] = o;
   if (a === 0) return true; // 0.0.0.0/8 "this host"
   if (a === 10) return true; // private
   if (a === 127) return true; // loopback
   if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
   if (a === 169 && b === 254) return true; // link-local incl. metadata 169.254.169.254
   if (a === 172 && b >= 16 && b <= 31) return true; // private
   if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (incl. NAT64 well-known)
   if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
   if (a === 192 && b === 31 && c === 196) return true; // AS112
   if (a === 192 && b === 52 && c === 193) return true; // AMT
   if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay (deprecated)
   if (a === 192 && b === 168) return true; // private
   if (a === 192 && b === 175 && c === 48) return true; // direct delegation AS112
   if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
   if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
   if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
   if (a >= 224) return true; // multicast 224/4 + reserved 240/4 + broadcast
   return false;
}

/** Expand an IPv6 literal to its 8 hextets (embedded IPv4 tail
 * becomes two hextets), or null when unparseable. */
function expandIpv6(ip: string): number[] | null {
   let text = ip.toLowerCase().trim();
   const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
   if (v4) {
      const octets = ipv4Octets(v4[1]);
      if (!octets) return null;
      const hi = ((octets[0] << 8) | octets[1]).toString(16);
      const lo = ((octets[2] << 8) | octets[3]).toString(16);
      text = `${text.slice(0, text.length - v4[1].length)}${hi}:${lo}`;
   }
   const halves = text.split("::");
   if (halves.length > 2) return null;
   const parseSide = (side: string): number[] | null => {
      if (!side) return [];
      const parts = side.split(":");
      const out: number[] = [];
      for (const part of parts) {
         if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
         out.push(parseInt(part, 16));
      }
      return out;
   };
   const left = parseSide(halves[0]);
   const right = halves.length === 2 ? parseSide(halves[1]) : [];
   if (!left || !right) return null;
   if (halves.length === 1) return left.length === 8 ? left : null;
   const missing = 8 - left.length - right.length;
   if (missing < 1) return null;
   return [...left, ...Array(missing).fill(0), ...right];
}

export function isBlockedIpv6(ip: string): boolean {
   const h = expandIpv6(ip);
   if (!h) return true; // unparseable -> fail closed
   const embeddedV4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
   // IPv4-mapped ::ffff:0:0/96 — dotted AND hex forms
   // (::ffff:7f00:1 is 127.0.0.1): judge the embedded IPv4.
   if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 &&
       h[4] === 0 && h[5] === 0xffff) {
      return isBlockedIpv4(embeddedV4);
   }
   // IPv4-translated ::ffff:0:0:0/96 and NAT64 64:ff9b::/96 /
   // 64:ff9b:1::/48 — translation prefixes, never provider hosts.
   if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 &&
       h[4] === 0xffff && h[5] === 0) return true;
   if (h[0] === 0x64 && h[1] === 0xff9b) return true;
   // IPv4-compatible / unspecified / loopback ::/96.
   if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 &&
       h[4] === 0 && h[5] === 0) return true;
   if (h[0] === 0x100 && (h[1] & 0xffc0) === 0) return true; // discard 100::/64
   if (h[0] === 0x2001 && h[1] === 0x0000) return true; // Teredo 2001::/32
   if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
   if (h[0] === 0x2002) return true; // 6to4 2002::/16
   if ((h[0] & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
   if ((h[0] & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
   if ((h[0] & 0xffc0) === 0xfec0) return true; // site-local fec0::/10 (deprecated)
   if ((h[0] & 0xff00) === 0xff00) return true; // multicast ff00::/8
   return false;
}

/** True when an address must never receive a provider call. */
export function isBlockedIp(ip: string): boolean {
   const version = isIP(ip);
   if (version === 4) return isBlockedIpv4(ip);
   if (version === 6) return isBlockedIpv6(ip);
   return true; // not an IP at all → fail closed
}

/**
 * Resolve a hostname and validate EVERY address. Throws
 * CourierApiError (kind "network") when resolution fails, yields
 * nothing, or yields any blocked address.
 */
export async function resolveValidatedAddresses(
   provider: CourierProviderId,
   hostname: string,
   lookupAll: LookupAllFn = defaultLookupAll,
   timeoutMs: number = DNS_RESOLUTION_TIMEOUT_MS,
): Promise<ResolvedAddress[]> {
   let addresses: ResolvedAddress[];
   let timer: ReturnType<typeof setTimeout> | undefined;
   try {
      // Bounded wait: a hanging resolver must fail safe (network
      // error), never stall the request indefinitely.
      addresses = await Promise.race([
         lookupAll(hostname),
         new Promise<never>((_, reject) => {
            timer = setTimeout(
               () => reject(new Error("DNS resolution timed out")),
               timeoutMs,
            );
            timer.unref?.();
         }),
      ]);
   } catch {
      throw new CourierApiError(
         provider,
         null,
         `${provider} host "${hostname}" could not be resolved.`,
         "network",
      );
   } finally {
      // Never leave the timeout timer holding the event loop after
      // resolution or rejection.
      if (timer) clearTimeout(timer);
   }
   if (!addresses || addresses.length === 0) {
      throw new CourierApiError(
         provider,
         null,
         `${provider} host "${hostname}" resolved to no addresses.`,
         "network",
      );
   }
   for (const entry of addresses) {
      if (isBlockedIp(entry.address)) {
         throw new CourierApiError(
            provider,
            null,
            `${provider} host "${hostname}" resolves to a non-public address — outbound call blocked.`,
            "network",
         );
      }
   }
   return addresses;
}

export interface SecureRequestInit {
   method?: string;
   headers?: Record<string, string>;
   body?: string;
   timeoutMs?: number;
   signal?: AbortSignal;
}

export interface SecureResponse {
   status: number;
   ok: boolean;
   text: () => Promise<string>;
}

export interface SecureTransportDeps {
   lookupAll?: LookupAllFn;
   requestImpl?: typeof https.request;
}

/**
 * Perform one HTTPS request to a provider URL under the controls
 * above. Returns a minimal fetch-shaped response ({ status, ok,
 * text() }) — redirects are NOT followed.
 */
export async function secureCourierRequest(
   provider: CourierProviderId,
   url: string,
   init: SecureRequestInit = {},
   deps: SecureTransportDeps = {},
): Promise<SecureResponse> {
   const check = validateCourierRequestUrl(provider, url);
   if (!check.ok) {
      throw new CourierApiError(
         provider,
         null,
         `Outbound ${provider} call blocked: ${check.reason}`,
         "network",
      );
   }
   if (
      init.body !== undefined &&
      Buffer.byteLength(init.body, "utf8") > MAX_COURIER_REQUEST_BODY_BYTES
   ) {
      throw new CourierApiError(
         provider,
         null,
         `Outbound ${provider} call blocked: request body exceeds ${MAX_COURIER_REQUEST_BODY_BYTES} bytes.`,
         "invalid_response",
      );
   }
   const parsed = new URL(url);
   const hostname = parsed.hostname.toLowerCase();
   const addresses = await resolveValidatedAddresses(
      provider,
      hostname,
      deps.lookupAll ?? defaultLookupAll,
   );
   const requestImpl = deps.requestImpl ?? https.request;
   const timeoutMs = init.timeoutMs ?? 15_000;

   return new Promise<SecureResponse>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error) => {
         if (!settled) {
            settled = true;
            reject(error);
         }
      };
      const req = requestImpl(
         {
            protocol: "https:",
            hostname,
            servername: hostname, // SNI + certificate name = the real host
            port: 443,
            path: `${parsed.pathname}${parsed.search}`,
            method: init.method ?? "GET",
            headers: init.headers ?? {},
            // Pinning: the connection may only use the addresses
            // validated above. Node calls this instead of doing
            // its own resolution, so DNS cannot change between
            // validation and connection.
            lookup: ((_host: string, options: any, callback: any) => {
               const wantedFamily =
                  typeof options === "object" && options ? options.family : 0;
               const chosen =
                  addresses.find((a) => !wantedFamily || a.family === wantedFamily) ??
                  addresses[0];
               if (options && options.all) {
                  callback(null, [chosen]);
               } else {
                  callback(null, chosen.address, chosen.family);
               }
            }) as any,
         },
         (res) => {
            const chunks: Buffer[] = [];
            let receivedBytes = 0;
            res.on("data", (chunk: Buffer) => {
               receivedBytes += chunk.length;
               if (receivedBytes > MAX_COURIER_RESPONSE_BODY_BYTES) {
                  // Oversized provider response: stop reading and
                  // fail closed instead of buffering unbounded data.
                  (res as any).destroy?.();
                  fail(
                     new CourierApiError(
                        provider,
                        res.statusCode ?? null,
                        `${provider} response exceeded ${MAX_COURIER_RESPONSE_BODY_BYTES} bytes and was rejected.`,
                        "invalid_response",
                     ),
                  );
                  return;
               }
               chunks.push(chunk);
            });
            res.on("end", () => {
               if (settled) return;
               settled = true;
               const bodyText = Buffer.concat(chunks).toString("utf8");
               const status = res.statusCode ?? 0;
               resolve({
                  status,
                  ok: status >= 200 && status < 300,
                  text: async () => bodyText,
               });
            });
            res.on("error", () =>
               fail(
                  new CourierApiError(
                     provider,
                     null,
                     `${provider} response stream failed.`,
                     "network",
                  ),
               ),
            );
         },
      );
      req.setTimeout(timeoutMs, () => {
         req.destroy(
            new CourierApiError(
               provider,
               null,
               `${provider} request timed out after ${timeoutMs} ms.`,
               "timeout",
            ),
         );
      });
      req.on("error", (error: Error) => {
         if (error instanceof CourierApiError) fail(error);
         else
            fail(
               new CourierApiError(
                  provider,
                  null,
                  `${provider} request failed before a response was received (network error).`,
                  "network",
               ),
            );
      });
      if (init.signal) {
         const abortError = () => {
            const error = new Error("The operation was aborted.");
            error.name = "AbortError";
            return error;
         };
         if (init.signal.aborted) {
            req.destroy(abortError());
         } else {
            init.signal.addEventListener("abort", () => req.destroy(abortError()), {
               once: true,
            });
         }
      }
      if (init.body) req.write(init.body);
      req.end();
   });
}

/**
 * A fetch-shaped adapter over secureCourierRequest, for the
 * provider clients' injectable transport (http.ts). Header
 * values are flattened to strings; the body must be a string
 * (both provider clients send JSON strings only).
 */
export function createSecureCourierFetch(
   provider: CourierProviderId,
   deps: SecureTransportDeps = {},
): (url: string, init?: any) => Promise<SecureResponse> {
   return async (url: string, init: any = {}) => {
      const headers: Record<string, string> = {};
      const rawHeaders = init.headers ?? {};
      if (typeof rawHeaders.forEach === "function") {
         rawHeaders.forEach((value: string, key: string) => {
            headers[key] = value;
         });
      } else if (Array.isArray(rawHeaders)) {
         for (const [key, value] of rawHeaders) headers[String(key)] = String(value);
      } else {
         for (const [key, value] of Object.entries(rawHeaders)) {
            headers[key] = String(value);
         }
      }
      return secureCourierRequest(
         provider,
         url,
         {
            method: init.method ?? "GET",
            headers,
            body: typeof init.body === "string" ? init.body : undefined,
            signal: init.signal,
         },
         deps,
      );
   };
}
