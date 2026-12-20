import pg from "pg";
import { createAuthHandler } from "./_lib/auth-handler.js";
import { createSessionStore } from "./_lib/sessions.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  ssl: { rejectUnauthorized: false }
});
const sessions = createSessionStore({ pool });

export default createAuthHandler({ sessions });
