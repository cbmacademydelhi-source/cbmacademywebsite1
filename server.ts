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
  sendWebinarConfirmationEmail,
  sendWebinarReminderEmail,
} from './server/emailServer.ts';
import type { ReminderType } from './server/emailServer.ts';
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
    webhookConfigured: isWebhookConfigured(),
    razorpayKeyId: isRazorpayConfigured() ? getRazorpayKeyId() : null,
  });
});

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

    // Check duplicate registration
    const existing = await checkExistingRegistration(email, webinarId);
    if (existing.exists) {
      return res.status(200).json({
        success: true,
        alreadyRegistered: true,
        reference: (existing.record as any)?.payment_reference || 'CBM-REGISTERED',
        webinarTitle: webinar.title,
        message: 'You are already registered for this webinar! We have sent the confirmation and joining details to your email.',
      });
    }

    // Save registration to Supabase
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
      email_reminders_consent: Boolean(emailRemindersConsent),
      whatsapp_updates_consent: Boolean(whatsappUpdatesConsent),
      registration_type: 'free',
      amount: 0,
      currency: 'INR',
      payment_status: 'not_required',
      registration_status: 'approved',
    });

    // Send automated confirmation email
    sendWebinarConfirmationEmail({
      recipientEmail: email.trim(),
      recipientName: fullName.trim(),
      recipientPhone: contactPhone,
      webinarId: webinar.id,
      webinarTitle: webinar.title,
      webinarDescription: webinar.description || '',
      date: req.body.date || 'Upcoming Live Masterclass',
      time: req.body.time || '6:00 PM IST',
      duration: req.body.duration || `${webinar.duration_minutes || 60} mins`,
      registrationType: 'free',
      amount: 0,
      registrationReference: saved.reference,
      meetingUrl: webinar.meeting_url || undefined,
      whatsappGroupUrl: webinar.whatsapp_group_url || undefined,
    })
      .then(async (emailRes) => {
        if (emailRes.success) {
          await markConfirmationEmailSent(saved.id);
        }
      })
      .catch((err) => console.warn('[Server] Email dispatch error:', err));

    return res.status(200).json({
      success: true,
      registrationId: saved.id,
      reference: saved.reference,
      webinarTitle: webinar.title,
      date: req.body.date || 'Upcoming',
      time: req.body.time || '6:00 PM IST',
      duration: req.body.duration || '60 mins',
      meetingUrl: webinar.meeting_url || null,
      whatsappGroupUrl: webinar.whatsapp_group_url || null,
      message: 'Registration Confirmed! Confirmation email and calendar invite have been dispatched.',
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
      email_reminders_consent: Boolean(emailRemindersConsent),
      whatsapp_updates_consent: Boolean(whatsappUpdatesConsent),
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
      registrationId,
      email,
      fullName,
      phone,
      amount,
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Incomplete payment credentials for verification.',
      });
    }

    if (!isRazorpayConfigured()) {
      return res.status(503).json({
        success: false,
        message: 'Payment verification is unavailable: Razorpay credentials are not configured on the server.',
      });
    }

    const isValid = verifyPaymentSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    });

    if (!isValid) {
      console.error(`[Server] Signature mismatch for order: ${razorpay_order_id}`);
      await markRegistrationPaymentFailed(registrationId || razorpay_order_id);
      return res.status(400).json({
        success: false,
        message: 'Payment verification failed. Invalid transaction signature.',
      });
    }

    const existingReg = await getRegistrationByIdOrRef(registrationId || razorpay_order_id);
    const dbWebinarForVerify = req.body.webinarId
      ? await getWebinarById(req.body.webinarId)
      : existingReg?.webinar_id
      ? await getWebinarById(existingReg.webinar_id)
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
        message: 'Could not verify the webinar fee amount for this payment.',
      });
    }

    let verifiedPaidPrice = authoritativeExpectedPrice;
    try {
      const rzpPayment: any = await fetchRazorpayPayment(razorpay_payment_id);
      if (rzpPayment) {
        if (rzpPayment.order_id && rzpPayment.order_id !== razorpay_order_id) {
          await markRegistrationPaymentFailed(registrationId || razorpay_order_id);
          return res.status(400).json({
            success: false,
            message: 'Payment verification failed. Order ID mismatch.',
          });
        }
        const paidPaise = Number(rzpPayment.amount || 0);
        const expectedPaise = Math.round(authoritativeExpectedPrice * 100);
        if (paidPaise > 0 && paidPaise !== expectedPaise) {
          console.error(
            `[Server] Payment amount mismatch for ${razorpay_payment_id}: paid ${paidPaise} paise vs expected ${expectedPaise} paise`
          );
          await markRegistrationPaymentFailed(registrationId || razorpay_order_id);
          return res.status(400).json({
            success: false,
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

    const webinarPrice = verifiedPaidPrice;

    const approval = await approveRegistrationPayment({
      registrationId,
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      paidAmount: webinarPrice,
      expectedAmount: authoritativeExpectedPrice,
    });

    let reg = approval.registration;

    if (!approval.success) {
      console.warn('[Server] Registration record not found by ID during payment approval, creating one now:', approval.error);
      const saved = await saveWebinarRegistration({
        id: registrationId || `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        webinar_id: req.body.webinarId || 'paid-masterclass',
        webinar_title: req.body.webinarTitle || 'Paid Masterclass',
        full_name: fullName || 'Masterclass Attendee',
        email: email ? email.trim().toLowerCase() : '',
        whatsapp_number: phone || '',
        phone: phone || '',
        registration_type: 'paid',
        amount: webinarPrice,
        currency: 'INR',
        payment_status: 'paid',
        registration_status: 'approved',
        email_reminders_consent: Boolean(req.body.emailRemindersConsent ?? true),
        whatsapp_updates_consent: Boolean(req.body.whatsappUpdatesConsent ?? true),
        payment_reference: `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
        paid_at: new Date().toISOString(),
      });
      reg = (await getRegistrationByIdOrRef(saved.id)) || undefined;
    }

    const webinar = reg ? await getWebinarById(reg.webinar_id) : null;

    sendWebinarConfirmationEmail({
      recipientEmail: email || reg?.email || '',
      recipientName: fullName || reg?.full_name || '',
      recipientPhone: phone || reg?.whatsapp_number || reg?.phone || '',
      webinarId: reg?.webinar_id || '',
      webinarTitle: reg?.webinar_title || webinar?.title || 'Paid Masterclass',
      webinarDescription: webinar?.description || '',
      registrationType: 'paid',
      amount: webinarPrice,
      paymentId: razorpay_payment_id,
      registrationReference: reg?.payment_reference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`,
      meetingUrl: webinar?.meeting_url || undefined,
      whatsappGroupUrl: webinar?.whatsapp_group_url || undefined,
    })
      .then(async (eRes) => {
        if (eRes.success && reg?.id) await markConfirmationEmailSent(reg.id);
      })
      .catch((err) => console.warn('[Server] Email dispatch error:', err));

    return res.status(200).json({
      success: true,
      message: 'Payment verified! Your webinar registration is confirmed.',
      paymentId: razorpay_payment_id,
      reference: reg?.payment_reference,
      amount: webinarPrice,
      registrationStatus: 'approved',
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
      const payment = event.payload.payment.entity;
      const orderId = payment.order_id;
      const paymentId = payment.id;
      const amount = payment.amount / 100;

      await approveRegistrationPayment({
        orderId,
        paymentId,
        paidAmount: amount,
      });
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
 * 9. ADMIN: RESEND CONFIRMATION EMAIL
 */
app.post('/api/webinars/resend-email', requireAdminAuth, async (req, res) => {
  try {
    const { registrationId } = req.body;
    const reg = await getRegistrationByIdOrRef(registrationId);
    if (!reg) {
      return res.status(404).json({ success: false, message: 'Registration not found' });
    }

    const webinar = await getWebinarById(reg.webinar_id);
    const emailRes = await sendWebinarConfirmationEmail({
      recipientEmail: reg.email,
      recipientName: reg.full_name,
      recipientPhone: reg.whatsapp_number || reg.phone || '',
      webinarId: reg.webinar_id,
      webinarTitle: reg.webinar_title || webinar?.title || 'CBM Academy Masterclass',
      webinarDescription: webinar?.description || '',
      registrationType: reg.registration_type,
      amount: reg.amount,
      registrationReference: reg.payment_reference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`,
      meetingUrl: webinar?.meeting_url || undefined,
      whatsappGroupUrl: webinar?.whatsapp_group_url || undefined,
    });

    if (emailRes.success) {
      await markConfirmationEmailSent(reg.id!);
    }

    return res.status(200).json({ success: true, message: 'Confirmation email re-dispatched.' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: 'Failed to resend confirmation email.' });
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
 * 11. AUTOMATIC SCHEDULED REMINDER ENGINE & CRON ENDPOINT
 * Checks active webinars and sends 24h, 1h, and 15m reminders to consented approved attendees
 */
async function processScheduledReminders() {
  try {
    const webinars = await getAllWebinars();
    const activeWebinars = webinars.filter((w) => w.status === 'published' || w.status === 'upcoming');
    const nowMs = Date.now();

    for (const webinar of activeWebinars) {
      if (!webinar.start_datetime) continue;
      const startMs = new Date(webinar.start_datetime).getTime();
      const diffMs = startMs - nowMs;
      const diffMinutes = Math.round(diffMs / 60000);

      // Determine which reminder window applies
      let targetReminder: ReminderType | null = null;
      if (diffMinutes >= 1380 && diffMinutes <= 1500) {
        // ~23h to ~25h before
        targetReminder = '24h_before';
      } else if (diffMinutes >= 50 && diffMinutes <= 75) {
        // ~50m to ~75m before
        targetReminder = '1h_before';
      } else if (diffMinutes >= 10 && diffMinutes <= 25) {
        // ~10m to ~25m before
        targetReminder = '15m_before';
      }

      if (!targetReminder) continue;

      // Get approved registrations for this webinar with email consent
      const registrations = await getAllRegistrations({ webinarId: webinar.id });
      const eligibleAttendees = registrations.filter(
        (r) =>
          r.registration_status === 'approved' &&
          Boolean(r.email_reminders_consent) &&
          r.email
      );

      const existingLogs = await getAllReminderLogs();

      for (const attendee of eligibleAttendees) {
        if (!attendee.id) continue;

        // Idempotency check: did we already send or schedule this reminder?
        const alreadyLogged = existingLogs.some(
          (log) => log.registration_id === attendee.id && log.reminder_type === targetReminder
        );
        if (alreadyLogged) continue;

        // Ensure registration was created before the window (never send retroactively)
        const registeredAtMs = new Date(attendee.registered_at || attendee.created_at || 0).getTime();
        if (registeredAtMs > nowMs) continue;

        try {
          const sendResult = await sendWebinarReminderEmail(
            {
              recipientEmail: attendee.email,
              recipientName: attendee.full_name,
              recipientPhone: attendee.whatsapp_number || attendee.phone || '',
              webinarId: webinar.id,
              webinarTitle: webinar.title,
              webinarDescription: webinar.description || '',
              duration: `${webinar.duration_minutes || 60} mins`,
              registrationType: attendee.registration_type,
              amount: attendee.amount,
              registrationReference: attendee.payment_reference || '',
              meetingUrl: webinar.meeting_url || undefined,
              whatsappGroupUrl: webinar.whatsapp_group_url || undefined,
            },
            targetReminder
          );

          await logReminderAttempt({
            registration_id: attendee.id,
            reminder_type: targetReminder,
            scheduled_at: new Date(startMs).toISOString(),
            sent_at: new Date().toISOString(),
            delivery_status: sendResult.success ? 'sent' : 'failed',
          });
        } catch (dispatchErr: any) {
          await logReminderAttempt({
            registration_id: attendee.id,
            reminder_type: targetReminder,
            scheduled_at: new Date(startMs).toISOString(),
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
