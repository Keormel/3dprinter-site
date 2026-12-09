import { z } from '../../openapi/zod.js';
import { PERMISSIONS } from '../../common/auth/permissions.js';

export const LoginBody = z
  .strictObject({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)).openapi({ example: 'owner@example.com' }),
    password: z.string().min(1).max(128).openapi({ example: 'correct horse battery staple' }),
  })
  .openapi('LoginRequest');

export const AdminProfile = z
  .object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    role: z.enum(['SUPER_ADMIN', 'ADMIN', 'MANAGER']),
    permissions: z.array(z.enum(PERMISSIONS)),
    lastLoginAt: z.iso.datetime().nullable(),
  })
  .openapi('AdminProfile');

export const SessionResponse = z
  .object({
    admin: AdminProfile,
    accessToken: z.string().openapi({ description: 'JWT. Store in memory only, never in localStorage.' }),
    accessTokenExpiresAt: z.iso.datetime(),
  })
  .openapi('Session');
