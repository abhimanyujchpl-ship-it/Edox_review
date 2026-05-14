import { parserEngine } from "../core/parser-engine.js";
import { resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const extractTableAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  const table = await parserEngine.extractTable(ctx.page, ctx.frame, selector);
  return {
    output: table,
    message: `Extracted table from ${selector}`,
  };
};

