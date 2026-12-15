import type { Card, Column } from '@prisma/client';
import type { CardDto, ColumnDto } from '@kanban/shared';

export const toColumnDto = (c: Column): ColumnDto => ({
  id: c.id,
  boardId: c.boardId,
  name: c.name,
  position: c.position,
  wipLimit: c.wipLimit,
});

export const toCardDto = (c: Card): CardDto => ({
  id: c.id,
  boardId: c.boardId,
  columnId: c.columnId,
  title: c.title,
  description: c.description,
  position: c.position,
  version: c.version,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});
