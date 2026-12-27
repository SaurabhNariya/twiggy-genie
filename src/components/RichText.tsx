export function RichText({ content }: { content: string }) {
  const lines = content.split('\n');

  const renderInline = (text: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((p, idx) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return (
          <strong key={idx} className="font-semibold text-slate-900">
            {p.slice(2, -2)}
          </strong>
        );
      }
      return <span key={idx}>{p}</span>;
    });
  };

  return (
    <div className="space-y-1.5 text-[14px] leading-relaxed text-slate-700">
      {lines.map((line, i) => {
        const t = line.trim();
        if (!t) return <div key={i} className="h-1" />;
        if (t.startsWith('> ')) {
          return (
            <div
              key={i}
              className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800"
            >
              {renderInline(t.slice(2))}
            </div>
          );
        }
        if (t.startsWith('- ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" />
              <span>{renderInline(t.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(t)}</p>;
      })}
    </div>
  );
}
