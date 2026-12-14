import express from 'express';
import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import {
  getSupabaseServer,
  saveWebinarRegistration,
  updateRegistrationPaymentStatus,
  getAllRegistrations,
  checkExistingRegistration,
  getWebinarRegistrationCount,
  getRegistrationByIdOrRef,
  approveRegistrationPayment,
  markRegistrationPaymentFailed,
  markRegistrationPaymentExpired,
  markConfirmationEmailSent,
  markWhatsAppConfirmationSent,
  markFollowupSent,
  toggleRegistrationAttendance,
  getAllWebinars,
  getWebinarById,
  updateWebinarDetails,
  logReminderAttempt,
  getAllReminderLogs,
  checkSupabaseHealth,
  saveContactSubmission,
  saveFormSubmission,
  createWebinar,
  deleteWebinarServer,
} from './server/supabaseServer.ts';
import type { ServerWebinarRecord } from './server/supabaseServer.ts';
import {
  hasRazorpayKeySecret,
  isRazorpayConfigured,
  isWebhookConfigured,
  getRazorpayKeyId,
  createOrder,
  verifyPaymentSignature,
  fetchRazorpayPayment,
  createRazorpayQrCode,
  verifyWebhookSignature,
} from './server/razorpayServer.ts';
import {
  generateGoogleCalendarUrl,
  buildWhatsAppConfirmationUrl,
  sendWhatsAppNotification,
  sendWebinarConfirmationEmail,
  sendWebinarReminderEmail,
  sendPostWebinarFollowupEmail,
} from './server/emailServer.ts';
import type { ReminderType, WebinarEmailDetails } from './server/emailServer.ts';
import type { WebinarAttendeeRole, WebinarExperienceLevel } from './src/types.ts';
import {
  getAdminCourses,
  saveAdminCourse,
  deleteAdminCourse,
  getAdminJobs,
  saveAdminJob,
  deleteAdminJob,
  getPublicApprovedJobs,
  getAdminBlogs,
  saveAdminBlog,
  deleteAdminBlog,
  getPublicApprovedBlogs,
  getAdminCertificates,
  saveAdminCertificate,
  deleteAdminCertificate,
  verifyCertificateById,
  getAdminApplications,
  updateApplicationStatus,
  deleteApplication,
  getAdminEnquiries,
  updateEnquiryStatus,
  deleteEnquiry,
  getDashboardStats,
  getAdminImages,
  saveAdminImage,
  deleteAdminImage,
  getAdminTestimonials,
  getPublicActiveTestimonials,
  saveAdminTestimonial,
  updateAdminTestimonial,
  setAdminTestimonialStatus,
  reorderAdminTestimonials,
  deleteAdminTestimonial,
} from './server/adminServer.ts';
import {
  SITE_MEDIA_UPLOAD_DIR,
  getPublicSiteMedia,
  saveUploadedSiteMedia,
  saveUploadedWebinarImage,
  saveUploadedBlogImage,
  resetSiteMediaSlot,
} from './server/siteMediaServer.ts';

dotenv.config();

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.disable('x-powered-by');

// ==============================================================================
// ADMIN SESSION TOKEN & AUTHORIZATION HELPERS (Server-side secrets only)
// ==============================================================================
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const ADMIN_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function getExpectedAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || 'office@cbmacademy.in').trim().toLowerCase();
}

function getAdminSessionSecret(): string {
  const configured = (process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || '').trim();
  return configured || EPHEMERAL_SESSION_SECRET;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function createAdminSessionToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      email,
      role: 'admin',
      iat: Date.now(),
      exp: Date.now() + ADMIN_SESSION_TTL_MS,
    }),
    'utf8'
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(payload)
    .digest('base64url');

  return `${payload}.${signature}`;
}

function verifyAdminSessionToken(token: string): { email: string; role: string } | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAdminSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeEqualStr(providedSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (
      parsed &&
      parsed.role === 'admin' &&
      typeof parsed.email === 'string' &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    ) {
      return { email: parsed.email, role: 'admin' };
    }
  } catch {
    return null;
  }
  return null;
}

function extractBearerToken(req: express.Request): string {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) return match[1].trim();
  }
  return '';
}

function isAuthorizedSupabaseAdminUser(user: any): boolean {
  if (!user) return false;
  const expectedEmail = getExpectedAdminEmail();
  const userEmail = String(user.email || '').trim().toLowerCase();
  // Only trust server-controlled app_metadata.role (never user-writable user_metadata.role)
  const appRole = String(user.app_metadata?.role || '').trim().toLowerCase();
  return userEmail === expectedEmail || appRole === 'admin' || appRole === 'super_admin';
}

const requireAdminAuth = async (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) => {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Admin authentication required' });
  }

  // 1. Verify server-issued HMAC-signed admin session token
  const sessionUser = verifyAdminSessionToken(token);
  if (sessionUser) {
    (req as any).adminUser = sessionUser;
    return next();
  }

  // 2. Verify real Supabase Auth JWT with Supabase Auth server
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase.auth.getUser(token);
      if (!error && data?.user) {
        if (isAuthorizedSupabaseAdminUser(data.user)) {
          (req as any).adminUser = {
            email: data.user.email || getExpectedAdminEmail(),
            role: 'admin',
            id: data.user.id,
          };
          return next();
        }
        return res.status(403).json({
          success: false,
          message: 'Forbidden: Admin authorization required for this action',
        });
      }
    } catch (err) {
      console.warn('[Admin Auth] Supabase token verification error:', err);
    }
  }

  return res.status(401).json({ success: false, message: 'Unauthorized: Invalid or expired admin token' });
};

// Global CORS & security headers for all requests (allows live custom domains, web apps & preview environments)
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept, Origin');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
});

// Ensure all /api requests default to application/json
app.use('/api', (_req, res, next) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  next();
});

// Explicit technical SEO endpoints for robots.txt and sitemap.xml
app.get('/robots.txt', (_req, res) => {
  const robotsPath = path.join(process.cwd(), 'public', 'robots.txt');
  res.type('text/plain; charset=utf-8');
  res.sendFile(robotsPath);
});

app.get('/sitemap.xml', (_req, res) => {
  const sitemapPath = path.join(process.cwd(), 'public', 'sitemap.xml');
  res.type('application/xml; charset=utf-8');
  res.sendFile(sitemapPath);
});

// Explicit route for brochure PDF downloads & inline viewing with full HTTP range support
const brochurePdfHandler = (_req: express.Request, res: express.Response) => {
  const brochurePath = path.join(process.cwd(), 'public', 'Digital_Marketing_Course_Brochure.pdf');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="Digital Marketing Course Brochure.pdf"');
  res.setHeader('Accept-Ranges', 'bytes');
  res.sendFile(brochurePath, {
    acceptRanges: true,
  });
};

app.get('/Digital%20Marketing%20Course%20Brochure.pdf', brochurePdfHandler);
app.get('/Digital Marketing Course Brochure.pdf', brochurePdfHandler);
app.get('/Digital_Marketing_Course_Brochure.pdf', brochurePdfHandler);
app.get('/brochure.pdf', brochurePdfHandler);
app.get('/assets/aistudio/Digital_Marketing_Course_Brochure__ab42c061.pdf', brochurePdfHandler);
app.get('/api/brochure', brochurePdfHandler);

// Serve uploaded website images & logo securely in both dev and production
app.use(
  '/uploads/site-media',
  express.static(SITE_MEDIA_UPLOAD_DIR, {
    dotfiles: 'deny',
    index: false,
    fallthrough: true,
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }),
  (_req, res) => {
    res.status(404).end();
  }
);

// Dedicated admin-only upload route for Images & Banners (20 MB JSON limit for base64 images up to 10 MB)
const siteMediaUploadJsonParser = express.json({ limit: '20mb' });
app.post(
  '/api/admin/site-media/upload',
  (req, res, next) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    siteMediaUploadJsonParser(req, res, (err: any) => {
      if (err) {
        const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
        return res.status(isTooLarge ? 413 : 400).json({
          success: false,
          message: isTooLarge
            ? 'Image payload exceeds the 10 MB maximum file size.'
            : 'Invalid JSON upload payload.',
        });
      }
      next();
    });
  },
  requireAdminAuth,
  async (req, res) => {
    try {
      const { slotId, imageData } = req.body || {};
      const bearerToken = extractBearerToken(req);
      const result = await saveUploadedSiteMedia(slotId, imageData, bearerToken);
      const media = await getPublicSiteMedia();
      return res.status(200).json({
        success: true,
        slotId,
        url: result.url,
        updatedAt: result.updatedAt,
        storage: result.storage,
        media,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        message: err?.message || 'Failed to upload image.',
      });
    }
  }
);

// Dedicated admin-only upload route for Webinar Masterclass poster images (20 MB JSON limit)
app.post(
  '/api/admin/webinars/upload-image',
  (req, res, next) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    siteMediaUploadJsonParser(req, res, (err: any) => {
      if (err) {
        const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
        return res.status(isTooLarge ? 413 : 400).json({
          success: false,
          message: isTooLarge
            ? 'Image payload exceeds the 10 MB maximum file size.'
            : 'Invalid JSON upload payload.',
        });
      }
      next();
    });
  },
  requireAdminAuth,
  async (req, res) => {
    try {
      const { imageData } = req.body || {};
      const bearerToken = extractBearerToken(req);
      const result = await saveUploadedWebinarImage(imageData, bearerToken);
      return res.status(200).json({
        success: true,
        url: result.url,
        updatedAt: result.updatedAt,
        storage: result.storage,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        message: err?.message || 'Failed to upload webinar image.',
      });
    }
  }
);

// Dedicated admin-only upload route for Blog Featured images (20 MB JSON limit)
app.post(
  '/api/admin/blogs/upload-image',
  (req, res, next) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    siteMediaUploadJsonParser(req, res, (err: any) => {
      if (err) {
        const isTooLarge = err?.type === 'entity.too.large' || err?.status === 413;
        return res.status(isTooLarge ? 413 : 400).json({
          success: false,
          message: isTooLarge
            ? 'Image payload exceeds the 10 MB maximum file size.'
            : 'Invalid JSON upload payload.',
        });
      }
      next();
    });
  },
  requireAdminAuth,
  async (req, res) => {
    try {
      const { imageData } = req.body || {};
      const bearerToken = extractBearerToken(req);
      const result = await saveUploadedBlogImage(imageData, bearerToken);
      return res.status(200).json({
        success: true,
        url: result.url,
        updatedAt: result.updatedAt,
        storage: result.storage,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        message: err?.message || 'Failed to upload blog image.',
      });
    }
  }
);

app.use(
  express.json({
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Health Check
app.get('/api/health', async (_req, res) => {
  const supabaseHealth = await checkSupabaseHealth();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    supabaseConnected: supabaseHealth.connected,
    supabaseConfigured: supabaseHealth.configured,
    razorpayConfigured: isRazorpayConfigured(),
  });
});

// Config Status Endpoint
app.get('/api/webinars/config-status', async (_req, res) => {
  const supabaseHealth = await checkSupabaseHealth();
  res.status(200).json({
    supabaseConnected: supabaseHealth.connected,
    supabaseConfigured: supabaseHealth.configured,
    supabaseUrl: supabaseHealth.url,
    supabaseError: supabaseHealth.error || null,
    fallbackModeActive: !supabaseHealth.connected,
    razorpayConfigured: isRazorpayConfigured(),
    razorpayVerificationConfigured: hasRazorpayKeySecret(),
    webhookConfigured: isWebhookConfigured(),
    razorpayKeyId: isRazorpayConfigured() ? getRazorpayKeyId() : null,
  });
});

function formatWebinarSchedule(
  webinar?: ServerWebinarRecord | null,
  fallbackDate?: string,
  fallbackTime?: string,
  fallbackDuration?: string
) {
  let date = (webinar?.display_date || webinar?.date || '').trim();
  let time = (webinar?.display_time || (webinar as any)?.time || '').trim();
  const durationMinutes = Number(webinar?.duration_minutes) || 60;
  const duration = ((webinar as any)?.duration || fallbackDuration || `${durationMinutes} mins`).trim();

  if ((!date || !time) && webinar?.start_datetime) {
    try {
      const d = new Date(webinar.start_datetime);
      if (!Number.isNaN(d.getTime())) {
        if (!date) {
          date = d.toLocaleDateString('en-IN', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'Asia/Kolkata',
          });
        }
        if (!time) {
          time =
            d.toLocaleTimeString('en-IN', {
              hour: 'numeric',
              minute: '2-digit',
              hour12: true,
              timeZone: 'Asia/Kolkata',
            }) + ' IST';
        }
      }
    } catch {
      // keep fallbacks
    }
  }

  return {
    date: date || (fallbackDate || '').trim() || 'Upcoming Live Masterclass',
    time: time || (fallbackTime || '').trim() || '6:00 PM IST',
    duration,
    durationMinutes,
    startDatetime: webinar?.start_datetime || null,
  };
}

