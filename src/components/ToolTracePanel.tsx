import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, ShieldAlert, ShieldCheck, Wrench, XCircle } from 'lucide-react';
import type { ToolTrace } from '../types';

export function ToolTracePanel({ traces, live = false }: { traces: ToolTrace[]; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!traces.length) return null;

  const hasBlock = traces.some((t) => t.status === 'blocked');
  const hasShield = traces.some((t) => t.guardrail_tag === 'INJECTION_SANITIZED');

  return (
    <div className="mb-2.5 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50/90">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-100/80"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Wrench className="h-3.5 w-3.5 text-brand-600" />
          <span className="font-semibold text-slate-700">
            {live ? 'Running MCP tools…' : `${traces.length} MCP tool call${traces.length > 1 ? 's' : ''}`}
          </span>
          {hasShield && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
              <ShieldCheck className="h-3 w-3" /> Injection Neutralized
            </span>
          )}
          {hasBlock && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
              <ShieldAlert className="h-3 w-3" /> Guardrail Triggered
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <span>{traces.reduce((a, t) => a + t.latency_ms, 0)} ms</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </div>
      </button>

      {open && (
        <div className="divide-y divide-slate-200/70 border-t border-slate-200/70 bg-white">
          {traces.map((tr) => {
            const isExp = expandedId === tr.id;
            return (
              <div key={tr.id} className="px-3 py-2 text-xs">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExp ? null : tr.id)}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {tr.status === 'ok' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : tr.status === 'blocked' ? (
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                    )}
                    <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                      {tr.tool}
                    </code>
                    <span className="truncate text-slate-500">{tr.result_summary}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {tr.guardrail_tag && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold tracking-wide text-amber-800">
                        {tr.guardrail_tag}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">{tr.latency_ms}ms</span>
                  </div>
                </button>
                {isExp && (
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <pre className="max-h-40 overflow-auto rounded-lg bg-slate-900 p-2 text-[10px] text-emerald-300">
                      {JSON.stringify(tr.args, null, 2)}
                    </pre>
                    <pre className="max-h-40 overflow-auto rounded-lg bg-slate-900 p-2 text-[10px] text-slate-200">
                      {JSON.stringify(tr.raw_result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
