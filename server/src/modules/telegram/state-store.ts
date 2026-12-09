import type { Redis } from 'ioredis';

/** Short-lived conversation state for multi-step bot flows (e.g. setting a price). */
export interface BotState {
  action: 'set_price';
  orderId: string;
  orderNumber: number;
  pendingCents?: number;
}

export interface BotStateStore {
  get(userId: number): Promise<BotState | null>;
  set(userId: number, state: BotState): Promise<void>;
  del(userId: number): Promise<void>;
}

const TTL_SECONDS = 10 * 60;

export class RedisBotStateStore implements BotStateStore {
  constructor(private readonly redis: Redis) {}
  private key(userId: number) {
    return `tg:state:${userId}`;
  }
  async get(userId: number) {
    const raw = await this.redis.get(this.key(userId));
    return raw ? (JSON.parse(raw) as BotState) : null;
  }
  async set(userId: number, state: BotState) {
    await this.redis.set(this.key(userId), JSON.stringify(state), 'EX', TTL_SECONDS);
  }
  async del(userId: number) {
    await this.redis.del(this.key(userId));
  }
}

export class MemoryBotStateStore implements BotStateStore {
  private readonly map = new Map<number, BotState>();
  async get(userId: number) {
    return this.map.get(userId) ?? null;
  }
  async set(userId: number, state: BotState) {
    this.map.set(userId, state);
  }
  async del(userId: number) {
    this.map.delete(userId);
  }
}
