import { z } from 'zod';

/** REST gövdeleri için doğrulama şemaları. Hem sunucu hem istemci aynı kuralları kullanır. */

const name = (max: number) =>
  z.string().trim().min(1, 'Boş olamaz').max(max, `En fazla ${max} karakter`);

export const LIMITS = {
  boardName: 80,
  columnName: 40,
  cardTitle: 200,
  cardDescription: 5000,
  wipLimitMax: 99,
} as const;

export const wipLimitSchema = z.number().int().min(1).max(LIMITS.wipLimitMax).nullable();

export const createBoardSchema = z.object({
  name: name(LIMITS.boardName),
});

export const renameBoardSchema = createBoardSchema;

export const createColumnSchema = z.object({
  name: name(LIMITS.columnName),
  wipLimit: wipLimitSchema.optional(),
});

export const updateColumnSchema = z
  .object({
    name: name(LIMITS.columnName).optional(),
    wipLimit: wipLimitSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.wipLimit !== undefined, 'Değiştirilecek alan yok');

export const createCardSchema = z.object({
  columnId: z.string().min(1),
  title: name(LIMITS.cardTitle),
  description: z.string().max(LIMITS.cardDescription).default(''),
});

export const updateCardSchema = z
  .object({
    title: name(LIMITS.cardTitle).optional(),
    description: z.string().max(LIMITS.cardDescription).optional(),
    expectedVersion: z.number().int().positive(),
  })
  .refine((v) => v.title !== undefined || v.description !== undefined, 'Değiştirilecek alan yok');

export const moveCardSchema = z.object({
  toColumnId: z.string().min(1),
  /** Kartın hemen üstünde kalacak kart. `null` = sütunun en üstü. */
  afterCardId: z.string().min(1).nullable(),
  expectedVersion: z.number().int().positive(),
});

export const deleteCardSchema = z.object({
  expectedVersion: z.number().int().positive(),
});

export type CreateBoardInput = z.infer<typeof createBoardSchema>;
export type CreateColumnInput = z.infer<typeof createColumnSchema>;
export type UpdateColumnInput = z.infer<typeof updateColumnSchema>;
export type CreateCardInput = z.input<typeof createCardSchema>;
export type UpdateCardInput = z.infer<typeof updateCardSchema>;
export type MoveCardInput = z.infer<typeof moveCardSchema>;
