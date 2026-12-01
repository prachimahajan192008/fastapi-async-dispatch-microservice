import { useState } from 'react';
import { Check, Copy, Mail, Send, Trash2, Webhook, ChevronRight } from 'lucide-react';
import type { JobRecord, RateLimitStatus } from '../types';
import { StatusText } from './StatusText';

interface LiveConsoleViewProps {
  jobs: JobRecord[];
  rateLimit: RateLimitStatus | null;
  loadingJobs: boolean;
  onRefresh: () => Promise<void>;
  onClearJobs: () => Promise<void>;
}

interface LastResponse {
  status: number;
  headers: {
    limit: string;
    remaining: string;
    reset: string;
    retryAfter: string | null;
  };
  body: unknown;
  durationMs: number;
}

export function LiveConsoleView({
  jobs,
  rateLimit,
  loadingJobs,
  onRefresh,
  onClearJobs,
}: LiveConsoleViewProps) {
  const [dispatchMode, setDispatchMode] = useState<'email' | 'webhook'>('email');
  const [filterType, setFilterType] = useState<'all' | 'email' | 'webhook' | 'failed'>('all');
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  // Email form state
  const [recipient, setRecipient] = useState('ops-team@example.com');
  const [subject, setSubject] = useState('Deployment v1.4.2 Succeeded');
  const [emailBody, setEmailBody] = useState('Container image pushed and healthcheck passed across 2 Uvicorn workers.');
  const [priority, setPriority] = useState<'normal' | 'high'>('high');

  // Webhook form state
  const [targetUrl, setTargetUrl] = useState('sandbox://webhook-sink');
  const [eventType, setEventType] = useState('order.completed');
  const [payloadText, setPayloadText] = useState('{\n  "order_id": "ord_94821",\n  "amount_usd": 149.00,\n  "currency": "USD"\n}');
  const [maxRetries, setMaxRetries] = useState(3);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastResponse, setLastResponse] = useState<LastResponse | null>(null);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const filteredJobs = jobs.filter((job) => {
    if (filterType === 'all') return true;
    if (filterType === 'failed') return job.status === 'failed';
    return job.job_type === filterType;
  });

  const activeJob = jobs.find((j) => j.job_id === selectedJobId) ?? filteredJobs[0] ?? null;

  const deliveredCount = jobs.filter((j) => j.status === 'delivered').length;
  const activeCount = jobs.filter((j) => j.status === 'queued' || j.status === 'processing' || j.status === 'retrying').length;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);

    const start = performance.now();
    try {
      let endpoint = '/api/v1/notifications/email';
      let bodyObj: unknown;

      if (dispatchMode === 'email') {
        bodyObj = {
          recipient: recipient.trim(),
          subject: subject.trim(),
          body: emailBody.trim(),
          priority,
        };
      } else {
        let parsedPayload: unknown;
        try {
          parsedPayload = JSON.parse(payloadText);
        } catch {
          setFormError('Webhook payload must be valid JSON.');
          setSubmitting(false);
          return;
        }
        endpoint = '/api/v1/webhooks/dispatch';
        bodyObj = {
          target_url: targetUrl.trim(),
          event_type: eventType.trim(),
          payload: parsedPayload,
          max_retries: maxRetries,
        };
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
      });
      const durationMs = Math.round(performance.now() - start);
      const data = await res.json();

      setLastResponse({
        status: res.status,
        headers: {
          limit: res.headers.get('X-RateLimit-Limit') ?? '-',
          remaining: res.headers.get('X-RateLimit-Remaining') ?? '-',
          reset: res.headers.get('X-RateLimit-Reset') ?? '-',
          retryAfter: res.headers.get('Retry-After'),
        },
        body: data,
        durationMs,
      });

      if (res.status === 202 && typeof data?.job_id === 'string') {
        setSelectedJobId(data.job_id);
      }

      await onRefresh();
    } catch {
      setFormError('Unable to reach dispatch API.');
    } finally {
      setSubmitting(false);
    }
  }

  const curlSnippet =
    dispatchMode === 'email'
      ? `curl -i -X POST http://localhost:8000/api/v1/notifications/email \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ recipient, subject, body: emailBody, priority })}'`
      : `curl -i -X POST http://localhost:8000/api/v1/webhooks/dispatch \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify({ target_url: targetUrl === 'sandbox://webhook-sink' || targetUrl === 'sandbox://webhook-sink-flaky' ? 'https://httpbin.org/post' : targetUrl, event_type: eventType, max_retries: maxRetries })}'`;

  async function handleCopyCurl() {
    await navigator.clipboard.writeText(curlSnippet);
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 1600);
  }

  return (
    <div className="space-y-6">
      {/* Summary Strip: Single-elevation container divided by hairline rules */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Queued &amp; Processed Jobs</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {jobs.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {activeCount} active in background
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Successful Deliveries</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-700 font-mono tabular-nums">
            {deliveredCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {jobs.length > 0 ? `${Math.round((deliveredCount / jobs.length) * 100)}% completion` : 'Awaiting first dispatch'}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Rate Limit Remaining</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {rateLimit ? `${rateLimit.remaining} / ${rateLimit.limit}` : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {rateLimit ? `${rateLimit.window_seconds}s sliding window` : 'Loading window'}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Container Target</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            Uvicorn :8000
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Multi-stage Python 3.11 slim
          </div>
        </div>
      </div>

      {/* Main Split Grid: Dispatcher Form (Left) + Background Task Queue (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Dispatch Request Builder */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Enqueue Background Task</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Returns HTTP 202 immediately while worker executes asynchronously.
              </p>
            </div>
          </div>

          <div className="p-5 space-y-5">
            {/* Segmented Control */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md" role="tablist" aria-label="Task Type">
              <button
                type="button"
                role="tab"
                aria-selected={dispatchMode === 'email'}
                onClick={() => setDispatchMode('email')}
                className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dispatchMode === 'email'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Email Notification</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dispatchMode === 'webhook'}
                onClick={() => setDispatchMode('webhook')}
                className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  dispatchMode === 'webhook'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Webhook className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Webhook Dispatch</span>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {dispatchMode === 'email' ? (
                <>
                  <div>
                    <label htmlFor="email-recipient" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Recipient Email
                    </label>
                    <input
                      id="email-recipient"
                      type="email"
                      required
                      value={recipient}
                      onChange={(e) => setRecipient(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      placeholder="ops@example.com"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      Tip: Use <span className="font-mono">@invalid.test</span> to simulate an SMTP delivery failure.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="email-subject" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Subject
                      </label>
                      <input
                        id="email-subject"
                        type="text"
                        required
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      />
                    </div>
                    <div>
                      <label htmlFor="email-priority" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Priority
                      </label>
                      <select
                        id="email-priority"
                        value={priority}
                        onChange={(e) => setPriority(e.target.value === 'high' ? 'high' : 'normal')}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      >
                        <option value="high">High</option>
                        <option value="normal">Normal</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="email-body" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Message Body
                    </label>
                    <textarea
                      id="email-body"
                      rows={3}
                      required
                      value={emailBody}
                      onChange={(e) => setEmailBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="webhook-url" className="block text-xs font-medium text-slate-700">
                        Target URL
                      </label>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setTargetUrl('sandbox://webhook-sink')}
                          className="text-blue-700 hover:underline cursor-pointer"
                        >
                          Sandbox Sink
                        </button>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => setTargetUrl('sandbox://webhook-sink-flaky')}
                          className="text-blue-700 hover:underline cursor-pointer"
                        >
                          Retry Simulation
                        </button>
                      </div>
                    </div>
                    <input
                      id="webhook-url"
                      type="text"
                      required
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="webhook-event" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Event Type
                      </label>
                      <input
                        id="webhook-event"
                        type="text"
                        required
                        value={eventType}
                        onChange={(e) => setEventType(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      />
                    </div>
                    <div>
                      <label htmlFor="webhook-retries" className="block text-xs font-medium text-slate-700 mb-1.5">
                        Max Retries
                      </label>
                      <input
                        id="webhook-retries"
                        type="number"
                        min={1}
                        max={5}
                        value={maxRetries}
                        onChange={(e) => setMaxRetries(Math.max(1, Math.min(5, Number(e.target.value) || 1)))}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="webhook-payload" className="block text-xs font-medium text-slate-700 mb-1.5">
                      JSON Payload
                    </label>
                    <textarea
                      id="webhook-payload"
                      rows={4}
                      value={payloadText}
                      onChange={(e) => setPayloadText(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                    />
                  </div>
                </>
              )}

              {formError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{submitting ? 'Enqueuing Task...' : 'Dispatch Async Task'}</span>
              </button>
            </form>

            {/* Last HTTP Response Inspector */}
            {lastResponse && (
              <div className="pt-4 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700">HTTP Response</span>
                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    <span
                      className={
                        lastResponse.status === 202
                          ? 'text-emerald-700 font-semibold'
                          : lastResponse.status === 429
                            ? 'text-red-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                      }
                    >
                      {lastResponse.status} {lastResponse.status === 202 ? 'Accepted' : lastResponse.status === 429 ? 'Too Many Requests' : ''}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-slate-500">{lastResponse.durationMs} ms</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>X-RateLimit-Limit: {lastResponse.headers.limit}</span>
                  <span>X-RateLimit-Remaining: {lastResponse.headers.remaining}</span>
                  {lastResponse.headers.retryAfter && (
                    <span className="text-red-700">Retry-After: {lastResponse.headers.retryAfter}s</span>
                  )}
                </div>
                <pre className="p-3 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
                  {JSON.stringify(lastResponse.body, null, 2)}
                </pre>
              </div>
            )}

            {/* Equivalent Docker curl command */}
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Equivalent Docker Container curl</span>
                <button
                  type="button"
                  onClick={handleCopyCurl}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {copiedCurl ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCurl ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono text-slate-800 overflow-x-auto leading-relaxed">
                {curlSnippet}
              </pre>
            </div>
          </div>
        </section>

        {/* Right: Background Task Queue & Attempt Timeline */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Background Task Queue</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live worker execution states and attempt timeline.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {(['all', 'email', 'webhook', 'failed'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilterType(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      filterType === tab
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              {jobs.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearJobs()}
                  title="Clear job history"
                  className="p-1.5 text-slate-500 hover:text-red-700 border border-slate-200 rounded-md transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {loadingJobs ? (
            <div className="p-5 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-sm font-medium text-slate-900">No background jobs recorded yet</p>
              <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                Submit an email notification or webhook dispatch on the left to watch FastAPI-style BackgroundTasks execute asynchronously.
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                      <th className="py-2.5 px-4">Job ID</th>
                      <th className="py-2.5 px-4">Type</th>
                      <th className="py-2.5 px-4">Target &amp; Summary</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Attempts</th>
                      <th className="py-2.5 px-4 text-right">Queued</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredJobs.map((job) => {
                      const isSelected = activeJob?.job_id === job.job_id;
                      return (
                        <tr
                          key={job.job_id}
                          onClick={() => setSelectedJobId(job.job_id)}
                          className={`h-11 cursor-pointer transition-colors ${
                            isSelected ? 'bg-slate-50' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <td className="py-2 px-4 font-mono text-slate-800 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <ChevronRight
                                className={`w-3 h-3 text-slate-400 transition-transform ${isSelected ? 'rotate-90 text-slate-700' : ''}`}
                                aria-hidden="true"
                              />
                              {job.job_id}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-slate-600 capitalize whitespace-nowrap">
                            {job.job_type}
                          </td>
                          <td className="py-2 px-4 max-w-[240px]">
                            <div className="font-medium text-slate-900 truncate">{job.target}</div>
                            <div className="text-[11px] text-slate-500 truncate">{job.summary}</div>
                          </td>
                          <td className="py-2 px-4 whitespace-nowrap">
                            <StatusText status={job.status} />
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {job.attempts}/{job.max_retries}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {new Date(job.queued_at).toLocaleTimeString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Selected Job Attempt Logs */}
              {activeJob && (
                <div className="border-t border-slate-200 bg-slate-50/50 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">Execution Trace</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-600">{activeJob.job_id}</span>
                    </div>
                    {activeJob.signature && (
                      <div className="text-[11px] font-mono text-slate-500 truncate max-w-xs" title={activeJob.signature}>
                        Sig: {activeJob.signature}
                      </div>
                    )}
                  </div>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white">
                    {activeJob.logs.map((entry, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                          <StatusText status={entry.status} />
                          <span className="text-slate-700 truncate">{entry.detail}</span>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 shrink-0">
                          {entry.duration_ms !== null ? `${entry.duration_ms.toFixed(1)} ms` : 'enqueued'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
