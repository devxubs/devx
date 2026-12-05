import { describe, expect, it } from "vitest";
import {
   MAX_QUICK_REPLIES,
   QUICK_REPLY_TEXT_MAX,
   parseQuickReplies,
   readQuickRepliesFromConfig,
   validateQuickRepliesInConfig,
   validateQuickReplyInput,
} from "../src/lib/quickReplies";

describe("parseQuickReplies", () => {
   it("returns an empty list for non-arrays", () => {
      expect(parseQuickReplies(null)).toEqual([]);
      expect(parseQuickReplies("nope")).toEqual([]);
      expect(parseQuickReplies({})).toEqual([]);
   });

   it("keeps well-formed replies and trims title/text", () => {
      expect(
         parseQuickReplies([
            { id: "qr_1", title: "  Greeting ", text: "  Hello there  " },
            { id: "qr_2", text: "No title" },
         ]),
      ).toEqual([
         { id: "qr_1", title: "Greeting", text: "Hello there" },
         { id: "qr_2", title: "", text: "No title" },
      ]);
   });

   it("drops entries without an id or with empty text", () => {
      expect(
         parseQuickReplies([
            { title: "x", text: "hello" },
            { id: "qr_1", text: "   " },
            { id: "qr_2", text: 42 },
            null,
            "junk",
            { id: "qr_3", text: "kept" },
         ]),
      ).toEqual([{ id: "qr_3", title: "", text: "kept" }]);
   });

   it("dedupes by id, keeping the first entry", () => {
      const out = parseQuickReplies([
         { id: "qr_1", text: "first" },
         { id: "qr_1", text: "second" },
      ]);
      expect(out).toHaveLength(1);
      expect(out[0].text).toBe("first");
   });

   it("caps the list length", () => {
      const many = Array.from({ length: MAX_QUICK_REPLIES + 5 }, (_, i) => ({
         id: `qr_${i}`,
         text: `reply ${i}`,
      }));
      expect(parseQuickReplies(many)).toHaveLength(MAX_QUICK_REPLIES);
   });
});

describe("readQuickRepliesFromConfig", () => {
   it("reads the quickReplies key out of a customConfig object", () => {
      expect(
         readQuickRepliesFromConfig({
            quickReplies: [{ id: "qr_1", title: "T", text: "Body" }],
            other: 1,
         }),
      ).toEqual([{ id: "qr_1", title: "T", text: "Body" }]);
      expect(readQuickRepliesFromConfig(null)).toEqual([]);
      expect(readQuickRepliesFromConfig({})).toEqual([]);
   });
});

describe("validateQuickRepliesInConfig", () => {
   it("accepts an absent key and a well-formed list", () => {
      expect(validateQuickRepliesInConfig({}).ok).toBe(true);
      expect(
         validateQuickRepliesInConfig({
            quickReplies: [{ id: "qr_1", title: "T", text: "Body" }],
         }).ok,
      ).toBe(true);
   });

   it("rejects a non-array, duplicate ids and empty text", () => {
      expect(validateQuickRepliesInConfig({ quickReplies: "x" }).ok).toBe(false);
      expect(
         validateQuickRepliesInConfig({
            quickReplies: [
               { id: "qr_1", text: "a" },
               { id: "qr_1", text: "b" },
            ],
         }).ok,
      ).toBe(false);
      expect(
         validateQuickRepliesInConfig({
            quickReplies: [{ id: "qr_1", text: "  " }],
         }).ok,
      ).toBe(false);
   });

   it("rejects oversized text", () => {
      expect(
         validateQuickRepliesInConfig({
            quickReplies: [
               { id: "qr_1", text: "x".repeat(QUICK_REPLY_TEXT_MAX + 1) },
            ],
         }).ok,
      ).toBe(false);
   });
});

describe("validateQuickReplyInput", () => {
   it("trims and accepts a valid payload", () => {
      expect(validateQuickReplyInput({ title: " Hi ", text: "  Body " })).toEqual({
         ok: true,
         title: "Hi",
         text: "Body",
      });
   });

   it("requires non-empty text", () => {
      expect(validateQuickReplyInput({ text: "" }).ok).toBe(false);
      expect(validateQuickReplyInput({}).ok).toBe(false);
      expect(validateQuickReplyInput({ text: 42 }).ok).toBe(false);
   });
});
