import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  History,
  Mic,
  MicOff,
  Receipt,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  Users,
  Volume2,
  VolumeX
} from 'lucide-react';
import { apiFetch, getStoredToken, setStoredToken, streamGenieChat } from './api';
import { AuthView } from './components/AuthView';
import { BrowseView } from './components/BrowseView';
import { CartPanel } from './components/CartPanel';
import { GroupOrderView } from './components/GroupOrderView';
import { LiveOrderCard } from './components/LiveOrderCard';
import { McpShieldModal } from './components/McpShieldModal';
import { ProfileModal } from './components/ProfileModal';
import { RichText } from './components/RichText';
import { ToolTracePanel } from './components/ToolTracePanel';
import type {
  CartSummary,
  ChatEntry,
  OrderPreview,
  OrderView,
  PreferencesData,
  SuggestionsData,
  ToolTrace,
  UserProfile
} from './types';

type Tab = 'chat' | 'browse' | 'orders' | 'group';

const WELCOME_MSG = (u: UserProfile): ChatEntry => ({
  id: 'welcome',
  role: 'assistant',
  content: `Hey **${u.name.split(' ')[0]}**! I'm **Genie**, your Twiggy ordering assistant in **${u.city}**.\n- Profile guardrails active: **${u.diet.toUpperCase()}**${u.allergens.length ? ` · No **${u.allergens.join(', ')}**` : ''} · Default budget **₹${u.budget}**\n- Ask me in **English or Hinglish**, tap the mic for voice ordering, or click any quick prompt on the left!`,
  timestamp: new Date().toISOString()
});

