import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// Read-only connection to the Royal Roll Call database, for showing students' Royal Roll Call
// events next to Royals Outreach's. The role behind ROLL_CALL_DATABASE_URL can only SELECT the
// club, membership, group and event tables (see royal_roll_call's sql/royals-outreach-read-only-role.sql).
// Those event tables match this app's schema; Royal Roll Call's club_data lacks this app's hour
// settings, so only read club_name and is_deleted from it. Null when the variable is not set:
// Royal Roll Call events are then left out.
export const rollCallDb = process.env.ROLL_CALL_DATABASE_URL
  ? drizzle(process.env.ROLL_CALL_DATABASE_URL, { schema })
  : null;

export type AppDb = NonNullable<typeof rollCallDb>;
