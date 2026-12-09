import type { AdminRole } from '../../generated/prisma/enums.js';

export interface AuthenticatedAdmin {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
}

/** Who performed an action — used for history, audit and attribution. */
export interface Actor {
  type: 'ADMIN' | 'TELEGRAM' | 'SYSTEM' | 'CLIENT';
  adminId?: string | null;
  role?: AdminRole;
  label: string;
  ip?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
      admin?: AuthenticatedAdmin;
    }
  }
}

export function actorFromAdmin(admin: AuthenticatedAdmin, ip?: string): Actor {
  return { type: 'ADMIN', adminId: admin.id, role: admin.role, label: admin.email, ip };
}
