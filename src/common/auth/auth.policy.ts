export type UserRole = 'CUSTOMER' | 'SELLER' | 'ADMIN';
export interface RequestPrincipal { userId: string; role: UserRole }
export interface AuthUser { id?: string; user_metadata?: Record<string, unknown> }
export interface ProfileRole { role?: unknown }
export type PrincipalResolution =
  | { kind: 'principal'; principal: RequestPrincipal }
  | { kind: 'unauthorized' }
  | { kind: 'unavailable' };

export function parseBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer ([^\s]+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export async function resolvePrincipal(
  authorization: string | undefined,
  getUser: (token: string) => Promise<{ user: AuthUser | null; error: unknown | null }>,
  getProfile: (userId: string) => Promise<{ profile: ProfileRole | null; error: unknown | null }>,
): Promise<PrincipalResolution> {
  const token = parseBearerToken(authorization);
  if (!token) return { kind: 'unauthorized' };
  let authResult: { user: AuthUser | null; error: unknown | null };
  try { authResult = await getUser(token); } catch { return { kind: 'unauthorized' }; }
  if (authResult.error || !authResult.user?.id) return { kind: 'unauthorized' };

  let profileResult: { profile: ProfileRole | null; error: unknown | null };
  try { profileResult = await getProfile(authResult.user.id); } catch { return { kind: 'unavailable' }; }
  if (profileResult.error) return { kind: 'unavailable' };
  const role = profileResult.profile?.role;
  if (!['CUSTOMER', 'SELLER', 'ADMIN'].includes(String(role))) return { kind: 'unauthorized' };
  return { kind: 'principal', principal: { userId: authResult.user.id, role: role as UserRole } };
}