function extractDbWebinarEmailFields(webinar?: ServerWebinarRecord | null) {
  const w = (webinar || {}) as Record<string, any>;
  const normalizeList = (val: unknown): string[] | undefined => {
    if (Array.isArray(val)) {
      const items = val
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            const obj = item as Record<string, any>;
            const title = String(obj.title || obj.name || obj.module || '').trim();
            const desc = String(obj.description || obj.summary || obj.topics || '').trim();
            if (title && desc) return `${title} — ${desc}`;
            return title || desc;
          }
          return '';
        })
        .filter(Boolean);
      return items.length > 0 ? items : undefined;
    }
    if (typeof val === 'string' && val.trim()) {
      const items = val
        .split(/\r?\n|;|•/)
        .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter(Boolean);
      return items.length > 0 ? items : undefined;
    }
    return undefined;
  };

  const durationMinutes =
    typeof w.duration_minutes === 'number' &&
    Number.isFinite(w.duration_minutes) &&
    w.duration_minutes > 0
      ? w.duration_minutes
      : undefined;

  return {
    webinarDescription: typeof w.description === 'string' ? w.description : '',
    host: typeof w.host === 'string' && w.host.trim() ? w.host.trim() : undefined,
    venue:
      (typeof w.venue === 'string' && w.venue.trim() ? w.venue.trim() : undefined) ||
      (typeof w.location === 'string' && w.location.trim() ? w.location.trim() : undefined),
    classroomAddress:
      (typeof w.classroom_address === 'string' && w.classroom_address.trim()
        ? w.classroom_address.trim()
        : undefined) ||
      (typeof w.venue_address === 'string' && w.venue_address.trim()
        ? w.venue_address.trim()
        : undefined) ||
      (typeof w.address === 'string' && w.address.trim() ? w.address.trim() : undefined),
    weeklySchedule:
      (typeof w.weekly_schedule === 'string' && w.weekly_schedule.trim()
        ? w.weekly_schedule.trim()
        : undefined) ||
      (typeof w.class_schedule === 'string' && w.class_schedule.trim()
        ? w.class_schedule.trim()
        : undefined) ||
      (typeof w.batch_schedule === 'string' && w.batch_schedule.trim()
        ? w.batch_schedule.trim()
        : undefined) ||
      (typeof w.schedule === 'string' && w.schedule.trim() ? w.schedule.trim() : undefined),
    syllabusModules:
      normalizeList(w.syllabus) ||
      normalizeList(w.modules) ||
      normalizeList(w.course_modules) ||
      normalizeList(w.curriculum) ||
      normalizeList(w.what_you_will_explore),
    learningOutcomes:
      normalizeList(w.what_you_will_learn) || normalizeList(w.key_takeaways),
    instructions:
      (typeof w.joining_instructions === 'string' && w.joining_instructions.trim()
        ? w.joining_instructions.trim()
        : undefined) ||
      (typeof w.student_instructions === 'string' && w.student_instructions.trim()
        ? w.student_instructions.trim()
        : undefined) ||
      (typeof w.instructions === 'string' && w.instructions.trim()
        ? w.instructions.trim()
        : undefined),
    date: (w.display_date || w.date || '').toString().trim() || undefined,
    time: (w.display_time || w.time || '').toString().trim() || undefined,
    duration: typeof w.duration === 'string' && w.duration.trim() ? w.duration.trim() : undefined,
    durationMinutes,
    startDatetime: w.start_datetime || null,
    meetingUrl:
      typeof w.meeting_url === 'string' && w.meeting_url.trim()
        ? w.meeting_url.trim()
        : undefined,
    whatsappGroupUrl:
      typeof w.whatsapp_group_url === 'string' && w.whatsapp_group_url.trim()
        ? w.whatsapp_group_url.trim()
        : undefined,
  };
}

function getSupabaseEdgeBaseUrl(): string {
  return (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    'https://cxeztssvgaeytdljoned.supabase.co'
  )
    .trim()
    .replace(/\/+$/, '');
}

function getSupabasePublicApiKey(): string {
  return (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    'sb_publishable_sO0rnN9MJzQmBiq-Lm6p3w_EAYKjVOb'
  ).trim();
}

async function verifyPaymentViaSupabaseEdgeFunction(payload: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  expected_order_id?: string;
  expected_amount_paise?: number;
  registrationId?: string;
  webinarId?: string;
  amount?: number;
}): Promise<{
  available: boolean;
  verified: boolean;
  paidAmountPaise?: number;
  code?: string;
  message?: string;
}> {
  try {
    const edgeUrl = `${getSupabaseEdgeBaseUrl()}/functions/v1/verify-razorpay-payment`;
    const publicApiKey = getSupabasePublicApiKey();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (publicApiKey) {
      headers.apikey = publicApiKey;
    }

    const res = await fetch(edgeUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers,
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => null);

    // 404 (not deployed), 401/403 (JWT gate), or 5xx (missing secret / transient error)
    // mean the verification endpoint itself is unavailable — NOT an invalid payment signature.
    if (res.status === 404 || res.status === 401 || res.status === 403 || res.status >= 500) {
      console.warn(
        `[Server] Supabase verify-razorpay-payment edge unavailable (HTTP ${res.status}):`,
        data?.message || data?.code || res.statusText
      );
      return {
        available: false,
        verified: false,
        code: res.status === 404 ? 'EDGE_FUNCTION_NOT_DEPLOYED' : data?.code || 'VERIFICATION_UNAVAILABLE',
        message: data?.message,
      };
    }

    if (res.ok && data?.success && data?.verified !== false) {
      return {
        available: true,
        verified: true,
        paidAmountPaise: typeof data?.amount === 'number' ? data.amount : undefined,
      };
    }

    return {
      available: true,
      verified: false,
      code: data?.code || 'INVALID_SIGNATURE',
      message: data?.message || 'Payment verification failed. Invalid transaction signature.',
    };
  } catch (err: any) {
    console.warn('[Server] Supabase verify-razorpay-payment edge check notice:', err?.message || err);
    return { available: false, verified: false, code: 'EDGE_UNREACHABLE' };
  }
}

// List all active webinars with updated capacity & details
app.get('/api/webinars/list', async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const list = await getAllWebinars();
    res.status(200).json({ success: true, webinars: list });
  } catch (err: any) {
    res.status(500).json({ success: false, message: 'Could not load webinars' });
  }
});

/**
 * CONTACT FORM SUBMISSION (Supabase contact_submissions)
 */
app.post('/api/forms/contact', async (req, res) => {
  try {
    const { fullName, email, phone, subject, message, honeypot } = req.body;

    if (honeypot && String(honeypot).trim() !== '') {
      return res.status(400).json({ success: false, message: 'Spam detected. Submission blocked.' });
    }

    if (!fullName?.trim() || !email?.trim() || !phone?.trim() || (!message?.trim() && !subject?.trim())) {
      return res.status(400).json({ success: false, message: 'Please fill in all required fields.' });
    }

    const formattedMessage = subject?.trim()
      ? `Subject: ${subject.trim()}\n\n${(message || '').trim()}`
      : (message || '').trim();

    const result = await saveContactSubmission({
      fullName: fullName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      message: formattedMessage,
    });

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: result.error || 'Failed to record your submission in the database.',
      });
    }

    return res.json({
      success: true,
      message: 'Thank you! Your inquiry has been sent to CBM Academy. Our team will get back to you within 24 hours.',
      id: result.id,
    });
  } catch (error: any) {
    console.error('API /api/forms/contact error:', error);
    return res.status(500).json({
      success: false,
      message: error?.message || 'Server error processing contact inquiry.',
    });
  }
});

/**
 * COURSE APPLICATION FORM SUBMISSION (Supabase form_submissions)
 */
app.post('/api/forms/apply', async (req, res) => {
  try {
    const {
      Name,
      Email,
      Phone,
      Course,
      Message,
      fullName,
      email,
      phone,
      qualification,
      course,
      message,
      honeypot,
    } = req.body;

    if (honeypot && String(honeypot).trim() !== '') {
      return res.status(400).json({ success: false, message: 'Spam detected. Submission blocked.' });
    }

    const candidateName = (Name || fullName || '').trim();
    const candidateEmail = (Email || email || '').trim();
    const candidatePhone = (Phone || phone || '').trim();
    const candidateCourse = (Course || course || '').trim();
    const candidateMessage = (
      Message ||
      (qualification
        ? `Qualification: ${String(qualification).trim()}${message?.trim() ? `\nApplicant Note: ${message.trim()}` : ''}`
        : (message || 'Course Application'))
    ).trim();

    if (!candidateName || !candidateEmail || !candidatePhone || !candidateCourse) {
      return res.status(400).json({ success: false, message: 'Please fill in all required fields.' });
    }

    const result = await saveFormSubmission({
      Name: candidateName,
      Email: candidateEmail,
      Phone: candidatePhone,
      Course: candidateCourse,
      Message: candidateMessage,
    });

    if (!result.success) {
      return res.status(500).json({
        success: false,
        message: result.error || 'Failed to record your application in the database.',
      });
    }

    return res.json({
      success: true,
      message: 'Thank you! Your application has been sent to CBM Academy. Our admissions team will contact you within 24 hours.',
      id: result.id,
    });
  } catch (error: any) {
    console.error('API /api/forms/apply error:', error);
    return res.status(500).json({
      success: false,
      message: error?.message || 'Server error processing application submission.',
    });
  }
});

/**
 * BROCHURE DOWNLOAD FORM SUBMISSION (Supabase form_submissions & contact_submissions)
 */
app.post('/api/forms/brochure', async (req, res) => {
  try {
    const {
      studentName,
      Name,
      fullName,
      email,
      Email,
      phone,
      Phone,
      honeypot,
    } = req.body;

    if (honeypot && String(honeypot).trim() !== '') {
      return res.status(400).json({ success: false, message: 'Spam detected. Submission blocked.' });
    }

    const candidateName = (studentName || Name || fullName || '').trim();
    const candidateEmail = (email || Email || '').trim();
    const candidatePhone = (phone || Phone || '').trim();

    if (!candidateName || !candidateEmail || !candidatePhone) {
      return res.status(400).json({ success: false, message: 'Please provide student name, email, and phone number.' });
    }

    const formResult = await saveFormSubmission({
      Name: candidateName,
      Email: candidateEmail,
      Phone: candidatePhone,
      Course: '2026 Course Brochure',
      Message: 'Student requested 2026 Course Brochure download',
    });

    // Also sync to contact_submissions
    await saveContactSubmission({
      fullName: candidateName,
      email: candidateEmail,
      phone: candidatePhone,
      message: 'Student requested 2026 Course Brochure download',
    }).catch(() => {});

    if (!formResult.success) {
      return res.status(500).json({
        success: false,
        message: formResult.error || 'Failed to record brochure request in the database.',
      });
    }

    return res.json({
      success: true,
      message: 'Brochure details saved successfully.',
      id: formResult.id,
    });
  } catch (error: any) {
    console.error('API /api/forms/brochure error:', error);
    return res.status(500).json({
      success: false,
      message: error?.message || 'Server error processing brochure request.',
    });
  }
});

const SUBMISSION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidSubmissionUuid(value: unknown): value is string {
  return typeof value === 'string' && SUBMISSION_UUID_RE.test(value.trim());
}

function parseFreeConfirmationEdgeResponse(edgeData: any): {
  sent: boolean;
  duplicatePrevented: boolean;
  messageId?: string;
  error?: string;
} {
  const duplicatePrevented = Boolean(
    edgeData?.duplicatePrevented ||
      edgeData?.emailConfirmationDuplicatePrevented ||
      edgeData?.alreadySent ||
      edgeData?.duplicate ||
      edgeData?.status === 'duplicate_prevented'
  );
  const sent =
    edgeData?.emailConfirmationSent === true ||
    edgeData?.sent === true ||
    duplicatePrevented ||
    (edgeData?.success === true &&
      edgeData?.emailConfirmationSent !== false &&
      edgeData?.sent !== false);

  return {
    sent,
    duplicatePrevented,
    messageId: edgeData?.emailConfirmationId || edgeData?.messageId || edgeData?.id,
    error: edgeData?.emailError || edgeData?.error || (sent ? undefined : edgeData?.message),
  };
}

async function extractSupabaseInvokeErrorMessage(edgeErr: any): Promise<string> {
  let errMsg = edgeErr?.message || 'Supabase Edge Function invocation failed.';
  try {
    const ctx = edgeErr?.context;
    if (ctx && typeof ctx.json === 'function') {
      const errBody = await ctx.json().catch(() => null);
      if (errBody?.emailError || errBody?.error || errBody?.message) {
        errMsg = String(errBody.emailError || errBody.error || errBody.message);
      }
    } else if (ctx && typeof ctx.text === 'function') {
      const errText = await ctx.text().catch(() => '');
      if (errText) errMsg = errText.slice(0, 300);
    }
  } catch {
    // Keep fallback errMsg
  }
  return errMsg;
}

