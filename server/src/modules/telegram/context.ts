import type { Context } from 'grammy';
import type { Actor } from '../../common/http/types.js';
import type { TelegramUserWithClient } from '../telegram-commerce/telegram-users.service.js';

/** grammY context shared by the admin and client parts of the bot. */
export interface BotContext extends Context {
  /** Set when the sender is an allow-listed admin (TELEGRAM_ADMIN_IDS). */
  actor?: Actor;
  /** Client profile of the sender (private chats). */
  tgUser?: TelegramUserWithClient;
}
