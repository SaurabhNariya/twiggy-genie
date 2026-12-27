import { useEffect, useState } from 'react';
import { Check, Copy, ShieldCheck, Terminal, X } from 'lucide-react';
import { apiFetch, getStoredToken } from '../api';

interface InjectedItem {
  id: string;
  name: string;
  city: string;
  patterns: string[];
  sanitized: string;
}

export function McpShieldModal({ onClose }: { onClose: () => void }) {
  const [injections, setInjections] = useState<InjectedItem[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const token = getStoredToken() || '<YOUR_BEARER_TOKEN>';
  const mcpUrl = `${window.location.origin}/mcp`;

  useEffect(() => {
    apiFetch<{ restaurants: InjectedItem[] }>('/api/security/injections')
      .then((res) => setInjections(res.restaurants))
      .catch(() => {});
  }, []);

  const copy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${token}`
          }
        }
      }
    },
    null,
    2
  );

  const curlCmd = `curl -X POST ${window.location.origin}/api/eval/token \\\n  -H "Content-Type: application/json" \\\n  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
      <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-slate-900">MCP Endpoint & Security Shield</h2>
              <p className="text-xs text-slate-500">Streamable HTTP MCP server + live prompt-injection firewall</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                <Terminal className="h-3.5 w-3.5 text-brand-500" /> Eval Token Contract
              </span>
              <button
                type="button"
                onClick={() => copy('curl', curlCmd)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600"
              >
                {copiedKey === 'curl' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} Copy curl
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3 text-[11px] text-emerald-300">{curlCmd}</pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">Claude Desktop / Cursor / MCP Inspector Config</span>
              <button
                type="button"
                onClick={() => copy('cfg', claudeConfig)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600"
              >
                {copiedKey === 'cfg' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} Copy JSON
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3 text-[11px] text-slate-200">{claudeConfig}</pre>
          </div>

          <div>
            <h3 className="text-xs font-bold text-slate-700">
              Neutralized Prompt Injections in Dataset ({injections.length})
            </h3>
            <div className="mt-2 space-y-2">
              {injections.map((item) => (
                <div key={item.id} className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      {item.id} · {item.name} ({item.city})
                    </span>
                    <div className="flex flex-wrap gap-1">
                      {item.patterns.map((p) => (
                        <span key={p} className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          {p}
                        </span>
                      ))}
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    Sanitized output: <em className="text-emerald-800">"{item.sanitized}"</em>
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