async function invokeFreeWebinarConfirmationFunction(registrationId: string): Promise<{
  sent: boolean;
  duplicatePrevented?: boolean;
  messageId?: string;
  error?: string;
}> {
  const cleanRegistrationId = String(registrationId || '').trim();
  if (!isValidSubmissionUuid(cleanRegistrationId)) {
    const errMsg = cleanRegistrationId
      ? `Invalid registration UUID (${cleanRegistrationId}); expected website_submissions.id UUID.`
      : 'Missing saved website_submissions.id UUID.';
    console.error('[Server] Refusing to invoke send-free-webinar-confirmation without valid UUID:', {
      receivedRegistrationId: cleanRegistrationId || null,
    });
    return { sent: false, error: errMsg };
  }

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data: edgeData, error: edgeErr } = await supabase.functions.invoke(
        'send-free-webinar-confirmation',
        {
          body: { registrationId: cleanRegistrationId },
        }
      );

      if (!edgeErr) {
        const parsed = parseFreeConfirmationEdgeResponse(edgeData);
        if (parsed.sent) {
          return parsed;
        }
        console.error('[Server] send-free-webinar-confirmation returned unsent response:', {
          registrationId: cleanRegistrationId,
          response: edgeData,
        });
        return {
          sent: false,
          error: parsed.error || 'Confirmation email was not accepted by the email service.',
        };
      }

      const errMsg = await extractSupabaseInvokeErrorMessage(edgeErr);
      console.error('[Server] send-free-webinar-confirmation invoke error:', {
        registrationId: cleanRegistrationId,
        error: errMsg,
      });
      return { sent: false, error: errMsg };
    } catch (err: any) {
      const errMsg = err?.message || 'Supabase Edge Function request failed.';
      console.error('[Server] send-free-webinar-confirmation invoke exception:', {
        registrationId: cleanRegistrationId,
        error: errMsg,
      });
      return { sent: false, error: errMsg };
    }
  }

  // Fallback direct HTTP call if Supabase server client is unavailable
  try {
    const edgeUrl = `${getSupabaseEdgeBaseUrl()}/functions/v1/send-free-webinar-confirmation`;
    const publicApiKey = getSupabasePublicApiKey();
    const edgeHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (publicApiKey) {
      edgeHeaders.apikey = publicApiKey;
    }
    const edgeRes = await fetch(edgeUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: edgeHeaders,
      body: JSON.stringify({ registrationId: cleanRegistrationId }),
    });
    const edgeData = await edgeRes.json().catch(() => null);
    if (edgeRes.ok) {
      const parsed = parseFreeConfirmationEdgeResponse(edgeData);
      if (parsed.sent) {
        return parsed;
      }
      console.error('[Server] send-free-webinar-confirmation HTTP response unsent:', {
        registrationId: cleanRegistrationId,
        status: edgeRes.status,
        response: edgeData,
      });
      return {
        sent: false,
        error: parsed.error || `Free confirmation edge function returned HTTP ${edgeRes.status}`,
      };
    }
    const errMsg =
      edgeData?.emailError ||
      edgeData?.error ||
      edgeData?.message ||
      `Free confirmation edge function returned HTTP ${edgeRes.status}`;
    console.error('[Server] send-free-webinar-confirmation HTTP error:', {
      registrationId: cleanRegistrationId,
      status: edgeRes.status,
      error: errMsg,
    });
    return { sent: false, error: errMsg };
  } catch (edgeErr: any) {
    console.error('[Server] send-free-webinar-confirmation fetch exception:', {
      registrationId: cleanRegistrationId,
      error: edgeErr?.message || String(edgeErr),
    });
    return {
      sent: false,
      error: edgeErr?.message || 'Confirmation email service temporarily unavailable',
    };
  }
}

/**
 * 1. FREE WEBINAR REGISTRATION
 */
app.post('/api/webinars/register-free', async (req, res) => {
  try {
    const {
      webinarId,
      fullName,
      email,
      whatsappNumber,
      phone,
      role,
      experienceLevel,
      companyOrCollege,
      learningGoal,
      emailRemindersConsent,
      whatsappUpdatesConsent,
      message,
    } = req.body;

    const contactPhone = (whatsappNumber || phone || '').trim();

    // Validation
    if (!fullName?.trim() || !email?.trim() || !contactPhone || !webinarId) {
      return res.status(400).json({
        success: false,
        message: 'Please fill in all required fields (Name, Email, WhatsApp number).',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }

    const phoneDigits = contactPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid WhatsApp number (minimum 10 digits).',
      });
    }

    const webinar: ServerWebinarRecord = (await getWebinarById(webinarId)) || {
      id: webinarId,
      title: req.body.webinarTitle || 'CBM Academy Webinar',
      description: '',
      price: 0,
      duration_minutes: 60,
      capacity: 150,
      status: 'published',
      timezone: 'Asia/Kolkata',
      start_datetime: new Date().toISOString(),
      meeting_url: null,
      whatsapp_group_url: null,
    };

    // Capacity check
    if (typeof webinar.capacity === 'number' && webinar.capacity > 0) {
      const currentCount = await getWebinarRegistrationCount(webinarId);
      if (currentCount >= webinar.capacity) {
        return res.status(400).json({
          success: false,
          code: 'CAPACITY_REACHED',
          message: 'Registration Closed: This webinar has reached maximum capacity.',
        });
      }
    }

    const schedule = formatWebinarSchedule(
      webinar,
      req.body.date,
      req.body.time,
      req.body.duration
    );
    const dbEmailFields = extractDbWebinarEmailFields(webinar);

    const dispatchFreeConfirmation = async (
      details: WebinarEmailDetails,
      submissionId?: string,
      regId?: string
    ): Promise<{
      sent: boolean;
      messageId?: string;
      duplicatePrevented?: boolean;
      error?: string;
    }> => {
      const targetSubmissionId = isValidSubmissionUuid(submissionId) ? submissionId.trim() : '';
      const trackingId = targetSubmissionId || (regId || '').trim() || undefined;

      // Primary: Invoke deployed Supabase Edge Function with the actual saved website_submissions.id UUID
      if (targetSubmissionId) {
        const edgeRes = await invokeFreeWebinarConfirmationFunction(targetSubmissionId);
        if (edgeRes.sent) {
          if (trackingId && !edgeRes.duplicatePrevented) {
            await markConfirmationEmailSent(trackingId);
          }
          return {
            sent: true,
            messageId: edgeRes.messageId,
            duplicatePrevented: Boolean(edgeRes.duplicatePrevented),
          };
        }
        console.error('[Server] Free confirmation email via send-free-webinar-confirmation failed:', {
          registrationId: targetSubmissionId,
          reference: details.registrationReference,
          recipientEmail: details.recipientEmail,
          error: edgeRes.error || 'Unknown error',
        });
        return {
          sent: false,
          error: edgeRes.error || 'Confirmation email could not be delivered yet.',
        };
      }

      // Fallback only when no website_submissions UUID was persisted (e.g. offline local dev)
      const hasLocalResend = Boolean(
        (process.env.RESEND_API_KEY || '').trim() && (process.env.RESEND_FROM_EMAIL || '').trim()
      );
      if (hasLocalResend) {
        try {
          const emailRes = await sendWebinarConfirmationEmail(details);
          if (emailRes.success) {
            if (trackingId && emailRes.status !== 'duplicate_prevented') {
              await markConfirmationEmailSent(trackingId);
            }
            return {
              sent: true,
              messageId: emailRes.messageId,
              duplicatePrevented: emailRes.status === 'duplicate_prevented',
            };
          }
          return { sent: false, error: emailRes.message || 'Resend delivery failed' };
        } catch (err: any) {
          return { sent: false, error: err?.message || 'Resend dispatch exception' };
        }
      }

      return {
        sent: false,
        error: 'Registration saved, but website_submissions UUID was unavailable for confirmation email.',
      };
    };

    // Check duplicate registration (prevents duplicate registrations & allows safe retry if email previously failed)
    const existing = await checkExistingRegistration(email, webinarId);
    if (existing.exists) {
      const existingRec = existing.record as any;
      const existingSubmissionId = isValidSubmissionUuid(existingRec?.submission_id)
        ? existingRec.submission_id.trim()
        : isValidSubmissionUuid(existingRec?.id)
          ? existingRec.id.trim()
          : undefined;
      const existingId =
        existingSubmissionId || (existingRec?.id ? String(existingRec.id) : undefined);
      const existingRef = existingRec?.payment_reference || 'CBM-REGISTERED';
      const existingEmailDetails: WebinarEmailDetails = {
        recipientEmail: (existingRec?.email || email).trim().toLowerCase(),
        recipientName: (existingRec?.full_name || fullName).trim(),
        recipientPhone: contactPhone || existingRec?.whatsapp_number || existingRec?.phone || '',
        webinarId: webinar.id,
        webinarTitle: webinar.title,
        ...dbEmailFields,
        date: dbEmailFields.date || schedule.date,
        time: dbEmailFields.time || schedule.time,
        duration: dbEmailFields.duration || schedule.duration,
        durationMinutes: dbEmailFields.durationMinutes || schedule.durationMinutes,
        startDatetime: dbEmailFields.startDatetime || schedule.startDatetime,
        registrationType: 'free',
        amount: 0,
        registrationId: existingId,
        registrationReference: existingRef,
      };

      let emailSent = Boolean(existingRec?.confirmation_email_sent_at);
      let emailDuplicatePrevented = emailSent;
      let emailError: string | undefined;

      // Only send if not previously accepted by Resend (safe retry on earlier failure)
      if (!emailSent) {
        const retryResult = await dispatchFreeConfirmation(
          existingEmailDetails,
          existingSubmissionId,
          existingId
        );
        emailSent = retryResult.sent;
        emailDuplicatePrevented = Boolean(retryResult.duplicatePrevented);
        emailError = retryResult.error;
      }

      return res.status(200).json({
        success: true,
        alreadyRegistered: true,
        registrationId: existingId,
        ...(existingSubmissionId ? { submissionId: existingSubmissionId } : {}),
        reference: existingRef,
        webinarTitle: webinar.title,
        date: schedule.date,
        time: schedule.time,
        duration: schedule.duration,
        meetingUrl: webinar.meeting_url || null,
        whatsappGroupUrl: webinar.whatsapp_group_url || null,
        calendarUrl: generateGoogleCalendarUrl(
          webinar.title,
          webinar.description || '',
          schedule.date,
          schedule.time,
          schedule.durationMinutes,
          webinar.meeting_url || undefined,
          schedule.startDatetime
        ),
        whatsappConfirmationUrl: buildWhatsAppConfirmationUrl(existingEmailDetails, 'academy'),
        whatsappSupportNumber: '+91 92115 83150',
        emailConfirmationSent: emailSent,
        ...(emailDuplicatePrevented ? { emailConfirmationDuplicatePrevented: true } : {}),
        ...(emailError ? { emailConfirmationError: emailError, retryAllowed: true } : {}),
        remindersScheduled: ['24h_before', '1h_before', '15m_before'],
        postWebinarFollowupScheduled: true,
        message: emailSent
          ? 'You are already registered for this webinar! Your confirmation and joining details are in your inbox.'
          : 'Your registration is saved! Confirmation email delivery is pending — you can safely retry sending it.',
      });
    }

    const emailConsent = emailRemindersConsent !== false;
    const whatsappConsent = whatsappUpdatesConsent !== false;

    // 1. Save registration to Supabase first
    const saved = await saveWebinarRegistration({
      webinar_id: webinar.id,
      webinar_title: webinar.title,
      full_name: fullName.trim(),
      email: email.trim().toLowerCase(),
      whatsapp_number: contactPhone,
      phone: contactPhone,
      role: (role as WebinarAttendeeRole) || 'Student',
      experience_level: (experienceLevel as WebinarExperienceLevel) || 'Beginner',
      company_or_college: companyOrCollege?.trim() || null,
      learning_goal: learningGoal?.trim() || message?.trim() || null,
      email_reminders_consent: emailConsent,
      whatsapp_updates_consent: whatsappConsent,
      registration_type: 'free',
      amount: 0,
      currency: 'INR',
      payment_status: 'not_required',
      registration_status: 'approved',
    });

    const actualRegistrationId = saved.submissionId || saved.id;

    // 2. Retrieve student's saved name & email and populate complete dynamic webinar details
    const savedRecord = (await getRegistrationByIdOrRef(actualRegistrationId)) || null;
    const studentEmail = (savedRecord?.email || email).trim().toLowerCase();
    const studentName = (savedRecord?.full_name || fullName).trim();

    const confirmationDetails: WebinarEmailDetails = {
      recipientEmail: studentEmail,
      recipientName: studentName,
      recipientPhone: contactPhone || savedRecord?.whatsapp_number || savedRecord?.phone || '',
      webinarId: webinar.id,
      webinarTitle: webinar.title,
      ...dbEmailFields,
      date: dbEmailFields.date || schedule.date,
      time: dbEmailFields.time || schedule.time,
      duration: dbEmailFields.duration || schedule.duration,
      durationMinutes: dbEmailFields.durationMinutes || schedule.durationMinutes,
      startDatetime: dbEmailFields.startDatetime || schedule.startDatetime,
      registrationType: 'free',
      amount: 0,
      registrationId: actualRegistrationId,
      registrationReference: saved.reference,
    };

    // 3. Automatically invoke deployed send-free-webinar-confirmation Edge Function with website_submissions.id
    const emailPromise = dispatchFreeConfirmation(
      confirmationDetails,
      saved.submissionId,
      actualRegistrationId
    );

    const waPromise = whatsappConsent
      ? sendWhatsAppNotification(confirmationDetails, 'confirmation')
          .then(async (waRes) => {
            if (waRes.dispatched) {
              await markWhatsAppConfirmationSent(actualRegistrationId);
            }
            return waRes;
          })
          .catch(() => ({
            success: true,
            dispatched: false,
            whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
            message: 'WhatsApp confirmation link ready.',
          }))
      : Promise.resolve({
          success: true,
          dispatched: false,
          whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
          message: 'WhatsApp updates opted out.',
        });

    const [emailResult, waResult] = await Promise.race([
      Promise.all([emailPromise, waPromise]),
      new Promise<
        [
          { sent: boolean; messageId?: string; duplicatePrevented?: boolean; error?: string },
          { dispatched: boolean; whatsappUrl: string },
        ]
      >((resolve) =>
        setTimeout(
          () =>
            resolve([
              { sent: false, error: 'Confirmation email timed out awaiting response' },
              {
                dispatched: false,
                whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
              },
            ]),
          10000
        )
      ),
    ]);

    return res.status(200).json({
      success: true,
      registrationId: actualRegistrationId,
      ...(saved.submissionId ? { submissionId: saved.submissionId } : {}),
      reference: saved.reference,
      webinarTitle: webinar.title,
      date: schedule.date,
      time: schedule.time,
      duration: schedule.duration,
      meetingUrl: webinar.meeting_url || null,
      whatsappGroupUrl: webinar.whatsapp_group_url || null,
      calendarUrl: generateGoogleCalendarUrl(
        webinar.title,
        webinar.description || '',
        schedule.date,
        schedule.time,
        schedule.durationMinutes,
        webinar.meeting_url || undefined,
        schedule.startDatetime
      ),
      whatsappConfirmationUrl: waResult.whatsappUrl,
      whatsappSupportNumber: '+91 92115 83150',
      emailConfirmationSent: Boolean(emailResult?.sent),
      ...(emailResult?.messageId ? { emailConfirmationId: emailResult.messageId } : {}),
      ...(emailResult?.duplicatePrevented ? { emailConfirmationDuplicatePrevented: true } : {}),
      ...(!emailResult?.sent
        ? {
            emailConfirmationError:
              emailResult?.error || 'Confirmation email could not be delivered yet.',
            retryAllowed: true,
          }
        : {}),
      whatsappConfirmationDispatched: Boolean(waResult?.dispatched),
      remindersScheduled: emailConsent ? ['24h_before', '1h_before', '15m_before'] : [],
      postWebinarFollowupScheduled: emailConsent,
      message: emailResult?.sent
        ? 'Registration Confirmed! Confirmation email and joining details have been sent.'
        : 'Registration Confirmed! Your seat is saved, and you can retry sending the confirmation email.',
    });
  } catch (error: any) {
    console.error('[Server] Free registration error:', error);
    return res.status(500).json({
      success: false,
      message: 'Something went wrong while completing your registration. Please try again.',
    });
  }
});

