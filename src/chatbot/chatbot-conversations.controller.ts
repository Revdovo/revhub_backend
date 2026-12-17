import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, Sse } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Roles } from '../common/auth/roles.decorator';
import type { RequestPrincipal } from '../common/auth/auth.policy';
import { ChatbotConversationsService } from './chatbot-conversations.service';
import { ChatbotRealtimeService } from './chatbot-realtime.service';

class SellerMessageDto { @IsString() @MinLength(1) @MaxLength(1200) message!: string; }
class SellerProductDto { @Matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, { message: 'productModelId must be a UUID' }) productModelId!: string; }

@Controller('staff/chats')
@Roles('SELLER', 'ADMIN')
export class ChatbotConversationsController {
  constructor(private readonly chats: ChatbotConversationsService, private readonly realtime: ChatbotRealtimeService) {}

  @Sse('events') @Header('Cache-Control', 'no-cache, no-transform') @Header('X-Accel-Buffering', 'no') inboxEvents(@CurrentUser() user: RequestPrincipal) { return this.realtime.staffInboxStream(user.userId, user.role === 'ADMIN'); }
  @Sse(':id/events') @Header('Cache-Control', 'no-cache, no-transform') @Header('X-Accel-Buffering', 'no') conversationEvents(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.realtime.staffConversationStream(id, user.userId, user.role === 'ADMIN'); }
  @Get() inbox(@CurrentUser() user: RequestPrincipal) { return this.chats.inbox(user.userId, user.role === 'ADMIN'); }
  @Get('products') products(@Query('q') query?: string) { return this.chats.activeProducts(query); }
  @Get(':id') conversation(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal, @Query('after') after?: string) { return this.chats.conversation(id, user.userId, user.role === 'ADMIN', after); }
  @Post(':id/claim') claim(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.chats.claim(id, user.userId); }
  @Post(':id/messages') reply(@Param('id', ParseUUIDPipe) id: string, @Body() body: SellerMessageDto, @CurrentUser() user: RequestPrincipal) { return this.chats.sellerReply(id, user.userId, body.message, user.role === 'ADMIN'); }
  @Post(':id/product-card') card(@Param('id', ParseUUIDPipe) id: string, @Body() body: SellerProductDto, @CurrentUser() user: RequestPrincipal) { return this.chats.sellerProductCard(id, user.userId, body.productModelId, user.role === 'ADMIN'); }
  @Post(':id/return-to-ai') returnToAi(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.chats.returnToAi(id, user.userId, user.role === 'ADMIN'); }
  @Post(':id/close') close(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: RequestPrincipal) { return this.chats.close(id, user.userId, user.role === 'ADMIN'); }
}
