// server.js — bootstrap: init DB connection, then start the HTTP server.
const http = require("http");
const { createApp } = require("./app");
const { AppDataSource } = require("./infrastructure/database/dataSource");
const { initSocketServer } = require("./infrastructure/realtime/socketServer");
const { env } = require("./config/env");
const { ServiceDeskEscalationService } = require("./modules/serviceDesk/services/serviceDeskEscalation.service");
const { SlaEscalationService } = require("./modules/sla/services/slaEscalation.service");
const { EmailLogRetentionService } = require("./modules/emailLog/services/emailLogRetention.service");
const { SubscriptionReminderService } = require("./modules/subscription/services/subscriptionReminder.service");

// On a stop signal (a redeploy, Ctrl+C): stop taking requests, let the ones in
// flight finish, and hand the database connections back. Without this a new
// instance starts while the old one still holds its connections, and on a small
// database those seats are what the new one needs.
function closeOnSignal(httpServer, io) {
  let closing = false;
  const close = async (signal) => {
    if (closing) return;
    closing = true;
    console.info(`[Server] ${signal} received, shutting down`);
    // Whatever is still open after this, go anyway.
    setTimeout(() => process.exit(1), 10_000).unref();
    try {
      // Disconnects the sockets and closes httpServer, once its requests are done.
      const stopped = new Promise((resolve) => io.close(resolve));
      httpServer.closeIdleConnections();
      await stopped;
      await AppDataSource.destroy();
      console.info("[DB] Connections closed");
      process.exit(0);
    } catch (err) {
      console.error("[Server] Shutdown failed:", err);
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void close("SIGTERM"));
  process.on("SIGINT", () => void close("SIGINT"));
}

async function bootstrap() {
  try {
    await AppDataSource.initialize();
    console.info("[DB] Connected to PostgreSQL");

    const app = createApp();
    const httpServer = http.createServer(app); // Socket.IO needs the raw HTTP server, not just Express.
    const io = initSocketServer(httpServer);

    httpServer.listen(env.port, () => {
      console.info(`[Server] Listening on http://localhost:${env.port} (${env.nodeEnv})`);
    });
    closeOnSignal(httpServer, io);

    // IT requests: escalate approvals and fulfilment that run past their
    // service level. Safe on several servers (advisory lock + idempotent).
    ServiceDeskEscalationService.Instance.start();
    // SLA: the same for tickets, bugs and feature requests past an SLA target.
    SlaEscalationService.Instance.start();
    // Email log: drop entries older than the retention window (90 days).
    EmailLogRetentionService.Instance.start();
    // Plans: remind organisations (and the platform owner) before a paid plan
    // or trial ends, and when it has. Same lock-and-claim safety as above.
    SubscriptionReminderService.Instance.start();
  } catch (err) {
    console.error("[Startup] Failed to start server:", err);
    // The usual cause is the database being unreachable, which the raw error
    // doesn't make obvious. Say which host, and what to check.
    if (["ENOTFOUND", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN"].includes(err && err.code)) {
      console.error(
        `[Startup] The database at ${env.db.host}:${env.db.port} can't be reached (${err.code}). ` +
          "Check: this machine is online (and any VPN), DB_HOST/DB_PORT in your .env, and that the database service is running " +
          "(hosted free databases are powered off when idle)."
      );
    }
    process.exit(1);
  }
}

bootstrap();