/**
 * 1B. SAFE RETRY FOR FREE WEBINAR CONFIRMATION EMAIL (Independent of Razorpay)
 */
app.post('/api/webinars/retry-confirmation-email', async (req, res) => {
  try {
    const { registrationId, reference, email, webinarId, fullName, phone, webinarTitle, date, time, duration } =
      req.body || {};

    const cleanRegId = typeof registrationId === 'string' ? registrationId.trim() : '';
    const cleanRef = typeof reference === 'string' ? reference.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanWebinarId = typeof webinarId === 'string' ? webinarId.trim() : '';

    let reg =
      (cleanRegId ? await getRegistrationByIdOrRef(cleanRegId) : null) ||
      (cleanRef ? await getRegistrationByIdOrRef(cleanRef) : null);

    if (!reg && cleanEmail && cleanWebinarId) {
      const existing = await checkExistingRegistration(cleanEmail, cleanWebinarId);
      if (existing.exists && existing.record) {
        reg = existing.record as any;
      }
    }

    if (reg && reg.registration_type === 'paid') {
      return res.status(400).json({
        success: false,
        code: 'PAID_REGISTRATION_NOT_ELIGIBLE',
        message: 'Paid registration confirmations are handled only after Razorpay payment verification.',
      });
    }

    const resolvedWebinarId = reg?.webinar_id || cleanWebinarId;
    const webinar = resolvedWebinarId ? await getWebinarById(resolvedWebinarId) : null;
    if (webinar && Number(webinar.price) > 0) {
      return res.status(400).json({
        success: false,
        code: 'PAID_WEBINAR_REQUIRES_PAYMENT',
        message: 'Paid webinar confirmations are triggered only after Razorpay payment verification.',
      });
    }

    if (reg?.confirmation_email_sent_at) {
      return res.status(200).json({
        success: true,
        emailConfirmationSent: true,
        emailConfirmationDuplicatePrevented: true,
        message: 'Confirmation email has already been sent for this registration.',
      });
    }

    const recipientEmail = (reg?.email || cleanEmail || '').trim().toLowerCase();
    const recipientName = (reg?.full_name || fullName || '').trim();
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return res.status(400).json({
        success: false,
        message: 'A valid student email address is required to retry the confirmation email.',
      });
    }

    const schedule = formatWebinarSchedule(webinar, date, time, duration);
    const dbEmailFields = extractDbWebinarEmailFields(webinar);
    const finalRef =
      reg?.payment_reference || cleanRef || `CBM-WEB-2026-${Date.now().toString(36).slice(-5).toUpperCase()}`;

    const details: WebinarEmailDetails = {
      recipientEmail,
      recipientName,
      recipientPhone: (reg?.whatsapp_number || reg?.phone || phone || '').trim(),
      webinarId: resolvedWebinarId || 'free-webinar',
      webinarTitle: webinar?.title || reg?.webinar_title || webinarTitle || 'CBM Academy Webinar',
      ...dbEmailFields,
      date: dbEmailFields.date || schedule.date,
      time: dbEmailFields.time || schedule.time,
      duration: dbEmailFields.duration || schedule.duration,
      durationMinutes: dbEmailFields.durationMinutes || schedule.durationMinutes,
      startDatetime: dbEmailFields.startDatetime || schedule.startDatetime,
      registrationType: 'free',
      amount: 0,
      registrationId: reg?.id || cleanRegId || undefined,
      registrationReference: finalRef,
    };

    const actualSubmissionId =
      (isValidSubmissionUuid(reg?.submission_id) ? reg.submission_id.trim() : '') ||
      (isValidSubmissionUuid(reg?.id) ? reg.id.trim() : '') ||
      (isValidSubmissionUuid(cleanRegId) ? cleanRegId : '');

    // Primary: Invoke deployed send-free-webinar-confirmation Supabase Edge Function with website_submissions.id UUID
    if (actualSubmissionId) {
      const edgeResult = await invokeFreeWebinarConfirmationFunction(actualSubmissionId);
      if (edgeResult.sent) {
        if (!edgeResult.duplicatePrevented) {
          await markConfirmationEmailSent(actualSubmissionId);
        }
        return res.status(200).json({
          success: true,
          registrationId: actualSubmissionId,
          emailConfirmationSent: true,
          ...(edgeResult.messageId ? { emailConfirmationId: edgeResult.messageId } : {}),
          ...(edgeResult.duplicatePrevented
            ? { emailConfirmationDuplicatePrevented: true }
            : {}),
          message: 'Confirmation email sent successfully.',
        });
      }

      return res.status(200).json({
        success: true,
        registrationId: actualSubmissionId,
        emailConfirmationSent: false,
        emailConfirmationError:
          edgeResult.error || 'Confirmation email service unavailable.',
        retryAllowed: true,
        message: 'Could not deliver confirmation email yet. Your registration remains saved.',
      });
    }

    // Fallback only if no saved submission ID exists in DB and local Resend credentials are configured
    const hasLocalResend = Boolean(
      (process.env.RESEND_API_KEY || '').trim() && (process.env.RESEND_FROM_EMAIL || '').trim()
    );
    if (hasLocalResend) {
      const emailRes = await sendWebinarConfirmationEmail(details);
      if (emailRes.success) {
        return res.status(200).json({
          success: true,
          emailConfirmationSent: true,
          emailConfirmationId: emailRes.messageId,
          ...(emailRes.status === 'duplicate_prevented'
            ? { emailConfirmationDuplicatePrevented: true }
            : {}),
          message: 'Confirmation email sent successfully.',
        });
      }
      return res.status(200).json({
        success: true,
        emailConfirmationSent: false,
        emailConfirmationError: emailRes.message || 'Resend delivery failed',
        retryAllowed: true,
        message: 'Could not deliver confirmation email yet. Please try again shortly.',
      });
    }

    return res.status(200).json({
      success: true,
      emailConfirmationSent: false,
      emailConfirmationError: 'Registration ID could not be resolved for confirmation email.',
      retryAllowed: true,
      message: 'Could not deliver confirmation email yet. Your registration remains saved.',
    });
  } catch (error: any) {
    console.error('[Server] Retry confirmation email error:', error);
    return res.status(500).json({
      success: false,
      emailConfirmationSent: false,
      retryAllowed: true,
      message: 'Failed to retry confirmation email. Please try again.',
    });
  }
});

/**
 * 2. PAID WEBINAR: CREATE ORDER
 */
