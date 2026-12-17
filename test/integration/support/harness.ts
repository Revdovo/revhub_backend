import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { ApiExceptionFilter } from '../../../src/common/errors/api-exception.filter';
import { SupabaseService } from '../../../src/common/supabase/supabase.service';

export type Role = 'CUSTOMER' | 'SELLER' | 'ADMIN';
export type TestUser = { id: string; email: string; password: string; role: Role; token: string };

process.env.LLM_PROVIDER = 'mock';
process.env.CHATBOT_ENABLED = 'true';
process.env.PAYMENT_SKIP_VERIFY = 'true';

export interface Harness {
  app: INestApplication;
  http: ReturnType<typeof request>;
  db: SupabaseClient;
  users: TestUser[];
  createUser(role: Role): Promise<TestUser>;
  close(): Promise<void>;
}

/** Boots the real AppModule against the real Supabase project configured in .env. */
export async function bootHarness(): Promise<Harness> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();

  const db = app.get(SupabaseService).client;
  const anon = () => createClient(process.env.SUPABASE_URL as string, process.env.SUPABASE_ANON_KEY as string, { auth: { persistSession: false, autoRefreshToken: false } });
  const users: TestUser[] = [];

  const createUser = async (role: Role): Promise<TestUser> => {
    const email = `it-${role.toLowerCase()}-${randomUUID().slice(0, 8)}@revhub-test.dev`;
    const password = `Test-${randomUUID().slice(0, 12)}!`;
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: `IT ${role}`, phone: '0900000000', role: 'CUSTOMER' },
    });
    if (error || !data.user) throw error ?? new Error('createUser failed');
    const id = data.user.id;
    const patch = await db.from('user_profiles').upsert({ id, role, full_name: `IT ${role}`, phone: '0900000000' }, { onConflict: 'id' });
    if (patch.error) throw patch.error;
    let signIn = await anon().auth.signInWithPassword({ email, password });
    for (let attempt = 0; attempt < 3 && (signIn.error || !signIn.data.session); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      signIn = await anon().auth.signInWithPassword({ email, password });
    }
    if (signIn.error || !signIn.data.session) throw signIn.error ?? new Error('signIn failed');
    const user = { id, email, password, role, token: signIn.data.session.access_token };
    users.push(user);
    return user;
  };

  const close = async () => {
    for (const user of users) {
      const { data: sessions } = await db.from('chatbot_sessions').select('id').eq('customer_id', user.id);
      const sIds = (sessions ?? []).map((s: { id: string }) => s.id);
      if (sIds.length > 0) {
        await db.from('chatbot_messages').delete().in('session_id', sIds);
        await db.from('chatbot_sessions').delete().in('id', sIds);
      }
      const { data: orders } = await db.from('orders').select('id').or(`buyer_id.eq.${user.id},assigned_seller_id.eq.${user.id}`);
      const oIds = (orders ?? []).map((o: { id: string }) => o.id);
      if (oIds.length > 0) {
        await db.from('lead_orders').delete().in('order_id', oIds);
        await db.from('checkout_payment_sessions').delete().in('order_id', oIds);
        await db.from('checkout_session_attempts').delete().in('order_id', oIds);
        await db.from('order_status_history').delete().in('order_id', oIds);
        await db.from('order_items').delete().in('order_id', oIds);
        await db.from('orders').delete().in('id', oIds);
      }
      const { data: leads } = await db.from('leads').select('id').or(`customer_id.eq.${user.id},owner_seller_id.eq.${user.id}`);
      const lIds = (leads ?? []).map((l: { id: string }) => l.id);
      if (lIds.length > 0) {
        await db.from('follow_up_tasks').delete().in('lead_id', lIds);
        await db.from('lead_orders').delete().in('lead_id', lIds);
        await db.from('leads').delete().in('id', lIds);
      }
      await db.from('follow_up_tasks').delete().eq('assigned_seller_id', user.id);
      await db.from('vehicle_holds').delete().eq('holder_id', user.id);
      await db.from('notifications').delete().eq('user_id', user.id);
      await db.from('user_profiles').delete().eq('id', user.id);
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) console.error('deleteUser cleanup failed:', user.email, error.message);
    }
    await app.close();
  };

  return { app, http: request(app.getHttpServer()), db, users, createUser, close };
}

export const bearer = (user: TestUser) => ({ Authorization: `Bearer ${user.token}` });

