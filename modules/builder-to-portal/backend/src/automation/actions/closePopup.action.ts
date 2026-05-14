import type { ActionExecutor } from "../shared/types.js";

export const closePopupAction: ActionExecutor = async (ctx) => {
  const pages = ctx.session.context.pages();
  if (pages.length <= 1) {
    return { message: "No popup page to close." };
  }
  const active = pages[pages.length - 1];
  if (active !== ctx.page) {
    await active.close();
    return { message: "Closed non-active popup page." };
  }
  await active.close();
  const fallback = ctx.session.context.pages()[0];
  await fallback.bringToFront();
  ctx.session.page = fallback;
  return { message: "Closed popup and switched back to primary page." };
};

