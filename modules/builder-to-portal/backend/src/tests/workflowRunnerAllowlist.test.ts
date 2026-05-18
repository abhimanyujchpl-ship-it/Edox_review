import { test } from "node:test";
import assert from "node:assert/strict";

import { actionRegistry } from "../automation/actions/actionRegistry.js";

test("action registry exposes all supported workflow actions", () => {
  const requiredActions = [
    "open_url",
    "click",
    "fill",
    "select",
    "check",
    "uncheck",
    "wait_for_selector",
    "wait_for_text",
    "wait_for_url",
    "wait_fixed",
    "pause_manual",
    "extract_text",
    "extract_table",
    "download_file",
    "screenshot",
    "switch_frame",
    "switch_page",
    "close_popup",
    "condition",
    "end",
  ];

  requiredActions.forEach((action) => {
    assert.equal(typeof actionRegistry[action], "function", `Missing action executor: ${action}`);
  });
});

