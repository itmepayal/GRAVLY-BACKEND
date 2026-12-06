import crypto from "crypto";
import express, { Request, RequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import mongoose from "mongoose";
import logger, { runWithLogContext } from "../config/logger.config.js";
import { serverConfig } from "../config/index.js";
import {
  corsOptions,
  extractOrigin,
  getAllowedOrigins,
} from "../config/cors.config.js";
import { swaggerSpec } from "../config/swagger.config.js";
import v1Router from "../routers/v1/index.router.js";
import {
  authenticate,
  authorize,
} from "../middlewares/authenticate.middleware.js";
import {
  appErrorHandler,
  genericErrorHandler,
} from "../middlewares/error.middleware.js";
import { multerErrorHandler } from "../middlewares/upload.middleware.js";
import { NotFoundError } from "../utils/errors/app.error.js";

import {
  getRedisHealthDetails,
  isTcpRedisConfigured,
  isUpstashRestConfigured,
} from "../config/redis.config.js";
import { getSocketHealthStatus } from "../socket/index.js";

export { corsOptions };

const resolveTrustProxy = (): boolean | number | string => {
  const raw = process.env.TRUST_PROXY?.trim();
  if (raw !== undefined) {
    if (!raw || raw === "false") return false;
    if (raw === "true") return 1;
    if (/^\d+$/.test(raw)) return Number(raw);
    return raw;
  }
  return serverConfig.TRUST_PROXY;
};

let serverDraining = false;

export const markServerDraining = (draining = true): void => {
  serverDraining = draining;
};

export const isServerDraining = (): boolean => serverDraining;

export const createApp = (): express.Application => {
  const app = express();

  // 1. Security and proxy configuration
  app.disable("x-powered-by");
  app.set("trust proxy", resolveTrustProxy());

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:", "https:"],
          connectSrc: ["'self'", ...getAllowedOrigins()],
          fontSrc: ["'self'", "data:"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      hsts:
        serverConfig.NODE_ENV === "production"
          ? {
              maxAge: 31536000,
              includeSubDomains: true,
              preload: false,
            }
          : false,
      frameguard: { action: "deny" },
      noSniff: true,
      referrerPolicy: { policy: "no-referrer" },
      crossOriginOpenerPolicy: { policy: "same-origin" },
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );

  // 2 & 3. Centralized CORS middleware and OPTIONS preflight handling
  app.use(cors(corsOptions));
  app.options(/.*/, cors(corsOptions));

  // 4. Request ID and logging middleware
  app.use((req, res, next) => {
    const incoming = req.headers["x-request-id"];
    const sanitized =
      typeof incoming === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(incoming)
        ? incoming
        : crypto.randomUUID();
    (req as Request & { requestId?: string }).requestId = sanitized;
    res.setHeader("X-Request-ID", sanitized);

    const startedAt = performance.now();
    const rawPath = (req.originalUrl || req.url || "/").split("?")[0];
    const isHealthProbe =
      rawPath === "/health";

    res.once("finish", () => {
      if (
        (res.locals as { __serverErrorLogged?: boolean }).__serverErrorLogged
      ) {
        return;
      }

      const durationMs =
        Math.round((performance.now() - startedAt) * 100) / 100;
      const statusCode = res.statusCode;
      const routeTemplate = req.route?.path
        ? `${req.baseUrl}${String(req.route.path)}`
        : rawPath;
      const userId = req.user?._id ? String(req.user._id) : undefined;
      const contentLengthHeader = res.getHeader("content-length");
      const responseBytes =
        typeof contentLengthHeader === "string" ||
        typeof contentLengthHeader === "number"
          ? Number(contentLengthHeader)
          : undefined;

      const meta = {
        requestId: sanitized,
        method: req.method,
        route: routeTemplate,
        statusCode,
        durationMs,
        ...(responseBytes !== undefined && Number.isFinite(responseBytes)
          ? { responseBytes }
          : {}),
        ip: req.ip,
        ...(userId ? { userId } : {}),
        operation: "HTTP_REQUEST",
      };

      if (statusCode >= 500) {
        logger.error("HTTP request failed", meta);
      } else if (statusCode >= 400) {
        if (!isHealthProbe) {
          logger.warn("HTTP request completed with client error", meta);
        }
      } else if (isHealthProbe) {
        logger.debug("Health probe completed", meta);
      } else {
        logger.info("HTTP request completed", meta);
      }
    });

    runWithLogContext(
      {
        requestId: sanitized,
        method: req.method,
        route: rawPath,
        ip: req.ip,
      },
      next,
    );
  });

  // 5. Body parsing
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString("utf8");
      },
    }),
  );

  // Consolidated health probe. MongoDB state is local; Redis diagnostics are
  // bounded so an unreachable Redis service cannot hold the health request.
  /**
   * @openapi
   * /health:
   *   get:
   *     tags: [System]
   *     operationId: getHealth
   *     summary: Report process liveness, readiness, and dependency health
   *     description: Public health endpoint. Liveness is independent of dependencies. Readiness requires MongoDB, a non-draining process, and healthy Redis when Redis fail-closed mode is enabled. Redis diagnostics are bounded to 1500 ms.
   *     servers:
   *       - url: http://localhost:8000
   *         description: Local backend origin
   *       - url: https://gravly-backend-api.onrender.com
   *         description: Production backend origin
   *     responses:
   *       '200':
   *         description: The process is live and the application is ready.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/HealthResponse' }
   *             example:
   *               success: true
   *               status: healthy
   *               message: Application is healthy
   *               data:
   *                 live: true
   *                 ready: true
   *                 draining: false
   *                 uptime: 3600
   *                 timestamp: '2026-12-06T15:00:00.000Z'
   *                 dependencies:
   *                   mongodb: { status: healthy }
   *                   redis: { status: healthy, critical: true }
   *                   socketIO: { status: healthy, initialized: true }
   *       '503':
   *         description: The process is live but the application is not ready, or a health check failed.
   *         content:
   *           application/json:
   *             schema: { $ref: '#/components/schemas/HealthResponse' }
   *             example:
   *               success: false
   *               status: unhealthy
   *               message: Application is not ready
   *               data:
   *                 live: true
   *                 ready: false
   *                 draining: false
   *                 uptime: 3600
   *                 timestamp: '2026-12-06T15:00:00.000Z'
   *                 dependencies:
   *                   mongodb: { status: unhealthy }
   *                   socketIO: { status: unavailable, initialized: false }
   */
  app.get("/health", async (_req, res) => {
    const dbConnected = mongoose.connection.readyState === 1;
    const redisRequired =
      process.env.REDIS_REVOCATION_FAIL_CLOSED !== undefined
        ? process.env.REDIS_REVOCATION_FAIL_CLOSED !== "false"
        : serverConfig.REDIS_REVOCATION_FAIL_CLOSED;
    const redisConfigured =
      isTcpRedisConfigured() || isUpstashRestConfigured();
    const redisTimeout = Symbol("redis-timeout");
    const redisFailure = Symbol("redis-failure");
    let redisTimer: NodeJS.Timeout | undefined;
    const redisResult = redisConfigured
      ? await Promise.race([
          getRedisHealthDetails().catch(() => redisFailure),
          new Promise<typeof redisTimeout>((resolve) => {
            redisTimer = setTimeout(() => resolve(redisTimeout), 1500);
            redisTimer.unref?.();
          }),
        ])
      : null;
    if (redisTimer) clearTimeout(redisTimer);
    const redisDetails =
      typeof redisResult === "object" && redisResult !== null
        ? redisResult
        : null;
    const socketStatus = getSocketHealthStatus();
    const redisHealthy = redisDetails?.healthy === true;
    const redisReady = !redisRequired || redisHealthy;
    const ready = dbConnected && redisReady && !serverDraining;
    const status = ready ? "healthy" : "unhealthy";
    const dependencies: Record<string, unknown> = {
      mongodb: { status: dbConnected ? "healthy" : "unhealthy" },
      socketIO: {
        status: socketStatus.initialized ? "healthy" : "unavailable",
        ...socketStatus,
      },
    };
    if (redisConfigured || redisRequired) {
      dependencies.redis = {
        status: redisHealthy ? "healthy" : "unhealthy",
        critical: redisRequired,
        ...(!redisConfigured
          ? { configured: false }
          : redisDetails
            ? { diagnostics: redisDetails }
            : {
                timedOut: redisResult === redisTimeout,
                checkFailed: redisResult === redisFailure,
              }),
      };
    }

    res.status(ready ? 200 : 503).json({
      success: ready,
      status,
      message: ready ? "Application is healthy" : "Application is not ready",
      data: {
        live: true,
        ready,
        draining: serverDraining,
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        dependencies,
      },
    });
  });

  const safeKeyEquals = (a: string, b: string): boolean => {
    const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
    const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
    return crypto.timingSafeEqual(hashA, hashB);
  };

  const swaggerAccessGuard: RequestHandler = (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const configuredKey = process.env.SWAGGER_ACCESS_KEY?.trim();
    const headerKey =
      typeof req.headers["x-swagger-key"] === "string"
        ? req.headers["x-swagger-key"].trim()
        : "";

    if (
      configuredKey &&
      configuredKey.length >= 16 &&
      headerKey &&
      safeKeyEquals(headerKey, configuredKey)
    ) {
      next();
      return;
    }

    authenticate(req, res, (authErr?: unknown) => {
      if (authErr) {
        next(authErr);
        return;
      }
      authorize("admin")(req, res, next);
    });
  };

  const swaggerEnabled =
    process.env.ENABLE_SWAGGER?.trim().toLowerCase() !== "false";
  const configuredSwaggerKey = process.env.SWAGGER_ACCESS_KEY?.trim() ?? "";
  const swaggerRestricted =
    process.env.SWAGGER_REQUIRE_AUTH?.trim().toLowerCase() === "true" ||
    configuredSwaggerKey.length >= 16;

  if (swaggerEnabled) {
    const swaggerServerOrigins = Array.isArray(
      (swaggerSpec as { servers?: Array<{ url?: string }> }).servers,
    )
      ? ((swaggerSpec as { servers?: Array<{ url?: string }> }).servers ?? [])
          .map((server) => extractOrigin(server?.url))
          .filter((origin): origin is string => Boolean(origin))
      : [];

    const swaggerCsp = helmet.contentSecurityPolicy({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc: [
          "'self'",
          ...Array.from(
            new Set([...getAllowedOrigins(), ...swaggerServerOrigins]),
          ),
        ],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests:
          serverConfig.NODE_ENV === "production" ? [] : null,
      },
    });

    const noStoreHeader: RequestHandler = (_req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    };

    const redirectDocsRoot: RequestHandler = (req, res, next) => {
      const cleanOriginal = (req.originalUrl || req.url || "").split("?")[0];
      if (
        (req.method === "GET" || req.method === "HEAD") &&
        cleanOriginal === "/docs"
      ) {
        const queryIdx = (req.originalUrl || "").indexOf("?");
        const qs = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : "";
        res.redirect(301, `/docs/${qs}`);
        return;
      }
      next();
    };

    const swaggerMiddlewares: RequestHandler[] = swaggerRestricted
      ? [swaggerAccessGuard, swaggerCsp]
      : [noStoreHeader, swaggerCsp];

    app.get("/docs-json", ...swaggerMiddlewares, (_req, res) => {
      res.json(swaggerSpec);
    });

    app.use(
      "/docs",
      ...swaggerMiddlewares,
      redirectDocsRoot,
      swaggerUi.serve,
      swaggerUi.setup(swaggerSpec, {
        swaggerOptions: {
          withCredentials: true,
          persistAuthorization: true,
          url: "/docs-json",
        },
        customSiteTitle: "Gravly API Docs",
      }),
    );
  }

  app.use("/api/v1", v1Router);

  app.use((req, _res, next) => {
    logger.warn("Route not found", {
      requestId: (req as Request & { requestId?: string }).requestId,
      method: req.method,
      route: (req.originalUrl || req.url).split("?")[0],
      operation: "HTTP_NOT_FOUND",
    });
    next(new NotFoundError("Route not found"));
  });

  app.use(multerErrorHandler);
  app.use(appErrorHandler);
  app.use(genericErrorHandler);

  return app;
};

export default createApp;
