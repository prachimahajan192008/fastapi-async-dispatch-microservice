import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import JSZip from 'jszip';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FASTAPI_ROOT = path.resolve(__dirname, 'fastapi_service');

type JobType = 'email' | 'webhook';
type JobStatus = 'queued' | 'processing' | 'retrying' | 'delivered' | 'failed';

interface JobAttemptLog {
  attempt: number;
  timestamp: string;
  status: JobStatus;
  detail: string;
  duration_ms: number | null;
}

interface JobRecord {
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

interface SandboxDelivery {
  delivery_id: string;
  job_id: string;
  event_type: string;
  received_at: string;
  signature: string;
  signature_valid: boolean;
  headers: Record<string, string>;
  payload: unknown;
}

interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  reset_at: number;
  retry_after: number;
}

const MAX_JOB_HISTORY = 250;
const MAX_SANDBOX_DELIVERIES = 100;
const jobStore = new Map<string, JobRecord>();
const sandboxDeliveries: SandboxDelivery[] = [];

const signingSecretEnv = process.env.WEBHOOK_SIGNING_SECRET;
const signingKey = signingSecretEnv
  ? Buffer.from(signingSecretEnv, 'utf8')
  : crypto.randomBytes(32);

const ALLOWED_PROJECT_FILES = [
  'Dockerfile',
  'docker-compose.yml',
  'requirements.txt',
  '.dockerignore',
  '.env.example',
  'README.md',
  'app/__init__.py',
  'app/config.py',
  'app/models.py',
  'app/rate_limiter.py',
  'app/tasks.py',
  'app/main.py',
  'tests/test_main.py',
] as const;

class SlidingWindowRateLimiter {
  limit: number;
  windowSeconds: number;
  maxKeys: number;
  buckets: Map<string, number[]>;

  constructor(limit = 10, windowSeconds = 60, maxKeys = 5000) {
    this.limit = limit;
    this.windowSeconds = windowSeconds;
    this.maxKeys = maxKeys;
    this.buckets = new Map();
  }

  configure(limit: number, windowSeconds: number): void {
    this.limit = limit;
    this.windowSeconds = windowSeconds;
  }

  reset(clientKey?: string): void {
    if (clientKey) {
      this.buckets.delete(clientKey);
    } else {
      this.buckets.clear();
    }
  }

  check(clientKey: string, consume = true): RateLimitDecision {
    const nowSec = Date.now() / 1000;
    const cutoff = nowSec - this.windowSeconds;

    if (!this.buckets.has(clientKey) && this.buckets.size >= this.maxKeys) {
      for (const [k, timestamps] of this.buckets.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
      if (this.buckets.size >= this.maxKeys) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) {
          this.buckets.delete(firstKey);
        }
      }
    }

    let bucket = this.buckets.get(clientKey);
    if (!bucket) {
      bucket = [];
      this.buckets.set(clientKey, bucket);
    }

    while (bucket.length > 0 && bucket[0] <= cutoff) {
      bucket.shift();
    }

    const oldest = bucket.length > 0 ? bucket[0] : nowSec;
    let resetAt = Math.ceil(oldest + this.windowSeconds);

    if (bucket.length >= this.limit) {
      const retryAfter = Math.max(1, Math.ceil(oldest + this.windowSeconds - nowSec));
      return {
        allowed: false,
        limit: this.limit,
        remaining: 0,
        reset_at: resetAt,
        retry_after: retryAfter,
      };
    }

    if (consume) {
      bucket.push(nowSec);
      resetAt = Math.ceil(bucket[0] + this.windowSeconds);
    }

    return {
      allowed: true,
      limit: this.limit,
      remaining: Math.max(0, this.limit - bucket.length),
      reset_at: resetAt,
      retry_after: 0,
    };
  }
}

const rateLimiter = new SlidingWindowRateLimiter(10, 60);

function getClientKey(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'local-client';
}

function saveJob(job: JobRecord): void {
  if (!jobStore.has(job.job_id) && jobStore.size >= MAX_JOB_HISTORY) {
    const oldestKey = jobStore.keys().next().value;
    if (oldestKey !== undefined) {
      jobStore.delete(oldestKey);
    }
  }
  jobStore.set(job.job_id, job);
}

function appendJobLog(
  job: JobRecord,
  attempt: number,
  status: JobStatus,
  detail: string,
  durationMs: number | null = null,
): void {
  const now = new Date().toISOString();
  job.status = status;
  job.updated_at = now;
  job.logs.push({
    attempt,
    timestamp: now,
    status,
    detail,
    duration_ms: durationMs,
  });
}

