const CUISINE_IMAGE: Record<string, string> = {
  'south indian': '/images/south-indian.jpg',
  'north indian': '/images/north-indian.jpg',
  biryani: '/images/biryani.jpg',
  chinese: '/images/chinese.jpg',
  'street food': '/images/street-food.jpg',
  healthy: '/images/healthy.jpg',
  desserts: '/images/desserts.jpg',
  seafood: '/images/seafood.jpg'
};

export function getCuisineImage(cuisine?: string): string {
  if (!cuisine) return '/images/north-indian.jpg';
  const key = cuisine.trim().toLowerCase();
  return CUISINE_IMAGE[key] || '/images/north-indian.jpg';
}

/**
 * Picks a photo matching the restaurant's title first (e.g. "Biryani Express 31" -> biryani,
 * "Chaat Hub 1" -> street food, "Sweet Corner 85" -> desserts), then falls back to its cuisine.
 */
export function getRestaurantImage(name: string, cuisine?: string): string {
  const n = name.toLowerCase();
  if (/\bbiryani\b/.test(n)) return '/images/biryani.jpg';
  if (/\bchaat\b/.test(n)) return '/images/street-food.jpg';
  if (/\b(sweet|bakery|dessert|cake)\b/.test(n)) return '/images/desserts.jpg';
  if (/\b(dosa|tiffin|idli|udupi)\b/.test(n)) return '/images/south-indian.jpg';
  if (/\b(dragon|wok|noodle|china|chinese)\b/.test(n)) return '/images/chinese.jpg';
  if (/\b(green|fresh|healthy|salad|bowl)\b/.test(n)) return '/images/healthy.jpg';
  if (/\b(coastal|sea|seafood|fish|prawn|crab)\b/.test(n)) return '/images/seafood.jpg';
  if (/\b(tadka|tandoor|dhaba|punjabi)\b/.test(n)) return '/images/north-indian.jpg';
  return getCuisineImage(cuisine);
}

export function getDishImage(dishName: string, cuisine?: string): string {
  const n = dishName.toLowerCase();
  if (/dosa|idli|vada|upma|lemon rice|chettinad/.test(n)) return '/images/south-indian.jpg';
  if (/biryani/.test(n)) return '/images/biryani.jpg';
  if (/noodle|manchurian|fried rice|kung pao|chilli paneer|schezwan/.test(n)) return '/images/chinese.jpg';
  if (/pani puri|bhel|pav bhaji|vada pav|dabeli|kathi roll|chole bhature/.test(n)) return '/images/street-food.jpg';
  if (/brownie|custard|gulab jamun|rasmalai|chikki/.test(n)) return '/images/desserts.jpg';
  if (/prawn|fish|crab/.test(n)) return '/images/seafood.jpg';
  if (/salad|quinoa|sprout|millet|khichdi|grilled chicken bowl/.test(n)) return '/images/healthy.jpg';
  if (/paneer|dal|paratha|rogan|butter chicken|jeera|thali/.test(n)) return '/images/north-indian.jpg';
  return getCuisineImage(cuisine);
}

export function getCuisineShortLabel(cuisine: string): string {
  return cuisine;
}
