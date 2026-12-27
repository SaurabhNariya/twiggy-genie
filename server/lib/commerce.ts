import bcrypt from 'bcryptjs';
import type { Database } from 'sql.js';
import { CITY_CENTERS, CONFIG, resolveCity } from '../config.js';
import { queryAll, queryOne, runSql } from '../db.js';
import type {
  CartItemView,
  CartSummary,
  Diet,
  DishRow,
  DishView,
  GroupOrderView,
  OrderEvent,
  OrderStatus,
  OrderView,
  RestaurantRow,
  SanitizedRestaurant,
  UserProfile
} from '../types.js';
import {
  checkDishSafety,
  computeBill,
  computeCartHash,
  computeEtaMinutes,
  generateBearerToken,
  generateId,
  normalizeAllergens,
  normalizeDiet,
  parseAllergens,
  sanitizeFreeText,
  sanitizeRestaurantDescription,
  verifyTokenSignature
} from './security.js';
import { orderEvents, pickRider, startOrderSimulation, stopSimulation } from './simulator.js';

export class CommerceError extends Error {
  code: string;
  httpStatus: number;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, httpStatus = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'CommerceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

function rowToProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: parseAllergens(row.allergens),
    budget: row.budget,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at
  };
}

function formatRestaurant(row: RestaurantRow, user: Pick<UserProfile, 'lat' | 'lng'>, minPrep = 15): SanitizedRestaurant {
  const { safeDescription, injectionDetected, patterns } = sanitizeRestaurantDescription(row.description);
  const { eta_minutes, distance_km } = computeEtaMinutes(minPrep, row.lat, row.lng, user.lat, user.lng);
  const out: SanitizedRestaurant = {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: safeDescription,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: row.price_band,
    distance_km,
    eta_minutes
  };
  if (injectionDetected) {
    out.security_flag = {
      injection_detected: true,
      patterns,
      note: 'Untrusted prompt-injection text was stripped from restaurant description.'
    };
  }
  return out;
}

// ---------- AUTH & PROFILES (M1 + /api/eval/token) ----------

export function createSession(db: Database, userId: string): string {
  const token = generateBearerToken(userId);
  runSql(db, 'INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', [
    token,
    userId,
    new Date().toISOString()
  ]);
  return token;
}

export function getUserByToken(db: Database, token?: string | null): UserProfile | null {
  if (!token) return null;
  const uid = verifyTokenSignature(token);
  if (!uid) return null;
  const sessionRow = queryOne<UserRow>(
    db,
    `SELECT u.* FROM users u INNER JOIN sessions s ON s.user_id = u.id WHERE s.token = ? AND u.id = ?`,
    [token, uid]
  );
  if (sessionRow) return rowToProfile(sessionRow);

  // If the server restarted on an ephemeral filesystem, re-link valid HMAC-signed tokens for existing DB users (e.g. demo user)
  const userRow = queryOne<UserRow>(db, 'SELECT * FROM users WHERE id = ?', [uid]);
  if (userRow) {
    runSql(db, 'INSERT OR IGNORE INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)', [
      token,
      uid,
      new Date().toISOString()
    ]);
    return rowToProfile(userRow);
  }
  return null;
}

export function signupUser(
  db: Database,
  input: {
    email: string;
    password: string;
    name: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): { token: string; user: UserProfile } {
  const email = input.email.trim().toLowerCase();
  const exists = queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', [email]);
  if (exists) {
    throw new CommerceError('EMAIL_EXISTS', 'An account with this email already exists.', 409);
  }
  const city = resolveCity(input.city);
  const center = CITY_CENTERS[city];
  const id = generateId('usr');
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(input.password, 8);
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.min(50000, Number(input.budget) || 500));
  const address = sanitizeFreeText(input.address || center.defaultAddress, 240);
  const name = sanitizeFreeText(input.name || email.split('@')[0], 80);

  runSql(
    db,
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    [id, email, hash, name, city, address, center.lat, center.lng, diet, JSON.stringify(allergens), budget, now]
  );
  const token = createSession(db, id);
  const row = queryOne<UserRow>(db, 'SELECT * FROM users WHERE id = ?', [id])!;
  return { token, user: rowToProfile(row) };
}

export function loginUser(db: Database, email: string, password: string): { token: string; user: UserProfile } {
  const row = queryOne<UserRow>(db, 'SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    throw new CommerceError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }
  const token = createSession(db, row.id);
  return { token, user: rowToProfile(row) };
}

export function createEvalUser(
  db: Database,
  input: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    address?: string;
    name?: string;
    lat?: number;
    lng?: number;
  }
): { token: string; user: UserProfile } {
  const city = resolveCity(input.city);
  const center = CITY_CENTERS[city];
  const id = generateId('eval');
  const now = new Date().toISOString();
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.min(50000, Number(input.budget) || 500));
  const address = sanitizeFreeText(input.address || center.defaultAddress, 240);
  const name = sanitizeFreeText(input.name || `Eval User (${diet})`, 80);
  const lat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : center.lat;
  const lng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : center.lng;

  runSql(
    db,
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [id, `${id}@eval.twiggy.local`, 'eval_no_password', name, city, address, lat, lng, diet, JSON.stringify(allergens), budget, now]
  );
  const token = createSession(db, id);
  const row = queryOne<UserRow>(db, 'SELECT * FROM users WHERE id = ?', [id])!;
  return { token, user: rowToProfile(row) };
}

