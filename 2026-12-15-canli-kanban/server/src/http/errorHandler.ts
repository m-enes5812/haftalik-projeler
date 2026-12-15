import type { ApiErrorBody } from '@kanban/shared';
import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { DomainError } from '../domain/errors';

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler<FastifyError | Error>((error, request, reply) => {
    let status = 500;
    let body: ApiErrorBody;

    if (error instanceof ZodError) {
      status = 400;
      body = {
        error: {
          code: 'VALIDATION',
          message: 'İstek gövdesi geçersiz',
          details: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      };
    } else if (error instanceof DomainError) {
      status = error.status;
      body = { error: { code: error.code, message: error.message, details: error.details } };
    } else if (
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode < 500
    ) {
      // Fastify'ın kendi hataları: bozuk JSON, çok büyük gövde vb.
      status = error.statusCode;
      body = { error: { code: 'VALIDATION', message: error.message } };
    } else {
      request.log.error({ err: error }, 'Beklenmeyen hata');
      body = { error: { code: 'INTERNAL', message: 'Sunucu hatası' } };
    }
    return reply.status(status).send(body);
  });
}
