import type { ApiErrorBody } from '@kanban/shared';

type Code = ApiErrorBody['error']['code'];

export class DomainError extends Error {
  constructor(
    readonly code: Code,
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends DomainError {
  constructor(entity: 'Pano' | 'Sütun' | 'Kart', id: string) {
    super('NOT_FOUND', 404, `${entity} bulunamadı: ${id}`);
  }
}

/** Başka bir kullanıcı kartı sizden önce değiştirdi; `details.current` güncel hâli taşır. */
export class ConflictError extends DomainError {
  constructor(message: string, details?: unknown) {
    super('CONFLICT', 409, message, details);
  }
}

export class WipLimitError extends DomainError {
  constructor(columnName: string, limit: number) {
    super('WIP_LIMIT', 422, `"${columnName}" sütununun WIP sınırı (${limit}) dolu`, {
      limit,
    });
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION', 400, message, details);
  }
}
