import type { ActionExecutor } from "../shared/types.js";

export const conditionAction: ActionExecutor = async (ctx) => {
  const value = (ctx.resolvedValue || "").toLowerCase();
  const truthy = ["1", "true", "yes", "y"].includes(value);
  const falsy = ["0", "false", "no", "n"].includes(value);
  const result = truthy || (!falsy && Boolean(value));
  return {
    output: {
      condition_result: result,
      source_value: ctx.resolvedValue || "",
    },
    message: `Condition evaluated as ${result ? "TRUE" : "FALSE"}`,
  };
};

