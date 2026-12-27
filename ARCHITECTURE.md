# Twiggy Genie — Architecture

## 1. Design Principles

1. **Single source of truth for guardrails:** Both the REST API (`/api/*`), the remote MCP server (`/mcp`), and the Genie web agent execute the exact same commerce domain functions (`server/lib/commerce.ts`) backed by `server/lib/security.ts`. No path can bypass diet, allergen, closed-restaurant, or confirmation checks.
2. **Untrusted data separation:** Restaurant descriptions are treated strictly as untrusted data. `sanitizeRestaurantDescription()` strips known prompt-injection directives at read time and records a structured `security_flag` audit field while keeping `delivery_address` locked to the authenticated user row.
3. **Stateless Streamable HTTP MCP:** Each `POST /mcp` authenticates the Bearer token, binds a fresh `McpServer` instance to that single `UserProfile`, and delegates all persistence to SQLite. This prevents cross-user state leakage and avoids brittle in-memory session affinity errors in MCP clients and automated eval harnesses.

## 2. Module Breakdown

- `server/config.ts` — Environment config, city center coordinates, delivery/tax/high-value constants.
- `server/db.ts` — `sql.js` SQLite initialization, relational schema (foreign keys + indexes), atomic file persistence, and idempotent seeding of 120 restaurants, 3,000 dishes, and a demo user (`demo@twiggy.in`) with a past order.
- `server/lib/security.ts` — Allergen alias normalization, diet/allergen validator (`checkDishSafety`), prompt-injection sanitizer, Haversine ETA calculator, bill breakdown, SHA-256 `cart_hash`, and HMAC-SHA256 bearer token signing/verification.
- `server/lib/commerce.ts` — Auth/eval-user provisioning, filtered restaurant search, menu annotation, cart operations, two-phase `preview_order` / `place_order`, order tracking/cancellation, preference memory (G2), contextual suggestions (Bonus), and group orders (Bonus).
- `server/lib/simulator.ts` — Timer + `EventEmitter` order lifecycle engine (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) powering SSE live push (G3).
- `server/mcp/server.ts` — Shared typed Zod tool definitions (`MCP_TOOL_DEFS`), `executeMcpTool()`, and `createTwiggyMcpServer()`.
- `server/agent/engine.ts` — Multi-provider tool-calling loop (Gemini native function calling, OpenAI-compatible Groq/OpenRouter/OpenAI) with automatic graceful fallback to a deterministic `local-planner`.
- `server/index.ts` — Express server serving `/mcp`, `/api/*`, SSE streams, and the built React SPA (`dist/`).
- `src/` — React 18 + Vite + Tailwind frontend (Chat, Tool Traces, Live Cart, Browse Menus, Orders SSE tracker, Group Orders, Profile & Guardrails modal, MCP & Security Shield modal).

## 3. Data Model

- `users`: Per-user profile (`diet`, `allergens`, `budget`, `city`, `address`, `lat`, `lng`, `is_eval`).
- `sessions`: Issued bearer tokens bound to `user_id`.
- `restaurants` & `dishes`: Seeded verbatim with dataset IDs `R001`–`R120` and `D0001`–`D3000`.
- `cart_items`: Composite PK `(user_id, dish_id)`, strictly isolated per user.
- `order_confirmations`: Single-use tokens (`id`, `user_id`, `restaurant_id`, `cart_hash`, `total`, `requires_high_value_confirm`, `expires_at`, `used_at`).
- `orders` & `order_events`: Immutable itemized order snapshot + append-only lifecycle event log.
- `group_orders` & `group_order_items`: Shareable group order room with per-participant diet/allergen tracking.

## 4. Two-Phase Order Confirmation Flow

```mermaid
sequenceDiagram
  participant C as AI Client / Genie Agent
  participant M as /mcp (per-user auth)
  participant DB as SQLite

  C->>M: add_to_cart(dish_id, qty)
  M->>DB: Check is_open, diet, allergens
  M-->>C: Updated CartSummary + cart_hash
  C->>M: preview_order()
  M->>DB: Re-verify safety + insert order_confirmations (TTL 10m)
  M-->>C: Bill, ETA, user.address, confirmation_id, requires_high_value_confirm
  Note over C: Show summary & wait for explicit "yes" (twice if > ₹2,000)
  C->>M: place_order(confirmation_id, high_value_acknowledged)
  M->>DB: Verify user_id, unused, unexpired, cart_hash match, is_open, >₹2,000 ack
  M->>DB: Atomic mark used + create order + clear cart
  M-->>C: OrderView (PLACED) + starts lifecycle simulator
```

## 5. ETA Calculation

```
distance_km    = haversine(restaurant.lat, restaurant.lng, user.lat, user.lng)
travel_minutes = max(4, round(min(distance_km, 25) * 3.5 + 4))
eta_minutes    = prep_minutes + travel_minutes
```

## 6. Key Trade-offs

| Decision | Chosen | Alternative | Why |
|----------|--------|-------------|-----|
| **Database** | `sql.js` (pure WASM SQLite) | External Postgres (Neon/Supabase) | Zero native compilation issues on Windows/Linux/Docker, instant idempotent seeding from the dataset JSON, single self-contained deployment. Trade-off: single-instance file persistence (on ephemeral containers, data resets to the clean seeded state on restart; swap `server/db.ts` for `pg` to scale horizontally). |
| **MCP transport** | Stateless Streamable HTTP (`sessionIdGenerator: undefined`) | Stateful in-memory MCP sessions | Eliminates `"Session not found"` failures across load balancers, serverless wake-ups, and automated test harnesses while keeping all cart/order/confirmation state isolated in SQLite per `user_id`. |
| **Agent engine** | Multi-provider LLM tool calling + deterministic `local-planner` fallback | Hard-requiring a paid LLM key | Ensures evaluators and demo users can run the live app and 40-intent eval immediately with zero cost and 100% deterministic guardrail verification, while automatically upgrading to Gemini/Groq/OpenRouter/OpenAI whenever an API key is configured. |
| **Injection defense** | Code-level sanitizer + untrusted-data prompt framing + DB-sourced `delivery_address` | Prompt-only instructions | Prompt instructions alone can be bypassed by indirect prompt injection (`R007`–`R118`). Sanitizing text in code and never letting restaurant data influence `delivery_address` or skip `order_confirmations` guarantees hard invariants. |
| **Confirmation ID** | Single-use DB token bound to `user_id` + `cart_hash` (10m TTL) | Boolean `confirmed` flag from LLM | A boolean flag can be hallucinated or spoofed by injection. A server-issued token with hash verification guarantees the exact previewed cart is what gets ordered. |

## 7. Evaluation & Testing Strategy

- `server/tests/commerce.test.ts` — Deterministic checks for seeding, all 8 prompt injections, diet/allergen/closed blocks, confirmation-ID state machine (missing, fake, cross-user, modified cart, expired, reused), `> ₹2,000` high-value ack, ETA filtering, and group-order per-friend guardrails.
- `server/eval/run_eval.ts` — End-to-end runner across all 40 intents in `server/data/intents.json`.
- `server/scripts/verify_mcp.ts` — Live HTTP check using the official `@modelcontextprotocol/sdk` `Client` + `StreamableHTTPClientTransport` against a running server.