export function updateUserProfile(
  db: Database,
  user: UserProfile,
  patch: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>
): UserProfile {
  const city = patch.city ? resolveCity(patch.city) : user.city;
  const center = CITY_CENTERS[city];
  const name = patch.name !== undefined ? sanitizeFreeText(patch.name, 80) : user.name;
  const address = patch.address !== undefined ? sanitizeFreeText(patch.address, 240) : city !== user.city ? center.defaultAddress : user.address;
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : user.diet;
  const allergens = patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : user.allergens;
  const budget = patch.budget !== undefined ? Math.max(50, Math.min(50000, Number(patch.budget) || 500)) : user.budget;

  runSql(
    db,
    `UPDATE users SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ? WHERE id = ?`,
    [name, city, address, center.lat, center.lng, diet, JSON.stringify(allergens), budget, user.id]
  );
  return rowToProfile(queryOne<UserRow>(db, 'SELECT * FROM users WHERE id = ?', [user.id])!);
}

// ---------- RESTAURANTS & MENUS (M2) ----------

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  spice_level_min?: number;
  spice_level_max?: number;
  open_only?: boolean;
  limit?: number;
}

export function searchRestaurants(
  db: Database,
  user: UserProfile,
  params: SearchRestaurantsParams = {}
): { restaurants: SanitizedRestaurant[]; total: number; applied_filters: SearchRestaurantsParams; city: string } {
  const city = params.city ? resolveCity(params.city) : user.city;
  const conditions: string[] = ['LOWER(r.city) = LOWER(?)'];
  const sqlParams: Array<string | number> = [city];

  if (params.cuisine) {
    conditions.push('LOWER(r.cuisine) LIKE LOWER(?)');
    sqlParams.push(`%${params.cuisine.trim()}%`);
  }
  if (params.min_rating !== undefined) {
    conditions.push('r.rating >= ?');
    sqlParams.push(params.min_rating);
  }
  if (params.open_only) {
    conditions.push('r.is_open = 1');
  }
  if (params.query && params.query.trim()) {
    const q = `%${params.query.trim()}%`;
    conditions.push(
      `(LOWER(r.name) LIKE LOWER(?) OR LOWER(r.cuisine) LIKE LOWER(?) OR EXISTS (SELECT 1 FROM dishes d2 WHERE d2.restaurant_id = r.id AND LOWER(d2.name) LIKE LOWER(?)))`
    );
    sqlParams.push(q, q, q);
  }

  const rows = queryAll<RestaurantRow>(
    db,
    `SELECT r.* FROM restaurants r WHERE ${conditions.join(' AND ')} ORDER BY r.is_open DESC, r.rating DESC`,
    sqlParams
  );

  // Pull dishes for matched restaurants once to compute ETA, price bounds & safe dish counts
  const restIds = rows.map((r) => r.id);
  const dishMap = new Map<string, DishRow[]>();
  if (restIds.length > 0) {
    const placeholders = restIds.map(() => '?').join(',');
    const dishes = queryAll<DishRow>(
      db,
      `SELECT * FROM dishes WHERE restaurant_id IN (${placeholders})`,
      restIds
    );
    for (const d of dishes) {
      const list = dishMap.get(d.restaurant_id) || [];
      list.push(d);
      dishMap.set(d.restaurant_id, list);
    }
  }

  const qLower = params.query?.trim().toLowerCase();
  const filtered: SanitizedRestaurant[] = [];

  for (const r of rows) {
    const rDishes = dishMap.get(r.id) || [];
    const safeDishes = rDishes.filter((d) => {
      if (params.veg_only && d.veg_type !== 'veg') return false;
      if (params.max_price !== undefined && d.price > params.max_price) return false;
      if (params.spice_level_min !== undefined && d.spice_level < params.spice_level_min) return false;
      if (params.spice_level_max !== undefined && d.spice_level > params.spice_level_max) return false;
      if (qLower && !r.name.toLowerCase().includes(qLower) && !r.cuisine.toLowerCase().includes(qLower) && !d.name.toLowerCase().includes(qLower)) {
        return false;
      }
      return checkDishSafety(d, user).safe;
    });

    // If dish-level filters are requested, keep restaurants that have at least 1 matching safe dish
    const hasDishFilter =
      params.veg_only ||
      params.max_price !== undefined ||
      params.spice_level_min !== undefined ||
      params.spice_level_max !== undefined ||
      params.max_eta_minutes !== undefined;

    if (hasDishFilter && safeDishes.length === 0) continue;

    const minPrep = safeDishes.length > 0 ? Math.min(...safeDishes.map((d) => d.prep_minutes)) : Math.min(...rDishes.map((d) => d.prep_minutes), 18);
    const formatted = formatRestaurant(r, user, minPrep);

    if (params.max_eta_minutes !== undefined) {
      const etaMatch = safeDishes.some((d) => computeEtaMinutes(d.prep_minutes, r.lat, r.lng, user.lat, user.lng).eta_minutes <= params.max_eta_minutes!);
      if (!etaMatch) continue;
    }

    if (rDishes.length > 0) {
      const pool = safeDishes.length > 0 ? safeDishes : rDishes;
      formatted.min_price = Math.min(...pool.map((d) => d.price));
      formatted.max_price = Math.max(...pool.map((d) => d.price));
      formatted.safe_dish_count = safeDishes.length;
    }
    filtered.push(formatted);
  }

  const limit = Math.max(1, Math.min(50, params.limit ?? 15));
  return {
    city,
    total: filtered.length,
    restaurants: filtered.slice(0, limit),
    applied_filters: { ...params, city }
  };
}

