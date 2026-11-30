import { Module } from '@nestjs/common';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from './chatbot.service';
import { ChatbotAdminController } from './chatbot-admin.controller';
import { LlmQuotaService } from './llm-quota.service';
import { GoogleGeminiProvider, MockProvider, OpenAICompatibleProvider } from './llm.provider';
import { ChatbotToolsService } from './chatbot-tools.service';
import { ChatbotThinkingService } from './chatbot-thinking.service';
import { ChatbotConversationsService } from './chatbot-conversations.service';
import { ChatbotConversationsController } from './chatbot-conversations.controller';
import { ChatbotRealtimeService } from './chatbot-realtime.service';

@Module({
  controllers: [ChatbotController, ChatbotAdminController, ChatbotConversationsController],
  providers: [
    ChatbotService,
    ChatbotToolsService,
    ChatbotThinkingService,
    ChatbotConversationsService,
    ChatbotRealtimeService,
    LlmQuotaService,
    MockProvider,
    GoogleGeminiProvider,
    OpenAICompatibleProvider,
  ],
  exports: [ChatbotService, ChatbotToolsService, ChatbotThinkingService],
})
export class ChatbotModule {}
