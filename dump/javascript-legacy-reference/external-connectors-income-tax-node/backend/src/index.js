import incomeTaxRouter from "./routes/incomeTax.routes.js";

export function getIncomeTaxRouter() {
  return incomeTaxRouter;
}

export function registerIncomeTaxRoutes(app, mountPath = "/api/external-connectors/income-tax") {
  if (!app || typeof app.use !== "function") {
    throw new Error("registerIncomeTaxRoutes requires an app instance with use()");
  }
  app.use(mountPath, incomeTaxRouter);
}

