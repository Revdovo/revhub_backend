import { INestApplication } from '@nestjs/common';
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
  if (environment !== 'production') {
    app.getHttpAdapter().getInstance().get('/openapi.json', (_request: Request, response: Response) => response.json(generated));
    SwaggerModule.setup('docs', app, generated, { jsonDocumentUrl: 'openapi.json' });
  }
}