function signPayload(bodyStr: string): string {
  const digest = crypto.createHmac('sha256', signingKey).update(bodyStr, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

function verifySignature(bodyStr: string, headerSig: string): boolean {
  const expected = signPayload(bodyStr);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(headerSig, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isBlockedIpAddress(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    return isBlockedIpAddress(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80')) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateExternalWebhookUrl(rawUrl: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http and https schemes are permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { ok: false, reason: 'Missing target hostname.' };
  }
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    return { ok: false, reason: 'Loopback and local hostnames are blocked.' };
  }

  if (net.isIP(hostname)) {
    if (isBlockedIpAddress(hostname)) {
      return { ok: false, reason: `Private or reserved IP (${hostname}) is blocked.` };
    }
    return { ok: true };
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.length === 0) {
      return { ok: false, reason: `Hostname ${hostname} resolved no addresses.` };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return { ok: false, reason: `Target resolved to restricted address (${rec.address}).` };
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: `Unable to resolve hostname: ${hostname}` };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runEmailBackgroundTask(
  jobId: string,
  recipient: string,
  priority: 'normal' | 'high',
): Promise<void> {
  const job = jobStore.get(jobId);
  if (!job) return;

  const start = performance.now();
  job.attempts = 1;
  appendJobLog(job, 1, 'processing', `Preparing async email dispatch to ${recipient}`);

  await sleep(priority === 'high' ? 280 : 750);
  const elapsed = Math.round((performance.now() - start) * 100) / 100;

  if (recipient.toLowerCase().endsWith('@invalid.test')) {
    job.error = 'SMTP 550: Mailbox unavailable';
    appendJobLog(job, 1, 'failed', job.error, elapsed);
    return;
  }

  job.completed_at = new Date().toISOString();
  appendJobLog(
    job,
    1,
    'delivered',
    `Dispatched async email notification to ${recipient} (priority=${priority})`,
    elapsed,
  );
}

async function runWebhookBackgroundTask(
  jobId: string,
  targetUrl: string,
  eventType: string,
  payload: unknown,
  maxRetries: number,
): Promise<void> {
  const job = jobStore.get(jobId);
  if (!job) return;

  const isSandboxDefault = targetUrl === 'sandbox://webhook-sink';
  const isSandboxFlaky = targetUrl === 'sandbox://webhook-sink-flaky';

  if (!isSandboxDefault && !isSandboxFlaky) {
    const check = await validateExternalWebhookUrl(targetUrl);
    if (!check.ok) {
      job.attempts = 1;
      job.error = check.reason;
      appendJobLog(job, 1, 'failed', `Blocked outbound dispatch: ${check.reason}`);
      return;
    }
  }

  const envelope = {
    id: jobId,
    event: eventType,
    timestamp: new Date().toISOString(),
    data: payload,
  };
  const bodyStr = JSON.stringify(envelope);
  const signature = signPayload(bodyStr);
  job.signature = signature;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'AsyncDispatchMicroservice/1.0.0',
    'X-Webhook-Id': jobId,
    'X-Webhook-Event': eventType,
    'X-Webhook-Signature': signature,
  };

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    job.attempts = attempt;
    const attemptStart = performance.now();
    appendJobLog(job, attempt, 'processing', `POST ${targetUrl} (attempt ${attempt}/${maxRetries})`);

    if (isSandboxDefault || isSandboxFlaky) {
      await sleep(220);
      const elapsed = Math.round((performance.now() - attemptStart) * 100) / 100;

      if (isSandboxFlaky && attempt === 1) {
        const backoffMs = 900;
        appendJobLog(
          job,
          attempt,
          'retrying',
          `Sandbox sink returned HTTP 503; retrying in ${(backoffMs / 1000).toFixed(1)}s`,
          elapsed,
        );
        await sleep(backoffMs);
        continue;
      }

      const delivery: SandboxDelivery = {
        delivery_id: `dlv_${crypto.randomBytes(6).toString('hex')}`,
        job_id: jobId,
        event_type: eventType,
        received_at: new Date().toISOString(),
        signature,
        signature_valid: verifySignature(bodyStr, signature),
        headers,
        payload: envelope,
      };
      sandboxDeliveries.unshift(delivery);
      if (sandboxDeliveries.length > MAX_SANDBOX_DELIVERIES) {
        sandboxDeliveries.length = MAX_SANDBOX_DELIVERIES;
      }

      job.completed_at = new Date().toISOString();
      appendJobLog(job, attempt, 'delivered', 'HTTP 200 received from sandbox webhook sink', elapsed);
      return;
    }

    let errMsg = 'Request failed';
    let elapsed = 0;
    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(5000),
      });
      elapsed = Math.round((performance.now() - attemptStart) * 100) / 100;
      if (response.ok) {
        job.completed_at = new Date().toISOString();
        appendJobLog(job, attempt, 'delivered', `HTTP ${response.status} received from webhook target`, elapsed);
        return;
      }
      errMsg = `Target returned HTTP ${response.status}`;
    } catch (error) {
      elapsed = Math.round((performance.now() - attemptStart) * 100) / 100;
      errMsg = error instanceof Error ? error.message : 'Network error';
    }

    if (attempt < maxRetries) {
      const backoffMs = Math.min(4000, 500 * 2 ** (attempt - 1));
      appendJobLog(
        job,
        attempt,
        'retrying',
        `${errMsg}; retrying in ${(backoffMs / 1000).toFixed(1)}s`,
        elapsed,
      );
      await sleep(backoffMs);
    } else {
      job.error = errMsg;
      appendJobLog(job, attempt, 'failed', `Exhausted ${maxRetries} attempts: ${errMsg}`, elapsed);
    }
  }
}