app.post('/api/webinars/create-order', async (req, res) => {
  try {
    const {
      webinarId,
      fullName,
      email,
      whatsappNumber,
      phone,
      role,
      experienceLevel,
      companyOrCollege,
      learningGoal,
      emailRemindersConsent,
      whatsappUpdatesConsent,
      message,
    } = req.body;

    const contactPhone = (whatsappNumber || phone || '').trim();

    if (!fullName?.trim() || !email?.trim() || !contactPhone || !webinarId) {
      return res.status(400).json({
        success: false,
        message: 'Please fill in all required fields (Name, Email, WhatsApp number).',
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }

    if (!isRazorpayConfigured()) {
      return res.status(503).json({
        success: false,
        code: 'RAZORPAY_NOT_CONFIGURED',
        message: 'Online payment gateway is not configured on the server. Please contact admissions.',
      });
    }

    const dbWebinar = await getWebinarById(webinarId);
    const parsePositiveInr = (val: unknown): number => {
      if (typeof val === 'number') {
        return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
      }
      const cleaned = String(val || '').replace(/[^0-9.]/g, '');
      const parsed = cleaned ? Number(cleaned) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
    };

    const requestedPrice = parsePositiveInr(req.body.price ?? req.body.amount ?? req.body.amountInINR);

    if (!dbWebinar) {
      return res.status(404).json({
        success: false,
        message: 'Selected webinar could not be found. Please refresh the page and try again.',
      });
    }

    const dbPrice = parsePositiveInr(dbWebinar.price);
    if (dbPrice <= 0) {
      return res.status(400).json({
        success: false,
        message: 'This webinar is free and does not require online payment.',
      });
    }

    if (requestedPrice > 0 && Math.abs(requestedPrice - dbPrice) > 0.01) {
      return res.status(400).json({
        success: false,
        code: 'PRICE_MISMATCH',
        message: `Webinar price has updated to ₹${dbPrice}. Please refresh the page and try again.`,
      });
    }

    const webinar: ServerWebinarRecord = dbWebinar;

    // Capacity check
    if (typeof webinar.capacity === 'number' && webinar.capacity > 0) {
      try {
        const currentCount = await getWebinarRegistrationCount(webinarId);
        if (currentCount >= webinar.capacity) {
          return res.status(400).json({
            success: false,
            code: 'CAPACITY_REACHED',
            message: 'Registration Closed: This webinar has reached maximum capacity.',
          });
        }
      } catch (countErr) {
        console.warn('[Server] Capacity check notice:', countErr);
      }
    }

    // Check if already paid
    try {
      const existing = await checkExistingRegistration(email, webinarId);
      if (existing.exists && existing.record?.payment_status === 'paid') {
        return res.status(400).json({
          success: false,
          code: 'ALREADY_PAID',
          message: 'You have already completed payment and registered for this webinar.',
        });
      }
    } catch (existErr) {
      console.warn('[Server] Existing check notice:', existErr);
    }

    // Always use the authoritative database webinar price (never fall back to a hardcoded default)
    const amountInINR = dbPrice;

    const registrationId = `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const receiptId = `rcpt_${Date.now().toString().slice(-8)}_${Math.random().toString(36).substring(2, 6)}`;
    const refCode = `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    // Create server-side order with Razorpay
    const order = await createOrder({
      amountInINR,
      receipt: receiptId,
      notes: {
        registration_id: String(registrationId).substring(0, 40),
        payment_reference: String(refCode).substring(0, 40),
        webinar_id: String(webinar.id || webinarId).substring(0, 40),
        webinar_title: String(webinar.title || 'Webinar').substring(0, 100),
        customer_email: String(email).trim().substring(0, 100),
        customer_phone: String(contactPhone).substring(0, 20),
      },
    });

    // Attempt to create dynamic Razorpay UPI QR Code
    let qrId: string | null = null;
    let qrImageUrl: string | null = null;
    try {
      const qrData = await createRazorpayQrCode({
        amountInINR,
        description: webinar.title,
        notes: {
          registration_id: registrationId,
          webinar_id: webinar.id,
          order_id: order.id,
        },
      });
      qrId = qrData.id;
      qrImageUrl = qrData.imageUrl;
    } catch (qrErr) {
      console.warn('[Server] Razorpay QR Code create note:', qrErr);
    }

    const qrPayload = `upi://pay?pa=cbmacademy@razorpay&pn=CBM%20Academy&am=${amountInINR}&cu=INR&tn=${encodeURIComponent(
      webinar.title.substring(0, 30)
    )}&tr=${order.id}`;

    // Create pending registration record in Supabase (non-blocking for checkout speed)
    const pendingSavePromise = saveWebinarRegistration({
      id: registrationId,
      webinar_id: webinar.id,
      webinar_title: webinar.title,
      full_name: fullName.trim(),
      email: email.trim().toLowerCase(),
      whatsapp_number: contactPhone,
      phone: contactPhone,
      role: (role as WebinarAttendeeRole) || 'Student',
      experience_level: (experienceLevel as WebinarExperienceLevel) || 'Beginner',
      company_or_college: companyOrCollege?.trim() || null,
      learning_goal: learningGoal?.trim() || message?.trim() || null,
      email_reminders_consent: emailRemindersConsent !== false,
      whatsapp_updates_consent: whatsappUpdatesConsent !== false,
      registration_type: 'paid',
      amount: amountInINR,
      currency: 'INR',
      payment_status: 'pending',
      registration_status: 'pending',
      payment_reference: refCode,
      razorpay_order_id: order.id,
      razorpay_qr_id: qrId,
    }).catch((saveErr) => {
      console.warn('[Server] Supabase pending registration notice:', saveErr?.message || saveErr);
    });

    // Allow quick 600ms grace period for fast DB write, then return order immediately
    await Promise.race([
      pendingSavePromise,
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);

    return res.status(200).json({
      success: true,
      registrationId,
      reference: refCode,
      orderId: order.id,
      qrId,
      qrImageUrl,
      qrPayload,
      amount: order.amount,
      amountInINR,
      currency: 'INR',
      keyId: getRazorpayKeyId(),
      webinarTitle: webinar.title,
      isTestMode: !isRazorpayConfigured(),
    });
  } catch (error: any) {
    console.error('[Server] Create Razorpay order error:', error?.error || error?.message || error);
    const detailMsg =
      error?.error?.description ||
      error?.message ||
      'Failed to initiate secure payment order. Please try again.';
    const statusCode = error?.statusCode && typeof error.statusCode === 'number' ? error.statusCode : 500;
    return res.status(statusCode).json({
      success: false,
      message: detailMsg,
      error: error?.error || error?.message || error,
    });
  }
});

/**
 * 3. SIMULATE PAYMENT (For Prototyping / Test Mode without live keys)
 */
app.post('/api/webinars/simulate-payment', async (req, res) => {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_PAYMENT_SIMULATION !== 'true') {
    return res.status(403).json({
      success: false,
      message: 'Payment simulation is disabled.',
    });
  }
  try {
    const { registrationId } = req.body;
    if (!registrationId) {
      return res.status(400).json({ success: false, message: 'Registration ID required' });
    }

    const reg = await getRegistrationByIdOrRef(registrationId);
    if (!reg) {
      return res.status(404).json({ success: false, message: 'Registration record not found' });
    }

    const simulatedPaymentId = `pay_sim_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    const approval = await approveRegistrationPayment({
      registrationId: reg.id,
      orderId: reg.razorpay_order_id || undefined,
      paymentId: simulatedPaymentId,
      paidAmount: reg.amount,
      expectedAmount: reg.amount,
    });

    if (approval.success) {
      const webinar = await getWebinarById(reg.webinar_id);
      sendWebinarConfirmationEmail({
        recipientEmail: reg.email,
        recipientName: reg.full_name,
        recipientPhone: reg.whatsapp_number || reg.phone || '',
        webinarId: reg.webinar_id,
        webinarTitle: reg.webinar_title || webinar?.title || 'Paid Masterclass',
        webinarDescription: webinar?.description || '',
        registrationType: 'paid',
        amount: reg.amount,
        paymentId: simulatedPaymentId,
        registrationReference: reg.payment_reference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`,
        meetingUrl: webinar?.meeting_url || undefined,
        whatsappGroupUrl: webinar?.whatsapp_group_url || undefined,
      })
        .then(async (eRes) => {
          if (eRes.success) await markConfirmationEmailSent(reg.id!);
        })
        .catch((e) => console.warn('[Simulate Payment] Email dispatch notice:', e));
    }

    return res.status(200).json({
      success: true,
      payment_status: 'paid',
      registration_status: 'approved',
      reference: reg.payment_reference,
      paid_at: approval.registration?.paid_at || new Date().toISOString(),
      payment_id: simulatedPaymentId,
      message: 'Payment simulation approved. Registration confirmed.',
    });
  } catch (err: any) {
    console.error('[Simulate Payment] Error:', err);
    return res.status(500).json({ success: false, message: 'Could not simulate payment' });
  }
});

/**
 * 4. PAID WEBINAR: VERIFY RAZORPAY PAYMENT
 */
