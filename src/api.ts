import type { CartSummary, ChatEntry, OrderView, ToolTrace, UserProfile } from './types';

const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {})
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/signup') {
      setStoredToken(null);
      window.dispatchEvent(new CustomEvent('twiggy:unauthorized'));
    }
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface StreamChatCallbacks {
  onToolStart?: (ev: { id: string; tool: string; args: Record<string, unknown> }) => void;
  onToolEnd?: (trace: ToolTrace) => void;
  onPreview?: (preview: ChatEntry['preview']) => void;
  onOrder?: (order: OrderView) => void;
  onDone?: (payload: {
    reply: string;
    tool_traces: ToolTrace[];
    preview?: ChatEntry['preview'];
    order_id?: string;
    cart: CartSummary;
    engine: string;
    latency_ms: number;
  }) => void;
  onError?: (err: string, status?: number) => void;
}

export async function streamGenieChat(
  body: {
    message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    pending_confirmation_id?: string | null;
    pending_requires_high_value?: boolean;
    high_value_already_prompted?: boolean;
  },
  cbs: StreamChatCallbacks
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/agent/chat?stream=true', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });

  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    const msg = data?.message || data?.error || (await res.text().catch(() => 'Stream failed'));
    cbs.onError?.(msg, res.status);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() || '';

    for (const chunk of chunks) {
      const lines = chunk.split('\n');
      let event = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (event === 'tool_start') cbs.onToolStart?.(parsed);
        else if (event === 'tool_end') cbs.onToolEnd?.(parsed);
        else if (event === 'preview') cbs.onPreview?.(parsed);
        else if (event === 'order') cbs.onOrder?.(parsed);
        else if (event === 'done') cbs.onDone?.(parsed);
        else if (event === 'error') cbs.onError?.(parsed.message || 'Agent error');
      } catch {
        // Ignore malformed event line
      }
    }
  }
}

export function subscribeOrderStream(orderId: string, onOrder: (order: OrderView) => void): () => void {
  const token = getStoredToken();
  const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream?token=${encodeURIComponent(token || '')}`);
  es.addEventListener('order', (e) => {
    try {
      onOrder(JSON.parse((e as MessageEvent).data));
    } catch {
      // ignore
    }
  });
  return () => es.close();
}

export async function loginDemo(): Promise<{ token: string; user: UserProfile }> {
  return apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'demo@twiggy.in', password: 'twiggy123' })
  });
}
