import { parserEngine } from "../core/parser-engine.js";
import { resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const extractTextAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  const text = await parserEngine.extractText(ctx.page, ctx.frame, selector);
  return {
    output: { text },
    message: `Extracted text from ${selector}`,
  };
};

