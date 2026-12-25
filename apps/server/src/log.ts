import pino from 'pino';
import { config } from './config.ts';

export const log = pino({ level: config.LOG_LEVEL, base: null, timestamp: pino.stdTimeFunctions.isoTime });
export const nowSec = (): number => Math.floor(Date.now() / 1000);
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
