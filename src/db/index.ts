// Database client for the app's own tables (Neon over HTTP, Drizzle ORM).

import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

if (!process.env.DATABASE_URL) {
  throw new Error("Missing DATABASE_URL");
}

export const db = drizzle(process.env.DATABASE_URL, { schema });
