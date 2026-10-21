import { parseBearerToken, resolvePrincipal } from '../../../src/common/auth/auth.policy';

describe('auth policy', () => {
  it.each([undefined, '', 'Basic bad', 'Bearer', 'Bearer token extra'])('rejects malformed bearer header %p', (header) => {
    expect(parseBearerToken(header)).toBeNull();
  });
  it('uses user_profiles role, never user metadata', async () => {
    const result = await resolvePrincipal('Bearer token', async () => ({ user: { id: 'a', user_metadata: { role: 'ADMIN' } }, error: null }), async (id) => ({ profile: { role: id === 'a' ? 'CUSTOMER' : 'SELLER' }, error: null }));
    expect(result).toEqual({ kind: 'principal', principal: { userId: 'a', role: 'CUSTOMER' } });
  });
  it('denies expired tokens and missing profiles', async () => {
    expect(await resolvePrincipal('Bearer token', async () => ({ user: null, error: new Error('expired') }), async () => ({ profile: null, error: null }))).toEqual({ kind: 'unauthorized' });
    expect(await resolvePrincipal('Bearer token', async () => ({ user: { id: 'a' }, error: null }), async () => ({ profile: null, error: null }))).toEqual({ kind: 'unauthorized' });
  });
});
