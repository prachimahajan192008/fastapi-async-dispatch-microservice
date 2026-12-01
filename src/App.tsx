import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Container,
  Download,
  Gauge,
  Menu,
  Webhook,
  X,
} from 'lucide-react';
import { LiveConsoleView } from './components/LiveConsoleView';
import { RateLimitView } from './components/RateLimitView';
import { SourceExplorerView } from './components/SourceExplorerView';
import { WebhookSinkView } from './components/WebhookSinkView';
import type {
  JobRecord,
  ProjectFile,
  RateLimitStatus,
  SandboxDelivery,
} from './types';

type NavTab = 'console' | 'rate-limit' | 'webhook-sink' | 'source';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('console');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [rateLimit, setRateLimit] = useState<RateLimitStatus | null>(null);
  const [deliveries, setDeliveries] = useState<SandboxDelivery[]>([]);
  const [projectFiles, setProjectFiles] = useState<ProjectFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(true);

  const fetchDashboardState = useCallback(async () => {
    try {
      const [jobsRes, rlRes, dlvRes] = await Promise.all([
        fetch('/api/v1/jobs'),
        fetch('/api/v1/rate-limit'),
        fetch('/api/v1/sandbox/deliveries'),
      ]);

      if (jobsRes.ok) {
        setJobs(await jobsRes.json());
      }
      if (rlRes.ok) {
        setRateLimit(await rlRes.json());
      }
      if (dlvRes.ok) {
        setDeliveries(await dlvRes.json());
      }
    } finally {
      setLoadingJobs(false);
    }
  }, []);

  useEffect(() => {
    void fetchDashboardState();

    fetch('/api/v1/project-files')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.files)) {
          setProjectFiles(data.files);
        }
      })
      .finally(() => setLoadingFiles(false));
  }, [fetchDashboardState]);

  // Poll rapidly while any background job is in flight, otherwise gently every 4s
  const hasInFlightJob = jobs.some(
    (j) => j.status === 'queued' || j.status === 'processing' || j.status === 'retrying',
  );

  useEffect(() => {
    const intervalMs = hasInFlightJob ? 450 : 4000;
    const id = setInterval(() => {
      void fetchDashboardState();
    }, intervalMs);
    return () => clearInterval(id);
  }, [hasInFlightJob, fetchDashboardState]);

  async function handleClearJobs() {
    await fetch('/api/v1/jobs', { method: 'DELETE' });
    await fetchDashboardState();
  }

  async function handleClearDeliveries() {
    await fetch('/api/v1/sandbox/deliveries', { method: 'DELETE' });
    await fetchDashboardState();
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    icon: typeof Activity;
    count?: number;
  }> = [
    { id: 'console', label: 'Live Console', icon: Activity, count: jobs.length },
    { id: 'rate-limit', label: 'Rate Limit Tester', icon: Gauge },
    { id: 'webhook-sink', label: 'Webhook Sink', icon: Webhook, count: deliveries.length },
    { id: 'source', label: 'FastAPI & Docker', icon: Container, count: projectFiles.length },
  ];

  const pageTitleMap: Record<NavTab, { title: string; subtitle: string }> = {
    console: {
      title: 'Async Background Task Console',
      subtitle: 'Dispatch non-blocking email notifications and HMAC-SHA256 webhooks with live worker tracing.',
    },
    'rate-limit': {
      title: 'Sliding-Window Rate Limiter',
      subtitle: 'Configure per-client quotas and run burst tests to verify HTTP 429 and Retry-After headers.',
    },
    'webhook-sink': {
      title: 'Sandbox Webhook Receiver',
      subtitle: 'Inspect signed outbound webhook payloads delivered by asynchronous background workers.',
    },
    source: {
      title: 'FastAPI & Multi-Stage Docker Source',
      subtitle: 'Inspect, copy, and download the complete containerized Python 3.11 microservice deliverable.',
    },
  };

  const currentMeta = pageTitleMap[activeTab];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-white border-r border-slate-200 z-20">
        <div className="h-14 px-5 border-b border-slate-200 flex items-center">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Async Dispatch
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Workspace navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full px-3 py-2.5 rounded-md flex items-center justify-between gap-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      isActive ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Project 4 Deliverable</div>
          <div>FastAPI · Uvicorn · Multi-Stage Docker</div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-full bg-white border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-base font-bold tracking-tight text-slate-900">Async Dispatch</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full px-3 py-2.5 rounded-md flex items-center justify-between gap-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 md:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left + 1 Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline">Projects</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">/</span>
              <span className="hidden sm:inline">Task 4</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 truncate">
                FastAPI Background Tasks &amp; Docker
              </span>
            </div>
          </div>

          <a
            href="/api/v1/project-files/download"
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Download Project (.zip)</span>
          </a>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1320px] w-full mx-auto space-y-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 text-balance">
              {currentMeta.title}
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl">
              {currentMeta.subtitle}
            </p>
          </div>

          {activeTab === 'console' && (
            <LiveConsoleView
              jobs={jobs}
              rateLimit={rateLimit}
              loadingJobs={loadingJobs}
              onRefresh={fetchDashboardState}
              onClearJobs={handleClearJobs}
            />
          )}

          {activeTab === 'rate-limit' && (
            <RateLimitView rateLimit={rateLimit} onRefresh={fetchDashboardState} />
          )}

          {activeTab === 'webhook-sink' && (
            <WebhookSinkView deliveries={deliveries} onClear={handleClearDeliveries} />
          )}

          {activeTab === 'source' && (
            <SourceExplorerView files={projectFiles} loading={loadingFiles} />
          )}
        </main>
      </div>
    </div>
  );
}