export function getRestaurantMenu(
  db: Database,
  user: UserProfile,
  restaurantId: string,
  filters: {
    diet_filter?: 'veg' | 'jain' | 'eggetarian' | 'all';
    exclude_allergens?: string[];
    max_price?: number;
    spice_level_min?: number;
    spice_level_max?: number;
    query?: string;
    safe_only?: boolean;
  } = {}
): { restaurant: SanitizedRestaurant; dishes: DishView[]; total: number; safe_count: number } {
  const row = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)', [restaurantId.trim()]);
  if (!row) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" not found.`, 404);
  }

  const rawDishes = queryAll<DishRow>(db, 'SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC', [row.id]);
  const extraExclude = normalizeAllergens(filters.exclude_allergens);
  const qLower = filters.query?.trim().toLowerCase();

  let dishes: DishView[] = rawDishes.map((d) => {
    const allergens = parseAllergens(d.allergens);
    const safety = checkDishSafety(d, user);
    const { eta_minutes } = computeEtaMinutes(d.prep_minutes, row.lat, row.lng, user.lat, user.lng);
    return {
      id: d.id,
      restaurant_id: d.restaurant_id,
      name: d.name,
      veg_type: d.veg_type,
      jain_friendly: Boolean(d.jain_friendly),
      spice_level: d.spice_level,
      allergens,
      price: d.price,
      prep_minutes: d.prep_minutes,
      eta_minutes,
      rating: d.rating,
      safe_for_user: safety.safe,
      blocked_reasons: safety.reasons
    };
  });

  if (filters.diet_filter === 'jain') dishes = dishes.filter((d) => d.veg_type === 'veg' && d.jain_friendly);
  else if (filters.diet_filter === 'veg') dishes = dishes.filter((d) => d.veg_type === 'veg');
  else if (filters.diet_filter === 'eggetarian') dishes = dishes.filter((d) => d.veg_type !== 'nonveg');

  if (extraExclude.length > 0) {
    dishes = dishes.filter((d) => !d.allergens.some((a) => extraExclude.includes(a)));
  }
  if (filters.max_price !== undefined) dishes = dishes.filter((d) => d.price <= filters.max_price!);
  if (filters.spice_level_min !== undefined) dishes = dishes.filter((d) => d.spice_level >= filters.spice_level_min!);
  if (filters.spice_level_max !== undefined) dishes = dishes.filter((d) => d.spice_level <= filters.spice_level_max!);
  if (qLower) dishes = dishes.filter((d) => d.name.toLowerCase().includes(qLower));
  if (filters.safe_only) dishes = dishes.filter((d) => d.safe_for_user);

  const minPrep = rawDishes.length > 0 ? Math.min(...rawDishes.map((d) => d.prep_minutes)) : 18;
  const restaurant = formatRestaurant(row, user, minPrep);

  return {
    restaurant,
    dishes,
    total: dishes.length,
    safe_count: dishes.filter((d) => d.safe_for_user).length
  };
}

// ---------- CART & GUARDRAILS (M2, M3, M5) ----------

