import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";
import { poolOptions } from "./connection";

export const pool = new Pool({ ...poolOptions("app"), connectionTimeoutMillis: 30_000 });

export const db = drizzle(pool, { schema });
export type Database = typeof db;
