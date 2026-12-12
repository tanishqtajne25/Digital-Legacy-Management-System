import { describe, expect, it } from 'vitest';
import {
  healthStatusSchema,
  normalizedEmailSchema,
  paginationQuerySchema,
  problemDetailsSchema,
} from './index.js';

describe('normalizedEmailSchema', () => {
  it('trims and lowercases valid email addresses', () => {
    expect(normalizedEmailSchema.parse('  Alice.Test@Example.COM  ')).toBe(
      'alice.test@example.com',
    );
  });

  it('rejects malformed email addresses', () => {
    expect(() => normalizedEmailSchema.parse('not-an-email')).toThrow();
  });
});

describe('shared DTO schemas', () => {
  it('enforces bounded pagination and rejects unknown fields', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(() => paginationQuerySchema.parse({ limit: 101 })).toThrow();
    expect(() => paginationQuerySchema.parse({ extra: 'nope' })).toThrow();
  });

  it('validates RFC 9457 problem+json shape and health status', () => {
    const problem = problemDetailsSchema.parse({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Resource not found',
      code: 'NOT_FOUND',
      requestId: 'req-123',
    });
    expect(problem.status).toBe(404);
    expect(healthStatusSchema.parse({ data: { status: 'ok' } })).toEqual({
      data: { status: 'ok' },
    });
  });
});