function rateLimitDispatchMiddleware(req: Request, res: Response, next: NextFunction): void {
  const clientKey = getClientKey(req);
  const decision = rateLimiter.check(clientKey, true);

  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  res.setHeader('X-RateLimit-Reset', String(decision.reset_at));

  if (!decision.allowed) {
    res.setHeader('Retry-After', String(decision.retry_after));
    res.status(429).json({
      error: 'rate_limit_exceeded',
      message: `Rate limit of ${decision.limit} requests per ${rateLimiter.windowSeconds}s exceeded.`,
      retry_after_seconds: decision.retry_after,
    });
    return;
  }

  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/v1/health', (_req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      service: 'Async Dispatch Microservice',
      runtime: 'Express + FastAPI Source',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/v1/notifications/email', rateLimitDispatchMiddleware, (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const recipient = typeof body?.recipient === 'string' ? body.recipient.trim() : '';
    const subject = typeof body?.subject === 'string' ? body.subject.trim() : '';
    const emailBody = typeof body?.body === 'string' ? body.body.trim() : '';
    const priority = body?.priority === 'high' ? 'high' : 'normal';

    if (!recipient || !recipient.includes('@') || recipient.length > 254) {
      res.status(422).json({ detail: 'Valid recipient email address is required.' });
      return;
    }
    if (!subject || subject.length > 200) {
      res.status(422).json({ detail: 'Subject is required (1-200 characters).' });
      return;
    }
    if (!emailBody || emailBody.length > 10000) {
      res.status(422).json({ detail: 'Email body is required (1-10000 characters).' });
      return;
    }

    const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const record: JobRecord = {
      job_id: jobId,
      job_type: 'email',
      status: 'queued',
      target: recipient,
      summary: subject,
      attempts: 0,
      max_retries: 1,
      queued_at: now,
      updated_at: now,
      completed_at: null,
      signature: null,
      error: null,
      logs: [
        {
          attempt: 0,
          timestamp: now,
          status: 'queued',
          detail: `Enqueued async email task (priority=${priority})`,
          duration_ms: null,
        },
      ],
    };

    saveJob(record);
    setImmediate(() => {
      void runEmailBackgroundTask(jobId, recipient, priority);
    });

    res.status(202).json({
      job_id: jobId,
      job_type: 'email',
      status: 'queued',
      queued_at: now,
      status_url: `/api/v1/jobs/${jobId}`,
    });
  });

  app.post('/api/v1/webhooks/dispatch', rateLimitDispatchMiddleware, (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const targetUrl = typeof body?.target_url === 'string' ? body.target_url.trim() : '';
    const eventType = typeof body?.event_type === 'string' ? body.event_type.trim() : '';
    const payload = body?.payload ?? {};
    const rawRetries = typeof body?.max_retries === 'number' ? Math.trunc(body.max_retries) : 3;
    const maxRetries = Math.max(1, Math.min(5, rawRetries));

    if (!targetUrl) {
      res.status(422).json({ detail: 'target_url is required.' });
      return;
    }
    if (!eventType || eventType.length > 100) {
      res.status(422).json({ detail: 'event_type is required (1-100 characters).' });
      return;
    }

    const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const record: JobRecord = {
      job_id: jobId,
      job_type: 'webhook',
      status: 'queued',
      target: targetUrl,
      summary: eventType,
      attempts: 0,
      max_retries: maxRetries,
      queued_at: now,
      updated_at: now,
      completed_at: null,
      signature: null,
      error: null,
      logs: [
        {
          attempt: 0,
          timestamp: now,
          status: 'queued',
          detail: `Enqueued async webhook dispatch for event '${eventType}'`,
          duration_ms: null,
        },
      ],
    };

    saveJob(record);
    setImmediate(() => {
      void runWebhookBackgroundTask(jobId, targetUrl, eventType, payload, maxRetries);
    });

    res.status(202).json({
      job_id: jobId,
      job_type: 'webhook',
      status: 'queued',
      queued_at: now,
      status_url: `/api/v1/jobs/${jobId}`,
    });
  });

  app.get('/api/v1/jobs', (req: Request, res: Response) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.trunc(rawLimit))) : 50;
    const items = Array.from(jobStore.values()).reverse().slice(0, limit);
    res.json(items);
  });

  app.delete('/api/v1/jobs', (_req: Request, res: Response) => {
    jobStore.clear();
    res.json({ cleared: true });
  });

  app.get('/api/v1/jobs/:jobId', (req: Request, res: Response) => {
    const job = jobStore.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ detail: 'Job not found' });
      return;
    }
    res.json(job);
  });

  app.get('/api/v1/sandbox/deliveries', (_req: Request, res: Response) => {
    res.json(sandboxDeliveries);
  });

  app.delete('/api/v1/sandbox/deliveries', (_req: Request, res: Response) => {
    sandboxDeliveries.length = 0;
    res.json({ cleared: true });
  });

  app.get('/api/v1/rate-limit', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const decision = rateLimiter.check(clientKey, false);
    res.json({
      client_key: clientKey,
      limit: decision.limit,
      remaining: decision.remaining,
      window_seconds: rateLimiter.windowSeconds,
      reset_at: decision.reset_at,
    });
  });

  app.put('/api/v1/rate-limit', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const limit = Number(body?.limit);
    const windowSeconds = Number(body?.window_seconds);

    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      res.status(422).json({ detail: 'limit must be an integer between 1 and 1000.' });
      return;
    }
    if (!Number.isInteger(windowSeconds) || windowSeconds < 5 || windowSeconds > 3600) {
      res.status(422).json({ detail: 'window_seconds must be an integer between 5 and 3600.' });
      return;
    }

    rateLimiter.configure(limit, windowSeconds);
    const clientKey = getClientKey(req);
    const decision = rateLimiter.check(clientKey, false);
    res.json({
      client_key: clientKey,
      limit: decision.limit,
      remaining: decision.remaining,
      window_seconds: rateLimiter.windowSeconds,
      reset_at: decision.reset_at,
    });
  });

  app.post('/api/v1/rate-limit/reset', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    rateLimiter.reset(clientKey);
    const decision = rateLimiter.check(clientKey, false);
    res.json({
      client_key: clientKey,
      limit: decision.limit,
      remaining: decision.remaining,
      window_seconds: rateLimiter.windowSeconds,
      reset_at: decision.reset_at,
    });
  });

  app.get('/api/v1/project-files', async (_req: Request, res: Response) => {
    try {
      const files: Array<{ path: string; language: string; content: string; lines: number }> = [];
      for (const relPath of ALLOWED_PROJECT_FILES) {
        const resolved = path.resolve(FASTAPI_ROOT, relPath);
        if (!resolved.startsWith(FASTAPI_ROOT + path.sep)) {
          continue;
        }
        const content = await fs.readFile(resolved, 'utf8');
        const ext = path.extname(relPath).toLowerCase();
        const language =
          ext === '.py'
            ? 'python'
            : ext === '.yml' || ext === '.yaml'
              ? 'yaml'
              : ext === '.md'
                ? 'markdown'
                : relPath.endsWith('Dockerfile')
                  ? 'dockerfile'
                  : 'text';
        files.push({
          path: relPath,
          language,
          content,
          lines: content.split('\n').length,
        });
      }
      res.json({ root: 'fastapi_service', files });
    } catch {
      res.status(500).json({ detail: 'Unable to load FastAPI microservice files.' });
    }
  });

  app.get('/api/v1/project-files/download', async (_req: Request, res: Response) => {
    try {
      const zip = new JSZip();
      const folder = zip.folder('fastapi_service');
      if (!folder) {
        res.status(500).json({ detail: 'Failed to create archive.' });
        return;
      }

      for (const relPath of ALLOWED_PROJECT_FILES) {
        const resolved = path.resolve(FASTAPI_ROOT, relPath);
        if (!resolved.startsWith(FASTAPI_ROOT + path.sep)) {
          continue;
        }
        const content = await fs.readFile(resolved, 'utf8');
        folder.file(relPath, content);
      }

      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="fastapi-bg-microservice.zip"');
      res.send(buffer);
    } catch {
      res.status(500).json({ detail: 'Failed to export microservice archive.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
