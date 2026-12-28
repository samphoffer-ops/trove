import type { PushDeps, PushRequest } from '../_shared/push.ts';
import { sendPush } from '../_shared/push.ts';

// One line from price_drop_notifications() (migration 059): a person, how
// many of their saved pieces dropped, and the biggest of those drops.
export interface DropLine {
  user_id: string;
  products: number;
  product_id: string;
  product_name: string;
  brand: string;
  percent_off: number;
}

export interface AlertResult { people: number; sent: number; failed: number }

/** The push for one person. Percentages, not prices: the server doesn't know which currency they shop in. */
export function buildAlert(line: DropLine): PushRequest {
  const piece = line.product_name.trim() || 'A piece you saved';
  if (line.products <= 1) {
    return {
      userIds: [line.user_id],
      type: 'price_drops',
      title: 'Price drop',
      body: `${piece}${line.brand ? ` from ${line.brand}` : ''} is ${line.percent_off}% off now.`,
      url: `/product/${line.product_id}`,
      data: { product_id: line.product_id },
    };
  }
  const others = line.products - 1;
  return {
    userIds: [line.user_id],
    type: 'price_drops',
    title: 'Price drops',
    body: `${piece} is ${line.percent_off}% off, and ${others} more ${others === 1 ? 'piece' : 'pieces'} you saved dropped too.`,
    url: '/boards',
    data: { product_id: line.product_id },
  };
}

const PARALLEL = 10;

export async function sendAlerts(lines: DropLine[], push: PushDeps): Promise<AlertResult> {
  const result: AlertResult = { people: lines.length, sent: 0, failed: 0 };
  for (let i = 0; i < lines.length; i += PARALLEL) {
    await Promise.all(lines.slice(i, i + PARALLEL).map(async (line) => {
      try {
        const r = await sendPush(push, buildAlert(line));
        result.sent += r.sent;
        result.failed += r.failed;
      } catch (e) {
        console.error('price drop push failed', line.user_id, e);
        result.failed++;
      }
    }));
  }
  return result;
}
