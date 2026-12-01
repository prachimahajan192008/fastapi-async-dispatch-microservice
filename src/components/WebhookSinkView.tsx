import { ShieldCheck, Trash2 } from 'lucide-react';
import type { SandboxDelivery } from '../types';

interface WebhookSinkViewProps {
  deliveries: SandboxDelivery[];
  onClear: () => Promise<void>;
}

export function WebhookSinkView({ deliveries, onClear }: WebhookSinkViewProps) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Sandbox Webhook Receiver</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Inspect payloads delivered asynchronously to <span className="font-mono">sandbox://webhook-sink</span> with HMAC-SHA256 verification.
          </p>
        </div>
        {deliveries.length > 0 && (
          <button
            type="button"
            onClick={() => void onClear()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Clear Sink</span>
          </button>
        )}
      </div>

      {deliveries.length === 0 ? (
        <div className="px-6 py-16 text-center">
          <p className="text-sm font-medium text-slate-900">No webhook deliveries captured yet</p>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            Switch to the Live Console and dispatch a webhook to <span className="font-mono">sandbox://webhook-sink</span> or <span className="font-mono">sandbox://webhook-sink-flaky</span> to inspect signed deliveries here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {deliveries.map((dlv) => (
            <div key={dlv.delivery_id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-slate-900">{dlv.event_type}</span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600">{dlv.job_id}</span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {new Date(dlv.received_at).toLocaleTimeString()}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{dlv.signature_valid ? 'HMAC-SHA256 Verified' : 'Signature Mismatch'}</span>
                </span>
              </div>

              <div className="text-[11px] font-mono text-slate-600 break-all">
                X-Webhook-Signature: {dlv.signature}
              </div>

              <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
                {JSON.stringify(dlv.payload, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
