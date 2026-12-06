import { describe, expect, it } from "vitest";
import {
   detectSlashToken,
   filterQuickReplies,
} from "../src/lib/slashQuickReply";
import type { QuickReply } from "../src/lib/quickReplies";

describe("detectSlashToken", () => {
   it("triggers at the start of a message", () => {
      expect(detectSlashToken("/")).toEqual({ query: "", tokenLength: 1 });
      expect(detectSlashToken("/ord")).toEqual({ query: "ord", tokenLength: 4 });
   });

   it("triggers after whitespace", () => {
      expect(detectSlashToken("hello /ord")).toEqual({ query: "ord", tokenLength: 4 });
      expect(detectSlashToken("hello  /")).toEqual({ query: "", tokenLength: 1 });
      expect(detectSlashToken("hello\t/or")).toEqual({ query: "or", tokenLength: 3 });
   });

   it("triggers at a fresh line's text node (newline boundary)", () => {
      // A new line in the contentEditable starts a new text
      // node, so the node-local text begins with the token.
      expect(detectSlashToken("/thanks")).toEqual({ query: "thanks", tokenLength: 7 });
   });

   it("does not trigger inside ordinary words", () => {
      expect(detectSlashToken("say/there")).toBeNull();
      expect(detectSlashToken("and/or")).toBeNull();
      expect(detectSlashToken("word/")).toBeNull();
   });

   it("does not trigger inside URLs", () => {
      expect(detectSlashToken("https://example.com")).toBeNull();
      expect(detectSlashToken("see https://")).toBeNull();
      expect(detectSlashToken("example.com/pa")).toBeNull();
   });

   it("does not trigger for email addresses or plain text", () => {
      expect(detectSlashToken("mail@x.com")).toBeNull();
      expect(detectSlashToken("hello")).toBeNull();
      expect(detectSlashToken("")).toBeNull();
   });

   it("closes after a space ends the token", () => {
      expect(detectSlashToken("/ord ")).toBeNull();
      expect(detectSlashToken("/ord please")).toBeNull();
   });

   it("tracks the query as more characters are typed", () => {
      expect(detectSlashToken("/o")).toEqual({ query: "o", tokenLength: 2 });
      expect(detectSlashToken("/ord")).toEqual({ query: "ord", tokenLength: 4 });
   });
});

const REPLIES: QuickReply[] = [
   { id: "qr_1", title: "Order Status", text: "Your order is on the way — thanks!" },
   { id: "qr_2", title: "Greeting", text: "Hello! How can I help you today?" },
   { id: "qr_3", title: "Payment", text: "We accept bKash and cash on delivery." },
];

describe("filterQuickReplies", () => {
   it("returns everything for an empty query", () => {
      expect(filterQuickReplies(REPLIES, "")).toEqual(REPLIES);
      expect(filterQuickReplies(REPLIES, "   ")).toEqual(REPLIES);
   });

   it("filters by title", () => {
      expect(filterQuickReplies(REPLIES, "order").map((r) => r.id)).toEqual(["qr_1"]);
      expect(filterQuickReplies(REPLIES, "greet").map((r) => r.id)).toEqual(["qr_2"]);
   });

   it("filters by reply text", () => {
      expect(filterQuickReplies(REPLIES, "bkash").map((r) => r.id)).toEqual(["qr_3"]);
      expect(filterQuickReplies(REPLIES, "on the way").map((r) => r.id)).toEqual(["qr_1"]);
   });

   it("is case-insensitive", () => {
      expect(filterQuickReplies(REPLIES, "ORDER").map((r) => r.id)).toEqual(["qr_1"]);
      expect(filterQuickReplies(REPLIES, "HeLLo").map((r) => r.id)).toEqual(["qr_2"]);
   });

   it("returns an empty list when nothing matches", () => {
      expect(filterQuickReplies(REPLIES, "zzz")).toEqual([]);
   });
});
