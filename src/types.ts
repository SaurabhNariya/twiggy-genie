export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: Diet;
  allergens: string[];
  budget: number;
  is_eval: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  distance_km: number;
  eta_minutes: number;
  min_price?: number;
  max_price?: number;
  safe_dish_count?: number;
  security_flag?: {
    injection_detected: boolean;
    patterns: string[];
    note: string;
  };
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  safe_for_user: boolean;
  blocked_reasons: string[];
}

export interface CartItem {
  dish_id: string;
  name: string;
  restaurant_id: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface CartSummary {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
    eta_minutes: number;
    distance_km: number;
    rating: number;
    security_flag?: { injection_detected: boolean; patterns: string[]; note: string };
  } | null;
  items: CartItem[];
  item_count: number;
  bill: { subtotal: number; delivery_fee: number; taxes: number; total: number };
  eta_minutes: number | null;
  budget: number;
  over_budget: boolean;
  requires_high_value_confirm: boolean;
  warnings: string[];
}

export interface OrderView {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  city: string;
  status: OrderStatus;
  items: CartItem[];
  bill: { subtotal: number; delivery_fee: number; taxes: number; total: number };
  delivery_address: string;
  eta_minutes: number;
  eta_remaining_minutes: number;
  rider_name: string | null;
  rider_phone: string | null;
  cancel_reason: string | null;
  created_at: string;
  events: Array<{ status: OrderStatus; message: string; timestamp: string }>;
}

export interface ToolTrace {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result_summary: string;
  raw_result?: unknown;
  status: 'ok' | 'blocked' | 'error';
  guardrail_tag?: string;
  latency_ms: number;
  timestamp: string;
}

export interface OrderPreview {
  confirmation_id: string;
  total: number;
  eta_minutes: number;
  restaurant_name: string;
  requires_high_value_confirm: boolean;
  delivery_address: string;
  expires_at: string;
}

export interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_traces?: ToolTrace[];
  preview?: OrderPreview;
  order_id?: string;
  engine?: string;
  latency_ms?: number;
  timestamp: string;
}

export interface SuggestionsData {
  time_of_day: string;
  city: string;
  weather: { condition: string; temp_c: number; emoji: string; vibe: string };
  prompt_chips: string[];
  picks: Array<{
    dish_id: string;
    name: string;
    restaurant_id: string;
    restaurant_name: string;
    cuisine: string;
    price: number;
    spice_level: number;
    eta_minutes: number;
  }>;
}

export interface PreferencesData {
  order_count: number;
  usual: {
    order_id: string;
    restaurant_id: string;
    restaurant_name: string;
    items: Array<{ dish_id: string; name: string; quantity: number; price: number }>;
    total: number;
  } | null;
  favorite_restaurants: Array<{ restaurant_id: string; restaurant_name: string; count: number }>;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
  host_name: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  city: string;
  status: 'OPEN' | 'PLACED';
  placed_order_id: string | null;
  participants: Array<{
    name: string;
    diet: Diet;
    allergens: string[];
    items: Array<{
      id: string;
      dish_id: string;
      dish_name: string;
      unit_price: number;
      quantity: number;
      line_total: number;
      veg_type: string;
      allergens: string[];
    }>;
    subtotal: number;
  }>;
  bill: { subtotal: number; delivery_fee: number; taxes: number; total: number };
}