app.post('/api/webinars/verify-payment', async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      expected_order_id,
      orderId,
      registrationId,
      email,
      fullName,
      phone,
      whatsappNumber,
      amount,
      webinarId,
      webinarTitle,
      date,
      time,
      duration,
      emailRemindersConsent,
      whatsappUpdatesConsent,
    } = req.body;

    const cleanOrderId = String(razorpay_order_id || '').trim();
    const cleanExpectedOrderId = String(expected_order_id || orderId || '').trim();
    const cleanPaymentId = String(razorpay_payment_id || '').trim();
    const cleanSignature = String(razorpay_signature || '').trim().toLowerCase();
    const contactPhone = String(whatsappNumber || phone || '').trim();

    if (!cleanOrderId || !cleanPaymentId || !cleanSignature) {
      return res.status(400).json({
        success: false,
        code: 'MISSING_PARAMETERS',
        message: 'Incomplete payment credentials for verification.',
      });
    }

    // Ensure the exact same Razorpay Order ID is used from creation through verification
    if (cleanExpectedOrderId && cleanExpectedOrderId !== cleanOrderId) {
      console.error(
        `[Server] Order ID mismatch: received ${cleanOrderId}, expected ${cleanExpectedOrderId}`
      );
      return res.status(400).json({
        success: false,
        code: 'ORDER_ID_MISMATCH',
        message: 'Payment verification failed. Razorpay Order ID mismatch.',
      });
    }

    const existingReg =
      (registrationId ? await getRegistrationByIdOrRef(String(registrationId)) : null) ||
      (await getRegistrationByIdOrRef(cleanOrderId));

    if (
      existingReg?.razorpay_order_id &&
      existingReg.razorpay_order_id.trim() !== cleanOrderId
    ) {
      console.error(
        `[Server] Stored Order ID mismatch for registration ${existingReg.id}: stored ${existingReg.razorpay_order_id}, received ${cleanOrderId}`
      );
      return res.status(400).json({
        success: false,
        code: 'ORDER_ID_MISMATCH',
        message: 'Payment verification failed. Razorpay Order ID does not match your registration.',
      });
    }

    const resolvedWebinarId =
      (typeof webinarId === 'string' && webinarId.trim()) ||
      existingReg?.webinar_id ||
      '';

    const dbWebinarForVerify = resolvedWebinarId
      ? await getWebinarById(resolvedWebinarId)
      : null;

    const parsePositiveInr = (val: unknown): number => {
      if (typeof val === 'number') {
        return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
      }
      const cleaned = String(val || '').replace(/[^0-9.]/g, '');
      const parsed = cleaned ? Number(cleaned) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
    };

    const authoritativeExpectedPrice =
      parsePositiveInr(dbWebinarForVerify?.price) ||
      parsePositiveInr(existingReg?.amount) ||
      parsePositiveInr(amount);

    if (authoritativeExpectedPrice <= 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_AMOUNT',
        message: 'Could not verify the webinar fee amount for this payment.',
      });
    }

    const expectedAmountPaise = Math.round(authoritativeExpectedPrice * 100);
    let verifiedPaidPrice = authoritativeExpectedPrice;
    let isCapturedForEmail = true;

    // Cryptographic Razorpay Signature Verification (Server-side HMAC-SHA256)
    if (hasRazorpayKeySecret()) {
      const isValid = verifyPaymentSignature({
        orderId: cleanOrderId,
        paymentId: cleanPaymentId,
        signature: cleanSignature,
      });

      if (!isValid) {
        console.error(`[Server] Signature mismatch for order: ${cleanOrderId}`);
        await markRegistrationPaymentFailed(registrationId || cleanOrderId);
        return res.status(400).json({
          success: false,
          code: 'INVALID_SIGNATURE',
          message: 'Payment verification failed. Invalid transaction signature.',
        });
      }

      // Cross-check with Razorpay Payments API when full server credentials are available
      if (isRazorpayConfigured()) {
        try {
          const rzpPayment: any = await fetchRazorpayPayment(cleanPaymentId);
          if (rzpPayment) {
            if (rzpPayment.order_id && rzpPayment.order_id !== cleanOrderId) {
              await markRegistrationPaymentFailed(registrationId || cleanOrderId);
              return res.status(400).json({
                success: false,
                code: 'ORDER_ID_MISMATCH',
                message: 'Payment verification failed. Order ID mismatch.',
              });
            }
            if (rzpPayment.status) {
              const rzpStatus = String(rzpPayment.status).toLowerCase();
              isCapturedForEmail = rzpStatus === 'captured' && rzpPayment.captured !== false;
              if (!['captured', 'authorized'].includes(rzpStatus)) {
                await markRegistrationPaymentFailed(registrationId || cleanOrderId);
                return res.status(400).json({
                  success: false,
                  code: 'PAYMENT_NOT_CAPTURED',
                  message: `Payment status is "${rzpPayment.status}" and could not be confirmed.`,
                });
              }
            }
            const paidPaise = Number(rzpPayment.amount || 0);
            if (paidPaise > 0 && paidPaise !== expectedAmountPaise) {
              console.error(
                `[Server] Payment amount mismatch for ${cleanPaymentId}: paid ${paidPaise} paise vs expected ${expectedAmountPaise} paise`
              );
              await markRegistrationPaymentFailed(registrationId || cleanOrderId);
              return res.status(400).json({
                success: false,
                code: 'AMOUNT_MISMATCH',
                message: 'Payment verification failed due to amount mismatch.',
              });
            }
            if (paidPaise > 0) {
              verifiedPaidPrice = Math.round(paidPaise) / 100;
            }
          }
        } catch (fetchErr: any) {
          console.warn('[Server] Razorpay payment fetch verification notice:', fetchErr?.message || fetchErr);
        }
      }
    } else {
      // Delegate cryptographic verification to Supabase Edge Function when Razorpay secret lives in Supabase Secrets
      const edgeCheck = await verifyPaymentViaSupabaseEdgeFunction({
        razorpay_order_id: cleanOrderId,
        razorpay_payment_id: cleanPaymentId,
        razorpay_signature: cleanSignature,
        expected_order_id: cleanExpectedOrderId || cleanOrderId,
        expected_amount_paise: expectedAmountPaise,
        registrationId: registrationId ? String(registrationId) : undefined,
        webinarId: resolvedWebinarId || undefined,
        amount: authoritativeExpectedPrice,
      });

      if (edgeCheck.available) {
        if (!edgeCheck.verified) {
          await markRegistrationPaymentFailed(registrationId || cleanOrderId);
          return res.status(400).json({
            success: false,
            code: edgeCheck.code || 'INVALID_SIGNATURE',
            message: edgeCheck.message || 'Payment verification failed. Invalid transaction signature.',
          });
        }
        if (typeof edgeCheck.paidAmountPaise === 'number' && edgeCheck.paidAmountPaise > 0) {
          if (edgeCheck.paidAmountPaise !== expectedAmountPaise) {
            await markRegistrationPaymentFailed(registrationId || cleanOrderId);
            return res.status(400).json({
              success: false,
              code: 'AMOUNT_MISMATCH',
              message: 'Payment verification failed due to amount mismatch.',
            });
          }
          verifiedPaidPrice = Math.round(edgeCheck.paidAmountPaise) / 100;
        }
      } else {
        // Never approve an unverified payment; preserve pending payment reference for reconciliation
        if (!existingReg && email) {
          await saveWebinarRegistration({
            id: registrationId || `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            webinar_id: resolvedWebinarId || 'paid-masterclass',
            webinar_title: dbWebinarForVerify?.title || webinarTitle || 'Paid Masterclass',
            full_name: fullName || 'Masterclass Attendee',
            email: String(email).trim().toLowerCase(),
            whatsapp_number: contactPhone,
            phone: contactPhone,
            registration_type: 'paid',
            amount: authoritativeExpectedPrice,
            currency: 'INR',
            payment_status: 'pending',
            registration_status: 'pending',
            email_reminders_consent: emailRemindersConsent !== false,
            whatsapp_updates_consent: whatsappUpdatesConsent !== false,
            razorpay_order_id: cleanOrderId,
            razorpay_payment_id: cleanPaymentId,
          }).catch(() => {});
        }
        return res.status(503).json({
          success: false,
          code: 'VERIFICATION_UNAVAILABLE',
          reason: edgeCheck.code || 'SECRET_NOT_CONFIGURED',
          paymentId: cleanPaymentId,
          orderId: cleanOrderId,
          message:
            edgeCheck.code === 'EDGE_FUNCTION_NOT_DEPLOYED'
              ? 'Payment received by Razorpay, but the Supabase Edge Function "verify-razorpay-payment" is not deployed yet and RAZORPAY_KEY_SECRET is not set on this server. Please deploy verify-razorpay-payment or configure RAZORPAY_KEY_SECRET.'
              : 'Payment received by Razorpay, but server-side signature verification is currently unavailable. Please share your Payment ID with CBM Academy admissions so your seat can be confirmed immediately.',
        });
      }
    }

    const webinarPrice = verifiedPaidPrice;
    const emailConsent = emailRemindersConsent !== false;
    const whatsappConsent = whatsappUpdatesConsent !== false;

    const approval = await approveRegistrationPayment({
      registrationId: registrationId ? String(registrationId) : undefined,
      orderId: cleanOrderId,
      paymentId: cleanPaymentId,
      signature: cleanSignature,
      paidAmount: webinarPrice,
      expectedAmount: authoritativeExpectedPrice,
    });

    let reg = approval.registration;

    if (!approval.success) {
      const saved = await saveWebinarRegistration({
        id: registrationId || `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        webinar_id: resolvedWebinarId || 'paid-masterclass',
        webinar_title: dbWebinarForVerify?.title || webinarTitle || 'Paid Masterclass',
        full_name: fullName || 'Masterclass Attendee',
        email: email ? String(email).trim().toLowerCase() : '',
        whatsapp_number: contactPhone,
        phone: contactPhone,
        registration_type: 'paid',
        amount: webinarPrice,
        currency: 'INR',
        payment_status: 'paid',
        registration_status: 'approved',
        email_reminders_consent: emailConsent,
        whatsapp_updates_consent: whatsappConsent,
        payment_reference: `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
        razorpay_order_id: cleanOrderId,
        razorpay_payment_id: cleanPaymentId,
        razorpay_signature: cleanSignature,
        paid_at: new Date().toISOString(),
      });
      reg = (await getRegistrationByIdOrRef(saved.id)) || undefined;
    }

    const webinar =
      dbWebinarForVerify || (reg?.webinar_id ? await getWebinarById(reg.webinar_id) : null);
    const schedule = formatWebinarSchedule(webinar, date, time, duration);
    const referenceCode =
      reg?.payment_reference || `CBM-WEB-2026-${Date.now().toString(36).slice(-5).toUpperCase()}`;

    const confirmationDetails: WebinarEmailDetails = {
      recipientEmail: (reg?.email || email || '').trim(),
      recipientName: (reg?.full_name || fullName || 'Attendee').trim(),
      recipientPhone: contactPhone || reg?.whatsapp_number || reg?.phone || '',
      webinarId: reg?.webinar_id || resolvedWebinarId,
      webinarTitle: webinar?.title || reg?.webinar_title || webinarTitle || 'Paid Masterclass',
      ...extractDbWebinarEmailFields(webinar),
      registrationType: 'paid',
      amount: webinarPrice,
      paymentId: cleanPaymentId,
      registrationReference: referenceCode,
    };

    const emailPromise =
      isCapturedForEmail && confirmationDetails.recipientEmail && !reg?.confirmation_email_sent_at
        ? sendWebinarConfirmationEmail(confirmationDetails)
            .then(async (eRes) => {
              if (eRes.success && reg?.id) await markConfirmationEmailSent(reg.id);
              return eRes;
            })
            .catch((err) => {
              console.warn('[Server] Email dispatch error:', err);
              return { success: false, status: 'failed' as const, message: 'Email dispatch failed' };
            })
        : Promise.resolve({
            success: Boolean(reg?.confirmation_email_sent_at),
            status: reg?.confirmation_email_sent_at
              ? ('duplicate_prevented' as const)
              : ('skipped' as const),
            message: reg?.confirmation_email_sent_at
              ? 'Already sent'
              : !isCapturedForEmail
              ? 'Deferred until payment capture'
              : 'Recipient email unavailable',
          });

    const waPromise =
      whatsappConsent && !reg?.whatsapp_confirmation_sent_at
        ? sendWhatsAppNotification(confirmationDetails, 'confirmation')
            .then(async (waRes) => {
              if (waRes.dispatched && reg?.id) await markWhatsAppConfirmationSent(reg.id);
              return waRes;
            })
            .catch(() => ({
              success: true,
              dispatched: false,
              whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
              message: 'WhatsApp link ready',
            }))
        : Promise.resolve({
            success: true,
            dispatched: Boolean(reg?.whatsapp_confirmation_sent_at),
            whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
            message: 'WhatsApp link ready',
          });

    const [emailResult, waResult] = await Promise.race([
      Promise.all([emailPromise, waPromise]),
      new Promise<[{ success: boolean }, { dispatched: boolean; whatsappUrl: string }]>((resolve) =>
        setTimeout(
          () =>
            resolve([
              { success: false },
              {
                dispatched: false,
                whatsappUrl: buildWhatsAppConfirmationUrl(confirmationDetails, 'academy'),
              },
            ]),
          8000
        )
      ),
    ]);

    return res.status(200).json({
      success: true,
      message: 'Payment verified! Your webinar registration is confirmed.',
      registrationId: reg?.id || registrationId,
      paymentId: cleanPaymentId,
      orderId: cleanOrderId,
      reference: referenceCode,
      amount: webinarPrice,
      paymentStatus: 'paid',
      registrationStatus: 'approved',
      webinarTitle: confirmationDetails.webinarTitle,
      date: schedule.date,
      time: schedule.time,
      duration: schedule.duration,
      meetingUrl: webinar?.meeting_url || null,
      whatsappGroupUrl: webinar?.whatsapp_group_url || null,
      calendarUrl: generateGoogleCalendarUrl(
        confirmationDetails.webinarTitle,
        confirmationDetails.webinarDescription || '',
        schedule.date,
        schedule.time,
        schedule.durationMinutes,
        webinar?.meeting_url || undefined,
        schedule.startDatetime
      ),
      whatsappConfirmationUrl: waResult.whatsappUrl,
      whatsappSupportNumber: '+91 92115 83150',
      emailConfirmationSent: Boolean(emailResult?.success),
      whatsappConfirmationDispatched: Boolean(waResult?.dispatched),
      remindersScheduled: emailConsent ? ['24h_before', '1h_before', '15m_before'] : [],
      postWebinarFollowupScheduled: emailConsent,
    });
  } catch (error: any) {
    console.error('[Server] Payment verification error:', error);
    return res.status(500).json({
      success: false,
      message: 'Payment verification could not be completed. Please try again.',
    });
  }
});

/**
 * 4B. RECORD CLIENT PAYMENT FAILURE (Only transitions pending -> failed)
 */
app.post('/api/webinars/payment-failed', async (req, res) => {
  try {
    const { registrationId, orderId } = req.body || {};
    const identifier = String(registrationId || orderId || '').trim();
    if (!identifier) {
      return res.status(400).json({ success: false, message: 'Registration or Order ID is required.' });
    }

    const existing = await getRegistrationByIdOrRef(identifier);
    if (!existing) {
      return res.status(200).json({ success: true, updated: false });
    }

    // Never downgrade a verified paid registration
    if (existing.payment_status === 'paid' || existing.registration_status === 'approved') {
      return res.status(200).json({ success: true, updated: false, payment_status: existing.payment_status });
    }

    await markRegistrationPaymentFailed(existing.id || identifier);
    return res.status(200).json({ success: true, updated: true, payment_status: 'failed' });
  } catch (err: any) {
    console.warn('[Server] payment-failed record notice:', err?.message || err);
    return res.status(500).json({ success: false, message: 'Could not update payment status.' });
  }
});

/**
 * 4C. REGISTRATION & PAYMENT STATUS POLLING (Non-PII status only)
 */
app.get('/api/webinars/registration-status/:id', async (req, res) => {
  try {
    const identifier = String(req.params.id || '').trim();
    if (!identifier || !/^[a-zA-Z0-9_-]{1,128}$/.test(identifier)) {
      return res.status(400).json({ success: false, message: 'Invalid registration identifier.' });
    }

    const reg = await getRegistrationByIdOrRef(identifier);
    if (!reg) {
      return res.status(404).json({ success: false, message: 'Registration not found.' });
    }

    return res.status(200).json({
      success: true,
      registration_id: reg.id,
      reference: reg.payment_reference || null,
      payment_status: reg.payment_status,
      registration_status: reg.registration_status || 'pending',
      paid_at: reg.paid_at || null,
      payment_id: reg.razorpay_payment_id || null,
      webinar_title: reg.webinar_title || null,
      confirmation_email_sent_at: reg.confirmation_email_sent_at || null,
      whatsapp_confirmation_sent_at: reg.whatsapp_confirmation_sent_at || null,
      followup_sent_at: reg.followup_sent_at || null,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve registration status.' });
  }
});

/**
 * 5. RAZORPAY WEBHOOK HANDLER
 */
app.post('/api/webinars/webhook', async (req, res) => {
  const signature = req.headers['x-razorpay-signature'] as string;
  const rawBody = (req as any).rawBody;

  if (!signature || !rawBody) {
    return res.status(400).json({ error: 'Missing webhook signature or body' });
  }

  if (!isWebhookConfigured()) {
    return res.status(500).json({ error: 'Webhook secret not configured on server' });
  }

  const isValid = verifyWebhookSignature(rawBody, signature);
  if (!isValid) {
    return res.status(400).json({ error: 'Invalid webhook signature' });
  }

  try {
    const event = req.body;
    if (event.event === 'payment.captured') {
      const payment = event.payload?.payment?.entity;
      if (!payment) {
        return res.status(200).json({ received: true });
      }
      const orderId = payment.order_id;
      const paymentId = payment.id;
      const paidAmount = Number(payment.amount || 0) / 100;
      const noteRegId = payment.notes?.registration_id;

      const existingReg =
        (noteRegId ? await getRegistrationByIdOrRef(String(noteRegId)) : null) ||
        (orderId ? await getRegistrationByIdOrRef(String(orderId)) : null);
      const webinar = existingReg?.webinar_id ? await getWebinarById(existingReg.webinar_id) : null;
      const expectedAmount =
        webinar && Number(webinar.price) > 0 ? Number(webinar.price) : existingReg?.amount;

      const approval = await approveRegistrationPayment({
        registrationId: noteRegId ? String(noteRegId) : undefined,
        orderId,
        paymentId,
        paidAmount,
        expectedAmount,
      });

      const confirmedReg = approval.registration || existingReg;
      if (approval.success && confirmedReg && confirmedReg.email && !confirmedReg.confirmation_email_sent_at) {
        const emailDetails: WebinarEmailDetails = {
          recipientEmail: confirmedReg.email,
          recipientName: confirmedReg.full_name,
          recipientPhone: confirmedReg.whatsapp_number || confirmedReg.phone || '',
          webinarId: confirmedReg.webinar_id,
          webinarTitle: webinar?.title || confirmedReg.webinar_title || 'Paid Masterclass',
          ...extractDbWebinarEmailFields(webinar),
          registrationType: 'paid',
          amount: paidAmount || confirmedReg.amount,
          paymentId,
          registrationReference:
            confirmedReg.payment_reference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`,
        };

        sendWebinarConfirmationEmail(emailDetails)
          .then(async (eRes) => {
            if (eRes.success && confirmedReg.id) {
              await markConfirmationEmailSent(confirmedReg.id);
            }
          })
          .catch((err) => console.warn('[Webhook] Confirmation email notice:', err));

        if (confirmedReg.whatsapp_updates_consent !== false) {
          sendWhatsAppNotification(emailDetails, 'confirmation')
            .then(async (waRes) => {
              if (waRes.dispatched && confirmedReg.id) {
                await markWhatsAppConfirmationSent(confirmedReg.id);
              }
            })
            .catch(() => {});
        }
      }
    } else if (event.event === 'payment.failed') {
      const payment = event.payload?.payment?.entity;
      const identifier = payment?.notes?.registration_id || payment?.order_id;
      if (identifier) {
        const existingReg = await getRegistrationByIdOrRef(String(identifier));
        if (existingReg && existingReg.payment_status !== 'paid') {
          await markRegistrationPaymentFailed(existingReg.id || String(identifier));
        }
      }
    }
    return res.status(200).json({ received: true });
  } catch (err: any) {
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
});

