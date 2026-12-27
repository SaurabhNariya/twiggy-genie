import { getDb, seedIfEmpty } from '../db.js';

async function main() {
  const db = await getDb();
  const res = seedIfEmpty(db);
  console.log(`Seed complete: ${res.restaurants} restaurants, ${res.dishes} dishes.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
