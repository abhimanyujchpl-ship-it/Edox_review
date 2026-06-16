import "dotenv/config";
import { verifyDbConnection } from "./config/db.js";
import { ensureRentSchema } from "./submodules/rent/rent.schema.js";
import { createTrackerApp } from "./app.js";

const port = Number(process.env.PORT || 5201);

async function start() {
  await verifyDbConnection();
  await ensureRentSchema();
  const app = createTrackerApp({ port });

  app.listen(port, "127.0.0.1", () => {
    console.log(`Tracker backend running at http://127.0.0.1:${port}`);
  });
}

start().catch((error) => {
  console.error("Tracker backend startup failed:", error);
  process.exit(1);
});
