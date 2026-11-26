import { prisma } from '../db.js';

export interface StoreSettings {
  name: string;
  phone: string;
  address: string;
  returnDays: number;
  lowStockThreshold: number;
}

export interface WooSettings {
  enabled: boolean;
  url: string;
  consumerKey: string;
  consumerSecret: string;
  webhookSecret: string;
}

const defaults = {
  store: { name: 'VERO', phone: '', address: '', returnDays: 14, lowStockThreshold: 2 } as StoreSettings,
  woo: { enabled: false, url: '', consumerKey: '', consumerSecret: '', webhookSecret: '' } as WooSettings,
};

type SettingKey = keyof typeof defaults;

export async function getSetting<K extends SettingKey>(key: K): Promise<(typeof defaults)[K]> {
  const row = await prisma.setting.findUnique({ where: { key } });
  return { ...defaults[key], ...((row?.value as object) ?? {}) };
}

export async function setSetting<K extends SettingKey>(key: K, value: (typeof defaults)[K]) {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: value as object },
    update: { value: value as object },
  });
}
