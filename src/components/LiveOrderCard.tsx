import { useEffect, useState } from 'react';
import { Bike, CheckCircle2, ChefHat, Clock, MapPin, PackageCheck, Phone, Receipt, XCircle } from 'lucide-react';
import { apiFetch, subscribeOrderStream } from '../api';
import type { OrderStatus, OrderView } from '../types';

const STEPS: Array<{ key: OrderStatus; label: string; icon: typeof Receipt }> = [
  { key: 'PLACED', label: 'Placed', icon: Receipt },
  { key: 'ACCEPTED', label: 'Accepted', icon: CheckCircle2 },
  { key: 'PREPARING', label: 'Preparing', icon: ChefHat },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way', icon: Bike },
  { key: 'DELIVERED', label: 'Delivered', icon: PackageCheck }
];

export function LiveOrderCard({
  orderId,
  initialOrder,
  onOrderUpdate
}: {
  orderId: string;
  initialOrder?: OrderView;
  onOrderUpdate?: (o: OrderView) => void;
}) {
  const [order, setOrder] = useState<OrderView | null>(initialOrder || null);
  const [cancelling, setCancelling] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let active = true;
    if (!initialOrder) {
      apiFetch<OrderView>(`/api/orders/${orderId}`)
        .then((o) => {
          if (active) setOrder(o);
        })
        .catch(() => {});
    }
    const unsub = subscribeOrderStream(orderId, (updated) => {
      if (!active) return;
      setOrder(updated);
      onOrderUpdate?.(updated);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [orderId]);

  if (!order) {
    return (
      <div className="mt-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
        Connecting to live order stream for <strong>{orderId}</strong>…
      </div>
    );
  }

  const isCancelled = order.status === 'CANCELLED';
  const currentIdx = STEPS.findIndex((s) => s.key === order.status);
  const canCancel = !isCancelled && ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status);

  const handleCancel = async () => {
    setCancelling(true);
    setErr('');
    try {
      const updated = await apiFetch<OrderView>(`/api/orders/${order.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled from live tracker' })
      });
      setOrder(updated);
      onOrderUpdate?.(updated);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Cannot cancel');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-brand-200/80 bg-white shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-gradient-to-r from-brand-50 to-amber-50/50 px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-bold text-brand-700">{order.id}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                isCancelled
                  ? 'bg-rose-100 text-rose-700'
                  : order.status === 'DELIVERED'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'animate-pulse-soft bg-brand-500 text-white'
              }`}
            >
              {order.status.replace(/_/g, ' ')}
            </span>
          </div>
          <p className="mt-0.5 text-sm font-bold text-slate-900">{order.restaurant_name}</p>
        </div>
        <div className="text-right">
          <div className="text-sm font-extrabold text-slate-900">₹{order.bill.total}</div>
          <div className="flex items-center justify-end gap-1 text-[11px] text-slate-500">
            <Clock className="h-3 w-3" />
            {isCancelled
              ? 'Cancelled'
              : order.status === 'DELIVERED'
              ? 'Delivered'
              : `~${order.eta_remaining_minutes} min left`}
          </div>
        </div>
      </div>

      <div className="p-4">
        {isCancelled ? (
          <div className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>Order cancelled: {order.cancel_reason || 'Cancelled by user'}</span>
          </div>
        ) : (
          <div className="relative flex items-center justify-between">
            <div className="absolute left-4 right-4 top-4 h-0.5 bg-slate-200" />
            <div
              className="absolute left-4 top-4 h-0.5 bg-brand-500 transition-all duration-700"
              style={{
                width: `${Math.max(0, (currentIdx / (STEPS.length - 1)) * 100) * 0.88}%`
              }}
            />
            {STEPS.map((s, idx) => {
              const Icon = s.icon;
              const done = idx <= currentIdx;
              const active = idx === currentIdx && order.status !== 'DELIVERED';
              return (
                <div key={s.key} className="relative z-10 flex flex-col items-center gap-1.5">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition ${
                      done
                        ? 'border-brand-500 bg-brand-500 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-400'
                    } ${active ? 'ring-4 ring-brand-100' : ''}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <span className={`text-[10px] font-semibold ${done ? 'text-slate-800' : 'text-slate-400'}`}>
                    {s.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <div className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-brand-500" />
            <span className="line-clamp-1">{order.delivery_address}</span>
          </div>
          {order.rider_name && !isCancelled && (
            <div className="flex items-center gap-1.5 font-medium text-slate-700">
              <Phone className="h-3 w-3 text-emerald-600" />
              {order.rider_name} · {order.rider_phone}
            </div>
          )}
        </div>

        {order.events.length > 0 && (
          <div className="mt-2.5 text-[11px] text-slate-500">
            Latest: <span className="font-medium text-slate-700">{order.events[order.events.length - 1].message}</span>
          </div>
        )}

        {err && <p className="mt-2 text-xs text-rose-600">{err}</p>}

        {canCancel && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
              className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
            >
              {cancelling ? 'Cancelling…' : 'Cancel Order'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
