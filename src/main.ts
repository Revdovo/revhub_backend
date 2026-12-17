import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Server } from 'node:http';
import helmet from 'helmet';
import express from 'express';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/errors/api-exception.filter';
import { setupOpenApi } from './openapi';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false, bufferLogs: true });
  const config = app.get(ConfigService);
  app.getHttpAdapter().getInstance().set('trust proxy', config.get<string>('NODE_ENV') === 'production' ? 1 : false);
  app.use(helmet());
  app.use('/api/payments/webhook', express.raw({ type: 'application/json', limit: '256kb' }));
  app.use(express.json({ limit: '64kb' }));
  app.enableCors({ origin: config.getOrThrow<string>('WEB_ORIGIN'), credentials: false, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'] });
  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true, transformOptions: { enableImplicitConversion: false } }));
  app.useGlobalFilters(new ApiExceptionFilter());
  setupOpenApi(app, config.getOrThrow<string>('NODE_ENV'));
  app.enableShutdownHooks();
  await app.listen(config.getOrThrow<number>('PORT'), '0.0.0.0');
  const server = app.getHttpServer() as Server;
  server.requestTimeout = 90_000;
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
}

void bootstrap();
