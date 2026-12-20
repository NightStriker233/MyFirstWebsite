import pg from "pg";
import { createPostsHandler } from "./_lib/posts-handler.js";
import { createSessionStore } from "./_lib/sessions.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  ssl: { rejectUnauthorized: false }
});
const sessions = createSessionStore({ pool });

export default createPostsHandler({ pool, sessions });