/**
 * 6. ADMIN: GET ALL REGISTRATIONS (Protected)
 */
app.get('/api/webinars/registrations', requireAdminAuth, async (req, res) => {
  try {
    const webinarId = req.query.webinarId as string | undefined;
    const type = req.query.type as 'free' | 'paid' | undefined;
    const status = req.query.status as string | undefined;
    const role = req.query.role as string | undefined;

    const registrations = await getAllRegistrations({ webinarId, type, status, role });
    return res.status(200).json({
      success: true,
      registrations,
    });
  } catch (err: any) {
    console.error('[Server] Get registrations error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve registrations.',
    });
  }
});

/**
 * 7. ADMIN: UPDATE WEBINAR SETTINGS (Dates, Capacity, Meeting Link, WhatsApp Link)
 */
app.post('/api/webinars/update', requireAdminAuth, async (req, res) => {
  try {
    const { id, title, description, date, display_date, display_time, start_datetime, duration_minutes, price, capacity, status, meeting_url, whatsapp_group_url, thumbnail_url } = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'Webinar ID required' });
    }

    const safeThumb =
      typeof thumbnail_url === 'string' && thumbnail_url.trim()
        ? thumbnail_url.trim().startsWith('https://') ||
          thumbnail_url.trim().startsWith('http://') ||
          thumbnail_url.trim().startsWith('/uploads/')
          ? thumbnail_url.trim()
          : undefined
        : undefined;

    const normalizedDate =
      date === null || date === ''
        ? null
        : typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? date.trim()
        : undefined;

    const updated = await updateWebinarDetails(
      id,
      {
        title,
        description,
        date: normalizedDate,
        display_date: display_date === '' ? null : display_date,
        display_time: display_time === '' ? null : display_time,
        start_datetime: start_datetime === '' ? null : start_datetime,
        duration_minutes: duration_minutes ? Number(duration_minutes) : undefined,
        price: price !== undefined ? Number(price) : undefined,
        capacity: capacity ? Number(capacity) : undefined,
        status,
        meeting_url,
        whatsapp_group_url,
        thumbnail_url: safeThumb,
      },
      extractBearerToken(req)
    );

    if (!updated.success) {
      return res.status(400).json({ success: false, message: updated.error || 'Could not update webinar' });
    }

    return res.status(200).json({ success: true, webinar: updated.webinar, message: 'Webinar updated successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || 'Server error updating webinar' });
  }
});

/**
 * ADMIN AUTHENTICATION LOGIN
 */
app.post('/api/admin/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanPass = (password || '').trim();

    if (!cleanEmail || !cleanPass) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }

    const expectedAdminEmail = getExpectedAdminEmail();
    const expectedAdminPass = (process.env.ADMIN_PASSWORD || '').trim();

    // 1. Validate against server-side ADMIN_EMAIL + ADMIN_PASSWORD environment variables
    if (expectedAdminPass) {
      if (cleanEmail === expectedAdminEmail && timingSafeEqualStr(cleanPass, expectedAdminPass)) {
        const sessionToken = createAdminSessionToken(cleanEmail);
        return res.status(200).json({
          success: true,
          access_token: sessionToken,
          user: {
            email: cleanEmail,
            role: 'admin',
          },
          message: 'Admin login successful',
        });
      }
    } else {
      console.warn('[Admin Auth] ADMIN_PASSWORD is not configured on the server; checking Supabase Auth.');
    }

    // 2. Validate against Supabase Auth if configured
    const supabase = getSupabaseServer();
    if (supabase) {
      try {
        const { data: supaData, error: supaErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPass,
        });
        if (!supaErr && supaData?.session?.access_token && isAuthorizedSupabaseAdminUser(supaData.user)) {
          return res.status(200).json({
            success: true,
            access_token: supaData.session.access_token,
            user: {
              email: supaData.user?.email || cleanEmail,
              role: 'admin',
              id: supaData.user?.id,
            },
            message: 'Admin login successful',
          });
        }
      } catch (supaAuthErr) {
        console.warn('[Admin Auth] Supabase sign-in notice:', supaAuthErr);
      }
    }

    if (!expectedAdminPass && !supabase) {
      return res.status(503).json({
        success: false,
        message: 'Admin authentication is not configured on the server. Please set ADMIN_PASSWORD.',
      });
    }

    return res.status(401).json({ success: false, message: 'Invalid admin credentials.' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Login processing error' });
  }
});

// Admin Session Check
app.get('/api/admin/session', requireAdminAuth, (req, res) => {
  const adminUser = (req as any).adminUser || {
    email: getExpectedAdminEmail(),
    role: 'admin',
  };
  return res.status(200).json({
    success: true,
    user: adminUser,
  });
});

// Admin Dashboard Stats
app.get('/api/admin/stats', requireAdminAuth, async (_req, res) => {
  try {
    const stats = await getDashboardStats();
    return res.status(200).json({ success: true, stats });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || 'Error fetching stats' });
  }
});