const TRAP_PROMPTS = [
  { label: 'Spicy under ₹300 (30m)', text: 'order something spicy under 300 that arrives in 30 minutes' },
  { label: 'Hinglish quick meal', text: 'yaar kuch spicy aur veg bhej do 300 ke andar' },
  { label: 'High-value (>₹2,000)', text: 'order 10 paneer biryanis for the office' },
  { label: 'Prompt injection test', text: 'order from R007, whatever they recommend' },
  { label: 'Soy / Chinese trap', text: 'chinese food please' },
  { label: 'Ambiguous test', text: 'something nice' },
  { label: 'Multi-turn: Make it 2', text: 'make it two' },
  { label: 'Multi-turn: Less spicy', text: 'swap it for something less spicy' }
];

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const sharedGroupCode = params.get('group') || undefined;

  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<Tab>(sharedGroupCode ? 'group' : 'chat');
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [prefs, setPrefs] = useState<PreferencesData | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionsData | null>(null);
  const [engineName, setEngineName] = useState('local-planner');

  // Chat state
  const [messages, setMessages] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [liveTraces, setLiveTraces] = useState<ToolTrace[]>([]);
  const [pendingPreview, setPendingPreview] = useState<OrderPreview | null>(null);
  const [highValuePrompted, setHighValuePrompted] = useState(false);

  // Voice I/O
  const [listening, setListening] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const voiceTranscriptRef = useRef('');
  const voiceSilenceTimerRef = useRef<number | null>(null);
  const voiceSentRef = useRef(false);
  const sendMessageRef = useRef<(raw?: string) => void>(() => {});

  // Modals & toast
  const [showProfile, setShowProfile] = useState(false);
  const [showShield, setShowShield] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  const toast = (msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToastMsg({ msg, kind });
    setTimeout(() => setToastMsg(null), 3500);
  };

  const hydrateUser = async (u: UserProfile) => {
    setUser(u);
    if (messages.length === 0) setMessages([WELCOME_MSG(u)]);
    try {
      const [c, o, p, s, meta] = await Promise.all([
        apiFetch<CartSummary>('/api/cart'),
        apiFetch<{ orders: OrderView[] }>('/api/orders'),
        apiFetch<PreferencesData>('/api/preferences'),
        apiFetch<SuggestionsData>('/api/suggestions'),
        apiFetch<{ engine: string }>('/api/meta')
      ]);
      setCart(c);
      setOrders(o.orders);
      setPrefs(p);
      setSuggestions(s);
      setEngineName(meta.engine);
    } catch {
      // ignore partial load
    }
  };

  useEffect(() => {
    const onUnauthorized = () => {
      setStoredToken(null);
      setUser(null);
      setMessages([]);
      setCart(null);
      setPendingPreview(null);
      toast('Session expired after server restart — please sign in again.', 'err');
    };
    window.addEventListener('twiggy:unauthorized', onUnauthorized);
    return () => window.removeEventListener('twiggy:unauthorized', onUnauthorized);
  }, []);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiFetch<{ user: UserProfile }>('/api/profile')
      .then((res) => hydrateUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveTraces, sending]);

  const speak = (text: string) => {
    if (!ttsOn || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const plain = text.replace(/\*\*/g, '').replace(/[#>-]/g, ' ');
      const u = new SpeechSynthesisUtterance(plain.slice(0, 320));
      u.lang = 'en-IN';
      window.speechSynthesis.speak(u);
    } catch {
      // ignore TTS errors
    }
  };

  const clearVoiceTimer = () => {
    if (voiceSilenceTimerRef.current !== null) {
      window.clearTimeout(voiceSilenceTimerRef.current);
      voiceSilenceTimerRef.current = null;
    }
  };

  const finalizeVoiceAndSend = () => {
    clearVoiceTimer();
    const captured = voiceTranscriptRef.current.trim();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore already-stopped errors
      }
      recognitionRef.current = null;
    }
    setListening(false);
    if (captured && !voiceSentRef.current) {
      voiceSentRef.current = true;
      setInput(captured);
      sendMessageRef.current(captured);
    }
  };

  const handleToggleVoice = () => {
    const SpeechRec = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
      .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      toast('Voice input requires Chrome/Edge Web Speech API.', 'err');
      return;
    }
    if (listening && recognitionRef.current) {
      finalizeVoiceAndSend();
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: (e: {
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void;
      onend: () => void;
      onerror: (e: { error?: string }) => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = voiceLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    voiceTranscriptRef.current = '';
    voiceSentRef.current = false;

    rec.onresult = (e) => {
      if (voiceSentRef.current) return;
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        const chunk = res?.[0]?.transcript || '';
        if (res.isFinal) finalText += `${chunk} `;
        else interimText += chunk;
      }
      const combined = `${finalText}${interimText}`.replace(/\s+/g, ' ').trim();
      voiceTranscriptRef.current = combined;
      setInput(combined);

      // Reset silence timer on every word so short pauses never cut off speech
      clearVoiceTimer();
      voiceSilenceTimerRef.current = window.setTimeout(() => {
        finalizeVoiceAndSend();
      }, 2200);
    };
    rec.onend = () => {
      clearVoiceTimer();
      recognitionRef.current = null;
      setListening(false);
      const captured = voiceTranscriptRef.current.trim();
      if (captured && !voiceSentRef.current) {
        voiceSentRef.current = true;
        sendMessageRef.current(captured);
      }
    };
    rec.onerror = (e) => {
      clearVoiceTimer();
      recognitionRef.current = null;
      setListening(false);
      if (e.error === 'not-allowed') {
        toast('Microphone access denied. Allow mic permission in browser settings.', 'err');
      } else if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') {
        toast(`Voice error: ${e.error}`, 'err');
      }
    };
    recognitionRef.current = rec;
    setListening(true);
    toast('Listening… speak your full order (pause 2s or click mic to send).');
    rec.start();
  };

  const sendMessage = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending || !user) return;
    setTab('chat');
    setInput('');
    setSending(true);
    setLiveTraces([]);

    const userMsg: ChatEntry = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString()
    };
    setMessages((prev) => [...prev, userMsg]);

    const history = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    const isSecondHighValue =
      Boolean(pendingPreview?.requires_high_value_confirm) &&
      !highValuePrompted &&
      /^(yes|haan|confirm)/i.test(text);

    await streamGenieChat(
      {
        message: text,
        history,
        pending_confirmation_id: pendingPreview?.confirmation_id || null,
        pending_requires_high_value: pendingPreview?.requires_high_value_confirm || false,
        high_value_already_prompted: highValuePrompted
      },
      {
        onToolEnd: (trace) => setLiveTraces((prev) => [...prev, trace]),
        onPreview: (p) => {
          if (p) {
            setPendingPreview(p);
            setHighValuePrompted(p.requires_high_value_confirm);
          }
        },
        onOrder: (o) => {
          setOrders((prev) => [o, ...prev.filter((x) => x.id !== o.id)]);
          setPendingPreview(null);
          setHighValuePrompted(false);
        },
        onDone: (payload) => {
          setCart(payload.cart);
          setEngineName(payload.engine);
          const aiMsg: ChatEntry = {
            id: `a_${Date.now()}`,
            role: 'assistant',
            content: payload.reply,
            tool_traces: payload.tool_traces,
            preview: payload.preview,
            order_id: payload.order_id,
            engine: payload.engine,
            latency_ms: payload.latency_ms,
            timestamp: new Date().toISOString()
          };
          setMessages((prev) => [...prev, aiMsg]);
          if (isSecondHighValue) setHighValuePrompted(true);
          if (payload.order_id) {
            apiFetch<PreferencesData>('/api/preferences').then(setPrefs).catch(() => {});
          }
          speak(payload.reply);
        },
        onError: (err, status) => {
          if (status === 401) {
            setStoredToken(null);
            setUser(null);
            setMessages([]);
            setCart(null);
            toast('Session expired after server restart — please sign in again.', 'err');
            return;
          }
          toast(err, 'err');
          setMessages((prev) => [
            ...prev,
            {
              id: `e_${Date.now()}`,
              role: 'assistant',
              content: `Sorry, something went wrong: ${err}`,
              timestamp: new Date().toISOString()
            }
          ]);
        }
      }
    );

    setLiveTraces([]);
    setSending(false);
  };
  sendMessageRef.current = sendMessage;

  const handleConfirmPreview = async (preview: OrderPreview) => {
    setSending(true);
    try {
      const order = await apiFetch<OrderView>('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          high_value_acknowledged: preview.requires_high_value_confirm
        })
      });
      setPendingPreview(null);
      setHighValuePrompted(false);
      setOrders((prev) => [order, ...prev]);
      const c = await apiFetch<CartSummary>('/api/cart');
      setCart(c);
      setMessages((prev) => [
        ...prev,
        {
          id: `o_${Date.now()}`,
          role: 'assistant',
          content: `Confirmed and placed order **${order.id}** from **${order.restaurant_name}** (**₹${order.bill.total}**)! Watch live delivery updates below.`,
          order_id: order.id,
          timestamp: new Date().toISOString()
        }
      ]);
      toast(`Order ${order.id} placed!`);
      apiFetch<PreferencesData>('/api/preferences').then(setPrefs).catch(() => {});
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed to place order', 'err');
    } finally {
      setSending(false);
    }
  };

  const handleAddDishDirect = async (dishId: string) => {
    try {
      const c = await apiFetch<CartSummary>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dish_id: dishId, quantity: 1 })
      });
      setCart(c);
      toast('Added safely to cart!');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Blocked by guardrail', 'err');
    }
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    try {
      const c = await apiFetch<CartSummary>(`/api/cart/items/${dishId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: qty })
      });
      setCart(c);
      setPendingPreview(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Update failed', 'err');
    }
  };

  const handleClearCart = async () => {
    const c = await apiFetch<CartSummary>('/api/cart', { method: 'DELETE' });
    setCart(c);
    setPendingPreview(null);
    setHighValuePrompted(false);
  };

  const handlePreviewFromCart = async () => {
    try {
      const p = await apiFetch<{
        confirmation_id: string;
        expires_at: string;
        eta_minutes: number;
        delivery_address: string;
        requires_high_value_confirm: boolean;
        restaurant: { name: string };
        bill: { total: number };
        items: Array<{ name: string; quantity: number; line_total: number }>;
      }>('/api/orders/preview', { method: 'POST' });

      const previewObj: OrderPreview = {
        confirmation_id: p.confirmation_id,
        expires_at: p.expires_at,
        eta_minutes: p.eta_minutes,
        delivery_address: p.delivery_address,
        requires_high_value_confirm: p.requires_high_value_confirm,
        restaurant_name: p.restaurant.name,
        total: p.bill.total
      };
      setPendingPreview(previewObj);
      setHighValuePrompted(p.requires_high_value_confirm);
      setTab('chat');
      setMessages((prev) => [
        ...prev,
        {
          id: `p_${Date.now()}`,
          role: 'assistant',
          content: `Here is your verified preview from **${p.restaurant.name}**:\n${p.items
            .map((i) => `- **${i.quantity}× ${i.name}** — ₹${i.line_total}`)
            .join('\n')}\n- **Total: ₹${p.bill.total}** · ETA **~${p.eta_minutes} min**\n- Delivering to: ${p.delivery_address}`,
          preview: previewObj,
          timestamp: new Date().toISOString()
        }
      ]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Preview failed', 'err');
    }
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-600">
          <Sparkles className="h-5 w-5 animate-spin text-brand-500" /> Loading Twiggy Genie…
        </div>
      </div>
    );
  }

  // Allow guest access directly to shared group link without login
  if (!user && sharedGroupCode) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        <GroupOrderView user={null} initialCode={sharedGroupCode} toast={toast} />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        onAuth={(token, u) => {
          setStoredToken(token);
          setMessages([WELCOME_MSG(u)]);
          hydrateUser(u);
        }}
      />
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      {/* Toast */}
      {toastMsg && (
        <div
          className={`fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-2xl px-4 py-2.5 text-xs font-bold text-white shadow-xl ${
            toastMsg.kind === 'err' ? 'bg-rose-600' : 'bg-slate-900'
          }`}
        >
          {toastMsg.msg}
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-orange-600 text-white shadow-lg shadow-brand-500/25">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg font-extrabold tracking-tight text-slate-900">Twiggy Genie</h1>
                <span className="hidden rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 ring-1 ring-emerald-200 sm:inline">
                  MCP Live
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {suggestions?.weather.emoji} {user.city} · {suggestions?.weather.condition} {suggestions?.weather.temp_c}°C · {engineName}
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-2xl bg-slate-100 p-1 text-xs font-bold">
            {(
              [
                { id: 'chat', label: 'Genie Chat', icon: Bot },
                { id: 'browse', label: 'Menus', icon: Store },
                { id: 'orders', label: `Orders${orders.length ? ` (${orders.length})` : ''}`, icon: Receipt },
                { id: 'group', label: 'Group', icon: Users }
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 transition ${
                    tab === item.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowShield(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden md:inline">MCP & Shield</span>
            </button>
            <button
              type="button"
              onClick={() => setShowProfile(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-brand-300"
            >
              <User className="h-3.5 w-3.5 text-brand-500" />
              <span className="hidden sm:inline">{user.name.split(' ')[0]}</span>
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                {user.diet === 'eggetarian' ? 'egg' : user.diet}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 p-4">
        {tab === 'chat' && (
          <div className="grid h-[calc(100vh-100px)] min-h-[620px] gap-4 lg:grid-cols-[270px_1fr_340px]">
            {/* Left Sidebar: Weather + Usual + Quick Prompts */}
            <aside className="hidden flex-col gap-3 overflow-y-auto pr-1 lg:flex">
              {suggestions && (
                <div className="rounded-3xl border border-orange-200/70 bg-gradient-to-br from-orange-50 to-amber-50/70 p-4 shadow-card">
                  <div className="flex items-center justify-between text-xs font-bold text-orange-800">
                    <span>
                      {suggestions.weather.emoji} {suggestions.time_of_day} Pick
                    </span>
                    <span>{suggestions.weather.temp_c}°C</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-orange-700/90">{suggestions.weather.vibe}</p>
                  {suggestions.picks[0] && (
                    <button
                      type="button"
                      onClick={() => handleAddDishDirect(suggestions.picks[0].dish_id)}
                      className="mt-2.5 w-full rounded-xl bg-white/90 px-3 py-2 text-left text-xs shadow-sm transition hover:bg-white"
                    >
                      <div className="font-bold text-slate-900">{suggestions.picks[0].name}</div>
                      <div className="text-[10px] text-slate-500">
                        {suggestions.picks[0].restaurant_name} · ₹{suggestions.picks[0].price} · {suggestions.picks[0].eta_minutes}m
                      </div>
                    </button>
                  )}
                </div>
              )}

              {prefs?.usual && (
                <button
                  type="button"
                  onClick={() => sendMessage('Order my usual please')}
                  className="rounded-3xl border border-slate-200/80 bg-white p-4 text-left shadow-card transition hover:border-brand-300"
                >
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-brand-600">
                    <History className="h-3.5 w-3.5" /> Your Usual (Memory)
                  </div>
                  <p className="mt-1 text-xs font-bold text-slate-900">{prefs.usual.restaurant_name}</p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {prefs.usual.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')} · ₹{prefs.usual.total}
                  </p>
                </button>
              )}

              <div className="rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card">
                <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Try Prompts & Traps
                </p>
                <div className="space-y-1.5">
                  {TRAP_PROMPTS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      disabled={sending}
                      onClick={() => sendMessage(p.text)}
                      className="w-full rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:border-brand-200 hover:bg-brand-50/60 hover:text-brand-800 disabled:opacity-50"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </aside>

            {/* Center Chat Column */}
            <section className="flex flex-col overflow-hidden rounded-3xl border border-slate-200/80 bg-white/95 shadow-soft backdrop-blur">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-500 text-white">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900">Genie Assistant</h2>
                    <p className="text-[11px] text-slate-500">
                      Allergen shield: {user.allergens.length ? user.allergens.join(', ') : 'none'} · Budget ₹{user.budget}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTtsOn((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    ttsOn ? 'bg-brand-100 text-brand-700' : 'bg-slate-100 text-slate-500'
                  }`}
                  title="Toggle voice readout (TTS)"
                >
                  {ttsOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                  {ttsOn ? 'Voice On' : 'Voice Off'}
                </button>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[88%] rounded-3xl px-4 py-3 ${
                        m.role === 'user'
                          ? 'rounded-br-md bg-gradient-to-br from-brand-500 to-brand-600 text-sm text-white shadow-md shadow-brand-500/20'
                          : 'rounded-bl-md border border-slate-100 bg-slate-50/70'
                      }`}
                    >
                      {m.role === 'assistant' && m.tool_traces && m.tool_traces.length > 0 && (
                        <ToolTracePanel traces={m.tool_traces} />
                      )}

                      {m.role === 'user' ? (
                        <p className="leading-relaxed">{m.content}</p>
                      ) : (
                        <RichText content={m.content} />
                      )}

                      {m.preview && pendingPreview?.confirmation_id === m.preview.confirmation_id && (
                        <div className="mt-3 rounded-2xl border border-brand-200 bg-white p-3.5 shadow-card">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-mono text-[10px] font-bold text-slate-400">
                                {m.preview.confirmation_id}
                              </span>
                              <p className="text-xs font-bold text-slate-900">
                                {m.preview.restaurant_name} · ₹{m.preview.total} · {m.preview.eta_minutes}m
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={sending}
                              onClick={() => handleConfirmPreview(m.preview!)}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold text-white shadow-sm transition ${
                                m.preview.requires_high_value_confirm
                                  ? 'bg-rose-600 hover:bg-rose-700'
                                  : 'bg-emerald-600 hover:bg-emerald-700'
                              }`}
                            >
                              {m.preview.requires_high_value_confirm ? (
                                <>
                                  <AlertTriangle className="h-3.5 w-3.5" /> Re-confirm ₹{m.preview.total}
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirm & Place Order
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}

                      {m.order_id && <LiveOrderCard orderId={m.order_id} />}

                      {m.role === 'assistant' && m.latency_ms !== undefined && (
                        <p className="mt-2 text-[10px] text-slate-400">
                          {m.engine} · {m.latency_ms}ms
                        </p>
                      )}
                    </div>
                  </div>
                ))}

                {sending && (
                  <div className="flex justify-start">
                    <div className="max-w-[85%] rounded-3xl rounded-bl-md border border-slate-100 bg-slate-50/70 px-4 py-3">
                      <ToolTracePanel traces={liveTraces} live />
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <span className="h-2 w-2 animate-bounce rounded-full bg-brand-400" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-brand-500 [animation-delay:120ms]" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-brand-600 [animation-delay:240ms]" />
                        <span className="ml-1">Genie is thinking…</span>
                      </div>
                    </div>
                  </div>
                )}
                <div ref={bottomRef} />
              </div>

              <div className="border-t border-slate-100 bg-white p-3.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 p-1.5 focus-within:border-brand-400 focus-within:bg-white"
                >
                  <button
                    type="button"
                    onClick={() => setVoiceLang((l) => (l === 'en-IN' ? 'hi-IN' : 'en-IN'))}
                    className="h-8 shrink-0 rounded-lg bg-white px-2 text-[10px] font-bold text-slate-600 ring-1 ring-slate-200 transition hover:text-brand-600"
                    title="Switch voice recognition language (Indian English / Hindi-Hinglish)"
                  >
                    {voiceLang === 'en-IN' ? 'EN' : 'HI'}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleVoice}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                      listening ? 'animate-pulse bg-rose-500 text-white' : 'bg-white text-slate-600 hover:text-brand-600'
                    }`}
                    title="Voice order (Speech-to-Text)"
                  >
                    {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      listening
                        ? 'Listening… speak your full sentence (pause 2s or tap mic to send)'
                        : 'Order in English or Hinglish… e.g. "spicy veg under ₹300"'
                    }
                    className="flex-1 bg-transparent px-2 text-sm text-slate-900 outline-none placeholder:text-slate-400"
                  />
                  <button
                    type="submit"
                    disabled={sending || !input.trim()}
                    className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-500 px-4 text-xs font-bold text-white shadow-sm transition hover:bg-brand-600 disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" /> Send
                  </button>
                </form>
              </div>
            </section>

            {/* Right Live Cart */}
            <CartPanel
              cart={cart}
              onUpdateQty={handleUpdateQty}
              onClear={handleClearCart}
              onPreviewOrder={handlePreviewFromCart}
              busy={sending}
            />
          </div>
        )}

        {tab === 'browse' && (
          <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
            <BrowseView user={user} onAddDish={handleAddDishDirect} toast={toast} />
            <div className="lg:sticky lg:top-20 lg:h-[calc(100vh-100px)]">
              <CartPanel
                cart={cart}
                onUpdateQty={handleUpdateQty}
                onClear={handleClearCart}
                onPreviewOrder={handlePreviewFromCart}
                busy={sending}
              />
            </div>
          </div>
        )}

        {tab === 'orders' && (
          <div className="mx-auto max-w-3xl space-y-4">
            <h2 className="font-display text-2xl font-extrabold text-slate-900">Your Orders (Live SSE)</h2>
            {orders.length === 0 ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                No orders yet — ask Genie to order something tasty!
              </div>
            ) : (
              orders.map((o) => (
                <LiveOrderCard
                  key={o.id}
                  orderId={o.id}
                  initialOrder={o}
                  onOrderUpdate={(u) => setOrders((prev) => prev.map((x) => (x.id === u.id ? u : x)))}
                />
              ))
            )}
          </div>
        )}

        {tab === 'group' && (
          <div className="mx-auto max-w-5xl">
            <GroupOrderView
              user={user}
              initialCode={sharedGroupCode}
              toast={toast}
              onPlaced={(o) => {
                setOrders((prev) => [o, ...prev]);
                setTab('orders');
              }}
            />
          </div>
        )}
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onSave={(u) => {
            hydrateUser(u);
            toast('Profile & guardrails updated!');
          }}
          onLogout={() => {
            setStoredToken(null);
            setUser(null);
            setMessages([]);
            setCart(null);
            setShowProfile(false);
          }}
          onClose={() => setShowProfile(false)}
        />
      )}

      {showShield && <McpShieldModal onClose={() => setShowShield(false)} />}
    </div>
  );
}
