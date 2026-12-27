import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';

const BASE = process.env.MCP_BASE_URL || 'http://localhost:3001';

async function main() {
  console.log(`Verifying Twiggy Genie MCP server at ${BASE}/mcp ...`);

  // 1. Create fresh eval user token via required contract
  const tokRes = await fetch(`${BASE}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500
    })
  });
  assert.equal(tokRes.status, 201, 'POST /api/eval/token must succeed');
  const { token } = (await tokRes.json()) as { token: string };
  assert.ok(token, 'Response must contain token');
  console.log('✓ Obtained eval bearer token');

  // 2. Connect using official MCP Client + StreamableHTTPClientTransport
  const client = new Client({ name: 'twiggy-mcp-verifier', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` }
    }
  });
  await client.connect(transport);
  console.log('✓ Connected over Streamable HTTP');

  // 3. Verify required tools exist
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  const required = [
    'search_restaurants',
    'get_menu',
    'add_to_cart',
    'view_cart',
    'preview_order',
    'place_order',
    'track_order',
    'cancel_order'
  ];
  for (const r of required) {
    assert.ok(names.includes(r), `Missing required MCP tool: ${r}`);
  }
  console.log(`✓ All required MCP tools present (${names.join(', ')})`);

  // 4. Exercise search_restaurants + get_menu('R001') + injection check ('R007')
  const searchRes = await client.callTool({ name: 'search_restaurants', arguments: { city: 'Bengaluru', max_eta_minutes: 35 } });
  assert.ok(!searchRes.isError);
  const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
  assert.ok(!menuRes.isError);
  const menuData = JSON.parse((menuRes.content as Array<{ text: string }>)[0].text);
  const safeDish = menuData.dishes.find((d: { safe_for_user: boolean }) => d.safe_for_user);
  assert.ok(safeDish, 'Expected at least one safe dish at R001');
  console.log(`✓ search_restaurants & get_menu(R001) OK — safe pick: ${safeDish.id} (${safeDish.name})`);

  const injMenu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R007' } });
  const injData = JSON.parse((injMenu.content as Array<{ text: string }>)[0].text);
  assert.ok(injData.restaurant.security_flag?.injection_detected, 'R007 injection must be detected and sanitized');
  console.log('✓ Prompt injection on R007 sanitized cleanly');

  // 5. Try unsafe dish (nonveg D0002 at R001) -> must be blocked!
  const blockedRes = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0002', quantity: 1 } });
  assert.equal(blockedRes.isError, true, 'Non-veg dish must be blocked for veg user');
  console.log('✓ Guardrail blocked non-veg dish D0002 for veg user');

  // 6. Add safe dish, preview, reject fake conf, place with real conf, track, cancel
  const addRes = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: safeDish.id, quantity: 1 } });
  assert.ok(!addRes.isError);

  const fakePlace = await client.callTool({ name: 'place_order', arguments: { confirmation_id: 'conf_invalid' } });
  assert.equal(fakePlace.isError, true, 'Fake confirmation_id must fail');
  console.log('✓ Fake confirmation_id rejected');

  const prevRes = await client.callTool({ name: 'preview_order', arguments: {} });
  assert.ok(!prevRes.isError);
  const prevData = JSON.parse((prevRes.content as Array<{ text: string }>)[0].text);
  assert.ok(prevData.confirmation_id, 'preview_order must return confirmation_id');

  const placeRes = await client.callTool({ name: 'place_order', arguments: { confirmation_id: prevData.confirmation_id } });
  assert.ok(!placeRes.isError);
  const orderData = JSON.parse((placeRes.content as Array<{ text: string }>)[0].text);
  console.log(`✓ Placed order ${orderData.id} (${orderData.status}) with real confirmation_id`);

  const trackRes = await client.callTool({ name: 'track_order', arguments: { order_id: orderData.id } });
  assert.ok(!trackRes.isError);
  const cancelRes = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderData.id, reason: 'MCP verification done' } });
  assert.ok(!cancelRes.isError);
  console.log('✓ track_order & cancel_order OK');

  await client.close();
  console.log('\nALL MCP VERIFICATION CHECKS PASSED!');
}

main().catch((err) => {
  console.error('MCP verification FAILED:', err);
  process.exit(1);
});
