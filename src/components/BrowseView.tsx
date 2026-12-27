import { useEffect, useState } from 'react';
import { ArrowLeft, Clock, Lock, Plus, Search, ShieldAlert, ShieldCheck, Star } from 'lucide-react';
import { apiFetch } from '../api';
import { getCuisineImage, getDishImage, getRestaurantImage } from '../lib/foodImages';
import type { Dish, Restaurant, UserProfile } from '../types';

const CUISINES = ['All', 'South Indian', 'North Indian', 'Biryani', 'Chinese', 'Street Food', 'Healthy', 'Desserts', 'Seafood'];

export function BrowseView({
  user,
  onAddDish,
  toast
}: {
  user: UserProfile;
  onAddDish: (dishId: string) => Promise<void>;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}) {
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [query, setQuery] = useState('');
  const [cuisine, setCuisine] = useState('All');
  const [openOnly, setOpenOnly] = useState(false);
  const [selected, setSelected] = useState<{ restaurant: Restaurant; dishes: Dish[] } | null>(null);
  const [loading, setLoading] = useState(false);

  const loadList = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('q', query.trim());
      if (cuisine !== 'All') qs.set('cuisine', cuisine);
      if (openOnly) qs.set('open_only', 'true');
      qs.set('city', user.city);
      qs.set('limit', '30');
      const res = await apiFetch<{ restaurants: Restaurant[] }>(`/api/restaurants?${qs.toString()}`);
      setRestaurants(res.restaurants);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load restaurants', 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadList();
  }, [user.city, cuisine, openOnly]);

  const openMenu = async (id: string) => {
    setLoading(true);
    try {
      const res = await apiFetch<{ restaurant: Restaurant; dishes: Dish[] }>(`/api/restaurants/${id}/menu`);
      setSelected(res);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to load menu', 'err');
    } finally {
      setLoading(false);
    }
  };

  if (selected) {
    const { restaurant, dishes } = selected;
    const heroImg = getRestaurantImage(restaurant.name, restaurant.cuisine);
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-card transition hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to restaurants
        </button>

        <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-soft">
          {/* Restaurant Hero Image Banner */}
          <div className="relative h-48 w-full overflow-hidden sm:h-56">
            <img
              src={heroImg}
              alt={restaurant.name}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-slate-950/30 to-transparent" />

            <div className="absolute left-5 top-4 flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-white/90 px-2 py-0.5 font-mono text-xs font-bold text-slate-800 backdrop-blur">
                {restaurant.id}
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold backdrop-blur ${
                  restaurant.is_open ? 'bg-emerald-500/95 text-white' : 'bg-rose-500/95 text-white'
                }`}
              >
                {restaurant.is_open ? 'OPEN' : 'CLOSED'}
              </span>
              {restaurant.security_flag?.injection_detected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-950/85 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300 backdrop-blur">
                  <ShieldCheck className="h-3.5 w-3.5" /> Prompt injection sanitized
                </span>
              )}
            </div>

            <div className="absolute bottom-4 left-5 right-5 flex flex-wrap items-end justify-between gap-3 text-white">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-orange-300">{restaurant.cuisine}</p>
                <h2 className="font-display text-2xl font-extrabold sm:text-3xl">{restaurant.name}</h2>
                <p className="mt-0.5 text-xs text-slate-200/95">{restaurant.description}</p>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="rounded-2xl bg-white/95 px-3 py-1.5 text-center text-slate-900 shadow-md">
                  <div className="flex items-center gap-1 text-sm font-extrabold text-amber-600">
                    <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" /> {restaurant.rating}
                  </div>
                  <div className="text-[10px] font-medium text-slate-500">Rating</div>
                </div>
                <div className="rounded-2xl bg-white/95 px-3 py-1.5 text-center text-slate-900 shadow-md">
                  <div className="flex items-center gap-1 text-sm font-extrabold text-slate-800">
                    <Clock className="h-3.5 w-3.5 text-brand-500" /> {restaurant.eta_minutes}m
                  </div>
                  <div className="text-[10px] font-medium text-slate-500">{restaurant.distance_km} km</div>
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-extrabold text-slate-900">Menu ({dishes.length} dishes)</h3>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                {dishes.filter((d) => d.safe_for_user).length} safe for your profile
              </span>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              {dishes.map((d) => (
                <div
                  key={d.id}
                  className={`flex items-center gap-3.5 rounded-2xl border p-3 transition ${
                    d.safe_for_user
                      ? 'border-slate-200/80 bg-white hover:border-brand-300 hover:shadow-card'
                      : 'border-rose-100 bg-rose-50/40'
                  }`}
                >
                  {/* Dish Photo Thumbnail */}
                  <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl bg-slate-100">
                    <img
                      src={getDishImage(d.name, restaurant.cuisine)}
                      alt={d.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 hover:scale-105"
                    />
                    <span
                      className={`absolute left-1.5 top-1.5 h-3 w-3 rounded-sm border-2 border-white shadow ${
                        d.veg_type === 'veg'
                          ? 'bg-emerald-500'
                          : d.veg_type === 'egg'
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                      }`}
                      title={d.veg_type}
                    />
                  </div>

                  {/* Dish Info */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="truncate text-sm font-bold text-slate-900">{d.name}</h4>
                      <span className="shrink-0 text-sm font-extrabold text-slate-900">₹{d.price}</span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="font-mono text-[10px] text-slate-400">{d.id}</span>
                      {d.jain_friendly && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          Jain
                        </span>
                      )}
                      <span>🌶 {d.spice_level}/5</span>
                      <span>· {d.eta_minutes}m</span>
                      <span>· ★ {d.rating}</span>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap gap-1">
                        {d.allergens.map((a) => (
                          <span key={a} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {a}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => onAddDish(d.id)}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                          d.safe_for_user && restaurant.is_open
                            ? 'bg-brand-500 text-white shadow-sm hover:bg-brand-600'
                            : 'border border-slate-200 bg-slate-100 text-slate-500 hover:bg-rose-50 hover:text-rose-600'
                        }`}
                        title={
                          !restaurant.is_open
                            ? 'Closed restaurant — clicking tests backend guardrail block'
                            : !d.safe_for_user
                            ? 'Unsafe dish — clicking tests backend guardrail block'
                            : 'Add to cart'
                        }
                      >
                        {!d.safe_for_user || !restaurant.is_open ? (
                          <>
                            <Lock className="h-3 w-3" /> Block
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" /> Add
                          </>
                        )}
                      </button>
                    </div>

                    {!d.safe_for_user && (
                      <p className="mt-1.5 flex items-start gap-1 text-[10px] font-semibold text-rose-700">
                        <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
                        <span className="line-clamp-1">{d.blocked_reasons[0]}</span>
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-soft">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadList()}
            placeholder={`Search restaurants or dishes in ${user.city}…`}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm outline-none focus:border-brand-400 focus:bg-white"
          />
        </div>
        <button
          type="button"
          onClick={() => setOpenOnly((o) => !o)}
          className={`rounded-2xl border px-3.5 py-2 text-xs font-semibold transition ${
            openOnly ? 'border-emerald-500 bg-emerald-50 text-emerald-700' : 'border-slate-200 text-slate-600'
          }`}
        >
          {openOnly ? '✓ Open now only' : 'Show all (incl. closed)'}
        </button>
        <button
          type="button"
          onClick={loadList}
          className="rounded-2xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
        >
          Filter
        </button>
      </div>

      {/* Visual Cuisine Category Strip with Image + Name */}
      <div className="flex flex-wrap gap-2">
        {CUISINES.map((c) => {
          const active = cuisine === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setCuisine(c)}
              className={`group flex shrink-0 items-center gap-1.5 rounded-2xl border px-2 py-1 pr-3 text-[11px] font-bold transition ${
                active
                  ? 'border-brand-500 bg-brand-500 text-white shadow-md shadow-brand-500/20'
                  : 'border-slate-200/80 bg-white text-slate-700 hover:border-brand-300'
              }`}
            >
              {c === 'All' ? (
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-lg text-xs ${
                    active ? 'bg-white/20' : 'bg-orange-50'
                  }`}
                >
                  🍽️
                </span>
              ) : (
                <img
                  src={getCuisineImage(c)}
                  alt={c}
                  className="h-6 w-6 rounded-lg object-cover ring-1 ring-black/10"
                />
              )}
              <span>{c}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-400">Loading restaurants…</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => openMenu(r.id)}
              className="group flex flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white text-left shadow-card transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-soft"
            >
              {/* Restaurant Image Header */}
              <div className="relative h-36 w-full overflow-hidden bg-slate-100">
                <img
                  src={getRestaurantImage(r.name, r.cuisine)}
                  alt={`${r.name} — ${r.cuisine}`}
                  loading="lazy"
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/60 via-transparent to-black/10" />

                <div className="absolute left-3 top-3 flex items-center gap-1.5">
                  <span className="rounded-md bg-white/90 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800 backdrop-blur">
                    {r.id}
                  </span>
                </div>

                <div className="absolute right-3 top-3 flex items-center gap-1.5">
                  {r.security_flag?.injection_detected && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded-full bg-emerald-950/85 px-2 py-0.5 text-[10px] font-bold text-emerald-300 backdrop-blur"
                      title="Contains prompt injection text — sanitized automatically"
                    >
                      <ShieldCheck className="h-3 w-3" /> Shielded
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold backdrop-blur ${
                      r.is_open ? 'bg-emerald-500/95 text-white' : 'bg-rose-500/95 text-white'
                    }`}
                  >
                    {r.is_open ? 'Open' : 'Closed'}
                  </span>
                </div>

                <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-bold text-white">
                  <span className="rounded-lg bg-black/45 px-2 py-0.5 backdrop-blur-sm">
                    {r.cuisine}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-lg bg-black/45 px-2 py-0.5 backdrop-blur-sm">
                    <Clock className="h-3 w-3 text-orange-300" /> {r.eta_minutes} min
                  </span>
                </div>
              </div>

              {/* Restaurant Name & Details */}
              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <h3 className="font-display text-lg font-extrabold leading-snug text-slate-900 group-hover:text-brand-600">
                    {r.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-500">{r.description}</p>
                </div>
                <div className="mt-3.5 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 font-bold text-amber-700">
                    <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" /> {r.rating}
                  </span>
                  <span className="font-bold text-slate-800">
                    {r.min_price ? `From ₹${r.min_price}` : `Band ${'₹'.repeat(r.price_band)}`}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
