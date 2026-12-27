import { AlertTriangle, Clock, Minus, Plus, ShieldCheck, ShoppingBag, Sparkles, Trash2 } from 'lucide-react';
import { getDishImage } from '../lib/foodImages';
import type { CartSummary } from '../types';

export function CartPanel({
  cart,
  onUpdateQty,
  onClear,
  onPreviewOrder,
  busy
}: {
  cart: CartSummary | null;
  onUpdateQty: (dishId: string, qty: number) => void;
  onClear: () => void;
  onPreviewOrder: () => void;
  busy?: boolean;
}) {
  const hasItems = cart && cart.items.length > 0;
  const budgetPct = cart && cart.budget > 0 ? Math.min(100, Math.round((cart.bill.total / cart.budget) * 100)) : 0;

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-soft backdrop-blur">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            <ShoppingBag className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Live Cart</h2>
            <p className="text-[11px] text-slate-500">
              {hasItems ? `${cart.item_count} item${cart.item_count > 1 ? 's' : ''} · synced via MCP` : 'Empty cart'}
            </p>
          </div>
        </div>
        {hasItems && (
          <button
            type="button"
            onClick={onClear}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
            title="Clear cart"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {!hasItems ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-50 text-2xl">
            🍛
          </div>
          <p className="text-sm font-semibold text-slate-800">Nothing cooking yet</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Ask Genie for something spicy, Jain, budget-friendly, or browse menus to fill your cart safely.
          </p>
          <div className="mt-4 flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" /> Diet & allergen guardrails active
          </div>
        </div>
      ) : (
        <>
          {cart.restaurant && (
            <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-slate-900">{cart.restaurant.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {cart.restaurant.cuisine} · {cart.restaurant.distance_km} km away
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm">
                  <Clock className="h-3 w-3 text-brand-500" /> {cart.eta_minutes}m
                </span>
              </div>
              {cart.restaurant.security_flag?.injection_detected && (
                <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-800">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Prompt injection stripped from restaurant description
                </div>
              )}
            </div>
          )}

          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {cart.items.map((item) => (
              <div key={item.dish_id} className="rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
                <div className="flex items-start gap-2.5">
                  <img
                    src={getDishImage(item.name, cart.restaurant?.cuisine)}
                    alt={item.name}
                    className="h-12 w-12 shrink-0 rounded-xl object-cover ring-1 ring-black/5"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-sm border ${
                              item.veg_type === 'veg'
                                ? 'border-emerald-600 bg-emerald-500'
                                : item.veg_type === 'egg'
                                ? 'border-amber-600 bg-amber-400'
                                : 'border-rose-600 bg-rose-500'
                            }`}
                          />
                          <p className="truncate text-[13px] font-semibold text-slate-900">{item.name}</p>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                          {item.jain_friendly && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-800">
                              Jain
                            </span>
                          )}
                          <span className="rounded bg-white px-1.5 py-0.5 font-medium text-slate-600">
                            🌶 {item.spice_level}/5
                          </span>
                          <span>₹{item.unit_price} ea</span>
                        </div>
                      </div>
                      <div className="text-right text-[13px] font-bold text-slate-900">₹{item.line_total}</div>
                    </div>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:border-brand-300 hover:text-brand-600"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-5 text-center text-xs font-bold text-slate-900">{item.quantity}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:border-brand-300 hover:text-brand-600"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-100 bg-white px-5 py-4">
            {/* Budget Meter */}
            <div className="mb-3">
              <div className="mb-1 flex justify-between text-[11px] font-medium">
                <span className="text-slate-500">Budget ₹{cart.budget}</span>
                <span className={cart.over_budget ? 'font-bold text-amber-600' : 'text-emerald-600'}>
                  {cart.over_budget ? `+₹${cart.bill.total - cart.budget} over` : `₹${cart.budget - cart.bill.total} left`}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all ${
                    cart.requires_high_value_confirm
                      ? 'bg-rose-500'
                      : cart.over_budget
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>

            {cart.requires_high_value_confirm && (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>Order exceeds ₹2,000 — explicit re-confirmation required before ordering.</span>
              </div>
            )}

            <div className="space-y-1 text-xs text-slate-600">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-medium text-slate-800">₹{cart.bill.subtotal}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee {cart.bill.delivery_fee === 0 && '(Free ≥₹499)'}</span>
                <span className="font-medium text-slate-800">
                  {cart.bill.delivery_fee === 0 ? 'FREE' : `₹${cart.bill.delivery_fee}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span className="font-medium text-slate-800">₹{cart.bill.taxes}</span>
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2 text-sm font-extrabold text-slate-900">
                <span>Total</span>
                <span>₹{cart.bill.total}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onPreviewOrder}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-brand-500 to-brand-600 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-brand-500/25 transition hover:from-brand-600 hover:to-brand-700 disabled:opacity-60"
            >
              <Sparkles className="h-4 w-4" />
              Preview Order & Confirm
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
