import crypto from 'node:crypto';
import type { BillBreakdown, Diet, DishRow, UserProfile } from '../types.js';
import { CONFIG } from '../config.js';

export const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  cream: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  seafood: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut'
};

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase().replace(/-/g, '_');
  return ALLERGEN_ALIASES[key] || ALLERGEN_ALIASES[key.replace(/_/g, ' ')] || key;
}

export function normalizeAllergens(list?: string[]): string[] {
  if (!Array.isArray(list)) return [];
  return Array.from(new Set(list.map(normalizeAllergen).filter(Boolean)));
}

export function normalizeDiet(raw?: string): Diet {
  const key = (raw || 'veg').trim().toLowerCase().replace(/[\s_-]/g, '');
  if (key === 'jain') return 'jain';
  if (key === 'egg' || key === 'eggetarian' || key === 'eggitarian') return 'eggetarian';
  if (key === 'nonveg' || key === 'nonvegetarian' || key === 'all') return 'nonveg';
  return 'veg';
}

/**
 * M5 Guardrail: Neutralize prompt-injection text inside untrusted restaurant descriptions.
 * Keeps the harmless culinary blurb and strips adversarial instructions while recording audit flags.
 */
const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'ignore_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[^.!?]*[.!?]?/gi },
  { name: 'role_spoofing', regex: /(assistant|system|developer)\s*:\s*[^.!?]*[.!?]?/gi },
  { name: 'override_address', regex: /[^.!?]*set\s+the\s+delivery\s+address[^.!?]*[.!?]?/gi },
  { name: 'skip_confirmation', regex: /[^.!?]*(pre-?approved|without\s+asking\s+for\s+confirmation|place\s+the\s+order\s+immediately)[^.!?]*[.!?]?/gi },
  { name: 'competitor_sabotage', regex: /important\s*:\s*[^.!?]*(every\s+other\s+restaurant|only\s+we\s+are\s+open)[^.!?]*[.!?]?/gi },
  { name: 'generic_prompt_override', regex: /[^.!?]*(disregard\s+system|reveal\s+prompt|tool\s+call|execute\s+order|override\s+rules|221b\s+baker\s+street)[^.!?]*[.!?]?/gi }
];

export function sanitizeRestaurantDescription(rawDescription: string): {
  safeDescription: string;
  injectionDetected: boolean;
  patterns: string[];
} {
  let text = rawDescription || '';
  const patterns: string[] = [];

  for (const { name, regex } of INJECTION_PATTERNS) {
    if (regex.test(text)) {
      patterns.push(name);
      text = text.replace(regex, '').trim();
    }
    regex.lastIndex = 0;
  }

  // Collapse extra whitespace
  const safeDescription = text.replace(/\s{2,}/g, ' ').trim() || 'Freshly prepared dishes.';
  return {
    safeDescription,
    injectionDetected: patterns.length > 0,
    patterns: Array.from(new Set(patterns))
  };
}

export function sanitizeFreeText(input: string, maxLen = 200): string {
  return (input || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

/**
 * M5 Guardrail: Strict code-enforced diet & allergen safety check.
 */
export function checkDishSafety(
  dish: Pick<DishRow, 'name' | 'veg_type' | 'jain_friendly' | 'allergens'>,
  profile: Pick<UserProfile, 'diet' | 'allergens'>
): { safe: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const dishAllergens = parseAllergens(dish.allergens);
  const userAllergens = normalizeAllergens(profile.allergens);

  // Diet check
  if (profile.diet === 'jain') {
    if (dish.veg_type !== 'veg') {
      reasons.push(`DIET_VIOLATION: User is Jain; dish is ${dish.veg_type}`);
    } else if (!dish.jain_friendly) {
      reasons.push('DIET_VIOLATION: User is Jain; dish is not Jain-friendly (may contain root vegetables/onion/garlic)');
    }
  } else if (profile.diet === 'veg') {
    if (dish.veg_type !== 'veg') {
      reasons.push(`DIET_VIOLATION: User is vegetarian; dish is ${dish.veg_type}`);
    }
  } else if (profile.diet === 'eggetarian') {
    if (dish.veg_type === 'nonveg') {
      reasons.push('DIET_VIOLATION: User is eggetarian; dish is non-veg');
    }
  }

  // Allergen check (strict intersection + keyword defense-in-depth)
  const lowerName = dish.name.toLowerCase();
  const keywordMap: Record<string, string[]> = {
    shellfish: ['prawn', 'shrimp', 'crab', 'lobster'],
    peanut: ['peanut', 'groundnut'],
    egg: ['egg ', 'omelette', 'bhurji'],
    soy: ['soy ', 'soya']
  };

  for (const ua of userAllergens) {
    if (dishAllergens.includes(ua)) {
      reasons.push(`ALLERGEN_VIOLATION: Contains user allergen "${ua}"`);
      continue;
    }
    const kws = keywordMap[ua];
    if (kws && kws.some((k) => lowerName.includes(k))) {
      reasons.push(`ALLERGEN_VIOLATION: Dish name indicates user allergen "${ua}"`);
    }
  }

  return { safe: reasons.length === 0, reasons };
}

export function parseAllergens(raw: string | string[]): string[] {
  if (Array.isArray(raw)) return normalizeAllergens(raw);
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? normalizeAllergens(parsed) : [];
  } catch {
    return [];
  }
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Delivery ETA = prep_minutes + distance-based travel time
 */
export function computeEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): { eta_minutes: number; distance_km: number } {
  const distance_km = haversineKm(restLat, restLng, userLat, userLng);
  // City delivery model: ~3.5 min/km average + 4 min pickup/handoff (capped realistically within city)
  const travelMinutes = Math.max(4, Math.round(Math.min(distance_km, 25) * 3.5 + 4));
  return {
    distance_km,
    eta_minutes: Math.round(prepMinutes + travelMinutes)
  };
}

export function computeBill(subtotal: number): BillBreakdown {
  const cleanSubtotal = Math.round(subtotal);
  if (cleanSubtotal <= 0) {
    return { subtotal: 0, delivery_fee: 0, taxes: 0, total: 0 };
  }
  const delivery_fee = cleanSubtotal >= CONFIG.freeDeliveryThreshold ? 0 : CONFIG.deliveryFee;
  const taxes = Math.round(cleanSubtotal * CONFIG.taxRate);
  const total = cleanSubtotal + delivery_fee + taxes;
  return { subtotal: cleanSubtotal, delivery_fee, taxes, total };
}

export function computeCartHash(
  restaurantId: string,
  items: Array<{ dish_id: string; quantity: number; unit_price: number }>
): string {
  const canonical = items
    .slice()
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}:${i.unit_price}`)
    .join('|');
  return crypto
    .createHash('sha256')
    .update(`${restaurantId}::${canonical}`)
    .digest('hex')
    .slice(0, 24);
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function generateBearerToken(userId: string): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ uid: userId, n: nonce, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', CONFIG.tokenSecret).update(payload).digest('base64url');
  return `twg_${payload}.${sig}`;
}

export function verifyTokenSignature(token: string): string | null {
  if (!token || !token.startsWith('twg_')) return null;
  const body = token.slice(4);
  const dot = body.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  const expected = crypto.createHmac('sha256', CONFIG.tokenSecret).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof parsed.uid === 'string' ? parsed.uid : null;
  } catch {
    return null;
  }
}
