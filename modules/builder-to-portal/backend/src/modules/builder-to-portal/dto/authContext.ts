export type AuthContext = {
  userId: number;
  licenseId: number;
  companyId: number | null;
  isAdmin: boolean;
  token: string | null;
};

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthContext;
    }
  }
}

