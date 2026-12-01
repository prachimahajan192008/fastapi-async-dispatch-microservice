import { useState } from 'react';
import { Play, RotateCcw, ShieldAlert, CheckCircle2 } from 'lucide-react';
import type { BurstResult, RateLimitStatus } from '../types';

interface RateLimitViewProps {
  rateLimit: RateLimitStatus | null;
  onRefresh: () => Promise<void>;
}

export function RateLimitView({ rateLimit, onRefresh }: RateLimitViewProps) {
  const [limitInput, setLimitInput] = useState(rateLimit?.limit ?? 10);
  const [windowInput, setWindowInput] = useState(rateLimit?.window_seconds ?? 60);
  const [burstCount, setBurstCount] = useState(12);
  const [savingConfig, setSavingConfig] = useState(false);
  const [runningBurst, setRunningBurst] = useState(false);
  const [burstResults, setBurstResults] = useState<BurstResult[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/rate-limit', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          limit: Number(limitInput),
          window_seconds: Number(windowInput),
        }),
      });
      if (res.ok) {
        setFeedback(`Updated sliding window to ${limitInput} requests per ${windowInput}s.`);
        await onRefresh();
      } else {
        const err = await res.json();
        setFeedback(err.detail ?? 'Invalid configuration.');
      }
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleResetWindow() {
    setFeedback(null);
    const res = await fetch('/api/v1/rate-limit/reset', { method: 'POST' });
    if (res.ok) {
      setFeedback('Rate limit sliding window cleared for current client.');
      await onRefresh();
    }
  }

  async function handleRunBurst() {
    setRunningBurst(true);
    setBurstResults([]);
    const results: BurstResult[] = [];

    for (let i = 1; i <= burstCount; i++) {
      const start = performance.now();
      const res = await fetch('/api/v1/notifications/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: `burst-${i}@example.com`,
          subject: `Rate Limit Burst Probe #${i}`,
          body: 'Verifying sliding-window 429 enforcement.',
          priority: 'high',
        }),
      });
      const durationMs = Math.round(performance.now() - start);
      const data = await res.json();

      results.push({
        index: i,
        status: res.status,
        remaining: res.headers.get('X-RateLimit-Remaining') ?? '0',
        retryAfter: res.headers.get('Retry-After') ?? '-',
        durationMs,
        jobId: typeof data?.job_id === 'string' ? data.job_id : null,
        message:
          res.status === 202
            ? 'Accepted into background queue'
            : data?.message ?? 'Rate limit exceeded',
      });
      setBurstResults([...results]);
    }

    await onRefresh();
    setRunningBurst(false);
  }

  const acceptedTotal = burstResults.filter((r) => r.status === 202).length;
  const throttledTotal = burstResults.filter((r) => r.status === 429).length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Rate Limiter Configuration */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Sliding-Window Configuration</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Adjust request quota and window duration enforced on dispatch endpoints.
            </p>
          </div>

          <div className="p-5 space-y-5">
            <div className="grid grid-cols-3 divide-x divide-slate-200 border border-slate-200 rounded-md">
              <div className="px-3.5 py-3">
                <div className="text-[11px] text-slate-500">Quota</div>
                <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
                  {rateLimit?.limit ?? limitInput}
                </div>
              </div>
              <div className="px-3.5 py-3">
                <div className="text-[11px] text-slate-500">Remaining</div>
                <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
                  {rateLimit?.remaining ?? '—'}
                </div>
              </div>
              <div className="px-3.5 py-3">
                <div className="text-[11px] text-slate-500">Window</div>
                <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
                  {rateLimit?.window_seconds ?? windowInput}s
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rl-limit" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Max Requests
                  </label>
                  <input
                    id="rl-limit"
                    type="number"
                    min={1}
                    max={1000}
                    value={limitInput}
                    onChange={(e) => setLimitInput(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="rl-window" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Window (seconds)
                  </label>
                  <input
                    id="rl-window"
                    type="number"
                    min={5}
                    max={3600}
                    value={windowInput}
                    onChange={(e) => setWindowInput(Math.max(5, Number(e.target.value) || 5))}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="flex-1 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {savingConfig ? 'Saving...' : 'Apply Limits'}
                </button>
                <button
                  type="button"
                  onClick={handleResetWindow}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reset Window</span>
                </button>
              </div>
            </form>

            {feedback && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                {feedback}
              </p>
            )}

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <label htmlFor="burst-count" className="text-xs font-medium text-slate-700">
                  Burst Test Request Count
                </label>
                <span className="text-xs font-mono tabular-nums text-slate-600">{burstCount} requests</span>
              </div>
              <input
                id="burst-count"
                type="range"
                min={3}
                max={25}
                value={burstCount}
                onChange={(e) => setBurstCount(Number(e.target.value))}
                className="w-full accent-slate-900"
              />
              <button
                type="button"
                onClick={handleRunBurst}
                disabled={runningBurst}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Play className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{runningBurst ? 'Sending Burst Requests...' : `Run ${burstCount}-Request Burst Test`}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Burst Execution Results Table */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Burst Test Results</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live HTTP status codes, X-RateLimit-Remaining, and Retry-After headers.
              </p>
            </div>
            {burstResults.length > 0 && (
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                <span className="text-emerald-700 font-medium">{acceptedTotal} accepted (202)</span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="text-red-700 font-medium">{throttledTotal} throttled (429)</span>
              </div>
            )}
          </div>

          {burstResults.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="text-sm font-medium text-slate-900">No burst test executed yet</p>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Click Run Burst Test to send sequential requests exceeding your configured quota and verify HTTP 429 enforcement.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Req #</th>
                    <th className="py-2.5 px-4">HTTP Status</th>
                    <th className="py-2.5 px-4 text-right">Remaining</th>
                    <th className="py-2.5 px-4 text-right">Retry-After</th>
                    <th className="py-2.5 px-4 text-right">Latency</th>
                    <th className="py-2.5 px-4">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {burstResults.map((row) => (
                    <tr key={row.index} className="h-10 hover:bg-slate-50/70">
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-700">#{row.index}</td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        {row.status === 202 ? (
                          <span className="inline-flex items-center gap-1.5 font-mono font-medium text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>202 Accepted</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-mono font-medium text-red-700">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>429 Too Many</span>
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                        {row.remaining}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                        {row.retryAfter === '-' ? '—' : `${row.retryAfter}s`}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500">
                        {row.durationMs} ms
                      </td>
                      <td className="py-2 px-4 text-slate-600 truncate max-w-[220px]">
                        {row.jobId ? `Queued ${row.jobId}` : row.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
