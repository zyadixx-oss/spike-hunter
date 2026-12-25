import { migrate } from '../db/migrate.ts';
import { pool } from '../db/pool.ts';

await migrate();
console.log('Database is up to date.');
await pool.end();
