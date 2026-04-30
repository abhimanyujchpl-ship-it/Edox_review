export type AuthUser = { id: string; email: string };

declare global {
  // eslint-disable-next-line no-var
  var __authUser: AuthUser | undefined;
}

export async function requireAuth(req: import("express").Request, res: import("express").Response, next: import("express").NextFunction) {
  (req as any).user = { id: "tds-public", email: "tds@local" };
  return next();
}
