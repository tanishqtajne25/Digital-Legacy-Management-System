import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { healthStatusSchema, problemDetailsSchema } from '@legacy/shared';
import { Router, type Request, type Response } from 'express';

export function buildOpenApiDocument(): ReturnType<OpenApiGeneratorV31['generateDocument']> {
  const registry = new OpenAPIRegistry();

  registry.register('ProblemDetails', problemDetailsSchema);
  registry.register('HealthStatus', healthStatusSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/live',
    tags: ['Operational'],
    summary: 'Liveness probe',
    responses: {
      200: {
        description: 'API process is up',
        content: {
          'application/json': {
            schema: healthStatusSchema,
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/health/ready',
    tags: ['Operational'],
    summary: 'Readiness probe',
    responses: {
      200: {
        description: 'Database and Redis are reachable',
        content: {
          'application/json': {
            schema: healthStatusSchema,
          },
        },
      },
      503: {
        description: 'Database or Redis unavailable',
        content: {
          'application/problem+json': {
            schema: problemDetailsSchema,
          },
        },
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Secure Digital Legacy Management Platform API',
      version: '0.1.0',
    },
    servers: [{ url: '/' }],
  });
}

export function createOpenApiRouter(): Router {
  const router = Router();
  const spec = buildOpenApiDocument();

  router.get('/', (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  router.get('/openapi.json', (_req: Request, res: Response) => {
    res.status(200).json(spec);
  });

  return router;
}
