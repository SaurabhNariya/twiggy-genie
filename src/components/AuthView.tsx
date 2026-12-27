import { useState } from 'react';
import { ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { apiFetch, loginDemo } from '../api';
import type { Diet, UserProfile } from '../types';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'dairy', 'gluten', 'soy', 'shellfish', 'egg', 'tree_nut'];

export function AuthView({ onAuth }: { onAuth: (token: string, user: UserProfile) => void }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'guest'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [budget, setBudget] = useState(500);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password })
        });
        onAuth(res.token, res.user);
      } else if (mode === 'signup') {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ email, password, name, city, diet, allergens, budget })
        });
        onAuth(res.token, res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/eval/token', {
          method: 'POST',
          body: JSON.stringify({ city, diet, allergens, budget, name: name || `Guest (${diet})` })
        });
        onAuth(res.token, res.user);
      }
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async () => {
    setErr('');
    setLoading(true);
    try {
      const res = await loginDemo();
      onAuth(res.token, res.user);
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[2rem] border border-slate-200/80 bg-white shadow-2xl shadow-slate-900/5 md:grid-cols-2">
        {/* Hero side */}
        <div className="relative flex flex-col justify-between bg-gradient-to-br from-brand-500 via-brand-600 to-orange-700 p-8 text-white md:p-10">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur">
              <Sparkles className="h-3.5 w-3.5" /> India AI Open · MCP Powered
            </div>
            <h1 className="mt-6 font-display text-4xl font-extrabold leading-tight tracking-tight">
              Twiggy Genie
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-orange-50/90">
              Order food in natural English or Hinglish — from Genie, Claude, ChatGPT, or Cursor over a remote Streamable HTTP MCP server.
            </p>
          </div>

          <div className="mt-8 space-y-3 text-xs text-orange-50">
            <div className="flex items-start gap-2.5 rounded-2xl bg-white/10 p-3 backdrop-blur">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <div>
                <p className="font-bold">Hard Guardrails in Code</p>
                <p className="text-orange-100/85">Zero allergen/diet leaks, single-use confirmation IDs, ₹2,000 re-confirm, and prompt-injection neutralization.</p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 rounded-2xl bg-white/10 p-3 backdrop-blur">
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <p className="font-bold">120 Restaurants · 3,000 Dishes · 6 Cities</p>
                <p className="text-orange-100/85">Live ETA computation, SSE order tracking, voice I/O, preference memory, and shareable group orders.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Form side */}
        <div className="p-8 md:p-10">
          <button
            type="button"
            onClick={handleDemo}
            disabled={loading}
            className="mb-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-slate-800 disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4 text-amber-400" />
            Try Instant Demo Account (Veg · No Peanut)
          </button>

          <div className="mb-5 flex rounded-2xl bg-slate-100 p-1 text-xs font-bold">
            {(['login', 'signup', 'guest'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 rounded-xl py-2 capitalize transition ${
                  mode === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                }`}
              >
                {m === 'guest' ? 'Quick Profile' : m}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode !== 'login' && (
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                required={mode === 'signup'}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-400"
              />
            )}
            {mode !== 'guest' && (
              <>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email (demo@twiggy.in)"
                  required
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-400"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (twiggy123)"
                  required
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-400"
                />
              </>
            )}

            {mode !== 'login' && (
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-medium outline-none focus:border-brand-400"
                >
                  {CITIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as Diet)}
                  className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-medium outline-none focus:border-brand-400"
                >
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
                <input
                  type="number"
                  min={100}
                  max={50000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                  placeholder="Budget ₹"
                  className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs outline-none focus:border-brand-400"
                />
              </div>
            )}

            {mode !== 'login' && (
              <div>
                <p className="mb-1.5 text-[11px] font-semibold text-slate-500">Allergens to block in code:</p>
                <div className="flex flex-wrap gap-1.5">
                  {ALLERGENS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => toggleAllergen(a)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                        allergens.includes(a)
                          ? 'bg-rose-500 text-white'
                          : 'border border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{err}</p>}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-2xl bg-brand-500 py-3 text-sm font-bold text-white shadow-lg shadow-brand-500/20 transition hover:bg-brand-600 disabled:opacity-60"
            >
              {loading
                ? 'Please wait…'
                : mode === 'login'
                ? 'Sign In'
                : mode === 'signup'
                ? 'Create Account'
                : 'Start with Quick Profile'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
