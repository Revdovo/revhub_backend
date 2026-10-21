import { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Request, Response } from 'express';

export function setupOpenApi(app: INestApplication, environment: string): void {
  const config = new DocumentBuilder()
    .setTitle('RevHub API')
    .setDescription('RevHub local backend API. Uses database-backed roles and existing Supabase lifecycle functions.')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const generated = SwaggerModule.createDocument(app, config);
  const artifact = JSON.parse(readFileSync(resolve(__dirname, '..', 'openapi', 'openapi.json'), 'utf8').replace(/^\uFEFF/, ''));
  app.getHttpAdapter().getInstance().get('/openapi.json', (_request: Request, response: Response) => response.json(artifact));
  if (environment !== 'production') SwaggerModule.setup('docs', app, generated, { jsonDocumentUrl: 'openapi.json' });
}
