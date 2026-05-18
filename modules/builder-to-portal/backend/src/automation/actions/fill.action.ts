import { pickTarget, requireValue, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

function isLikelyFlutterSelector(selector: string): boolean {
  const normalized = selector.toLowerCase();
  return (
    normalized.includes("flutter-view") ||
    normalized.includes("flt-") ||
    normalized.includes("semantics-host") ||
    normalized.includes("text-editing-host")
  );
}

async function keyboardFill(ctx: Parameters<ActionExecutor>[0], value: string): Promise<void> {
  // Focus target first so key events hit the active editable region in web/Flutter apps.
  const selector = resolveSelectorOrThrow(ctx);
  const target = pickTarget(ctx, selector);
  await target.click({ timeout: ctx.step.timeout_ms, force: true });
  await ctx.page.keyboard.press("Control+A");
  await ctx.page.keyboard.press("Delete");
  await ctx.page.keyboard.type(value, { delay: 25 });
}

export const fillAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  const value = requireValue(ctx);
  const target = pickTarget(ctx, selector);

  try {
    await target.fill(value, { timeout: ctx.step.timeout_ms });
    return {
      message: `Filled ${selector}`,
    };
  } catch (error) {
    await keyboardFill(ctx, value);
    return {
      message: `Filled ${selector} using keyboard fallback${isLikelyFlutterSelector(selector) ? " (Flutter-aware)" : ""}.`,
      output: {
        fill_fallback_used: true,
        fallback_mode: "keyboard",
        original_error: error instanceof Error ? error.message : "fill_failed",
      },
    };
  }
};