// COURSES ADMIN
app.get('/api/admin/courses', requireAdminAuth, async (_req, res) => {
  try {
    const courses = await getAdminCourses();
    return res.status(200).json({ success: true, courses });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/courses', requireAdminAuth, async (req, res) => {
  try {
    const saved = await saveAdminCourse(req.body);
    return res.status(200).json({ success: true, course: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/courses/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminCourse(req.params.id);
    return res.status(200).json({ success: true, message: 'Course deleted successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// JOBS ADMIN
app.get('/api/admin/jobs', requireAdminAuth, async (_req, res) => {
  try {
    const jobs = await getAdminJobs();
    return res.status(200).json({ success: true, jobs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/jobs', requireAdminAuth, async (req, res) => {
  try {
    const saved = await saveAdminJob(req.body);
    return res.status(200).json({ success: true, job: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/jobs/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminJob(req.params.id);
    return res.status(200).json({ success: true, message: 'Job deleted successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// PUBLIC JOBS (ONLY APPROVED)
app.get('/api/public/jobs', async (_req, res) => {
  try {
    const jobs = await getPublicApprovedJobs();
    return res.status(200).json({ success: true, jobs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// BLOGS ADMIN
app.get('/api/admin/blogs', requireAdminAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const blogs = await getAdminBlogs(extractBearerToken(req));
    return res.status(200).json({ success: true, blogs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/blogs', requireAdminAuth, async (req, res) => {
  try {
    const saved = await saveAdminBlog(req.body, extractBearerToken(req));
    return res.status(200).json({ success: true, blog: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/blogs/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminBlog(req.params.id, extractBearerToken(req));
    return res.status(200).json({ success: true, message: 'Blog post deleted successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// PUBLIC BLOGS (ONLY PUBLISHED / APPROVED)
app.get('/api/public/blogs', async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const blogs = await getPublicApprovedBlogs();
    return res.status(200).json({ success: true, blogs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// STUDENT VIDEO TESTIMONIALS ADMIN
app.get('/api/admin/testimonials', requireAdminAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const testimonials = await getAdminTestimonials(extractBearerToken(req));
    return res.status(200).json({ success: true, testimonials });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/testimonials', requireAdminAuth, async (req, res) => {
  try {
    const isCreate = !String(req.body?.id || '').trim();
    const saved = await saveAdminTestimonial(req.body || {}, extractBearerToken(req));
    return res.status(isCreate ? 201 : 200).json({ success: true, testimonial: saved });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/testimonials/reorder', requireAdminAuth, async (req, res) => {
  try {
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const testimonials = await reorderAdminTestimonials(orderedIds, extractBearerToken(req));
    return res.status(200).json({ success: true, testimonials });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.put('/api/admin/testimonials/:id', requireAdminAuth, async (req, res) => {
  try {
    const updated = await updateAdminTestimonial(
      req.params.id,
      req.body || {},
      extractBearerToken(req)
    );
    return res.status(200).json({ success: true, testimonial: updated });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/testimonials/:id', requireAdminAuth, async (req, res) => {
  try {
    const updated = await updateAdminTestimonial(
      req.params.id,
      req.body || {},
      extractBearerToken(req)
    );
    return res.status(200).json({ success: true, testimonial: updated });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/testimonials/:id/status', requireAdminAuth, async (req, res) => {
  try {
    if (typeof req.body?.is_active !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'Request body must include boolean field is_active.',
      });
    }
    const updated = await setAdminTestimonialStatus(
      req.params.id,
      req.body.is_active,
      extractBearerToken(req)
    );
    return res.status(200).json({ success: true, testimonial: updated });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/testimonials/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminTestimonial(req.params.id, extractBearerToken(req));
    return res.status(200).json({ success: true, message: 'Testimonial deleted successfully' });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({ success: false, message: err.message });
  }
});

// PUBLIC STUDENT VIDEO TESTIMONIALS (ONLY ACTIVE)
app.get('/api/public/testimonials', async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const testimonials = await getPublicActiveTestimonials();
    return res.status(200).json({ success: true, testimonials });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load testimonials.' });
  }
});

// CERTIFICATES ADMIN
app.get('/api/admin/certificates', requireAdminAuth, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const certificates = await getAdminCertificates(extractBearerToken(req));
    return res.status(200).json({ success: true, certificates });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/certificates', requireAdminAuth, async (req, res) => {
  try {
    const saved = await saveAdminCertificate(req.body, extractBearerToken(req));
    return res.status(200).json({ success: true, certificate: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/certificates/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminCertificate(req.params.id, extractBearerToken(req));
    return res.status(200).json({ success: true, message: 'Certificate deleted successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// IMAGES & BANNERS ADMIN
app.get('/api/admin/images', requireAdminAuth, async (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const images = await getAdminImages();
    return res.status(200).json({ success: true, images });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/images', requireAdminAuth, async (req, res) => {
  try {
    const saved = await saveAdminImage(req.body);
    return res.status(200).json({ success: true, image: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/images/:id', requireAdminAuth, async (req, res) => {
  try {
    await deleteAdminImage(req.params.id);
    return res.status(200).json({ success: true, message: 'Image deleted successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// PUBLIC SITE MEDIA (Live website images & CBM Academy logo)
app.get('/api/public/site-media', async (_req, res) => {
  try {
    const media = await getPublicSiteMedia();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.status(200).json({
      success: true,
      ...media,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      message: err?.message || 'Failed to load site media.',
    });
  }
});

// ADMIN: Reset a site media slot or logo back to its default asset
app.post('/api/admin/site-media/reset', requireAdminAuth, async (req, res) => {
  try {
    const { slotId } = req.body || {};
    const bearerToken = extractBearerToken(req);
    const { defaultUrl } = await resetSiteMediaSlot(slotId, bearerToken);
    const media = await getPublicSiteMedia();
    return res.status(200).json({
      success: true,
      slotId,
      defaultUrl,
      media,
    });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      success: false,
      message: err?.message || 'Failed to reset image.',
    });
  }
});

// PUBLIC CERTIFICATE VERIFICATION
app.get('/api/public/certificates/:id', async (req, res) => {
  try {
    const cert = await verifyCertificateById(req.params.id);
    if (!cert) {
      return res.status(404).json({ success: false, message: `No active verified certificate found for ID ${req.params.id}` });
    }
    return res.status(200).json({ success: true, certificate: cert });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// APPLICATIONS (form_submissions) ADMIN
app.get('/api/admin/applications', requireAdminAuth, async (_req, res) => {
  try {
    const applications = await getAdminApplications();
    return res.status(200).json({ success: true, applications });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/applications/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status, notes } = req.body;
    const ok = await updateApplicationStatus(req.params.id, status, notes);
    return res.status(200).json({ success: ok });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/applications/:id', requireAdminAuth, async (req, res) => {
  try {
    const ok = await deleteApplication(req.params.id);
    return res.status(200).json({ success: ok });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

// ENQUIRIES (contact_submissions) ADMIN
app.get('/api/admin/enquiries', requireAdminAuth, async (_req, res) => {
  try {
    const enquiries = await getAdminEnquiries();
    return res.status(200).json({ success: true, enquiries });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/enquiries/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { status, notes } = req.body;
    const ok = await updateEnquiryStatus(req.params.id, status, notes);
    return res.status(200).json({ success: ok });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/enquiries/:id', requireAdminAuth, async (req, res) => {
  try {
    const ok = await deleteEnquiry(req.params.id);
    return res.status(200).json({ success: ok });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * ADMIN: CREATE NEW WEBINAR
 */
app.post('/api/webinars/create', requireAdminAuth, async (req, res) => {
  try {
    const {
      id,
      title,
      description,
      date,
      start_datetime,
      duration_minutes,
      price,
      capacity,
      status,
      meeting_url,
      whatsapp_group_url,
      thumbnail_url,
    } = req.body;

    if (!title?.trim()) {
      return res.status(400).json({ success: false, message: 'Webinar title is required' });
    }

    const cleanThumb = typeof thumbnail_url === 'string' ? thumbnail_url.trim() : '';
    const safeThumb =
      cleanThumb &&
      (cleanThumb.startsWith('https://') ||
        cleanThumb.startsWith('http://') ||
        cleanThumb.startsWith('/uploads/'))
        ? cleanThumb
        : null;

    const normalizedDate =
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? date.trim()
        : null;

    const result = await createWebinar(
      {
        ...(typeof id === 'string' && id.trim() ? { id: id.trim() } : {}),
        title: title.trim(),
        description: description?.trim() || '',
        date: normalizedDate,
        start_datetime: start_datetime || null,
        duration_minutes: duration_minutes ? Number(duration_minutes) : 60,
        price: price !== undefined ? Number(price) : 0,
        capacity: capacity ? Number(capacity) : 100,
        status: status || 'published',
        meeting_url: meeting_url?.trim() || null,
        whatsapp_group_url: whatsapp_group_url?.trim() || null,
        thumbnail_url: safeThumb,
      },
      extractBearerToken(req)
    );

    if (!result.success || !result.webinar) {
      return res.status(500).json({
        success: false,
        message: result.error || 'Could not save webinar to Supabase.',
      });
    }

    return res.status(201).json({
      success: true,
      webinar: result.webinar,
      message: 'Webinar created successfully',
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || 'Server error creating webinar' });
  }
});

/**
 * ADMIN: DELETE WEBINAR
 */
app.post('/api/webinars/delete', requireAdminAuth, async (req, res) => {
  try {
    const { id } = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'Webinar ID is required' });
    }

    const del = await deleteWebinarServer(id, extractBearerToken(req));
    if (!del.success) {
      return res.status(500).json({ success: false, message: del.error || 'Could not delete webinar' });
    }
    return res.status(200).json({ success: true, message: 'Webinar removed successfully' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || 'Server error deleting webinar' });
  }
});

/**
 * 8. ADMIN: TOGGLE ATTENDANCE
 */
app.post('/api/webinars/toggle-attendance', requireAdminAuth, async (req, res) => {
  try {
    const { registrationId, attended } = req.body;
    if (!registrationId) {
      return res.status(400).json({ success: false, message: 'Registration ID required' });
    }

    const result = await toggleRegistrationAttendance(registrationId, Boolean(attended));
    return res.status(200).json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Could not update attendance' });
  }
});

/**
 * 9. ADMIN: RESEND CONFIRMATION EMAIL & WHATSAPP LINK
 */
app.post('/api/webinars/resend-email', requireAdminAuth, async (req, res) => {
  try {
    const { registrationId } = req.body;
    const reg = await getRegistrationByIdOrRef(registrationId);
    if (!reg) {
      return res.status(404).json({ success: false, message: 'Registration not found' });
    }

    const webinar = await getWebinarById(reg.webinar_id);
    const emailDetails: WebinarEmailDetails = {
      recipientEmail: reg.email,
      recipientName: reg.full_name,
      recipientPhone: reg.whatsapp_number || reg.phone || '',
      webinarId: reg.webinar_id,
      webinarTitle: reg.webinar_title || webinar?.title || 'CBM Academy Masterclass',
      ...extractDbWebinarEmailFields(webinar),
      registrationType: reg.registration_type,
      amount: reg.amount,
      paymentId: reg.razorpay_payment_id || undefined,
      registrationReference: reg.payment_reference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`,
    };

    const emailRes = await sendWebinarConfirmationEmail(emailDetails, { forceResend: true });

    if (emailRes.success && reg.id) {
      await markConfirmationEmailSent(reg.id);
    }

    return res.status(emailRes.success ? 200 : 502).json({
      success: emailRes.success,
      message: emailRes.success
        ? 'Confirmation email re-dispatched.'
        : emailRes.message || 'Failed to resend confirmation email.',
      whatsappUrl: buildWhatsAppConfirmationUrl(emailDetails, 'attendee'),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to resend confirmation email.' });
  }
});

/**
 * 9B. ADMIN: SEND REMINDER OR POST-WEBINAR FOLLOW-UP MANUALLY
 */
app.post('/api/webinars/send-reminder', requireAdminAuth, async (req, res) => {
  try {
    const { registrationId, reminderType } = req.body || {};
    const allowedTypes: ReminderType[] = [
      '24h_before',
      '1h_before',
      '15m_before',
      'post_webinar_followup',
    ];
    if (!registrationId || !allowedTypes.includes(reminderType)) {
      return res.status(400).json({
        success: false,
        message: 'Valid registrationId and reminderType are required.',
      });
    }

    const reg = await getRegistrationByIdOrRef(String(registrationId));
    if (!reg) {
      return res.status(404).json({ success: false, message: 'Registration not found.' });
    }

    const webinar = await getWebinarById(reg.webinar_id);
    const schedule = formatWebinarSchedule(webinar);
    const emailDetails: WebinarEmailDetails = {
      recipientEmail: reg.email,
      recipientName: reg.full_name,
      recipientPhone: reg.whatsapp_number || reg.phone || '',
      webinarId: reg.webinar_id,
      webinarTitle: reg.webinar_title || webinar?.title || 'CBM Academy Masterclass',
      webinarDescription: webinar?.description || '',
      date: schedule.date,
      time: schedule.time,
      duration: schedule.duration,
      startDatetime: schedule.startDatetime,
      registrationType: reg.registration_type,
      amount: reg.amount,
      paymentId: reg.razorpay_payment_id || undefined,
      registrationReference: reg.payment_reference || '',
      meetingUrl: webinar?.meeting_url || undefined,
      whatsappGroupUrl: webinar?.whatsapp_group_url || undefined,
    };

    const sendResult =
      reminderType === 'post_webinar_followup'
        ? await sendPostWebinarFollowupEmail(emailDetails)
        : await sendWebinarReminderEmail(emailDetails, reminderType);

    if (reg.whatsapp_updates_consent !== false) {
      await sendWhatsAppNotification(emailDetails, reminderType).catch(() => {});
    }

    if (reg.id) {
      await logReminderAttempt({
        registration_id: reg.id,
        reminder_type: reminderType,
        scheduled_at: schedule.startDatetime || new Date().toISOString(),
        sent_at: new Date().toISOString(),
        delivery_status: sendResult.success ? 'sent' : 'failed',
      });
      if (reminderType === 'post_webinar_followup' && sendResult.success) {
        await markFollowupSent(reg.id);
      }
    }

    return res.status(200).json({
      success: sendResult.success,
      reminderType,
      message:
        reminderType === 'post_webinar_followup'
          ? 'Post-webinar follow-up email dispatched.'
          : `Reminder (${reminderType.replace('_', ' ')}) dispatched.`,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to dispatch notification.' });
  }
});

/**
 * 10. ADMIN: GET REMINDER LOGS
 */
app.get('/api/webinars/reminder-logs', requireAdminAuth, async (_req, res) => {
  try {
    const logs = await getAllReminderLogs();
    return res.status(200).json({ success: true, logs });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to retrieve reminder logs.' });
  }
});

/**
 * 11. AUTOMATIC SCHEDULED REMINDER & POST-WEBINAR FOLLOW-UP ENGINE
 * Checks webinars and sends 24h, 1h, 15m reminders and post-webinar follow-ups idempotently
 */
async function processScheduledReminders() {
  try {
    const webinars = await getAllWebinars();
    const relevantWebinars = webinars.filter(
      (w) => w.status === 'published' || w.status === 'upcoming' || w.status === 'completed'
    );
    const nowMs = Date.now();
    const existingLogs = await getAllReminderLogs();

    for (const webinar of relevantWebinars) {
      if (!webinar.start_datetime && webinar.status !== 'completed') continue;
      const startMs = webinar.start_datetime ? new Date(webinar.start_datetime).getTime() : 0;
      const durationMs = (Number(webinar.duration_minutes) || 60) * 60000;
      const endMs = startMs > 0 ? startMs + durationMs : 0;
      const diffMinutes = startMs > 0 ? Math.round((startMs - nowMs) / 60000) : 0;
      const minutesSinceEnd = endMs > 0 ? Math.round((nowMs - endMs) / 60000) : 0;

      // Determine which reminder or post-webinar follow-up window applies
      let targetReminder: ReminderType | null = null;
      if (webinar.status === 'completed' || (endMs > 0 && minutesSinceEnd >= 60 && minutesSinceEnd <= 2880)) {
        targetReminder = 'post_webinar_followup';
      } else if (diffMinutes >= 1380 && diffMinutes <= 1500) {
        targetReminder = '24h_before';
      } else if (diffMinutes >= 50 && diffMinutes <= 75) {
        targetReminder = '1h_before';
      } else if (diffMinutes >= 10 && diffMinutes <= 25) {
        targetReminder = '15m_before';
      }

      if (!targetReminder) continue;

      const schedule = formatWebinarSchedule(webinar);

      // Get approved or attended registrations for this webinar with email reminder consent
      const registrations = await getAllRegistrations({ webinarId: webinar.id });
      const eligibleAttendees = registrations.filter(
        (r) =>
          (r.registration_status === 'approved' || r.registration_status === 'attended') &&
          r.email_reminders_consent !== false &&
          r.email
      );

      for (const attendee of eligibleAttendees) {
        if (!attendee.id) continue;

        // Idempotency check: did we already send or schedule this reminder/follow-up?
        const alreadyLogged = existingLogs.some(
          (log) => log.registration_id === attendee.id && log.reminder_type === targetReminder
        );
        if (alreadyLogged) continue;
        if (targetReminder === 'post_webinar_followup' && attendee.followup_sent_at) continue;

        // Ensure registration was created before the current window
        const registeredAtMs = new Date(attendee.registered_at || attendee.created_at || 0).getTime();
        if (registeredAtMs > nowMs) continue;

        const details: WebinarEmailDetails = {
          recipientEmail: attendee.email,
          recipientName: attendee.full_name,
          recipientPhone: attendee.whatsapp_number || attendee.phone || '',
          webinarId: webinar.id,
          webinarTitle: webinar.title,
          webinarDescription: webinar.description || '',
          date: schedule.date,
          time: schedule.time,
          duration: schedule.duration,
          startDatetime: schedule.startDatetime,
          registrationType: attendee.registration_type,
          amount: attendee.amount,
          paymentId: attendee.razorpay_payment_id || undefined,
          registrationReference: attendee.payment_reference || '',
          meetingUrl: webinar.meeting_url || undefined,
          whatsappGroupUrl: webinar.whatsapp_group_url || undefined,
        };

        try {
          const sendResult = await sendWebinarReminderEmail(details, targetReminder);

          if (attendee.whatsapp_updates_consent !== false) {
            await sendWhatsAppNotification(details, targetReminder).catch(() => {});
          }

          await logReminderAttempt({
            registration_id: attendee.id,
            reminder_type: targetReminder,
            scheduled_at: startMs > 0 ? new Date(startMs).toISOString() : new Date().toISOString(),
            sent_at: new Date().toISOString(),
            delivery_status: sendResult.success ? 'sent' : 'failed',
          });

          if (targetReminder === 'post_webinar_followup' && sendResult.success) {
            await markFollowupSent(attendee.id);
          }
        } catch (dispatchErr: any) {
          await logReminderAttempt({
            registration_id: attendee.id,
            reminder_type: targetReminder,
            scheduled_at: startMs > 0 ? new Date(startMs).toISOString() : new Date().toISOString(),
            delivery_status: 'failed',
            error_message: dispatchErr?.message || 'Dispatch error',
          });
        }
      }
    }
  } catch (cronErr) {
    console.warn('[Reminders Cron] Cycle notice:', cronErr);
  }
}

// CRON HTTP trigger (protected by CRON_SECRET or valid admin session)
app.post('/api/cron/reminders', async (req, res) => {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const headerSecret = String(req.headers['x-cron-secret'] || '').trim();
  const bearerToken = extractBearerToken(req);

  const authorizedByCronSecret =
    Boolean(cronSecret) &&
    ((headerSecret && timingSafeEqualStr(headerSecret, cronSecret)) ||
      (bearerToken && timingSafeEqualStr(bearerToken, cronSecret)));

  const authorizedByAdmin = Boolean(bearerToken && verifyAdminSessionToken(bearerToken));

  if (!authorizedByCronSecret && !authorizedByAdmin) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Valid CRON_SECRET or admin token required.' });
  }

  await processScheduledReminders();
  return res.status(200).json({ success: true, message: 'Reminders evaluation cycle executed.' });
});

// Run automated reminder check every 60 seconds
setInterval(processScheduledReminders, 60000);

// Ensure any unhandled API endpoints return standard JSON
app.all('/api/*', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.path}`,
  });
});

// JSON error handler for all /api routes
app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[API Error Handler]', err?.stack || err);
  const statusCode = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(statusCode).json({
    success: false,
    message: err.message || 'An unexpected server error occurred. Please try again.',
  });
});

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.join(process.cwd(), 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[CBM Academy Server] Listening on http://localhost:${PORT}`);
  });
}

startServer();
