import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { InventoryService } from '../../../src/inventory/inventory.service';
import type { InventoryRepository } from '../../../src/inventory/inventory.repository';
import type { SupabaseService } from '../../../src/common/supabase/supabase.service';
import type { InventoryQueryDto } from '../../../src/inventory/inventory.dto';

describe('InventoryService', () => {
  const seller = { userId: 'sale-1', role: 'SELLER' as const };
  const admin = { userId: 'admin-1', role: 'ADMIN' as const };

  const makeMock = () => {
    const repo = {
      list: jest.fn().mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 20 }),
      byVin: jest.fn().mockResolvedValue({ id: 'veh-1', vin: 'RVH0001' }),
    } as unknown as InventoryRepository;
    const rpc = jest.fn().mockImplementation(() => ({
      single: jest.fn().mockResolvedValue({ data: { id: 'hold-1' }, error: null }),
      then: (resolve: (v: unknown) => void) => Promise.resolve({ error: null }).then(resolve),
    }));
    const from = jest.fn();
    const supabase = { client: { rpc, from } } as unknown as SupabaseService;
    return { svc: new InventoryService(repo, supabase), repo, rpc, from };
  };

  it('expires holds before listing inventory', async () => {
    const { svc, rpc, repo } = makeMock();
    await svc.list({ page: 1, pageSize: 20 } as InventoryQueryDto);
    expect(rpc).toHaveBeenCalledWith('expire_holds');
    expect(repo.list).toHaveBeenCalled();
  });

  it('returns vehicle by VIN and throws NotFoundException when missing', async () => {
    const { svc, repo } = makeMock();
    await expect(svc.byVin('RVH0001')).resolves.toEqual({ id: 'veh-1', vin: 'RVH0001' });
    (repo.byVin as jest.Mock).mockResolvedValueOnce(null);
    await expect(svc.byVin('NOPE')).rejects.toThrow(NotFoundException);
  });

  it('creates, extends, and converts vehicle holds via Supabase RPCs', async () => {
    const { svc, rpc } = makeMock();
    await svc.createHold('veh-1', seller, { customerName: 'An', customerPhone: '0901234567', durationHours: 48, reason: 'Xem xe' });
    expect(rpc).toHaveBeenCalledWith('hold_vehicle_for_customer', expect.objectContaining({ p_vehicle_id: 'veh-1', p_duration: '48 hours' }));

    await svc.createHold('veh-1', seller, { customerName: 'Bình', customerPhone: '0901234568' });
    expect(rpc).toHaveBeenCalledWith('hold_vehicle_for_customer', expect.objectContaining({ p_vehicle_id: 'veh-1', p_duration: null }));

    await svc.extendHold('hold-1', seller, 24);
    expect(rpc).toHaveBeenCalledWith('extend_hold', { p_hold_id: 'hold-1', p_actor_id: 'sale-1', p_additional_hours: 24 });

    await svc.convertHoldToOrder('hold-1', seller, { province: 'Hà Nội', paperworkPackage: 'FULL' });
    expect(rpc).toHaveBeenCalledWith('convert_hold_to_order', expect.objectContaining({ p_province: 'Hà Nội', p_paperwork_package: 'FULL' }));
  });

  it('enforces hold ownership in holdById for non-admin sellers', async () => {
    const { svc, from } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'h1', holder_id: 'other-sale' }, error: null }) }) }),
    });
    await expect(svc.holdById('h1', seller)).rejects.toThrow(ForbiddenException);
  });

  it('allows ADMIN to inspect any hold in holdById', async () => {
    const { svc, from } = makeMock();
    from
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'h1', holder_id: 'sale-1' }, error: null }) }) }),
      })
      .mockReturnValueOnce({
        select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'sale-1', full_name: 'Seller' }, error: null }) }) }),
      });
    const res = await svc.holdById('h1', admin);
    expect(res.seller).toEqual({ id: 'sale-1', full_name: 'Seller' });
  });

  it('throws 42501 error when non-owner seller attempts releaseHold, and succeeds for owner', async () => {
    const { svc, from, rpc } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'h1', holder_id: 'other' }, error: null }) }) }),
    });
    await expect(svc.releaseHold('h1', seller)).rejects.toMatchObject({ code: '42501' });

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: { id: 'h1', holder_id: 'sale-1' }, error: null }) }) }),
    });
    await expect(svc.releaseHold('h1', seller)).resolves.toEqual({ id: 'hold-1' });
    expect(rpc).toHaveBeenCalledWith('release_hold', { p_hold_id: 'h1' });
  });

  it('scopes listHolds to current seller unless ADMIN filters by sellerId', async () => {
    const { svc, from } = makeMock();
    const range = jest.fn().mockResolvedValue({ data: [], error: null, count: 0 });
    const order = jest.fn(() => ({ range }));
    const eq: jest.Mock = jest.fn(() => ({ eq, order }));
    from.mockReturnValue({ select: () => ({ eq }) });

    await svc.listHolds({ page: 1, pageSize: 20, status: 'ACTIVE' }, seller);
    expect(eq).toHaveBeenCalledWith('holder_id', 'sale-1');

    await svc.listHolds({ page: 1, pageSize: 20, status: 'ACTIVE', sellerId: 'sale-2' }, admin);
    expect(eq).toHaveBeenCalledWith('holder_id', 'sale-2');
  });

  it('throws NotFoundException when holdById or releaseHold cannot find hold, and propagates RPC errors', async () => {
    const { svc, from, rpc } = makeMock();
    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }),
    });
    await expect(svc.holdById('h-missing', admin)).rejects.toThrow(NotFoundException);

    from.mockReturnValueOnce({
      select: () => ({ eq: () => ({ maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }) }) }),
    });
    await expect(svc.releaseHold('h-missing', admin)).rejects.toThrow(NotFoundException);

    rpc.mockReturnValueOnce({ single: jest.fn().mockResolvedValue({ data: null, error: new Error('rpc fail') }) });
    await expect(svc.extendHold('h1', seller, 24)).rejects.toThrow('rpc fail');
  });
});
