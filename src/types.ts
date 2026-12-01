export type JobType = 'email' | 'webhook';
export type JobStatus = 'queued' | 'processing' | 'retrying' | 'delivered' | 'failed';

export interface JobAttemptLog {
  attempt: number;
  timestamp: string;
  status: JobStatus;
  detail: string;
  duration_ms: number | null;
}

export interface JobRecord {
  job_id: string;
  job_type: JobType;
  status: JobStatus;
  target: string;
  summary: string;
  attempts: number;
  max_retries: number;
  queued_at: string;
  updated_at: string;
  completed_at: string | null;
  signature: string | null;
  error: string | null;
  logs: JobAttemptLog[];
}

export interface RateLimitStatus {
  client_key: string;
  limit: number;
  remaining: number;
  window_seconds: number;
  reset_at: number;
}

export interface SandboxDelivery {
  delivery_id: string;
  job_id: string;
  event_type: string;
  received_at: string;
  signature: string;
  signature_valid: boolean;
  headers: Record<string, string>;
  payload: unknown;
}

export interface ProjectFile {
  path: string;
  language: string;
  content: string;
  lines: number;
}

export interface BurstResult {
  index: number;
  status: number;
  remaining: string;
  retryAfter: string;
  durationMs: number;
  jobId: string | null;
  message: string;
}
