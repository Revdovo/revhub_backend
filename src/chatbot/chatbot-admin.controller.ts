import { Body, Controller, Get, Put, Query, ConflictException, BadRequestException, HttpException, HttpStatus, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { SupabaseService } from '../common/supabase/supabase.service';
import { configuredProvider, normalizeProviderError, providerDiagnosticCode, providerDiagnosticDetail, GoogleGeminiProvider, MockProvider, OpenAICompatibleProvider, type LlmProvider } from './llm.provider';
import { LlmQuotaService } from './llm-quota.service';
import { inspectChatbotReaderToken } from './chatbot-reader-token';

import { ChatbotThinkingService } from './chatbot-thinking.service';
import { ChatbotService } from './chatbot.service';

class UpdateSettingsDto {
  @IsInt() @Min(1) version!: number;
  @IsBoolean() enabled!: boolean;
  @IsIn(['google', 'openrouter', 'mock']) provider!: string;
  @IsString() @MinLength(1) @MaxLength(180) modelId!: string;
  @IsNumber() @Min(0) @Max(2) temperature!: number;
  @IsInt() @Min(32) @Max(2048) maxOutputTokens!: number;
  @IsOptional() @IsIn(['google', 'openrouter', 'mock']) fallbackProvider?: string | null;
  @IsOptional() @IsString() @MaxLength(180) fallbackModelId?: string | null;
  @IsOptional() @IsIn(['google', 'openrouter', 'mock']) thinkingProvider?: string | null;
  @IsOptional() @IsString() @MaxLength(180) thinkingModelId?: string | null;
}

@Controller('admin/chatbot/settings')
@Roles('ADMIN')
export class ChatbotAdminController {
  private readonly modelCalls = new Map<string, { startedAt: number; count: number }>();
  private readonly modelsCache = new Map<string, { until: number; value: Promise<Array<{ id: string; name: string }>> }>();
  constructor(
    private readonly db: SupabaseService,
    private readonly config: ConfigService,
    private readonly quota: LlmQuotaService,
    private readonly mock: MockProvider,
    private readonly google: GoogleGeminiProvider,
    private readonly openrouter: OpenAICompatibleProvider,
    private readonly thinkingService: ChatbotThinkingService,
    @Optional() private readonly chatbotService?: ChatbotService,
  ) {}
  @Get() async getSettings() {
    const { data, error } = await this.db.client.from('chatbot_settings').select('singleton,enabled,provider,model_id,temperature,max_output_tokens,fallback_provider,fallback_model_id,updated_by,updated_at,version,thinking_model_id').eq('singleton', true).single();
    if (error) throw new BadRequestException('Chatbot settings are not initialized');
    const status = (name: string) => ({ configured: Boolean(configuredProvider(name, { mock: this.mock, google: this.google, openrouter: this.openrouter }, this.config)) });
    const runtimeReaderIssue = inspectChatbotReaderToken(this.config.get<string>('CHAT_DB_ROLE_JWT'));
    const thinkingConfig = this.thinkingService.getThinkingConfig();
    return {
      settings: {
        ...data,
        thinking_provider: thinkingConfig.provider,
        thinking_model_id: data?.thinking_model_id || thinkingConfig.modelId,
      },
      providers: { google: status('google'), openrouter: status('openrouter'), mock: status('mock') },
      runtimeReaderConfigured: runtimeReaderIssue === null,
      runtimeReaderIssue,
      quota: { used: this.quota.used(), cap: this.quota.cap(), windowTimeZone: 'America/Los_Angeles' },
    };
  }
  @Get('models') async models(@Query('provider') name: string, @CurrentUser() user: RequestPrincipal) {
    this.limitModelCalls(user.userId);
    if (!['google', 'openrouter', 'mock'].includes(name)) throw new BadRequestException('Unsupported provider');
    const provider = configuredProvider(name, { mock: this.mock, google: this.google, openrouter: this.openrouter }, this.config);
    if (!provider) return { configured: false, models: [] };
    try { return { configured: true, models: (await this.providerModels(name, provider)).slice(0, 200) };     } catch (error) {
      return { configured: true, models: [], providerErrorCode: providerDiagnosticCode(error), providerErrorDetail: providerDiagnosticDetail(error) };
    }
  }
  @Put() async update(@Body() body: UpdateSettingsDto, @CurrentUser() user: RequestPrincipal) {
    this.limitModelCalls(user.userId);
    if (body.fallbackProvider !== undefined && body.fallbackModelId !== undefined && !!body.fallbackProvider !== !!body.fallbackModelId) throw new BadRequestException('Fallback provider and model must be set together');
    const provider = configuredProvider(body.provider, { mock: this.mock, google: this.google, openrouter: this.openrouter }, this.config);
    if (!provider) throw new HttpException({ code: 'CHATBOT_PROVIDER_NOT_CONFIGURED' }, HttpStatus.BAD_REQUEST);
    // Saving configuration must not depend on the provider being reachable right now.
    // Model discovery is a separate, per-request operation; admins can enter an exact
    // model ID manually when /models is unavailable. The provider validates it on use.
    const { data: before } = await this.db.client.from('chatbot_settings').select('enabled,provider,model_id,temperature,max_output_tokens,fallback_provider,fallback_model_id,version,thinking_model_id').eq('singleton', true).single();
    if (!before || before.version !== body.version) throw new ConflictException('Settings version conflict');
    const fallbackProvider = body.fallbackProvider === undefined ? before.fallback_provider : body.fallbackProvider;
    const fallbackModelId = body.fallbackModelId === undefined ? before.fallback_model_id : body.fallbackModelId;
    if (!!fallbackProvider !== !!fallbackModelId) throw new BadRequestException('Fallback provider and model must be set together');
    if (fallbackProvider && fallbackModelId) {
      const configuredFallback = configuredProvider(fallbackProvider, { mock: this.mock, google: this.google, openrouter: this.openrouter }, this.config);
      if (!configuredFallback) throw new HttpException({ code: 'CHATBOT_PROVIDER_NOT_CONFIGURED' }, HttpStatus.BAD_REQUEST);
      // As with the primary model, a temporary outage must not block saving a
      // configured fallback. Its exact model ID is checked when that fallback runs.
    }
    if (body.thinkingProvider !== undefined || body.thinkingModelId !== undefined) {
      this.thinkingService.setThinkingConfig({
        provider: (body.thinkingProvider as any) || undefined,
        modelId: body.thinkingModelId || undefined,
      });
    }

    let rpcRes = await this.db.client.rpc('admin_update_chatbot_settings', {
      p_actor: user.userId, p_version: body.version, p_enabled: body.enabled, p_provider: body.provider,
      p_model_id: body.modelId, p_temperature: body.temperature, p_max_output_tokens: body.maxOutputTokens,
      p_fallback_provider: fallbackProvider || null, p_fallback_model_id: fallbackModelId || null,
      p_thinking_model_id: body.thinkingModelId || null,
    });
    if (rpcRes.error?.code === 'PGRST202') {
      rpcRes = await this.db.client.rpc('admin_update_chatbot_settings', {
        p_actor: user.userId, p_version: body.version, p_enabled: body.enabled, p_provider: body.provider,
        p_model_id: body.modelId, p_temperature: body.temperature, p_max_output_tokens: body.maxOutputTokens,
        p_fallback_provider: fallbackProvider || null, p_fallback_model_id: fallbackModelId || null,
      });
    }

    const { data, error } = rpcRes;
    if (error?.code === '40001') throw new ConflictException('Settings version conflict');
    if (error) throw new HttpException({ code: 'CHATBOT_SETTINGS_WRITE_FAILED' }, HttpStatus.SERVICE_UNAVAILABLE);
    this.chatbotService?.clearRuntimeCache();

    const thinkingConfig = this.thinkingService.getThinkingConfig();
    return {
      settings: {
        ...data,
        thinking_provider: thinkingConfig.provider,
        thinking_model_id: data?.thinking_model_id || thinkingConfig.modelId,
      },
    };
  }
  private limitModelCalls(userId: string) {
    const now = Date.now(); const entry = this.modelCalls.get(userId);
    if (entry && now - entry.startedAt < 60_000) { if (entry.count >= 10) throw new HttpException('Too many model requests', HttpStatus.TOO_MANY_REQUESTS); entry.count++; }
    else { if (this.modelCalls.size >= 1000) for (const [id, value] of this.modelCalls) if (now - value.startedAt >= 60_000) this.modelCalls.delete(id); if (this.modelCalls.size >= 1000) throw new HttpException('Too many model requests', HttpStatus.TOO_MANY_REQUESTS); this.modelCalls.set(userId, { startedAt: now, count: 1 }); }
  }
  private async providerModels(name: string, provider: LlmProvider) {
    const cached = this.modelsCache.get(name);
    if (cached && cached.until > Date.now()) return cached.value;
    if (!this.quota.canCall(name)) throw new HttpException('Provider circuit is open', HttpStatus.SERVICE_UNAVAILABLE);
    if (!this.quota.consume()) throw new HttpException('Provider request quota reached', HttpStatus.TOO_MANY_REQUESTS);
    const value = provider.listModels().then((models) => { this.quota.recordSuccess(name); return models; }, (error) => { this.quota.recordFailure(name, normalizeProviderError(error)); throw error; });
    this.modelsCache.set(name, { until: Date.now() + 300_000, value });
    void value.catch(() => { if (this.modelsCache.get(name)?.value === value) this.modelsCache.delete(name); });
    return value;
  }
}
