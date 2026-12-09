import type { Update } from 'grammy/types';
import { createBot } from '../src/modules/telegram/bot.js';

export const ADMIN_ID = 111111;
export const STRANGER_ID = 999999;

export type ApiCall = { method: string; payload: Record<string, unknown> };
type Button = { text: string; callback_data?: string; url?: string; web_app?: { url: string } };

/**
 * Drives the real bot (all handlers, database, storage) with synthetic updates.
 * Every outgoing Telegram API call is intercepted and recorded — nothing leaves the process.
 */
export function setupBot(options: { files?: Record<string, Buffer> } = {}) {
  const calls: ApiCall[] = [];
  const files = options.files ?? {};
  const bot = createBot('000000:test-token', {
    adminIds: [BigInt(ADMIN_ID)],
    botInfo: {
      id: 1, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: false,
      can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false,
      has_main_web_app: false,
    } as never,
    downloadFile: async (fileId) => {
      const content = files[fileId];
      if (!content) throw new Error(`test: unknown file ${fileId}`);
      return content;
    },
  });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    const result = method === 'sendMessage'
      ? { message_id: calls.length, date: 0, chat: { id: (payload as { chat_id: number }).chat_id, type: 'private' }, text: '' }
      : true;
    return { ok: true, result } as never;
  });

  let updateId = 0;
  const from = (id: number) => ({ id, is_bot: false, first_name: id === ADMIN_ID ? 'Admin' : 'Alex', username: `u${id}`, language_code: 'en' });
  const chat = (id: number) => ({ id, type: 'private' as const, first_name: 'U' });
  const message = (userId: number, extra: Record<string, unknown>) =>
    bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 0, chat: chat(userId), from: from(userId), ...extra } } as Update);

  const text = (t: string, userId = ADMIN_ID) => {
    const entities = t.startsWith('/') ? [{ type: 'bot_command' as const, offset: 0, length: t.split(' ')[0]!.length }] : undefined;
    return message(userId, { text: t, entities });
  };
  const press = (data: string, userId = ADMIN_ID) =>
    bot.handleUpdate({
      update_id: ++updateId,
      callback_query: { id: String(updateId), chat_instance: '1', from: from(userId), data, message: { message_id: 1, date: 0, chat: chat(userId), text: 'x' } },
    } as Update);
  const document = (userId: number, fileId: string, fileName: string, size?: number) =>
    message(userId, { document: { file_id: fileId, file_unique_id: `u-${fileId}`, file_name: fileName, file_size: size ?? files[fileId]?.length ?? 1 } });
  const contact = (userId: number, phone: string, ownerId = userId) =>
    message(userId, { contact: { phone_number: phone, first_name: 'Alex', user_id: ownerId } });

  const sent = () => calls.filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText');
  const replies = () => sent().map((c) => String(c.payload.text));
  const lastReply = () => replies().at(-1) ?? '';
  const lastButtons = (): Button[] => {
    const markup = sent().at(-1)?.payload.reply_markup as { inline_keyboard?: Button[][] } | undefined;
    return markup?.inline_keyboard?.flat() ?? [];
  };
  /** callback_data of the last message's button whose label contains `label`. */
  const button = (label: string): string => {
    const b = lastButtons().find((x) => x.text.includes(label));
    if (!b?.callback_data) throw new Error(`No button "${label}" in: ${lastButtons().map((x) => x.text).join(' | ')}`);
    return b.callback_data;
  };
  const lastCallbackAnswer = () => calls.filter((c) => c.method === 'answerCallbackQuery').at(-1)?.payload.text as string | undefined;

  return { bot, calls, text, press, document, contact, replies, lastReply, lastButtons, button, lastCallbackAnswer };
}
