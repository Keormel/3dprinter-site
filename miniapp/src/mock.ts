import type { ClientOrder, Material, Profile, ShopConfig, Paginated } from './api';

export const MOCK_PROFILE: Profile = {
  telegramUserId: '123456789',
  username: 'demo_user',
  firstName: 'Demo',
  profileConfirmed: true,
  contact: { name: 'Demo User', email: 'demo@example.com', phone: '+373 60 000 000' },
};

export const MOCK_CONFIG: ShopConfig = {
  acceptingOrders: true,
  allowedExtensions: ['stl', '3mf', 'obj', 'step', 'stp'],
  maxFileSizeMb: 150,
  maxItemsPerOrder: 10,
  maxQuantityPerItem: 100,
  companyName: 'STRATUM',
  supportTelegram: null,
};

export const MOCK_MATERIALS: Material[] = [
  {
    id: '1', slug: 'pla', name: 'PLA', description: 'Biodegradable, easy to print', available: true,
    colors: [
      { code: 'black', name: 'Black', hex: '#1a1a1a', available: true },
      { code: 'white', name: 'White', hex: '#f5f5f5', available: true },
      { code: 'red', name: 'Red', hex: '#dc2626', available: true },
      { code: 'blue', name: 'Blue', hex: '#2563eb', available: true },
      { code: 'green', name: 'Green', hex: '#16a34a', available: true },
      { code: 'yellow', name: 'Yellow', hex: '#eab308', available: true },
    ],
  },
  {
    id: '2', slug: 'petg', name: 'PETG', description: 'Strong, flexible, chemical resistant', available: true,
    colors: [
      { code: 'black', name: 'Black', hex: '#1a1a1a', available: true },
      { code: 'white', name: 'White', hex: '#f5f5f5', available: true },
      { code: 'transparent', name: 'Transparent', hex: null, available: true },
    ],
  },
  {
    id: '3', slug: 'abs', name: 'ABS', description: 'Heat resistant, durable', available: true,
    colors: [
      { code: 'black', name: 'Black', hex: '#1a1a1a', available: true },
      { code: 'white', name: 'White', hex: '#f5f5f5', available: true },
      { code: 'grey', name: 'Grey', hex: '#6b7280', available: true },
    ],
  },
  {
    id: '4', slug: 'tpu', name: 'TPU', description: 'Flexible, rubber-like', available: true,
    colors: [
      { code: 'black', name: 'Black', hex: '#1a1a1a', available: true },
      { code: 'white', name: 'White', hex: '#f5f5f5', available: true },
    ],
  },
];

const now = new Date().toISOString();

export const MOCK_ORDERS: ClientOrder[] = [
  {
    id: 'a1', orderNumber: 1042, source: 'TELEGRAM', status: 'IN_PRODUCTION',
    statusLabel: { en: 'In Production', ru: 'В производстве' },
    createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), updatedAt: now, comment: null,
    items: [{ material: 'PLA', color: 'Black', quantity: 2, printQuality: 'STANDARD', layerHeight: 0.2, infillPercentage: 20, postProcessing: [] }],
    files: [{ name: 'bracket_v3.stl', size: 1_234_567 }],
    timeline: [
      { status: 'NEW', label: { en: 'Order Created', ru: 'Заказ создан' }, state: 'done' },
      { status: 'REVIEWING', label: { en: 'Reviewing', ru: 'На рассмотрении' }, state: 'done' },
      { status: 'IN_PRODUCTION', label: { en: 'In Production', ru: 'В производстве' }, state: 'current' },
      { status: 'COMPLETED', label: { en: 'Completed', ru: 'Готово' }, state: 'pending' },
      { status: 'SHIPPED', label: { en: 'Shipped', ru: 'Отправлено' }, state: 'pending' },
    ],
    history: [
      { status: 'NEW', label: { en: 'Order Created', ru: 'Заказ создан' }, at: new Date(Date.now() - 2 * 86_400_000).toISOString() },
      { status: 'REVIEWING', label: { en: 'Reviewing', ru: 'На рассмотрении' }, at: new Date(Date.now() - 86_400_000).toISOString() },
      { status: 'IN_PRODUCTION', label: { en: 'In Production', ru: 'В производстве' }, at: now },
    ],
  },
  {
    id: 'a2', orderNumber: 1038, source: 'TELEGRAM', status: 'COMPLETED',
    statusLabel: { en: 'Completed', ru: 'Готово' },
    createdAt: new Date(Date.now() - 7 * 86_400_000).toISOString(), updatedAt: now, comment: 'Please sand smooth',
    items: [{ material: 'PETG', color: 'Transparent', quantity: 1, printQuality: 'HIGH', layerHeight: 0.16, infillPercentage: 40, postProcessing: ['sanding'] }],
    files: [{ name: 'phone_case.3mf', size: 823_456 }],
    timeline: [
      { status: 'NEW', label: { en: 'Order Created', ru: 'Заказ создан' }, state: 'done' },
      { status: 'REVIEWING', label: { en: 'Reviewing', ru: 'На рассмотрении' }, state: 'done' },
      { status: 'IN_PRODUCTION', label: { en: 'In Production', ru: 'В производстве' }, state: 'done' },
      { status: 'COMPLETED', label: { en: 'Completed', ru: 'Готово' }, state: 'done' },
      { status: 'SHIPPED', label: { en: 'Shipped', ru: 'Отправлено' }, state: 'pending' },
    ],
    history: [
      { status: 'NEW', label: { en: 'Order Created', ru: 'Заказ создан' }, at: new Date(Date.now() - 7 * 86_400_000).toISOString() },
      { status: 'REVIEWING', label: { en: 'Reviewing', ru: 'На рассмотрении' }, at: new Date(Date.now() - 6 * 86_400_000).toISOString() },
      { status: 'IN_PRODUCTION', label: { en: 'In Production', ru: 'В производстве' }, at: new Date(Date.now() - 4 * 86_400_000).toISOString() },
      { status: 'COMPLETED', label: { en: 'Completed', ru: 'Готово' }, at: new Date(Date.now() - 86_400_000).toISOString() },
    ],
  },
];

let _orderCounter = 1050;

export function mockUploadFile(file: File): Promise<{ uploadId: string; uploadToken: string; name: string; size: number }> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({
        uploadId: crypto.randomUUID(),
        uploadToken: 'mock-token-' + crypto.randomUUID(),
        name: file.name,
        size: file.size,
      });
    }, 800);
  });
}

export function mockCreateOrder(): Promise<{ orderNumber: number }> {
  return new Promise((resolve) => {
    setTimeout(() => resolve({ orderNumber: ++_orderCounter }), 600);
  });
}

export function mockOrders(): Paginated<ClientOrder[]> {
  return {
    data: MOCK_ORDERS,
    meta: { pagination: { page: 1, pageSize: 20, total: MOCK_ORDERS.length, totalPages: 1 } },
  };
}
