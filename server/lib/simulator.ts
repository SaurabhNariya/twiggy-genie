import { EventEmitter } from 'node:events';
import type { Database } from 'sql.js';
import { CONFIG } from '../config.js';
import { queryOne, runSql } from '../db.js';
import type { OrderStatus } from '../types.js';

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const LIFECYCLE: Array<{ status: OrderStatus; message: (rest: string, rider: string) => string }> = [
  { status: 'ACCEPTED', message: (rest) => `${rest} accepted your order and fired up the kitchen.` },
  { status: 'PREPARING', message: (rest) => `Chef at ${rest} is freshly preparing your dishes.` },
  { status: 'OUT_FOR_DELIVERY', message: (_rest, rider) => `${rider} picked up your order and is on the way!` },
  { status: 'DELIVERED', message: () => 'Order delivered! Enjoy your meal.' }
];

const RIDERS = [
  { name: 'Rohan Kulkarni', phone: '+91 98450 22104' },
  { name: 'Ananya Verma', phone: '+91 98201 77412' },
  { name: 'Karthik Reddy', phone: '+91 97014 88329' },
  { name: 'Sameer Khan', phone: '+91 98110 55902' },
  { name: 'Priya Nair', phone: '+91 94440 61238' }
];

const activeTimers = new Map<string, NodeJS.Timeout>();

export function pickRider(orderId: string): { name: string; phone: string } {
  let hash = 0;
  for (let i = 0; i < orderId.length; i++) hash = (hash * 31 + orderId.charCodeAt(i)) >>> 0;
  return RIDERS[hash % RIDERS.length];
}

export function stopSimulation(orderId: string): void {
  const existing = activeTimers.get(orderId);
  if (existing) {
    clearTimeout(existing);
    activeTimers.delete(orderId);
  }
}

export function startOrderSimulation(db: Database, orderId: string, stepMs = CONFIG.orderSimStepMs): void {
  stopSimulation(orderId);
  if (stepMs <= 0) return;

  const advance = (stepIndex: number) => {
    if (stepIndex >= LIFECYCLE.length) {
      activeTimers.delete(orderId);
      return;
    }
    const timer = setTimeout(() => {
      try {
        const order = queryOne<{ status: OrderStatus; restaurant_name: string; rider_name: string | null }>(
          db,
          'SELECT status, restaurant_name, rider_name FROM orders WHERE id = ?',
          [orderId]
        );
        if (!order || order.status === 'CANCELLED' || order.status === 'DELIVERED') {
          activeTimers.delete(orderId);
          return;
        }
        const stage = LIFECYCLE[stepIndex];
        const now = new Date().toISOString();
        const riderName = order.rider_name || pickRider(orderId).name;
        const msg = stage.message(order.restaurant_name, riderName);
        runSql(db, 'UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [stage.status, now, orderId], false);
        runSql(
          db,
          'INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)',
          [orderId, stage.status, msg, now],
          true
        );
        orderEvents.emit(`order:${orderId}`, { orderId, status: stage.status, message: msg, timestamp: now });
        advance(stepIndex + 1);
      } catch {
        activeTimers.delete(orderId);
      }
    }, stepMs);
    timer.unref?.();
    activeTimers.set(orderId, timer);
  };

  advance(0);
}
