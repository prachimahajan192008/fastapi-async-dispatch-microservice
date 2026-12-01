import { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import type { ProjectFile } from '../types';

interface SourceExplorerViewProps {
  files: ProjectFile[];
  loading: boolean;
}

export function SourceExplorerView({ files, loading }: SourceExplorerViewProps) {
  const [selectedPath, setSelectedPath] = useState<string>('Dockerfile');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0] ?? null;

  const dockerCommands = `docker build -t fastapi-bg-microservice ./fastapi_service\ndocker run -d --name dispatch-api -p 8000:8000 fastapi-bg-microservice\ncurl -s http://localhost:8000/health`;

  async function handleCopyFile(file: ProjectFile) {
    await navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(null), 1600);
  }

  async function handleCopyCommands() {
    await navigator.clipboard.writeText(dockerCommands);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1600);
  }

  return (
    <div className="space-y-6">
      {/* Docker Build & Run Banner */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Production FastAPI &amp; Multi-Stage Docker Deliverable</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete Python 3.11 FastAPI microservice with BackgroundTasks, Uvicorn workers, pytest suite, and multi-stage Dockerfile.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyCommands}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCmd ? 'Copied Commands' : 'Copy Docker Commands'}</span>
            </button>
            <a
              href="/api/v1/project-files/download"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download ZIP</span>
            </a>
          </div>
        </div>
        <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
          {dockerCommands}
        </pre>
      </section>

      {/* File Browser + Viewer */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <aside className="lg:col-span-4 xl:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-700">
            fastapi_service/
          </div>
          {loading ? (
            <div className="p-4 space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-7 bg-slate-200/70 rounded animate-pulse" />
              ))}
            </div>
          ) : (
            <nav className="divide-y divide-slate-200/70" aria-label="Microservice source files">
              {files.map((file) => {
                const isActive = activeFile?.path === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-white text-slate-900 font-semibold'
                        : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                      <span className="font-mono truncate">{file.path}</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                      {file.lines}L
                    </span>
                  </button>
                );
              })}
            </nav>
          )}
        </aside>

        <div className="lg:col-span-8 xl:col-span-9 flex flex-col min-w-0">
          {activeFile ? (
            <>
              <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <span className="font-mono font-semibold text-slate-900 truncate">
                    fastapi_service/{activeFile.path}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {activeFile.lines} lines
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyFile(activeFile)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedPath === activeFile.path ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedPath === activeFile.path ? 'Copied' : 'Copy File'}</span>
                </button>
              </div>
              <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto leading-relaxed max-h-[620px] overflow-y-auto">
                {activeFile.content}
              </pre>
            </>
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              Select a source file to inspect its implementation.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
