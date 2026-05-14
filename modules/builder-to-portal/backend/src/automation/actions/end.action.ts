import type { ActionExecutor } from "../shared/types.js";

export const endAction: ActionExecutor = async () => {
  return {
    output: { ended: true },
    message: "Workflow end step reached.",
  };
};

