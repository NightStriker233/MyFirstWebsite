import pg from "pg";
import { createStatsHandler } from "./_lib/stats-handler.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  ssl: { rejectUnauthorized: false }
});

export default createStatsHandler({ pool });
