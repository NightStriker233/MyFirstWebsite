import pg from "pg";
import { createPostsHandler } from "./_lib/posts-handler.js";

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  ssl: { rejectUnauthorized: false }
});

export default createPostsHandler({ pool });