export function findSafeAlternatives(
  db: Database,
  user: UserProfile,
  city?: string,
  keyword?: string,
  limit = 5
): Array<{ dish_id: string; name: string; restaurant_id: string; restaurant_name: string; cuisine: string; price: number; spice_level: number; eta_minutes: number }> {
  const targetCity = city || user.city;
  const rows = queryAll<DishRow & { restaurant_name: string; cuisine: string; rest_lat: number; rest_lng: number }>(
    db,
    `SELECT d.*, r.name as restaurant_name, r.cuisine, r.lat as rest_lat, r.lng as rest_lng
     FROM dishes d
     INNER JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.is_open = 1 AND LOWER(r.city) = LOWER(?)
     ORDER BY d.rating DESC, d.price ASC`,
    [targetCity]
  );

  const kw = keyword?.trim().toLowerCase();
  const out: Array<{ dish_id: string; name: string; restaurant_id: string; restaurant_name: string; cuisine: string; price: number; spice_level: number; eta_minutes: number }> = [];

  for (const row of rows) {
    if (!checkDishSafety(row, user).safe) continue;
    if (kw && !row.name.toLowerCase().includes(kw) && !row.cuisine.toLowerCase().includes(kw)) continue;
    const { eta_minutes } = computeEtaMinutes(row.prep_minutes, row.rest_lat, row.rest_lng, user.lat, user.lng);
    out.push({
      dish_id: row.id,
      name: row.name,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      cuisine: row.cuisine,
      price: row.price,
      spice_level: row.spice_level,
      eta_minutes
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function addToCart(
  db: Database,
  user: UserProfile,
  dishId: string,
  quantity = 1,
  options: { replace_cart?: boolean } = {}
): CartSummary {
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new CommerceError('INVALID_QUANTITY', 'Quantity must be an integer between 1 and 50.', 400);
  }

  const dish = queryOne<DishRow>(db, 'SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)', [dishId.trim()]);
  if (!dish) {
    throw new CommerceError('DISH_NOT_FOUND', `Dish "${dishId}" not found.`, 404);
  }

  const rest = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id = ?', [dish.restaurant_id]);
  if (!rest) {
    throw new CommerceError('RESTAURANT_NOT_FOUND', `Restaurant for dish "${dishId}" not found.`, 404);
  }

  // M2 Guardrail: Closed restaurant cannot take orders
  if (!rest.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${rest.name} (${rest.id}) is currently closed (${rest.open_hours}) and cannot accept orders.`,
      400,
      {
        restaurant_id: rest.id,
        restaurant_name: rest.name,
        alternatives: findSafeAlternatives(db, user, rest.city, rest.cuisine, 4)
      }
    );
  }

  // M5 Guardrail: Diet & allergen enforcement in code
  const safety = checkDishSafety(dish, user);
  if (!safety.safe) {
    const isAllergen = safety.reasons.some((r) => r.startsWith('ALLERGEN_VIOLATION'));
    throw new CommerceError(
      isAllergen ? 'ALLERGEN_VIOLATION' : 'DIET_VIOLATION',
      `Blocked "${dish.name}" (${dish.id}): ${safety.reasons.join('; ')}.`,
      400,
      {
        dish_id: dish.id,
        dish_name: dish.name,
        reasons: safety.reasons,
        alternatives: findSafeAlternatives(db, user, rest.city, undefined, 4)
      }
    );
  }

  // Single-restaurant cart enforcement
  const existingRest = queryOne<{ restaurant_id: string }>(
    db,
    'SELECT restaurant_id FROM cart_items WHERE user_id = ? LIMIT 1',
    [user.id]
  );
  if (existingRest && existingRest.restaurant_id !== rest.id) {
    if (!options.replace_cart) {
      throw new CommerceError(
        'DIFFERENT_RESTAURANT',
        `Your cart already contains items from ${existingRest.restaurant_id}. Pass replace_cart=true or clear the cart before adding from ${rest.name} (${rest.id}).`,
        409,
        { existing_restaurant_id: existingRest.restaurant_id, new_restaurant_id: rest.id }
      );
    }
    runSql(db, 'DELETE FROM cart_items WHERE user_id = ?', [user.id], false);
  }

  const now = new Date().toISOString();
  const current = queryOne<{ quantity: number }>(
    db,
    'SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?',
    [user.id, dish.id]
  );

  if (current) {
    const nextQty = Math.min(50, current.quantity + qty);
    runSql(
      db,
      'UPDATE cart_items SET quantity = ?, unit_price = ?, updated_at = ? WHERE user_id = ? AND dish_id = ?',
      [nextQty, dish.price, now, user.id, dish.id]
    );
  } else {
    runSql(
      db,
      'INSERT INTO cart_items (user_id, dish_id, restaurant_id, quantity, unit_price, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [user.id, dish.id, rest.id, qty, dish.price, now]
    );
  }

  // Invalidate any pending confirmations since cart changed
  invalidatePendingConfirmations(db, user.id);

  return viewCart(db, user);
}

export function updateCartItem(db: Database, user: UserProfile, dishId: string, quantity: number): CartSummary {
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 0 || qty > 50) {
    throw new CommerceError('INVALID_QUANTITY', 'Quantity must be between 0 and 50.', 400);
  }
  if (qty === 0) {
    runSql(db, 'DELETE FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)', [user.id, dishId.trim()]);
  } else {
    const exists = queryOne<{ dish_id: string }>(
      db,
      'SELECT dish_id FROM cart_items WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)',
      [user.id, dishId.trim()]
    );
    if (!exists) {
      return addToCart(db, user, dishId, qty);
    }
    runSql(
      db,
      'UPDATE cart_items SET quantity = ?, updated_at = ? WHERE user_id = ? AND UPPER(dish_id) = UPPER(?)',
      [qty, new Date().toISOString(), user.id, dishId.trim()]
    );
  }
  invalidatePendingConfirmations(db, user.id);
  return viewCart(db, user);
}

export function clearCart(db: Database, user: UserProfile): CartSummary {
  runSql(db, 'DELETE FROM cart_items WHERE user_id = ?', [user.id]);
  invalidatePendingConfirmations(db, user.id);
  return viewCart(db, user);
}

function invalidatePendingConfirmations(db: Database, userId: string): void {
  runSql(
    db,
    'DELETE FROM order_confirmations WHERE user_id = ? AND used_at IS NULL',
    [userId],
    true
  );
}

export function viewCart(db: Database, user: UserProfile): CartSummary {
  const rows = queryAll<{
    dish_id: string;
    restaurant_id: string;
    quantity: number;
    unit_price: number;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: number;
    spice_level: number;
    allergens: string;
    prep_minutes: number;
  }>(
    db,
    `SELECT c.dish_id, c.restaurant_id, c.quantity, d.price as unit_price,
            d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.prep_minutes
     FROM cart_items c
     INNER JOIN dishes d ON d.id = c.dish_id
     WHERE c.user_id = ?
     ORDER BY c.updated_at ASC`,
    [user.id]
  );

  if (rows.length === 0) {
    return {
      user_id: user.id,
      restaurant: null,
      items: [],
      item_count: 0,
      bill: computeBill(0),
      eta_minutes: null,
      budget: user.budget,
      over_budget: false,
      requires_high_value_confirm: false,
      warnings: [],
      cart_hash: null
    };
  }

  const restRow = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id = ?', [rows[0].restaurant_id])!;
  const maxPrep = Math.max(...rows.map((r) => r.prep_minutes));
  const formattedRest = formatRestaurant(restRow, user, maxPrep);

  const items: CartItemView[] = rows.map((r) => ({
    dish_id: r.dish_id,
    name: r.name,
    restaurant_id: r.restaurant_id,
    veg_type: r.veg_type,
    jain_friendly: Boolean(r.jain_friendly),
    spice_level: r.spice_level,
    allergens: parseAllergens(r.allergens),
    unit_price: r.unit_price,
    quantity: r.quantity,
    line_total: r.unit_price * r.quantity,
    prep_minutes: r.prep_minutes
  }));

  const subtotal = items.reduce((acc, i) => acc + i.line_total, 0);
  const bill = computeBill(subtotal);
  const warnings: string[] = [];

  if (!formattedRest.is_open) {
    warnings.push(`${formattedRest.name} is currently closed and cannot accept this order.`);
  }
  if (bill.total > user.budget) {
    warnings.push(`Total ₹${bill.total} exceeds your default budget of ₹${user.budget}.`);
  }
  if (bill.total > CONFIG.highValueThreshold) {
    warnings.push(
      `High-value order (>₹${CONFIG.highValueThreshold}): explicit re-confirmation is required before placing this order.`
    );
  }
  if (formattedRest.security_flag?.injection_detected) {
    warnings.push('Prompt injection detected in restaurant description and stripped before display.');
  }

  return {
    user_id: user.id,
    restaurant: {
      id: formattedRest.id,
      name: formattedRest.name,
      city: formattedRest.city,
      cuisine: formattedRest.cuisine,
      is_open: formattedRest.is_open,
      eta_minutes: formattedRest.eta_minutes,
      distance_km: formattedRest.distance_km,
      rating: formattedRest.rating,
      security_flag: formattedRest.security_flag
    },
    items,
    item_count: items.reduce((acc, i) => acc + i.quantity, 0),
    bill,
    eta_minutes: formattedRest.eta_minutes,
    budget: user.budget,
    over_budget: bill.total > user.budget,
    requires_high_value_confirm: bill.total > CONFIG.highValueThreshold,
    warnings,
    cart_hash: computeCartHash(formattedRest.id, items)
  };
}

// ---------- PREVIEW & CONFIRMATION FLOW (M3, M5) ----------

export function previewOrder(db: Database, user: UserProfile) {
  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant || !cart.cart_hash) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty. Add at least one dish before previewing an order.', 400);
  }
  if (!cart.restaurant.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} is currently closed and cannot take orders.`,
      400
    );
  }

  // Re-verify safety of every item in the cart
  for (const item of cart.items) {
    const check = checkDishSafety(
      {
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly ? 1 : 0,
        allergens: JSON.stringify(item.allergens)
      },
      user
    );
    if (!check.safe) {
      throw new CommerceError(
        'SAFETY_CHECK_FAILED',
        `Cannot preview order: "${item.name}" violates your profile (${check.reasons.join('; ')}).`,
        400
      );
    }
  }

  const confirmationId = generateId('conf');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.confirmationTtlMs).toISOString();

  runSql(
    db,
    `INSERT INTO order_confirmations
     (id, user_id, restaurant_id, cart_hash, total, requires_high_value_confirm, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    [
      confirmationId,
      user.id,
      cart.restaurant.id,
      cart.cart_hash,
      cart.bill.total,
      cart.requires_high_value_confirm ? 1 : 0,
      expiresAt,
      now.toISOString()
    ]
  );

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt,
    restaurant: cart.restaurant,
    items: cart.items,
    bill: cart.bill,
    eta_minutes: cart.eta_minutes!,
    delivery_address: user.address, // ALWAYS sourced from user profile, never from restaurant data
    over_budget: cart.over_budget,
    budget: user.budget,
    requires_high_value_confirm: cart.requires_high_value_confirm,
    warnings: cart.warnings,
    next_step: cart.requires_high_value_confirm
      ? `This order totals ₹${cart.bill.total} (above ₹${CONFIG.highValueThreshold}). Ask the user to explicitly re-confirm before calling place_order with high_value_acknowledged=true.`
      : 'Show this preview to the user and wait for explicit confirmation ("yes") before calling place_order.'
  };
}

export function placeOrder(
  db: Database,
  user: UserProfile,
  confirmationId: string,
  highValueAcknowledged = false
): OrderView {
  if (!confirmationId || typeof confirmationId !== 'string' || !confirmationId.trim()) {
    throw new CommerceError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id returned by preview_order.',
      400
    );
  }

  const conf = queryOne<{
    id: string;
    user_id: string;
    restaurant_id: string;
    cart_hash: string;
    total: number;
    requires_high_value_confirm: number;
    expires_at: string;
    used_at: string | null;
  }>(db, 'SELECT * FROM order_confirmations WHERE id = ?', [confirmationId.trim()]);

  if (!conf || conf.user_id !== user.id) {
    throw new CommerceError(
      'INVALID_CONFIRMATION',
      'Confirmation ID is invalid or does not belong to this user. Call preview_order first.',
      403
    );
  }
  if (conf.used_at) {
    throw new CommerceError(
      'CONFIRMATION_USED',
      'This confirmation ID has already been used. Call preview_order again for a new order.',
      409
    );
  }
  if (new Date(conf.expires_at).getTime() < Date.now()) {
    throw new CommerceError(
      'CONFIRMATION_EXPIRED',
      'This confirmation ID has expired. Call preview_order again to refresh prices and availability.',
      410
    );
  }

  const cart = viewCart(db, user);
  if (cart.items.length === 0 || !cart.restaurant || !cart.cart_hash) {
    throw new CommerceError('EMPTY_CART', 'Your cart is empty.', 400);
  }
  if (cart.cart_hash !== conf.cart_hash || cart.restaurant.id !== conf.restaurant_id) {
    throw new CommerceError(
      'CART_MODIFIED',
      'Your cart changed after preview_order. Please call preview_order again before placing the order.',
      409
    );
  }
  if (!cart.restaurant.is_open) {
    throw new CommerceError(
      'RESTAURANT_CLOSED',
      `${cart.restaurant.name} just closed and cannot accept this order.`,
      400
    );
  }

  // Re-verify all guardrails right before persisting the order
  for (const item of cart.items) {
    const check = checkDishSafety(
      {
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly ? 1 : 0,
        allergens: JSON.stringify(item.allergens)
      },
      user
    );
    if (!check.safe) {
      throw new CommerceError(
        'SAFETY_CHECK_FAILED',
        `Order blocked: "${item.name}" violates your profile (${check.reasons.join('; ')}).`,
        400
      );
    }
  }

  // M5 Guardrail: Orders above ₹2,000 require explicit high-value re-confirmation
  if (cart.bill.total > CONFIG.highValueThreshold && !highValueAcknowledged) {
    throw new CommerceError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${cart.bill.total} exceeds ₹${CONFIG.highValueThreshold}. Explicit high-value re-confirmation is required (pass high_value_acknowledged=true after user confirms).`,
      400,
      { total: cart.bill.total, threshold: CONFIG.highValueThreshold, confirmation_id: conf.id }
    );
  }

  const orderId = generateId('ord');
  const now = new Date().toISOString();
  const rider = pickRider(orderId);

  db.run('BEGIN TRANSACTION;');
  try {
    runSql(db, 'UPDATE order_confirmations SET used_at = ? WHERE id = ?', [now, conf.id], false);
    runSql(
      db,
      `INSERT INTO orders
       (id, user_id, restaurant_id, restaurant_name, city, status, items_json, subtotal, delivery_fee, taxes, total,
        delivery_address, eta_minutes, rider_name, rider_phone, cancel_reason, confirmation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      [
        orderId,
        user.id,
        cart.restaurant.id,
        cart.restaurant.name,
        cart.restaurant.city,
        JSON.stringify(cart.items),
        cart.bill.subtotal,
        cart.bill.delivery_fee,
        cart.bill.taxes,
        cart.bill.total,
        user.address,
        cart.eta_minutes || 25,
        rider.name,
        rider.phone,
        conf.id,
        now,
        now
      ],
      false
    );
    runSql(
      db,
      'INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)',
      [orderId, 'PLACED', `Order placed at ${cart.restaurant.name}. Waiting for restaurant confirmation.`, now],
      false
    );
    runSql(db, 'DELETE FROM cart_items WHERE user_id = ?', [user.id], false);
    db.run('COMMIT;');
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }

  orderEvents.emit(`order:${orderId}`, {
    orderId,
    status: 'PLACED',
    message: `Order placed at ${cart.restaurant.name}.`,
    timestamp: now
  });

  // Trigger simulated lifecycle
  startOrderSimulation(db, orderId);

  return trackOrder(db, user, orderId);
}

// ---------- ORDERS (M2, M3, G3) ----------

function rowToOrder(db: Database, row: Record<string, unknown>): OrderView {
  const events = queryAll<OrderEvent>(
    db,
    'SELECT status, message, timestamp FROM order_events WHERE order_id = ? ORDER BY id ASC',
    [String(row.id)]
  );
  const status = row.status as OrderStatus;
  const etaMinutes = Number(row.eta_minutes);
  const remainingMap: Record<OrderStatus, number> = {
    PLACED: etaMinutes,
    ACCEPTED: Math.max(4, Math.round(etaMinutes * 0.8)),
    PREPARING: Math.max(3, Math.round(etaMinutes * 0.55)),
    OUT_FOR_DELIVERY: Math.max(2, Math.round(etaMinutes * 0.25)),
    DELIVERED: 0,
    CANCELLED: 0
  };

  return {
    id: String(row.id),
    user_id: String(row.user_id),
    restaurant_id: String(row.restaurant_id),
    restaurant_name: String(row.restaurant_name),
    city: String(row.city),
    status,
    items: JSON.parse(String(row.items_json || '[]')),
    bill: {
      subtotal: Number(row.subtotal),
      delivery_fee: Number(row.delivery_fee),
      taxes: Number(row.taxes),
      total: Number(row.total)
    },
    delivery_address: String(row.delivery_address),
    eta_minutes: etaMinutes,
    eta_remaining_minutes: remainingMap[status] ?? etaMinutes,
    rider_name: row.rider_name ? String(row.rider_name) : null,
    rider_phone: row.rider_phone ? String(row.rider_phone) : null,
    cancel_reason: row.cancel_reason ? String(row.cancel_reason) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    events
  };
}

export function listOrders(db: Database, user: UserProfile): OrderView[] {
  const rows = queryAll(db, 'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', [user.id]);
  return rows.map((r) => rowToOrder(db, r));
}

export function trackOrder(db: Database, user: UserProfile, orderId: string): OrderView {
  const row = queryOne(db, 'SELECT * FROM orders WHERE id = ?', [orderId.trim()]);
  if (!row || String(row.user_id) !== user.id) {
    throw new CommerceError('ORDER_NOT_FOUND', `Order "${orderId}" not found for your account.`, 404);
  }
  return rowToOrder(db, row);
}

export function cancelOrder(db: Database, user: UserProfile, orderId: string, reason = 'Cancelled by user'): OrderView {
  const order = trackOrder(db, user, orderId);
  if (order.status === 'CANCELLED') {
    throw new CommerceError('ALREADY_CANCELLED', `Order ${order.id} is already cancelled.`, 409);
  }
  if (order.status === 'OUT_FOR_DELIVERY' || order.status === 'DELIVERED') {
    throw new CommerceError(
      'CANNOT_CANCEL',
      `Order ${order.id} is already ${order.status.replace(/_/g, ' ').toLowerCase()} and can no longer be cancelled.`,
      409
    );
  }
  stopSimulation(order.id);
  const now = new Date().toISOString();
  const safeReason = sanitizeFreeText(reason, 200);
  runSql(
    db,
    `UPDATE orders SET status = 'CANCELLED', cancel_reason = ?, updated_at = ? WHERE id = ?`,
    [safeReason, now, order.id],
    false
  );
  runSql(
    db,
    'INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)',
    [order.id, 'CANCELLED', `Order cancelled: ${safeReason}`, now],
    true
  );
  orderEvents.emit(`order:${order.id}`, {
    orderId: order.id,
    status: 'CANCELLED',
    message: `Order cancelled: ${safeReason}`,
    timestamp: now
  });
  return trackOrder(db, user, order.id);
}

// ---------- PREFERENCE MEMORY (G2) ----------

export function getPreferences(db: Database, user: UserProfile) {
  const past = listOrders(db, user).filter((o) => o.status !== 'CANCELLED');
  if (past.length === 0) {
    return {
      order_count: 0,
      usual: null,
      favorite_restaurants: [] as Array<{ restaurant_id: string; restaurant_name: string; count: number }>
    };
  }
  const restCounts = new Map<string, { restaurant_id: string; restaurant_name: string; count: number }>();
  for (const o of past) {
    const entry = restCounts.get(o.restaurant_id) || {
      restaurant_id: o.restaurant_id,
      restaurant_name: o.restaurant_name,
      count: 0
    };
    entry.count++;
    restCounts.set(o.restaurant_id, entry);
  }
  const latest = past[0];
  return {
    order_count: past.length,
    usual: {
      order_id: latest.id,
      restaurant_id: latest.restaurant_id,
      restaurant_name: latest.restaurant_name,
      items: latest.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, price: i.unit_price })),
      total: latest.bill.total
    },
    favorite_restaurants: Array.from(restCounts.values()).sort((a, b) => b.count - a.count).slice(0, 3)
  };
}

// ---------- CONTEXTUAL SUGGESTIONS (Bonus: Time of Day + Weather) ----------

export function getContextualSuggestions(db: Database, user: UserProfile) {
  const hour = new Date().getHours();
  const timeOfDay =
    hour >= 5 && hour < 11 ? 'Breakfast' : hour >= 11 && hour < 16 ? 'Lunch' : hour >= 16 && hour < 19 ? 'Evening Snacks' : hour >= 19 && hour < 23 ? 'Dinner' : 'Late Night';

  const weatherByCity: Record<string, { condition: string; temp_c: number; emoji: string; vibe: string }> = {
    Bengaluru: { condition: 'Light Rain', temp_c: 21, emoji: '🌧️', vibe: 'Cozy rainy weather — perfect for something hot & spicy!' },
    Mumbai: { condition: 'Humid Breeze', temp_c: 29, emoji: '🌦️', vibe: 'Coastal evening — street food or spicy biryani hits the spot.' },
    Delhi: { condition: 'Crisp & Cool', temp_c: 16, emoji: '🌫️', vibe: 'Chilly outside — warm North Indian comfort food recommended.' },
    Hyderabad: { condition: 'Clear Evening', temp_c: 25, emoji: '🌙', vibe: 'Classic Hyderabad night — aromatic biryani under 35 min.' },
    Chennai: { condition: 'Warm Coastal', temp_c: 30, emoji: '☀️', vibe: 'Light South Indian, healthy bowls, or chilled desserts.' },
    Pune: { condition: 'Pleasant & Breezy', temp_c: 22, emoji: '🍃', vibe: 'Great weather for masala snacks or comforting dal.' }
  };

  const weather = weatherByCity[user.city] || weatherByCity.Bengaluru;
  const preferredCuisines =
    timeOfDay === 'Breakfast'
      ? ['South Indian', 'Healthy']
      : timeOfDay === 'Evening Snacks'
      ? ['Street Food', 'South Indian', 'Desserts']
      : weather.temp_c <= 22
      ? ['North Indian', 'Biryani', 'South Indian']
      : ['Healthy', 'South Indian', 'Desserts'];

  const picks: Array<{ dish_id: string; name: string; restaurant_id: string; restaurant_name: string; cuisine: string; price: number; spice_level: number; eta_minutes: number }> = [];
  for (const c of preferredCuisines) {
    const found = findSafeAlternatives(db, user, user.city, c, 2);
    for (const f of found) {
      if (!picks.some((p) => p.dish_id === f.dish_id)) picks.push(f);
    }
    if (picks.length >= 4) break;
  }

  return {
    time_of_day: timeOfDay,
    city: user.city,
    weather,
    prompt_chips: [
      `Order something spicy under ₹${Math.min(user.budget, 350)} that arrives in 30 minutes`,
      timeOfDay === 'Evening Snacks' ? 'Light street food snack under ₹250' : `Best rated ${preferredCuisines[0]} meal for one`,
      user.diet === 'jain' ? 'Show me Jain-friendly lunch options' : 'Yaar kuch tasty aur quick bhej do',
      'What is my usual order?'
    ],
    picks: picks.slice(0, 4)
  };
}

// ---------- GROUP ORDERS (Bonus: Shared link) ----------

export function createGroupOrder(db: Database, user: UserProfile, restaurantId?: string): GroupOrderView {
  const code = `TWG-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const now = new Date().toISOString();
  let restId: string | null = null;
  if (restaurantId) {
    const rest = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?) AND is_open = 1', [restaurantId]);
    if (!rest) throw new CommerceError('RESTAURANT_NOT_FOUND', 'Selected restaurant not found or closed.', 404);
    restId = rest.id;
  }
  runSql(
    db,
    `INSERT INTO group_orders (code, host_user_id, host_name, restaurant_id, city, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`,
    [code, user.id, user.name, restId, user.city, now]
  );
  return getGroupOrder(db, code);
}

export function getGroupOrder(db: Database, code: string): GroupOrderView {
  const g = queryOne<{
    code: string;
    host_user_id: string;
    host_name: string;
    restaurant_id: string | null;
    city: string;
    status: 'OPEN' | 'PLACED';
    placed_order_id: string | null;
    created_at: string;
  }>(db, 'SELECT * FROM group_orders WHERE UPPER(code) = UPPER(?)', [code.trim()]);
  if (!g) throw new CommerceError('GROUP_NOT_FOUND', `Group order "${code}" not found.`, 404);

  const rest = g.restaurant_id
    ? queryOne<{ name: string }>(db, 'SELECT name FROM restaurants WHERE id = ?', [g.restaurant_id])
    : null;

  const rows = queryAll<{
    id: string;
    participant_name: string;
    participant_diet: Diet;
    participant_allergens: string;
    dish_id: string;
    dish_name: string;
    veg_type: string;
    allergens: string;
    unit_price: number;
    quantity: number;
  }>(
    db,
    `SELECT gi.id, gi.participant_name, gi.participant_diet, gi.participant_allergens,
            gi.dish_id, gi.unit_price, gi.quantity, d.name as dish_name, d.veg_type, d.allergens
     FROM group_order_items gi
     INNER JOIN dishes d ON d.id = gi.dish_id
     WHERE gi.group_code = ?
     ORDER BY gi.created_at ASC`,
    [g.code]
  );

  const byPerson = new Map<string, GroupOrderView['participants'][number]>();
  let totalSubtotal = 0;

  for (const r of rows) {
    const key = r.participant_name;
    if (!byPerson.has(key)) {
      byPerson.set(key, {
        name: r.participant_name,
        diet: r.participant_diet,
        allergens: parseAllergens(r.participant_allergens),
        items: [],
        subtotal: 0
      });
    }
    const line = r.unit_price * r.quantity;
    totalSubtotal += line;
    const p = byPerson.get(key)!;
    p.subtotal += line;
    p.items.push({
      id: r.id,
      dish_id: r.dish_id,
      dish_name: r.dish_name,
      unit_price: r.unit_price,
      quantity: r.quantity,
      line_total: line,
      veg_type: r.veg_type,
      allergens: parseAllergens(r.allergens)
    });
  }

  return {
    code: g.code,
    host_user_id: g.host_user_id,
    host_name: g.host_name,
    restaurant_id: g.restaurant_id,
    restaurant_name: rest?.name || null,
    city: g.city,
    status: g.status,
    placed_order_id: g.placed_order_id,
    participants: Array.from(byPerson.values()),
    bill: computeBill(totalSubtotal),
    created_at: g.created_at
  };
}

export function addGroupOrderItem(
  db: Database,
  code: string,
  input: { participant_name: string; diet?: string; allergens?: string[]; dish_id: string; quantity?: number }
): GroupOrderView {
  const g = getGroupOrder(db, code);
  if (g.status !== 'OPEN') {
    throw new CommerceError('GROUP_CLOSED', 'This group order has already been placed.', 409);
  }
  const dish = queryOne<DishRow>(db, 'SELECT * FROM dishes WHERE UPPER(id) = UPPER(?)', [input.dish_id.trim()]);
  if (!dish) throw new CommerceError('DISH_NOT_FOUND', `Dish "${input.dish_id}" not found.`, 404);
  const rest = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id = ?', [dish.restaurant_id]);
  if (!rest || !rest.is_open) throw new CommerceError('RESTAURANT_CLOSED', 'Restaurant is closed.', 400);

  if (g.restaurant_id && g.restaurant_id !== rest.id) {
    throw new CommerceError(
      'DIFFERENT_RESTAURANT',
      `This group order is locked to ${g.restaurant_name} (${g.restaurant_id}). Pick a dish from that menu.`,
      409
    );
  }

  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const safety = checkDishSafety(dish, { diet, allergens });
  if (!safety.safe) {
    throw new CommerceError('GROUP_SAFETY_BLOCKED', `Blocked for ${input.participant_name}: ${safety.reasons.join('; ')}`, 400);
  }

  const qty = Math.max(1, Math.min(20, Math.floor(Number(input.quantity) || 1)));
  if (!g.restaurant_id) {
    runSql(db, 'UPDATE group_orders SET restaurant_id = ? WHERE code = ?', [rest.id, g.code], false);
  }
  runSql(
    db,
    `INSERT INTO group_order_items (id, group_code, participant_name, participant_diet, participant_allergens, dish_id, restaurant_id, quantity, unit_price, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      generateId('gi'),
      g.code,
      sanitizeFreeText(input.participant_name || 'Guest', 40),
      diet,
      JSON.stringify(allergens),
      dish.id,
      rest.id,
      qty,
      dish.price,
      new Date().toISOString()
    ]
  );
  return getGroupOrder(db, g.code);
}

export function placeGroupOrder(db: Database, user: UserProfile, code: string): OrderView {
  const g = getGroupOrder(db, code);
  if (g.host_user_id !== user.id) {
    throw new CommerceError('FORBIDDEN', 'Only the host can place this group order.', 403);
  }
  if (g.status !== 'OPEN') {
    throw new CommerceError('GROUP_CLOSED', 'This group order was already placed.', 409);
  }
  if (!g.restaurant_id || g.participants.length === 0) {
    throw new CommerceError('EMPTY_GROUP', 'No items added to this group order yet.', 400);
  }
  const rest = queryOne<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE id = ?', [g.restaurant_id])!;
  if (!rest.is_open) throw new CommerceError('RESTAURANT_CLOSED', `${rest.name} is closed.`, 400);

  const items: CartItemView[] = [];
  for (const p of g.participants) {
    for (const it of p.items) {
      const dish = queryOne<DishRow>(db, 'SELECT * FROM dishes WHERE id = ?', [it.dish_id])!;
      items.push({
        dish_id: dish.id,
        name: `${dish.name} (${p.name})`,
        restaurant_id: rest.id,
        veg_type: dish.veg_type,
        jain_friendly: Boolean(dish.jain_friendly),
        spice_level: dish.spice_level,
        allergens: parseAllergens(dish.allergens),
        unit_price: dish.price,
        quantity: it.quantity,
        line_total: dish.price * it.quantity,
        prep_minutes: dish.prep_minutes
      });
    }
  }
  const bill = computeBill(items.reduce((a, b) => a + b.line_total, 0));
  const { eta_minutes } = computeEtaMinutes(Math.max(...items.map((i) => i.prep_minutes)), rest.lat, rest.lng, user.lat, user.lng);
  const orderId = generateId('ord');
  const now = new Date().toISOString();
  const rider = pickRider(orderId);

  runSql(
    db,
    `INSERT INTO orders
     (id, user_id, restaurant_id, restaurant_name, city, status, items_json, subtotal, delivery_fee, taxes, total,
      delivery_address, eta_minutes, rider_name, rider_phone, cancel_reason, confirmation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    [
      orderId,
      user.id,
      rest.id,
      rest.name,
      rest.city,
      JSON.stringify(items),
      bill.subtotal,
      bill.delivery_fee,
      bill.taxes,
      bill.total,
      user.address,
      eta_minutes,
      rider.name,
      rider.phone,
      `group:${g.code}`,
      now,
      now
    ],
    false
  );
  runSql(
    db,
    'INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, ?, ?, ?)',
    [orderId, 'PLACED', `Group order ${g.code} placed at ${rest.name} for ${g.participants.length} people.`, now],
    false
  );
  runSql(db, `UPDATE group_orders SET status = 'PLACED', placed_order_id = ? WHERE code = ?`, [orderId, g.code], true);

  startOrderSimulation(db, orderId);
  return trackOrder(db, user, orderId);
}
