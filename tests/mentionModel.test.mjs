import assert from "node:assert/strict";
import test from "node:test";
import { insertMention, mentionIds, mentionParts, mentionQuery, suggestPeople } from "../src/components/mentionModel.ts";

const people = [
  { id: "me", name: "Gil", you: true },
  { id: "bob", name: "Bob", you: false },
  { id: "bs", name: "Bob Smith", you: false },
  { id: "al", name: "Alice", you: false },
];

test("finds the word being typed after an @", () => {
  assert.deepEqual(mentionQuery("hi @bo", 6), { start: 3, query: "bo" });
  assert.deepEqual(mentionQuery("@", 1), { start: 0, query: "" });
  assert.deepEqual(mentionQuery("hi @Bob S", 9), { start: 3, query: "Bob S" });
  assert.equal(mentionQuery("mail me@x.com", 13), null);
  assert.equal(mentionQuery("no at here", 4), null);
  assert.equal(mentionQuery("@a\nb", 4), null);
  assert.equal(mentionQuery(`@${"x".repeat(41)}`, 42), null);
});

test("suggests others, names that start with it first, never you", () => {
  assert.deepEqual(suggestPeople(people, "b").map((p) => p.id), ["bob", "bs"]);
  assert.deepEqual(suggestPeople(people, "ice").map((p) => p.id), ["al"]);
  assert.deepEqual(suggestPeople(people, "g"), []);
  assert.equal(suggestPeople(people, "").length, 3);
});

test("inserts the name where the word was", () => {
  assert.deepEqual(insertMention("hi @bo there", 3, 6, "Bob"), { text: "hi @Bob  there", caret: 8 });
});

test("lists the names a text holds, once each, the longest name first", () => {
  assert.deepEqual(mentionIds("@Bob Smith and @Bob and @Bob again, @Alice.", people), ["bs", "bob", "al"]);
  assert.deepEqual(mentionIds("mail bob@Alice and @Bobby", people), []);
  assert.deepEqual(mentionIds("@Gil", people), ["me"]);
});

test("cuts a text into plain pieces and names", () => {
  assert.deepEqual(mentionParts("Hi @Alice, ok?", people), [
    { text: "Hi ", mention: false },
    { text: "@Alice", mention: true },
    { text: ", ok?", mention: false },
  ]);
  assert.deepEqual(mentionParts("nothing", people), [{ text: "nothing", mention: false }]);
});
