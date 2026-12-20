import pg from "pg";
import { createClipsHandler } from "./_lib/clips-handler.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  ssl: { rejectUnauthorized: false }
});

export default createClipsHandler({ pool });
