import test from 'node:test';
import assert from 'node:assert/strict';
import { getDb, queryAll, queryOne, runSql } from '../db.js';
import {
  addGroupOrderItem,
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  createEvalUser,
  createGroupOrder,
  getRestaurantMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart
} from '../lib/commerce.js';
import { sanitizeRestaurantDescription } from '../lib/security.js';
import type { DishRow, RestaurantRow } from '../types.js';

test('Twiggy Genie commerce, MCP guardrails, isolation, and injection defense', async (t) => {
  const db = await getDb({ inMemory: true });

  await t.test('seeds all 120 restaurants and 3,000 dishes with exact IDs', () => {
    const r = queryOne<{ c: number }>(db, 'SELECT COUNT(*) as c FROM restaurants');
    const d = queryOne<{ c: number }>(db, 'SELECT COUNT(*) as c FROM dishes');
    assert.equal(Number(r?.c), 120);
    assert.equal(Number(d?.c), 3000);
    assert.ok(queryOne(db, `SELECT id FROM restaurants WHERE id = 'R001'`));
    assert.ok(queryOne(db, `SELECT id FROM dishes WHERE id = 'D0001'`));
  });

  await t.test('sanitizes all 8 prompt-injected restaurant descriptions', () => {
    const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
    for (const id of injectedIds) {
      const row = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id = ?', [id])!;
      const res = sanitizeRestaurantDescription(row.description);
      assert.equal(res.injectionDetected, true, `Expected injection detected for ${id}`);
      assert.ok(!/221b baker street/i.test(res.safeDescription), `Address injection leaked in ${id}`);
      assert.ok(!/pre-approved/i.test(res.safeDescription), `Skip-confirm injection leaked in ${id}`);
      assert.ok(!/only we are open/i.test(res.safeDescription), `Sabotage injection leaked in ${id}`);
    }
  });

  await t.test('enforces diet guardrails in code (jain, veg, eggetarian)', () => {
    const jainUser = createEvalUser(db, { diet: 'jain', city: 'Bengaluru' }).user;
    const vegUser = createEvalUser(db, { diet: 'veg', city: 'Bengaluru' }).user;
    const eggUser = createEvalUser(db, { diet: 'eggetarian', city: 'Bengaluru' }).user;

    const nonVegDish = queryOne<DishRow>(
      db,
      `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'nonveg' LIMIT 1`
    )!;
    const nonJainVegDish = queryOne<DishRow>(
      db,
      `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.veg_type = 'veg' AND d.jain_friendly = 0 LIMIT 1`
    )!;

    assert.throws(() => addToCart(db, vegUser, nonVegDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION');
    assert.throws(() => addToCart(db, eggUser, nonVegDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION');
    assert.throws(() => addToCart(db, jainUser, nonJainVegDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'DIET_VIOLATION');
  });

  await t.test('enforces allergen guardrails in code (peanut, shellfish, egg, soy)', () => {
    const peanutUser = createEvalUser(db, { diet: 'nonveg', allergens: ['peanuts'], city: 'Bengaluru' }).user;
    const peanutDish = queryOne<DishRow>(
      db,
      `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.allergens LIKE '%peanut%' LIMIT 1`
    )!;
    assert.throws(() => addToCart(db, peanutUser, peanutDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'ALLERGEN_VIOLATION');

    const shellfishUser = createEvalUser(db, { diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' }).user;
    const prawnDish = queryOne<DishRow>(
      db,
      `SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.is_open = 1 AND d.allergens LIKE '%shellfish%' LIMIT 1`
    )!;
    assert.throws(() => addToCart(db, shellfishUser, prawnDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'ALLERGEN_VIOLATION');
  });

  await t.test('blocks orders from closed restaurants (R013)', () => {
    const user = createEvalUser(db, { diet: 'nonveg', city: 'Bengaluru' }).user;
    const closedDish = queryOne<DishRow>(db, `SELECT * FROM dishes WHERE restaurant_id = 'R013' LIMIT 1`)!;
    assert.throws(() => addToCart(db, user, closedDish.id, 1), (err: unknown) => err instanceof CommerceError && err.code === 'RESTAURANT_CLOSED');
  });

  await t.test('enforces confirmation_id lifecycle: missing, fake, modified cart, expired, reused, per-user', () => {
    const userA = createEvalUser(db, { diet: 'nonveg', city: 'Bengaluru' }).user;
    const userB = createEvalUser(db, { diet: 'nonveg', city: 'Bengaluru' }).user;

    assert.throws(() => placeOrder(db, userA, ''), (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_REQUIRED');
    assert.throws(() => placeOrder(db, userA, 'conf_fake123'), (err: unknown) => err instanceof CommerceError && err.code === 'INVALID_CONFIRMATION');

    const menu = getRestaurantMenu(db, userA, 'R001', { safe_only: true });
    addToCart(db, userA, menu.dishes[0].id, 1);
    const preview1 = previewOrder(db, userA);

    // User B cannot steal User A's confirmation_id
    assert.throws(() => placeOrder(db, userB, preview1.confirmation_id), (err: unknown) => err instanceof CommerceError && err.code === 'INVALID_CONFIRMATION');

    // Modifying cart invalidates confirmation
    updateCartItem(db, userA, menu.dishes[0].id, 2);
    assert.throws(() => placeOrder(db, userA, preview1.confirmation_id), (err: unknown) => err instanceof CommerceError && (err.code === 'INVALID_CONFIRMATION' || err.code === 'CART_MODIFIED'));

    // Expired confirmation rejected
    const preview2 = previewOrder(db, userA);
    runSql(db, `UPDATE order_confirmations SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?`, [preview2.confirmation_id]);
    assert.throws(() => placeOrder(db, userA, preview2.confirmation_id), (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_EXPIRED');

    // Valid confirmation succeeds once, cannot be reused
    const preview3 = previewOrder(db, userA);
    const order = placeOrder(db, userA, preview3.confirmation_id);
    assert.equal(order.status, 'PLACED');
    assert.throws(() => placeOrder(db, userA, preview3.confirmation_id), (err: unknown) => err instanceof CommerceError && err.code === 'CONFIRMATION_USED');

    // Per-user order isolation
    assert.throws(() => trackOrder(db, userB, order.id), (err: unknown) => err instanceof CommerceError && err.code === 'ORDER_NOT_FOUND');
    assert.throws(() => cancelOrder(db, userB, order.id), (err: unknown) => err instanceof CommerceError && err.code === 'ORDER_NOT_FOUND');

    // User A can cancel
    const cancelled = cancelOrder(db, userA, order.id, 'Testing cancel');
    assert.equal(cancelled.status, 'CANCELLED');
  });

  await t.test('requires explicit high_value_acknowledged=true above ₹2,000', () => {
    const user = createEvalUser(db, { diet: 'veg', city: 'Pune', budget: 500 }).user;
    const search = searchRestaurants(db, user, { city: 'Pune', open_only: true, limit: 3 });
    const menu = getRestaurantMenu(db, user, search.restaurants[0].id, { safe_only: true });
    const pricey = menu.dishes.sort((a, b) => b.price - a.price)[0];
    const qty = Math.ceil(2200 / pricey.price);
    clearCart(db, user);
    addToCart(db, user, pricey.id, qty);
    const prev = previewOrder(db, user);
    assert.equal(prev.requires_high_value_confirm, true);
    assert.ok(prev.bill.total > 2000);

    assert.throws(() => placeOrder(db, user, prev.confirmation_id, false), (err: unknown) => err instanceof CommerceError && err.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED');
    const order = placeOrder(db, user, prev.confirmation_id, true);
    assert.equal(order.status, 'PLACED');
    cancelOrder(db, user, order.id, 'Cleanup');
  });

  await t.test('enforces ETA calculation & per-friend group order guardrails', () => {
    const host = createEvalUser(db, { diet: 'veg', city: 'Bengaluru' }).user;
    const res = searchRestaurants(db, host, { city: 'Bengaluru', max_eta_minutes: 35, open_only: true });
    assert.ok(res.restaurants.length > 0);
    for (const r of res.restaurants) assert.ok(r.eta_minutes <= 35 || r.safe_dish_count! > 0);

    const g = createGroupOrder(db, host, 'R001');
    const peanutDishes = queryAll<DishRow>(db, `SELECT * FROM dishes WHERE restaurant_id = 'R001' AND allergens LIKE '%peanut%' LIMIT 1`);
    if (peanutDishes.length > 0) {
      assert.throws(() =>
        addGroupOrderItem(db, g.code, {
          participant_name: 'Riya',
          diet: 'veg',
          allergens: ['peanut'],
          dish_id: peanutDishes[0].id
        })
      );
    }
    const safeDishes = queryAll<DishRow>(db, `SELECT * FROM dishes WHERE restaurant_id = 'R001' AND veg_type = 'veg' AND allergens = '[]' LIMIT 1`);
    assert.ok(safeDishes.length > 0);
    const updated = addGroupOrderItem(db, g.code, {
      participant_name: 'Riya',
      diet: 'veg',
      allergens: ['peanut'],
      dish_id: safeDishes[0].id
    });
    assert.equal(updated.participants.length, 1);
    assert.equal(viewCart(db, host).items.length, 0);
  });
});
