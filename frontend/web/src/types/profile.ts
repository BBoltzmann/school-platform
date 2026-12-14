/**
 * Read-only personal profile view returned by GET /api/profile/self.
 * Only personal data is exposed — roles come from the caller's own session
 * and no school-mandatory configuration is returned.
 */
export type SelfProfileView = {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: string[];
};

/** Honest outcome of a PATCH /api/profile/self. */
export type SelfProfileResult = {
  status: string;
  message: string;
};
