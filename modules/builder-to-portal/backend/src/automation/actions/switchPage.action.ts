import type { ActionExecutor } from "../shared/types.js";

export const switchPageAction: ActionExecutor = async (ctx) => {
  const pages = ctx.session.context.pages();
  const nextPage = pages[pages.length - 1] || ctx.page;
  await nextPage.bringToFront();
  ctx.session.page = nextPage;
  return {
    message: `Switched active page. Total pages: ${pages.length}`,
  };
};

