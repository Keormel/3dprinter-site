import { Router, type RequestHandler } from 'express';
import swaggerUi from 'swagger-ui-express';
import { env, isProduction } from '../config/env.js';
import { safeEqual } from '../lib/crypto.js';
import { generateOpenApiDocument } from './registry.js';

/**
 * Swagger UI at /api/docs and the raw spec at /api/docs/openapi.json.
 * Production: protected by HTTP Basic auth (DOCS_USERNAME / DOCS_PASSWORD) and
 * disabled entirely when those are not set.
 */
const basicAuth: RequestHandler = (req, res, next) => {
  const header = req.headers.authorization ?? '';
  const [scheme, encoded] = header.split(' ');
  if (scheme === 'Basic' && encoded) {
    const [user, ...rest] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
    if (safeEqual(user ?? '', env.DOCS_USERNAME!) && safeEqual(rest.join(':'), env.DOCS_PASSWORD!)) return next();
  }
  res.set('WWW-Authenticate', 'Basic realm="API docs"').status(401).end();
};

export function docsRouter(): Router | null {
  const protectedDocs = Boolean(env.DOCS_USERNAME && env.DOCS_PASSWORD);
  if (isProduction && !protectedDocs) return null;

  const router = Router();
  if (protectedDocs) router.use(basicAuth);
  const spec = generateOpenApiDocument(env.API_BASE_URL);
  router.get('/openapi.json', (_req, res) => res.json(spec));
  router.use('/', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: '3D Print Platform API', swaggerOptions: { persistAuthorization: false } }));
  return router;
}
