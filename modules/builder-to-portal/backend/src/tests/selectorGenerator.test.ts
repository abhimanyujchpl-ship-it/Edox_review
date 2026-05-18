import { test } from "node:test";
import assert from "node:assert/strict";

import { generateSelectorFromHtml } from "../automation/selectors/selectorGenerator.js";

test("selector generator prefers id selector", () => {
  const result = generateSelectorFromHtml(
    `<input id="userName" name="username" aria-label="Username" placeholder="Enter user" />`
  );
  assert.equal(result.generated_selector, "#userName");
  assert.equal(result.selector_candidates[0]?.reason, "id");
});

test("selector generator falls back to text when id missing", () => {
  const result = generateSelectorFromHtml(`<button>Proceed to Login</button>`);
  assert.equal(result.detected_attributes.tag, "button");
  assert.ok(result.selector_candidates.length >= 1);
});

