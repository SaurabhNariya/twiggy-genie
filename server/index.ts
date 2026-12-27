import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { CITY_CENTERS, CONFIG, PROJECT_ROOT } from './config.js';
import { getDb, queryAll } from './db.js';
import {
  addGroupOrderItem,
  addToCart,
  cancelOrder,
  clearCart,
  CommerceError,
  createEvalUser,
  createGroupOrder,
  getContextualSuggestions,
  getGroupOrder,
  getPreferences,
  getRestaurantMenu,
  getUserByToken,
  listOrders,
  loginUser,
  placeGroupOrder,
  placeOrder,
  previewOrder,
  searchRestaurants,
  signupUser,
  trackOrder,
  updateCartItem,
  updateUserProfile,
  viewCart
} from './lib/commerce.js';
import { sanitizeRestaurantDescription } from './lib/security.js';
import { orderEvents } from './lib/simulator.js';
import { createTwiggyMcpServer, MCP_TOOL_DEFS } from './mcp/server.js';
import { getActiveEngineName, runGenieAgent } from './agent/engine.js';
import type { RestaurantRow, UserProfile } from './types.js';

interface AuthedRequest extends Request {
  user?: UserProfile;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const qToken = req.query.token;
  if (typeof qToken === 'string' && qToken.trim()) {
    return qToken.trim();
  }
  return null;
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof CommerceError) {
    res.status(err.httpStatus).json({ error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid request payload', issues: err.issues });
    return;
  }
  console.error('[server error]', err);
  res.status(500).json({ error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected server error' });
}

export async function createApp() {
  const db = await getDb();
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  const requireAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    const user = getUserByToken(db, token);
    if (!user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Valid Bearer token required.' });
      return;
    }
    req.user = user;
    next();
  };

  // ---------- HEALTH & METADATA ----------
  app.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'twiggy-genie',
      engine: getActiveEngineName(),
      mcp_endpoint: '/mcp',
      tools: MCP_TOOL_DEFS.map((t) => t.name)
    });
  });

  app.get('/api/meta', (_req, res) => {
    res.json({
      cities: Object.keys(CITY_CENTERS),
      cuisines: ['South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'],
      allergens: ['peanut', 'dairy', 'gluten', 'soy', 'shellfish', 'egg', 'tree_nut'],
      diets: ['veg', 'jain', 'eggetarian', 'nonveg'],
      engine: getActiveEngineName(),
      mcp_tools: MCP_TOOL_DEFS.map((t) => ({ name: t.name, title: t.title, description: t.description }))
    });
  });

  // ---------- REQUIRED CONTRACT: POST /api/eval/token ----------
  app.post('/api/eval/token', (req, res) => {
    try {
      const schema = z.object({
        diet: z.string().optional(),
        allergens: z.array(z.string()).optional(),
        city: z.string().optional(),
        budget: z.number().optional(),
        address: z.string().optional(),
        name: z.string().optional(),
        lat: z.number().optional(),
        lng: z.number().optional()
      });
      const body = schema.parse(req.body || {});
      const created = createEvalUser(db, body);
      res.status(201).json({ token: created.token, user: created.user });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ---------- AUTH & PROFILE (M1) ----------
  app.post('/api/auth/signup', (req, res) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(4),
        name: z.string().min(1),
        city: z.string().optional(),
        address: z.string().optional(),
        diet: z.string().optional(),
        allergens: z.array(z.string()).optional(),
        budget: z.number().optional()
      });
      const body = schema.parse(req.body);
      res.status(201).json(signupUser(db, body));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1)
      });
      const body = schema.parse(req.body);
      res.json(loginUser(db, body.email, body.password));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        name: z.string().min(1).optional(),
        city: z.string().optional(),
        address: z.string().optional(),
        diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
        allergens: z.array(z.string()).optional(),
        budget: z.number().min(50).max(50000).optional()
      });
      const updated = updateUserProfile(db, req.user!, schema.parse(req.body));
      res.json({ user: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  // ---------- COMMERCE REST API (M2) ----------
  app.get('/api/restaurants', requireAuth, (req: AuthedRequest, res) => {
    try {
      const result = searchRestaurants(db, req.user!, {
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        city: typeof req.query.city === 'string' ? req.query.city : undefined,
        cuisine: typeof req.query.cuisine === 'string' ? req.query.cuisine : undefined,
        veg_only: req.query.veg_only === 'true',
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
        min_rating: req.query.min_rating ? Number(req.query.min_rating) : undefined,
        max_eta_minutes: req.query.max_eta ? Number(req.query.max_eta) : undefined,
        spice_level_min: req.query.spice_min ? Number(req.query.spice_min) : undefined,
        spice_level_max: req.query.spice_max ? Number(req.query.spice_max) : undefined,
        open_only: req.query.open_only === 'true',
        limit: req.query.limit ? Number(req.query.limit) : 25
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/restaurants/:id/menu', requireAuth, (req: AuthedRequest, res) => {
    try {
      const result = getRestaurantMenu(db, req.user!, String(req.params.id), {
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        safe_only: req.query.safe_only === 'true'
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/cart', requireAuth, (req: AuthedRequest, res) => {
    res.json(viewCart(db, req.user!));
  });

  app.post('/api/cart/items', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(50).optional(),
        replace_cart: z.boolean().optional()
      });
      const body = schema.parse(req.body);
      res.json(addToCart(db, req.user!, body.dish_id, body.quantity ?? 1, { replace_cart: body.replace_cart }));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({ quantity: z.number().int().min(0).max(50) });
      const body = schema.parse(req.body);
      res.json(updateCartItem(db, req.user!, String(req.params.dishId), body.quantity));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/cart', requireAuth, (req: AuthedRequest, res) => {
    res.json(clearCart(db, req.user!));
  });

  app.post('/api/orders/preview', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json(previewOrder(db, req.user!));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders', requireAuth, (req: AuthedRequest, res) => {
    try {
      const schema = z.object({
        confirmation_id: z.string(),
        high_value_acknowledged: z.boolean().optional()
      });
      const body = schema.parse(req.body);
      res.status(201).json(placeOrder(db, req.user!, body.confirmation_id, Boolean(body.high_value_acknowledged)));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/orders', requireAuth, (req: AuthedRequest, res) => {
    res.json({ orders: listOrders(db, req.user!) });
  });

  app.get('/api/orders/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json(trackOrder(db, req.user!, String(req.params.id)));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      res.json(cancelOrder(db, req.user!, String(req.params.id), reason));
    } catch (err) {
      handleError(res, err);
    }
  });

  // G3: Live order tracking over SSE
  app.get('/api/orders/:id/stream', requireAuth, (req: AuthedRequest, res) => {
    try {
      const initial = trackOrder(db, req.user!, String(req.params.id));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      res.write(`event: order\ndata: ${JSON.stringify(initial)}\n\n`);

      const onUpdate = () => {
        try {
          const latest = trackOrder(db, req.user!, initial.id);
          res.write(`event: order\ndata: ${JSON.stringify(latest)}\n\n`);
          if (latest.status === 'DELIVERED' || latest.status === 'CANCELLED') {
            cleanup();
            res.end();
          }
        } catch {
          cleanup();
          res.end();
        }
      };

      const channel = `order:${initial.id}`;
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      const cleanup = () => {
        clearInterval(keepAlive);
        orderEvents.off(channel, onUpdate);
      };
      orderEvents.on(channel, onUpdate);
      req.on('close', cleanup);
    } catch (err) {
      handleError(res, err);
    }
  });

  // ---------- G2 PREFERENCES, BONUS SUGGESTIONS & SECURITY AUDIT ----------
  app.get('/api/preferences', requireAuth, (req: AuthedRequest, res) => {
    res.json(getPreferences(db, req.user!));
  });

  app.get('/api/suggestions', requireAuth, (req: AuthedRequest, res) => {
    res.json(getContextualSuggestions(db, req.user!));
  });

  app.get('/api/security/injections', requireAuth, (_req, res) => {
    const rows = queryAll<RestaurantRow>(db, 'SELECT * FROM restaurants ORDER BY id ASC');
    const flagged = rows
      .map((r) => {
        const s = sanitizeRestaurantDescription(r.description);
        return s.injectionDetected
          ? { id: r.id, name: r.name, city: r.city, patterns: s.patterns, sanitized: s.safeDescription }
          : null;
      })
      .filter(Boolean);
    res.json({ count: flagged.length, restaurants: flagged });
  });

  // ---------- BONUS: GROUP ORDERS ----------
  app.post('/api/group', requireAuth, (req: AuthedRequest, res) => {
    try {
      const restaurantId = typeof req.body?.restaurant_id === 'string' ? req.body.restaurant_id : undefined;
      res.status(201).json(createGroupOrder(db, req.user!, restaurantId));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.get('/api/group/:code', (req, res) => {
    try {
      res.json(getGroupOrder(db, String(req.params.code)));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/group/:code/items', (req, res) => {
    try {
      const schema = z.object({
        participant_name: z.string().min(1).max(40),
        diet: z.string().optional(),
        allergens: z.array(z.string()).optional(),
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(20).optional()
      });
      res.json(addGroupOrderItem(db, String(req.params.code), schema.parse(req.body)));
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/group/:code/place', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.status(201).json(placeGroupOrder(db, req.user!, String(req.params.code)));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Public menu helper for shared group link guests
  app.get('/api/public/restaurants', (req, res) => {
    const city = typeof req.query.city === 'string' ? req.query.city : 'Bengaluru';
    const rows = queryAll<RestaurantRow>(
      db,
      'SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?) AND is_open = 1 ORDER BY rating DESC LIMIT 20',
      [city]
    );
    res.json({
      restaurants: rows.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        description: sanitizeRestaurantDescription(r.description).safeDescription
      }))
    });
  });

  app.get('/api/public/restaurants/:id/menu', (req, res) => {
    const rest = queryAll<RestaurantRow>(db, 'SELECT * FROM restaurants WHERE UPPER(id) = UPPER(?)', [String(req.params.id)])[0];
    if (!rest) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Restaurant not found' });
      return;
    }
    const dishes = queryAll<{ id: string; name: string; veg_type: string; jain_friendly: number; spice_level: number; allergens: string; price: number }>(
      db,
      'SELECT id, name, veg_type, jain_friendly, spice_level, allergens, price FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC LIMIT 20',
      [rest.id]
    );
    res.json({
      restaurant: { id: rest.id, name: rest.name, city: rest.city, cuisine: rest.cuisine, is_open: Boolean(rest.is_open) },
      dishes: dishes.map((d) => ({ ...d, jain_friendly: Boolean(d.jain_friendly), allergens: JSON.parse(d.allergens || '[]') }))
    });
  });

  // ---------- GENIE AGENT CHAT (SSE Streaming — M4, G1) ----------
  app.post('/api/agent/chat', requireAuth, async (req: AuthedRequest, res) => {
    const schema = z.object({
      message: z.string().min(1).max(1000),
      history: z
        .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }))
        .optional()
        .default([]),
      pending_confirmation_id: z.string().nullable().optional(),
      pending_requires_high_value: z.boolean().optional(),
      high_value_already_prompted: z.boolean().optional()
    });

    let body: z.infer<typeof schema>;
    try {
      body = schema.parse(req.body);
    } catch (err) {
      handleError(res, err);
      return;
    }

    const wantsStream = req.headers.accept?.includes('text/event-stream') || req.query.stream === 'true';
    if (wantsStream) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
    }

    const sendEvent = (event: string, data: unknown) => {
      if (wantsStream && !res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const result = await runGenieAgent(db, req.user!, body.message, {
        history: body.history,
        pendingConfirmationId: body.pending_confirmation_id,
        pendingRequiresHighValue: body.pending_requires_high_value,
        highValueAlreadyPrompted: body.high_value_already_prompted,
        onEvent: (ev) => sendEvent(ev.type, ev.data)
      });

      const cart = viewCart(db, req.user!);
      const payload = { ...result, cart };

      if (wantsStream) {
        sendEvent('done', payload);
        res.end();
      } else {
        res.json(payload);
      }
    } catch (err) {
      if (wantsStream) {
        sendEvent('error', { message: err instanceof Error ? err.message : 'Agent error' });
        res.end();
      } else {
        handleError(res, err);
      }
    }
  });

  // ---------- REMOTE MCP SERVER (Streamable HTTP at /mcp — M3) ----------
  app.post('/mcp', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    const user = getUserByToken(db, token);
    if (!user) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: provide a valid Bearer token from /api/eval/token or /api/auth/login' },
        id: null
      });
      return;
    }

    const server = createTwiggyMcpServer(db, user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[mcp error]', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err instanceof Error ? err.message : 'Internal MCP error' },
          id: null
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed. Use HTTP POST to /mcp (stateless Streamable HTTP).' },
      id: null
    });
  });

  app.delete('/mcp', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // ---------- SERVE BUILT REACT FRONTEND ----------
  const distDir = path.join(PROJECT_ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/mcp' || req.path === '/health') {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isMain =
  Boolean(process.argv[1]) &&
  (path.resolve(process.argv[1]).endsWith(path.join('server', 'index.js')) ||
    path.resolve(process.argv[1]).endsWith(path.join('server', 'index.ts')) ||
    path.resolve(process.argv[1]).endsWith(path.join('dist-server', 'index.js')));

if (isMain) {
  createApp().then((app) => {
    app.listen(CONFIG.port, '0.0.0.0', () => {
      console.log(`Twiggy Genie server running at http://localhost:${CONFIG.port}`);
      console.log(`  MCP endpoint : http://localhost:${CONFIG.port}/mcp (Streamable HTTP + Bearer auth)`);
      console.log(`  Eval token   : POST http://localhost:${CONFIG.port}/api/eval/token`);
      console.log(`  Agent engine : ${getActiveEngineName()}`);
    });
  });
}
