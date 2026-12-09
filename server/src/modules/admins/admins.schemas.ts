import { z } from '../../openapi/zod.js';
import { PASSWORD_POLICY } from '../auth/password.js';
import { PERMISSIONS } from '../../common/auth/permissions.js';

const Role = z.enum(['SUPER_ADMIN', 'ADMIN', 'MANAGER']).openapi('AdminRole');
const Password = z.string().min(PASSWORD_POLICY.minLength).max(PASSWORD_POLICY.maxLength)
  .openapi({ description: `${PASSWORD_POLICY.minLength}-${PASSWORD_POLICY.maxLength} characters` });
const TelegramId = z.string().regex(/^\d{1,20}$/).openapi({ example: '123456789' });

export const AdminView = z
  .object({
    id: z.uuid(), email: z.string(), name: z.string(), role: Role, permissions: z.array(z.enum(PERMISSIONS)),
    isActive: z.boolean(), telegramUserId: z.string().nullable(), lastLoginAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  })
  .openapi('Admin');

export const CreateAdminBody = z
  .strictObject({ email: z.email().max(254), name: z.string().trim().min(1).max(120), role: Role, password: Password, telegramUserId: TelegramId.optional() })
  .openapi('CreateAdminRequest');

export const UpdateAdminBody = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    role: Role.optional(),
    isActive: z.boolean().optional(),
    password: Password.optional(),
    telegramUserId: TelegramId.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'At least one field is required')
  .openapi('UpdateAdminRequest');
