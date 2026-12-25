import { AlertService } from './alerts.ts';
import { buildServer } from './api/server.ts';
import { BacktestRunner } from './backtest/runner.ts';
import { config, isProd } from './config.ts';
import { migrate } from './db/migrate.ts';
import { pool } from './db/pool.ts';
import { failInterruptedBacktests } from './db/repo.ts';
import { DerivClient } from './deriv/client.ts';
import { HistoryStore } from './deriv/history.ts';
import { errMsg, log, sleep } from './log.ts';
import { MarketMonitor } from './market/monitor.ts';
import { SettingsStore } from './settings.ts';

async function main(): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await migrate();
      break;
    } catch (e) {
      if (i >= 10) throw e;
      log.warn({ err: errMsg(e) }, 'database not ready, retrying');
      await sleep(3000);
    }
  }
  await failInterruptedBacktests();
  if (isProd && !config.ADMIN_TOKEN) log.warn('ADMIN_TOKEN is empty: settings and backtests are read-only');

  const settings = new SettingsStore();
  await settings.load();
  const alerts = new AlertService(settings);
  const client = new DerivClient({ url: config.DERIV_WS_URL, perMinute: config.DERIV_REQUESTS_PER_MINUTE, proxy: process.env.HTTPS_PROXY ?? process.env.https_proxy });
  const history = new HistoryStore(client);
  const monitor = new MarketMonitor(client, history, settings, alerts);
  const backtests = new BacktestRunner(client, history, monitor);
  const app = await buildServer({ client, monitor, settings, alerts, backtests });

  await monitor.start();
  await app.listen({ host: config.HOST, port: config.PORT });
  log.info({ port: config.PORT, mode: settings.activeMode }, 'SPIKE HUNTER server is running (paper trading only)');

  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    log.info({ sig }, 'shutting down');
    await monitor.stop();
    await Promise.race([app.close(), sleep(3000)]);
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

process.on('unhandledRejection', (e) => log.error({ err: errMsg(e) }, 'unhandled rejection'));
main().catch((e) => {
  log.fatal({ err: errMsg(e) }, 'startup failed');
  process.exit(1);
});
