import 'express';

export type UserRole = 'patient' | 'doctor' | 'admin' | 'super_admin';

export interface AuthenticatedPrincipal {
  _id: string | { toString(): string };
  id: string;
  role: UserRole;
  email?: string;
  name?: string;
  [key: string]: unknown;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedPrincipal | any;
      doctor?: any;
      file?: Express.Multer.File;
      files?: Express.Multer.File[] | { [fieldname: string]: Express.Multer.File[] };
    }
  }
}

