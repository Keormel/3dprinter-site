import type { AdminRole, OrderStatus } from '../../generated/prisma/enums.js';

/**
 * Role-based access control. Permissions are checked on the backend for every
 * protected endpoint and socket connection. To add a role: extend the AdminRole
 * enum in the Prisma schema and add an entry here.
 */
export const PERMISSIONS = [
  'dashboard:read',
  'orders:read',
  'orders:update',
  'orders:status',
  'orders:delete',
  'orders:export',
  'orders:notes',
  'clients:read',
  'clients:update',
  'materials:read',
  'materials:write',
  'pricing:read',
  'pricing:write',
  'uploads:download',
  'settings:read',
  'settings:write',
  'admins:manage',
  'audit:read',
  'notifications:read',
  'notifications:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);

export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<Permission>> = {
  SUPER_ADMIN: ALL,
  ADMIN: new Set<Permission>([
    'dashboard:read',
    'orders:read',
    'orders:update',
    'orders:status',
    'orders:delete',
    'orders:export',
    'orders:notes',
    'clients:read',
    'clients:update',
    'materials:read',
    'materials:write',
    'pricing:read',
    'pricing:write',
    'uploads:download',
    'settings:read',
    'notifications:read',
    'notifications:manage',
  ]),
  MANAGER: new Set<Permission>([
    'dashboard:read',
    'orders:read',
    'orders:status',
    'orders:notes',
    'clients:read',
    'materials:read',
    'pricing:read',
    'uploads:download',
  ]),
};

/**
 * Status transitions are additionally limited per role. MANAGER may move orders
 * through production but cannot quote, mark payments or cancel.
 */
export const ROLE_ALLOWED_TARGET_STATUSES: Record<AdminRole, ReadonlySet<OrderStatus> | 'ALL'> = {
  SUPER_ADMIN: 'ALL',
  ADMIN: 'ALL',
  MANAGER: new Set<OrderStatus>(['REVIEWING', 'IN_PRODUCTION', 'COMPLETED', 'SHIPPED']),
};

export function hasPermission(role: AdminRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function canSetStatus(role: AdminRole, target: OrderStatus): boolean {
  const allowed = ROLE_ALLOWED_TARGET_STATUSES[role];
  return allowed === 'ALL' || allowed.has(target);
}

export function permissionsOf(role: AdminRole): Permission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}
