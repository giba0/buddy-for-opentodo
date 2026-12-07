import assert from "node:assert/strict";
import test from "node:test";
import { editList, formProblem, newLabel, newProject } from "../src/components/manageModel.ts";

const suggestions = {
  projects: [{ id: "p1", name: "Work", parentId: null, color: "#2563eb" }],
  labels: [{ id: "l1", name: "call", color: null }, { id: "l2", name: "home", color: null }],
};

test("refuses an empty name and a label name already taken", () => {
  const form = newLabel(suggestions, undefined);
  assert.equal(formProblem(form, "  "), "Enter a name.");
  assert.equal(formProblem(form, "CALL"), "That name is already in use.");
  assert.equal(formProblem(form, "errand"), "");
  assert.equal(formProblem(editList(suggestions, "label", "l1"), "Call"), "");
  assert.equal(formProblem(newProject(false), "Work"), "");
});

test("builds the change of each form", () => {
  assert.deepEqual(editList(suggestions, "project", "p1").change("Job", undefined), { action: "editProject", id: "p1", name: "Job", color: undefined });
  assert.equal(editList(suggestions, "project", "p1").archivable, true);
  assert.equal(editList(suggestions, "label", "l1").archivable, false);
  assert.equal(editList(suggestions, "project", "gone"), null);
  assert.match(newProject(true).note, /default workspace/);
});
