import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';
import bcrypt from 'bcryptjs';
import { CITY_CENTERS, CONFIG } from './config.js';

let dbInstance: Database | null = null;
let saveTimer: NodeJS.Timeout | null = null;
let persistEnabled = true;

export function setPersistEnabled(enabled: boolean): void {
  persistEnabled = enabled;
}

export function saveDb(immediate = true): void {
  if (!dbInstance || !persistEnabled) return;
  const doWrite = () => {
    if (!dbInstance) return;
    const dir = path.dirname(CONFIG.dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const data = dbInstance.export();
    const tmpPath = `${CONFIG.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, CONFIG.dbPath);
  };
  if (immediate) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    doWrite();
  } else if (!saveTimer) {
    saveTimer = setTimeout(() => {
      saveTimer = null;
      doWrite();
    }, 100);
  }
}

export async function getDb(opts?: { inMemory?: boolean }): Promise<Database> {
  if (dbInstance) return dbInstance;
  const SQL = await initSqlJs();
  const inMemory = Boolean(opts?.inMemory);
  if (inMemory) {
    persistEnabled = false;
    dbInstance = new SQL.Database();
  } else if (fs.existsSync(CONFIG.dbPath)) {
    const buf = fs.readFileSync(CONFIG.dbPath);
    dbInstance = new SQL.Database(buf);
  } else {
    dbInstance = new SQL.Database();
  }
  initSchema(dbInstance);
  seedIfEmpty(dbInstance);
  return dbInstance;
}

export function resetDbForTests(db: Database): void {
  dbInstance = db;
}

export function queryAll<T = Record<string, unknown>>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

export function queryOne<T = Record<string, unknown>>(db: Database, sql: string, params: SqlValue[] = []): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function runSql(db: Database, sql: string, params: SqlValue[] = [], persist = true): void {
  db.run(sql, params);
  if (persist) saveDb(true);
}

function initSchema(db: Database): void {
  db.run('PRAGMA foreign_keys = ON;');
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
      allergens TEXT NOT NULL DEFAULT '[]',
      budget INTEGER NOT NULL DEFAULT 500,
      is_eval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open INTEGER NOT NULL,
      price_band INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
    CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants(cuisine);

    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
      jain_friendly INTEGER NOT NULL DEFAULT 0,
      spice_level INTEGER NOT NULL,
      allergens TEXT NOT NULL DEFAULT '[]',
      price INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
    CREATE INDEX IF NOT EXISTS idx_dishes_veg_type ON dishes(veg_type);
    CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes(price);

    CREATE TABLE IF NOT EXISTS cart_items (
      user_id TEXT NOT NULL,
      dish_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, dish_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS order_confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      cart_hash TEXT NOT NULL,
      total INTEGER NOT NULL,
      requires_high_value_confirm INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      restaurant_name TEXT NOT NULL,
      city TEXT NOT NULL,
      status TEXT NOT NULL,
      items_json TEXT NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_fee INTEGER NOT NULL,
      taxes INTEGER NOT NULL,
      total INTEGER NOT NULL,
      delivery_address TEXT NOT NULL,
      eta_minutes INTEGER NOT NULL,
      rider_name TEXT,
      rider_phone TEXT,
      cancel_reason TEXT,
      confirmation_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_orders (
      code TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL,
      host_name TEXT NOT NULL,
      restaurant_id TEXT,
      city TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      placed_order_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_order_items (
      id TEXT PRIMARY KEY,
      group_code TEXT NOT NULL,
      participant_name TEXT NOT NULL,
      participant_diet TEXT NOT NULL,
      participant_allergens TEXT NOT NULL DEFAULT '[]',
      dish_id TEXT NOT NULL,
      restaurant_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (group_code) REFERENCES group_orders(code) ON DELETE CASCADE,
      FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
    );
  `);
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedIfEmpty(db: Database): { restaurants: number; dishes: number } {
  const existing = queryOne<{ c: number }>(db, 'SELECT COUNT(*) as c FROM restaurants');
  if (existing && Number(existing.c) >= 120) {
    const dCount = queryOne<{ c: number }>(db, 'SELECT COUNT(*) as c FROM dishes');
    return { restaurants: Number(existing.c), dishes: Number(dCount?.c || 0) };
  }

  const restPath = path.join(CONFIG.dataDir, 'restaurants.json');
  const dishPath = path.join(CONFIG.dataDir, 'dishes.json');
  const restaurants: RawRestaurant[] = JSON.parse(fs.readFileSync(restPath, 'utf8'));
  const dishes: RawDish[] = JSON.parse(fs.readFileSync(dishPath, 'utf8'));

  db.run('BEGIN TRANSACTION;');
  try {
    const insertRest = db.prepare(`
      INSERT OR REPLACE INTO restaurants
      (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of restaurants) {
      insertRest.run([
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      ]);
    }
    insertRest.free();

    const insertDish = db.prepare(`
      INSERT OR REPLACE INTO dishes
      (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of dishes) {
      insertDish.run([
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(d.allergens || []),
        d.price,
        d.prep_minutes,
        d.rating
      ]);
    }
    insertDish.free();

    // Seed one friendly demo account with a past delivered order for G2 ("Your usual?")
    const demoExists = queryOne<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', ['demo@twiggy.in']);
    if (!demoExists) {
      const now = new Date().toISOString();
      const city = 'Bengaluru';
      const center = CITY_CENTERS[city];
      const pwHash = bcrypt.hashSync('twiggy123', 8);
      db.run(
        `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          'user_demo',
          'demo@twiggy.in',
          pwHash,
          'Aarav Sharma',
          city,
          center.defaultAddress,
          center.lat,
          center.lng,
          'veg',
          JSON.stringify(['peanut']),
          500,
          now
        ]
      );

      // Find a safe veg peanut-free dish from R001 for the past order
      const favDish = queryOne<RawDish & { allergens: string }>(
        db,
        `SELECT * FROM dishes WHERE restaurant_id = 'R001' AND veg_type = 'veg' AND allergens NOT LIKE '%peanut%' ORDER BY rating DESC LIMIT 1`
      );
      if (favDish) {
        const pastTime = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
        const items = [
          {
            dish_id: favDish.id,
            name: favDish.name,
            restaurant_id: 'R001',
            veg_type: favDish.veg_type,
            jain_friendly: Boolean(favDish.jain_friendly),
            spice_level: favDish.spice_level,
            allergens: JSON.parse(favDish.allergens || '[]'),
            unit_price: favDish.price,
            quantity: 1,
            line_total: favDish.price,
            prep_minutes: favDish.prep_minutes
          }
        ];
        const fee = favDish.price >= 499 ? 0 : 29;
        const tax = Math.round(favDish.price * 0.05);
        db.run(
          `INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, city, status, items_json, subtotal, delivery_fee, taxes, total, delivery_address, eta_minutes, rider_name, rider_phone, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, 'Vikram K', '+91 98450 11223', ?, ?)`,
          [
            'ord_demo_past1',
            'user_demo',
            'R001',
            'Chaat Hub 1',
            city,
            JSON.stringify(items),
            favDish.price,
            fee,
            tax,
            favDish.price + fee + tax,
            center.defaultAddress,
            pastTime,
            pastTime
          ]
        );
        db.run(
          `INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, 'PLACED', 'Order received by Chaat Hub 1', ?)`,
          ['ord_demo_past1', pastTime]
        );
        db.run(
          `INSERT INTO order_events (order_id, status, message, timestamp) VALUES (?, 'DELIVERED', 'Delivered at door. Enjoy your meal!', ?)`,
          ['ord_demo_past1', pastTime]
        );
      }
    }

    db.run('COMMIT;');
    saveDb(true);
    return { restaurants: restaurants.length, dishes: dishes.length };
  } catch (err) {
    db.run('ROLLBACK;');
    throw err;
  }
}
