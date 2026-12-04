import assert from "node:assert/strict";
import { test } from "node:test";
import { imageEmbed, referencedAttachmentIds, resolveEmbeds } from "../src/components/noteAttachments.ts";

const first = imageEmbed("shot [1].png", "local-a");
const second = imageEmbed("two.png", "local-b");

test("escapes the file name inside the embed", () => {
  assert.equal(first, "![shot \\[1\\].png](attachment:local-a)");
  assert.deepEqual([...referencedAttachmentIds(`${first}\ntext\n${second}`)], ["local-a", "local-b"]);
});

test("points uploaded pictures at server IDs and drops pending ones", () => {
  const body = `intro\n${first}\n${second}\nend ${second}`;
  assert.equal(
    resolveEmbeds(body, new Map([["local-a", "srv1"]])),
    "intro\n![shot \\[1\\].png](attachment:srv1)\nend ",
  );
});

test("leaves other text and existing attachments alone", () => {
  const body = "a\n\n![x](attachment:abc123)\n";
  assert.equal(resolveEmbeds(body, new Map()), body);
});
