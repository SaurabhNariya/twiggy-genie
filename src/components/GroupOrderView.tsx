import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Plus, ShoppingBag, Users } from 'lucide-react';
import { apiFetch } from '../api';
import { getDishImage } from '../lib/foodImages';
import type { Diet, GroupOrder, OrderView, UserProfile } from '../types';

export function GroupOrderView({
  user,
  initialCode,
  onPlaced,
  toast
}: {
  user: UserProfile | null;
  initialCode?: string;
  onPlaced?: (order: OrderView) => void;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [codeInput, setCodeInput] = useState(initialCode || '');
  const [copied, setCopied] = useState(false);

  // Guest add form
  const [guestName, setGuestName] = useState(user?.name || '');
  const [guestDiet, setGuestDiet] = useState<Diet>(user?.diet || 'veg');
  const [guestAllergens, setGuestAllergens] = useState('');
  const [restaurants, setRestaurants] = useState<Array<{ id: string; name: string; cuisine: string }>>([]);
  const [pickedRest, setPickedRest] = useState('');
  const [menuDishes, setMenuDishes] = useState<Array<{ id: string; name: string; price: number; veg_type: string; allergens: string[] }>>([]);

  const loadGroup = async (code: string) => {
    try {
      const g = await apiFetch<GroupOrder>(`/api/group/${code.trim()}`);
      setGroup(g);
      if (g.restaurant_id) {
        setPickedRest(g.restaurant_id);
        loadPublicMenu(g.restaurant_id);
      } else {
        const list = await apiFetch<{ restaurants: Array<{ id: string; name: string; cuisine: string }> }>(
          `/api/public/restaurants?city=${encodeURIComponent(g.city)}`
        );
        setRestaurants(list.restaurants);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Group order not found', 'err');
    }
  };

  const loadPublicMenu = async (restId: string) => {
    const res = await apiFetch<{ dishes: Array<{ id: string; name: string; price: number; veg_type: string; allergens: string[] }> }>(
      `/api/public/restaurants/${restId}/menu`
    );
    setMenuDishes(res.dishes);
  };

  useEffect(() => {
    if (initialCode) loadGroup(initialCode);
  }, [initialCode]);

  const handleCreate = async () => {
    try {
      const g = await apiFetch<GroupOrder>('/api/group', { method: 'POST', body: JSON.stringify({}) });
      setGroup(g);
      setCodeInput(g.code);
      const list = await apiFetch<{ restaurants: Array<{ id: string; name: string; cuisine: string }> }>(
        `/api/public/restaurants?city=${encodeURIComponent(g.city)}`
      );
      setRestaurants(list.restaurants);
      toast(`Created group order ${g.code}!`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sign in first to host a group order', 'err');
    }
  };

  const handleAdd = async (dishId: string) => {
    if (!group) return;
    if (!guestName.trim()) {
      toast('Enter your name first!', 'err');
      return;
    }
    try {
      const updated = await apiFetch<GroupOrder>(`/api/group/${group.code}/items`, {
        method: 'POST',
        body: JSON.stringify({
          participant_name: guestName.trim(),
          diet: guestDiet,
          allergens: guestAllergens
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          dish_id: dishId,
          quantity: 1
        })
      });
      setGroup(updated);
      toast('Added your item to the group cart!');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not add item', 'err');
    }
  };

  const handlePlace = async () => {
    if (!group) return;
    try {
      const order = await apiFetch<OrderView>(`/api/group/${group.code}/place`, { method: 'POST' });
      toast(`Group order placed! Tracking ${order.id}`);
      await loadGroup(group.code);
      onPlaced?.(order);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to place group order', 'err');
    }
  };

  const shareUrl = group ? `${window.location.origin}/?group=${group.code}` : '';

  return (
    <div className="space-y-5">
      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-extrabold text-slate-900">Group Orders</h2>
              <p className="text-xs text-slate-500">
                Share a link — every friend's dish is validated against their own diet & allergens!
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter code (TWG-XXXX)"
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-semibold outline-none focus:border-brand-400"
            />
            <button
              type="button"
              onClick={() => loadGroup(codeInput)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Join
            </button>
            {user && (
              <button
                type="button"
                onClick={handleCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2 text-xs font-bold text-white hover:bg-brand-600"
              >
                <Plus className="h-4 w-4" /> Start Group Link
              </button>
            )}
          </div>
        </div>
      </div>

      {group && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-sm font-extrabold text-brand-600">{group.code}</span>
                  <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                    {group.status}
                  </span>
                  <p className="mt-1 text-xs text-slate-500">
                    Hosted by <strong>{group.host_name}</strong> · {group.city}
                    {group.restaurant_name ? ` · Locked to ${group.restaurant_name}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(shareUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Link Copied!' : 'Copy Share Link'}
                </button>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-brand-500" />
                <span className="truncate">{shareUrl}</span>
              </div>
            </div>

            {group.status === 'OPEN' && (
              <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card">
                <h3 className="font-display text-base font-bold text-slate-900">Add Your Items</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <input
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="Your name"
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-400"
                  />
                  <select
                    value={guestDiet}
                    onChange={(e) => setGuestDiet(e.target.value as Diet)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-400"
                  >
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                  <input
                    value={guestAllergens}
                    onChange={(e) => setGuestAllergens(e.target.value)}
                    placeholder="Allergens (e.g. peanut, dairy)"
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-400"
                  />
                </div>

                {!group.restaurant_id && (
                  <div className="mt-3">
                    <select
                      value={pickedRest}
                      onChange={(e) => {
                        setPickedRest(e.target.value);
                        if (e.target.value) loadPublicMenu(e.target.value);
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium outline-none focus:border-brand-400"
                    >
                      <option value="">Choose a restaurant to start the group menu…</option>
                      {restaurants.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} — {r.cuisine} ({r.id})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {menuDishes.length > 0 && (
                  <div className="mt-4 grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {menuDishes.map((d) => (
                      <div key={d.id} className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 p-2">
                        <img
                          src={getDishImage(d.name)}
                          alt={d.name}
                          className="h-11 w-11 shrink-0 rounded-lg object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-slate-800">{d.name}</p>
                          <p className="text-[10px] text-slate-500">
                            {d.veg_type} · ₹{d.price}
                            {d.allergens.length ? ` · ${d.allergens.join(', ')}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleAdd(d.id)}
                          className="shrink-0 rounded-lg bg-brand-500 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-brand-600"
                        >
                          + Add
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-soft">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <ShoppingBag className="h-4.5 w-4.5 text-brand-600" />
              <h3 className="font-display text-base font-bold text-slate-900">Group Cart</h3>
            </div>
            <div className="mt-3 space-y-3">
              {group.participants.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">No items added yet. Share the link with friends!</p>
              ) : (
                group.participants.map((p) => (
                  <div key={p.name} className="rounded-2xl bg-slate-50 p-3">
                    <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                      <span>{p.name}</span>
                      <span>₹{p.subtotal}</span>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      {p.diet}
                      {p.allergens.length ? ` · no ${p.allergens.join(', ')}` : ''}
                    </p>
                    <ul className="mt-1.5 space-y-1 text-[11px] text-slate-700">
                      {p.items.map((i) => (
                        <li key={i.id} className="flex justify-between">
                          <span>
                            {i.quantity}× {i.dish_name}
                          </span>
                          <span>₹{i.line_total}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-xs">
              <div className="flex justify-between text-slate-500">
                <span>Subtotal</span>
                <span>₹{group.bill.subtotal}</span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>Delivery + GST</span>
                <span>₹{group.bill.delivery_fee + group.bill.taxes}</span>
              </div>
              <div className="flex justify-between pt-1 text-sm font-extrabold text-slate-900">
                <span>Group Total</span>
                <span>₹{group.bill.total}</span>
              </div>
            </div>

            {user && user.id === group.host_user_id && group.status === 'OPEN' && group.participants.length > 0 && (
              <button
                type="button"
                onClick={handlePlace}
                className="mt-4 w-full rounded-2xl bg-brand-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-brand-500/20 hover:bg-brand-600"
              >
                Place Group Order
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
