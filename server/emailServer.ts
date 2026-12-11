/**
 * CBM Academy Webinar Email Server
 * Handles automated confirmation emails and scheduled reminder dispatch
 * Supports Resend API (RESEND_API_KEY) with Web3Forms & transactional logging fallbacks.
 */

export interface WebinarEmailDetails {
  recipientEmail: string;
  recipientName: string;
  recipientPhone: string;
  webinarId: string;
  webinarTitle: string;
  webinarDescription?: string;
  host?: string;
  venue?: string;
  classroomAddress?: string;
  weeklySchedule?: string;
  syllabusModules?: string[];
  learningOutcomes?: string[];
  instructions?: string;
  date?: string;
  time?: string;
  duration?: string;
  durationMinutes?: number;
  startDatetime?: string | null;
  registrationType: 'free' | 'paid';
  amount: number;
  paymentId?: string;
  registrationId?: string;
  registrationReference: string;
  meetingUrl?: string;
  whatsappGroupUrl?: string;
}

export type ReminderType = '24h_before' | '1h_before' | '15m_before' | 'post_webinar_followup';

const CBM_WHATSAPP_NUMBER = '919211583150';
const CBM_WHATSAPP_DISPLAY = '+91 92115 83150';
const CBM_ACADEMY_EMAIL = 'office@cbmacademy.in';
const CBM_ACADEMY_ADDRESS =
  'E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025';

function getResendApiKey(): string {
  return (process.env.RESEND_API_KEY || '').trim();
}

function getResendFromEmail(): string {
  return (process.env.RESEND_FROM_EMAIL || 'CBM Academy <onboarding@resend.dev>').trim();
}

function getWeb3FormsKey(): string {
  return (
    process.env.VITE_WEB3FORMS_ACCESS_KEY || '4a2c0a81-481c-4274-a599-cc3f97947c19'
  ).trim();
}

function formatInr(amount: number): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '₹0';
  return Number.isInteger(num) ? `₹${num.toLocaleString('en-IN')}` : `₹${num.toFixed(2)}`;
}

function formatTimeWithIst(time?: string): string {
  const clean = (time || '').trim();
  if (!clean) return 'To be announced (IST)';
  if (/\bIST\b/i.test(clean) || /calendar/i.test(clean)) return clean;
  return `${clean} IST`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseWebinarStartDate(
  startDatetime?: string | null,
  dateStr?: string,
  timeStr?: string
): Date | null {
  if (startDatetime) {
    const parsed = new Date(startDatetime);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }

  const cleanDate = (dateStr || '').trim();
  const cleanTime = (timeStr || '').trim();
  if (cleanDate) {
    const combined = cleanTime
      ? `${cleanDate} ${cleanTime.replace(/\bIST\b/i, '+05:30')}`
      : `${cleanDate} 18:00:00 +05:30`;
    const parsedCombined = Date.parse(combined);
    if (!Number.isNaN(parsedCombined)) return new Date(parsedCombined);

    const parsedDate = Date.parse(cleanDate);
    if (!Number.isNaN(parsedDate)) return new Date(parsedDate);
  }
  return null;
}

function parseDurationMinutes(duration?: string, fallback = 60): number {
  if (!duration) return fallback;
  const nums = Number(String(duration).replace(/[^0-9]/g, ''));
  return Number.isFinite(nums) && nums > 0 && nums <= 600 ? nums : fallback;
}

/**
 * Generate Google Calendar Web URL for one-click add
 */
export function generateGoogleCalendarUrl(
  title: string,
  description: string,
  dateStr?: string,
  timeStr?: string,
  durationMinutes = 60,
  meetingUrl?: string,
  startDatetime?: string | null
): string {
  try {
    const resolvedStart =
      parseWebinarStartDate(startDatetime, dateStr, timeStr) ||
      new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(resolvedStart.getTime() + durationMinutes * 60 * 1000);

    const formatGCal = (d: Date) =>
      d.toISOString().replace(/-|:|\.\d\d\d/g, '');

    const safeMeeting = safeHttpUrl(meetingUrl);
    const detailsText = `${description || ''}\n\nLive Access: ${safeMeeting || 'Link will be sent before start'}\nOrganized by CBM Academy Delhi.`;

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      details: detailsText,
      location: safeMeeting || 'Online Live Stream (Google Meet / Zoom)',
      dates: `${formatGCal(resolvedStart)}/${formatGCal(end)}`,
    });

    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  } catch {
    return 'https://calendar.google.com';
  }
}

/**
 * Normalize phone number to digits with India default country code (91) for WhatsApp links
 */
function normalizeWhatsAppPhone(phone?: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

/**
 * Build safe WhatsApp confirmation URL:
 * - target='academy': attendee clicks to confirm & receive WhatsApp updates from CBM Academy
 * - target='attendee': admin clicks to send direct WhatsApp confirmation to attendee
 */
export function buildWhatsAppConfirmationUrl(
  details: WebinarEmailDetails,
  target: 'academy' | 'attendee' = 'academy'
): string {
  const isPaid = details.registrationType === 'paid';
  const sessionDate = details.date || 'Upcoming Live Masterclass';
  const sessionTime = details.time || '6:00 PM IST';
  const safeMeeting = safeHttpUrl(details.meetingUrl);
  const safeGroup = safeHttpUrl(details.whatsappGroupUrl);

  const lines =
    target === 'academy'
      ? [
          `Hi CBM Academy! I just confirmed my seat for "${details.webinarTitle}".`,
          `Name: ${details.recipientName}`,
          `Ref ID: ${details.registrationReference}`,
          ...(isPaid && details.paymentId ? [`Payment ID: ${details.paymentId} (${formatInr(details.amount)} Verified)`] : []),
          `Schedule: ${sessionDate} • ${sessionTime}`,
          `Please keep me updated with reminders and the live joining link.`,
        ]
      : [
          `Hi ${details.recipientName}, your registration for "${details.webinarTitle}" with CBM Academy is CONFIRMED!`,
          `Ref ID: ${details.registrationReference}`,
          ...(isPaid ? [`Payment Verified: ${formatInr(details.amount)}${details.paymentId ? ` (${details.paymentId})` : ''}`] : ['Access: Free Masterclass']),
          `Schedule: ${sessionDate} • ${sessionTime}`,
          ...(safeMeeting ? [`Live Joining Link: ${safeMeeting}`] : ['Joining Link: Will be shared 15 mins before the session.']),
          ...(safeGroup ? [`WhatsApp Community: ${safeGroup}`] : []),
        ];

  const destination =
    target === 'attendee'
      ? normalizeWhatsAppPhone(details.recipientPhone) || CBM_WHATSAPP_NUMBER
      : CBM_WHATSAPP_NUMBER;

  return `https://wa.me/${destination}?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Optional server-side WhatsApp dispatch if WHATSAPP_WEBHOOK_URL is configured in server env
 */
export async function sendWhatsAppNotification(
  details: WebinarEmailDetails,
  eventType: 'confirmation' | ReminderType
): Promise<{ success: boolean; dispatched: boolean; whatsappUrl: string; message: string }> {
  const whatsappUrl = buildWhatsAppConfirmationUrl(details, 'academy');
  const webhookUrl = (process.env.WHATSAPP_WEBHOOK_URL || '').trim();
  const safeWebhook = safeHttpUrl(webhookUrl);

  if (safeWebhook) {
    try {
      const parsed = new URL(safeWebhook);
      const blockedHost = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(
        parsed.hostname
      );
      if (!blockedHost) {
        const res = await fetch(safeWebhook, {
          method: 'POST',
          signal: AbortSignal.timeout(4000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: eventType,
            phone: normalizeWhatsAppPhone(details.recipientPhone) || details.recipientPhone,
            name: details.recipientName,
            email: details.recipientEmail,
            webinarId: details.webinarId,
            webinarTitle: details.webinarTitle,
            date: details.date || 'Upcoming',
            time: details.time || '6:00 PM IST',
            reference: details.registrationReference,
            paymentId: details.paymentId || null,
            amount: details.amount,
            meetingUrl: safeHttpUrl(details.meetingUrl),
            whatsappGroupUrl: safeHttpUrl(details.whatsappGroupUrl),
          }),
        });
        if (res.ok) {
          return {
            success: true,
            dispatched: true,
            whatsappUrl,
            message: 'WhatsApp notification dispatched via webhook.',
          };
        }
      }
    } catch (err: any) {
      console.warn('[WhatsApp] Webhook dispatch notice:', err?.message || err);
    }
  }

  return {
    success: true,
    dispatched: false,
    whatsappUrl,
    message: 'WhatsApp confirmation link generated.',
  };
}

const CONFIRMATION_EMAIL_SUBJECT = 'Registration Confirmed | CBM Academy';
const sentConfirmationKeys = new Set<string>();
const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const EXPLORE_OR_SYLLABUS_HEADING_RE =
  /^(?:what\s+you(?:'|’)?ll\s+explore|what\s+you\s+will\s+explore|topics?\s+(?:you(?:'|’)?ll|you\s+will)\s+explore|course\s+syllabus(?:\s*(?:&|and)\s*modules?)?|syllabus|course\s+modules?|modules?(?:\s+covered)?|curriculum)\s*:?\s*$/i;
const TAKEAWAYS_HEADING_RE =
  /^(?:key\s+takeaways?|what\s+you(?:'|’)?ll\s+learn|what\s+you\s+will\s+learn|learning\s+outcomes?)\s*:?\s*$/i;
const SCHEDULE_HEADING_RE =
  /^(?:weekly\s+class\s+schedule|weekly\s+schedule|class\s+schedule|batch\s+schedule|schedule)\s*:?\s*$/i;
const INSTRUCTIONS_HEADING_RE =
  /^(?:important\s+instructions?(?:\s+for\s+students?)?|joining\s+instructions?|student\s+instructions?|instructions?)\s*:?\s*$/i;

function stripListPrefix(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-•*–—]|(?:\d+[.)]))\s+/, '')
    .trim();
}

function formatIsoDateClean(rawDate: string): string {
  const trimmed = rawDate.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const dt = new Date(`${trimmed}T00:00:00+05:30`);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
    }
  }
  return trimmed;
}

function format24hTimeClean(rawTime: string): string {
  const trimmed = rawTime.trim();
  if (!trimmed) return '';
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (match) {
    const h24 = Number(match[1]);
    const mins = match[2];
    if (h24 >= 0 && h24 <= 23) {
      const period = h24 >= 12 ? 'PM' : 'AM';
      const h12 = h24 % 12 || 12;
      return `${h12}:${mins} ${period} IST`;
    }
  }
  return /\b(IST|UTC|GMT)\b/i.test(trimmed) ? trimmed : `${trimmed} IST`;
}

function formatDurationClean(durationMinutes?: number, durationStr?: string): string {
  const mins = typeof durationMinutes === 'number' ? durationMinutes : Number(durationMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    if (mins >= 60 && mins % 30 === 0) {
      const hours = mins / 60;
      const hrsLabel = hours === 1 ? '1 Hour' : `${hours} Hours`;
      return `${mins} mins (${hrsLabel})`;
    }
    return `${mins} mins`;
  }
  return (durationStr || '').trim();
}

function parseStructuredCourseDescription(rawDescription?: string) {
  const raw = (rawDescription || '').replace(/\r\n/g, '\n');
  const introLines: string[] = [];
  const modules: string[] = [];
  const outcomes: string[] = [];
  const scheduleLines: string[] = [];
  const instructionLines: string[] = [];

  let section: 'intro' | 'modules' | 'outcomes' | 'schedule' | 'instructions' = 'intro';
  for (const rawLine of raw.split('\n')) {
    const trimmed = rawLine.trim();
    if (EXPLORE_OR_SYLLABUS_HEADING_RE.test(trimmed)) {
      section = 'modules';
      continue;
    }
    if (TAKEAWAYS_HEADING_RE.test(trimmed)) {
      section = 'outcomes';
      continue;
    }
    if (SCHEDULE_HEADING_RE.test(trimmed)) {
      section = 'schedule';
      continue;
    }
    if (INSTRUCTIONS_HEADING_RE.test(trimmed)) {
      section = 'instructions';
      continue;
    }

    if (section === 'intro') {
      introLines.push(rawLine);
    } else if (section === 'modules') {
      const cleaned = stripListPrefix(trimmed);
      if (cleaned) modules.push(cleaned);
    } else if (section === 'outcomes') {
      const cleaned = stripListPrefix(trimmed);
      if (cleaned) outcomes.push(cleaned);
    } else if (section === 'schedule') {
      if (trimmed) scheduleLines.push(trimmed);
    } else if (section === 'instructions') {
      if (trimmed) instructionLines.push(trimmed);
    }
  }

  return {
    courseDetails: introLines.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    modules,
    outcomes,
    weeklySchedule: scheduleLines.join('\n').trim(),
    instructions: instructionLines.join('\n').trim(),
  };
}

/**
 * Dispatch Branded CBM Academy Complete Course & Registration Confirmation Email via Resend
 */
export async function sendWebinarConfirmationEmail(
  details: WebinarEmailDetails,
  options?: { forceResend?: boolean }
): Promise<{
  success: boolean;
  messageId?: string;
  status?: 'sent' | 'duplicate_prevented' | 'failed' | 'skipped';
  attempts?: number;
  httpStatus?: number | null;
  retryable?: boolean;
  message: string;
}> {
  const cleanRecipientEmail = (details.recipientEmail || '').trim().toLowerCase();
  const cleanStudentName = (details.recipientName || '').trim();
  const cleanTitle = (details.webinarTitle || '').trim();
  const cleanHost = (details.host || '').trim();
  const cleanClassroomAddress = (details.classroomAddress || details.venue || '').trim();
  const cleanPaymentId = (details.paymentId || '').trim();
  const cleanRegistrationId = (details.registrationId || '').trim();
  const isPaid = details.registrationType === 'paid';
  const refCode =
    (details.registrationReference || '').trim() ||
    `CBM-WEB-${Date.now().toString(36).toUpperCase()}`;

  const dedupeKey = isPaid
    ? cleanPaymentId
      ? `payment:${cleanPaymentId}`
      : ''
    : cleanRegistrationId
    ? `free-reg:${cleanRegistrationId}`
    : refCode
    ? `free-ref:${refCode}`
    : '';

  if (!options?.forceResend && dedupeKey && sentConfirmationKeys.has(dedupeKey)) {
    console.log(
      `[Email] Skipping duplicate registration confirmation email for ${dedupeKey}`
    );
    return {
      success: true,
      status: 'duplicate_prevented',
      messageId: cleanPaymentId || cleanRegistrationId || refCode,
      message: isPaid
        ? 'Confirmation email already sent for this payment'
        : 'Confirmation email already sent for this registration',
    };
  }

  const parsedDesc = parseStructuredCourseDescription(details.webinarDescription);
  const courseDetails = parsedDesc.courseDetails;
  const syllabusModules =
    Array.isArray(details.syllabusModules) && details.syllabusModules.length > 0
      ? details.syllabusModules.map((s) => stripListPrefix(s)).filter(Boolean)
      : parsedDesc.modules;
  const learningOutcomes =
    Array.isArray(details.learningOutcomes) && details.learningOutcomes.length > 0
      ? details.learningOutcomes.map((s) => stripListPrefix(s)).filter(Boolean)
      : parsedDesc.outcomes;
  const weeklySchedule = (details.weeklySchedule || '').trim() || parsedDesc.weeklySchedule;
  const customInstructions = (details.instructions || '').trim() || parsedDesc.instructions;

  let sessionDate = '';
  let sessionTime = '';
  if (details.startDatetime) {
    const startDt = new Date(details.startDatetime);
    if (!Number.isNaN(startDt.getTime())) {
      sessionDate = startDt.toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
      sessionTime =
        startDt.toLocaleTimeString('en-IN', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'Asia/Kolkata',
        }) + ' IST';
    }
  }
  if (!sessionDate) {
    sessionDate = formatIsoDateClean(details.date || '');
  }
  if (!sessionTime) {
    sessionTime = format24hTimeClean(details.time || '');
  }

  const sessionDuration = formatDurationClean(details.durationMinutes, details.duration);
  const safeMeetingUrl = safeHttpUrl(details.meetingUrl);
  const safeWhatsappGroupUrl = safeHttpUrl(details.whatsappGroupUrl);
  const whatsappSupportUrl = buildWhatsAppConfirmationUrl(
    {
      ...details,
      date: sessionDate || details.date,
      time: sessionTime || details.time,
      registrationReference: refCode,
    },
    'academy'
  );
  const amountFormatted =
    isPaid && Number.isFinite(Number(details.amount)) && Number(details.amount) > 0
      ? formatInr(details.amount)
      : !isPaid
      ? '₹0 (Free Registration)'
      : '';

  const subject = CONFIRMATION_EMAIL_SUBJECT;
  const safeSubject = escapeHtml(subject);
  const courseDetailsHtml = courseDetails
    ? escapeHtml(courseDetails).replace(/\r?\n/g, '<br />')
    : '';
  const weeklyScheduleHtml = weeklySchedule
    ? escapeHtml(weeklySchedule).replace(/\r?\n/g, '<br />')
    : '';
  const customInstructionsHtml = customInstructions
    ? escapeHtml(customInstructions).replace(/\r?\n/g, '<br />')
    : '';

  const detailRows: Array<{ label: string; valueHtml: string; valueText: string }> = [];

  if (cleanStudentName) {
    detailRows.push({
      label: 'Student Name',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(cleanStudentName)}</span>`,
      valueText: cleanStudentName,
    });
  }
  detailRows.push({
    label: 'Registration Status',
    valueHtml: `<span style="color:#059669;font-weight:700;">Confirmed</span>`,
    valueText: 'Confirmed',
  });
  if (cleanTitle) {
    detailRows.push({
      label: 'Course / Masterclass',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(cleanTitle)}</span>`,
      valueText: cleanTitle,
    });
  }
  if (sessionDuration) {
    detailRows.push({
      label: 'Course Duration',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(sessionDuration)}</span>`,
      valueText: sessionDuration,
    });
  }
  if (sessionDate) {
    detailRows.push({
      label: 'Class Date',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(sessionDate)}</span>`,
      valueText: sessionDate,
    });
  }
  if (sessionTime) {
    detailRows.push({
      label: 'Class Timing',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(sessionTime)}</span>`,
      valueText: sessionTime,
    });
  }
  if (weeklySchedule) {
    detailRows.push({
      label: 'Weekly Class Schedule',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${weeklyScheduleHtml}</span>`,
      valueText: weeklySchedule,
    });
  }
  if (cleanClassroomAddress) {
    detailRows.push({
      label: 'Offline Classroom Address',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(cleanClassroomAddress)}</span>`,
      valueText: cleanClassroomAddress,
    });
  }
  if (safeMeetingUrl) {
    detailRows.push({
      label: 'Online Meeting Link',
      valueHtml: `<a href="${escapeHtml(safeMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563EB;font-weight:700;text-decoration:underline;word-break:break-all;">${escapeHtml(safeMeetingUrl)}</a>`,
      valueText: safeMeetingUrl,
    });
  }
  if (cleanHost) {
    detailRows.push({
      label: 'Instructor / Host',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(cleanHost)}</span>`,
      valueText: cleanHost,
    });
  }
  if (amountFormatted) {
    detailRows.push({
      label: 'Amount Paid',
      valueHtml: isPaid
        ? `<span style="color:#072B57;font-weight:800;">${escapeHtml(amountFormatted)} (Verified)</span>`
        : `<span style="color:#059669;font-weight:800;">&#8377;0 (Free Registration)</span>`,
      valueText: isPaid ? `${amountFormatted} (Verified)` : '₹0 (Free Registration)',
    });
  }
  if (isPaid && cleanPaymentId) {
    detailRows.push({
      label: 'Razorpay Payment ID',
      valueHtml: `<span style="color:#072B57;font-weight:700;font-family:monospace;">${escapeHtml(cleanPaymentId)}</span>`,
      valueText: cleanPaymentId,
    });
  }
  if (refCode) {
    detailRows.push({
      label: 'Registration Reference ID',
      valueHtml: `<span style="color:#EA580C;font-weight:700;font-family:monospace;">${escapeHtml(refCode)}</span>`,
      valueText: refCode,
    });
  }

  const rowsHtml = detailRows
    .map((row, idx) => {
      const borderStyle = idx < detailRows.length - 1 ? 'border-bottom:1px dashed #E2E8F0;' : '';
      return `<tr>
                  <td style="padding:9px 0; color:#64748B; width:42%; vertical-align:top; ${borderStyle}">${escapeHtml(row.label)}</td>
                  <td style="padding:9px 0; text-align:right; vertical-align:top; ${borderStyle}">${row.valueHtml}</td>
                </tr>`;
    })
    .join('\n');

  const introParts: string[] = ['Thank you for registering with <strong>CBM Academy</strong>.'];
  if (isPaid && amountFormatted) {
    introParts.push(
      `Your payment of <strong>${escapeHtml(amountFormatted)}</strong> has been successfully verified.`
    );
  } else if (isPaid) {
    introParts.push('Your payment has been successfully verified.');
  }
  if (cleanTitle) {
    introParts.push(
      `Your registration for <strong>${escapeHtml(cleanTitle)}</strong> is officially confirmed.`
    );
  } else {
    introParts.push('Your registration is officially confirmed.');
  }

  const hasSyllabusSection = syllabusModules.length > 0 || learningOutcomes.length > 0;

  const joiningBulletsHtml: string[] = [
    'Please arrive or join at least <strong>10 minutes prior</strong> to the scheduled start time.',
    `Keep your Registration Reference ID (<strong>${escapeHtml(refCode)}</strong>)${isPaid && cleanPaymentId ? ` and Razorpay Payment ID (<strong>${escapeHtml(cleanPaymentId)}</strong>)` : ''} saved for your records.`,
  ];
  if (safeMeetingUrl) {
    joiningBulletsHtml.push(
      'Use the <strong>Join Live Session</strong> button or Online Meeting Link above with a stable internet connection to enter on time.'
    );
  }
  if (cleanClassroomAddress) {
    joiningBulletsHtml.push(
      `Please report to the classroom address listed above (<strong>${escapeHtml(cleanClassroomAddress)}</strong>) with this confirmation email ready.`
    );
  }
  joiningBulletsHtml.push(
    `For joining assistance, schedule queries, or support, message us on WhatsApp at <a href="${escapeHtml(whatsappSupportUrl)}" target="_blank" rel="noopener noreferrer" style="color:#15803D; font-weight:700; text-decoration:underline;">${CBM_WHATSAPP_DISPLAY}</a> or email <a href="mailto:${CBM_ACADEMY_EMAIL}" style="color:#072B57; font-weight:600;">${CBM_ACADEMY_EMAIL}</a>.`
  );

  const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
</head>
<body style="margin:0; padding:24px 12px; background-color:#F1F5F9; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px; margin:0 auto; background-color:#FFFFFF; border-radius:14px; border:1px solid #E2E8F0; overflow:hidden; box-shadow:0 4px 16px rgba(7, 43, 87, 0.06);">
    <tr>
      <td style="background-color:#072B57; padding:30px 28px; text-align:center;">
        <p style="margin:0 0 8px; color:#FED7AA; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:1.4px;">
          CBM Academy &bull; New Delhi
        </p>
        <h1 style="margin:0 0 10px; color:#FFFFFF; font-size:24px; font-weight:800; letter-spacing:-0.4px; line-height:1.25;">
          Registration Confirmed!
        </h1>
        <span style="display:inline-block; padding:5px 14px; border-radius:999px; background-color:#10B981; color:#FFFFFF; font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px;">
          ${isPaid ? 'Payment Verified &bull; Seat Confirmed' : 'Seat Confirmed &bull; Free Registration'}
        </span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px; font-size:15px; color:#072B57; line-height:1.5;">
          ${cleanStudentName ? `Dear <strong>${escapeHtml(cleanStudentName)}</strong>,` : 'Hello,'}
        </p>
        <p style="margin:0 0 20px; font-size:14px; color:#475569; line-height:1.65;">
          ${introParts.join(' ')} Below are your complete course, schedule, and support details.
        </p>
        ${
          cleanTitle
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFF7ED; border:1px solid #FED7AA; border-radius:10px; margin-bottom:20px;">
          <tr>
            <td style="padding:16px 18px;">
              <p style="margin:0 0 4px; font-size:11px; font-weight:800; color:#EA580C; text-transform:uppercase; letter-spacing:0.8px;">
                Selected Course / Masterclass
              </p>
              <h2 style="margin:0; font-size:18px; font-weight:800; color:#072B57; line-height:1.35;">
                ${escapeHtml(cleanTitle)}
              </h2>
              ${cleanHost ? `<p style="margin:6px 0 0; font-size:12px; color:#64748B;">Instructor / Host: <strong style="color:#072B57;">${escapeHtml(cleanHost)}</strong></p>` : ''}
              ${courseDetailsHtml ? `<p style="margin:10px 0 0; font-size:13px; color:#334155; line-height:1.6;">${courseDetailsHtml}</p>` : ''}
            </td>
          </tr>
        </table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; margin-bottom:22px;">
          <tr>
            <td style="padding:14px 18px 6px;">
              <p style="margin:0; font-size:11px; font-weight:800; color:#64748B; text-transform:uppercase; letter-spacing:0.8px;">
                Enrollment, Schedule &amp; Payment Summary
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 18px 14px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px; border-collapse:collapse;">
                ${rowsHtml}
              </table>
            </td>
          </tr>
        </table>
        ${
          hasSyllabusSection
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF; border:1px solid #E2E8F0; border-radius:10px; margin-bottom:22px;">
          <tr>
            <td style="padding:16px 18px;">
              <p style="margin:0 0 10px; font-size:12px; font-weight:800; color:#072B57; text-transform:uppercase; letter-spacing:0.7px;">
                Course Syllabus &amp; Modules
              </p>
              ${
                syllabusModules.length > 0
                  ? `<ol style="margin:0${learningOutcomes.length > 0 ? ' 0 14px' : ''}; padding-left:20px; font-size:13px; color:#334155; line-height:1.65;">
                ${syllabusModules.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`).join('\n                ')}
              </ol>`
                  : ''
              }
              ${
                learningOutcomes.length > 0
                  ? `<p style="margin:0 0 6px; font-size:11px; font-weight:800; color:#EA580C; text-transform:uppercase; letter-spacing:0.6px;">Key Learning Outcomes</p>
              <ul style="margin:0; padding-left:18px; font-size:13px; color:#334155; line-height:1.65;">
                ${learningOutcomes.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`).join('\n                ')}
              </ul>`
                  : ''
              }
            </td>
          </tr>
        </table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
          <tr>
            <td align="center">
              ${
                safeMeetingUrl
                  ? `<a href="${escapeHtml(safeMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 20px; margin:4px; background-color:#FF6B00; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">Join Live Session</a>`
                  : ''
              }
              ${
                safeWhatsappGroupUrl
                  ? `<a href="${escapeHtml(safeWhatsappGroupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 20px; margin:4px; background-color:#15803D; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">Join WhatsApp Group</a>`
                  : ''
              }
              <a href="${escapeHtml(whatsappSupportUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 20px; margin:4px; background-color:#16A34A; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">WhatsApp Support (${CBM_WHATSAPP_DISPLAY})</a>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB; border:1px solid #FDE68A; border-left:4px solid #FF6B00; border-radius:8px; margin-bottom:22px;">
          <tr>
            <td style="padding:16px 18px;">
              <p style="margin:0 0 8px; font-size:13px; font-weight:800; color:#072B57; text-transform:uppercase; letter-spacing:0.5px;">
                Important Instructions for Students
              </p>
              ${customInstructionsHtml ? `<p style="margin:0 0 10px; font-size:12.5px; color:#334155; line-height:1.55;">${customInstructionsHtml}</p>` : ''}
              <ul style="margin:0; padding-left:18px; font-size:12.5px; color:#475569; line-height:1.65;">
                ${joiningBulletsHtml.map((item) => `<li>${item}</li>`).join('\n                ')}
              </ul>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; margin-bottom:22px;">
          <tr>
            <td style="padding:14px 18px;">
              <p style="margin:0 0 6px; font-size:11px; font-weight:800; color:#072B57; text-transform:uppercase; letter-spacing:0.7px;">CBM Academy Contact &amp; Student Support</p>
              <p style="margin:0 0 4px; font-size:12.5px; color:#334155;"><strong>WhatsApp Support:</strong> <a href="${escapeHtml(whatsappSupportUrl)}" target="_blank" rel="noopener noreferrer" style="color:#15803D; font-weight:700; text-decoration:none;">${CBM_WHATSAPP_DISPLAY}</a></p>
              <p style="margin:0 0 4px; font-size:12.5px; color:#334155;"><strong>Email:</strong> <a href="mailto:${CBM_ACADEMY_EMAIL}" style="color:#072B57; font-weight:600; text-decoration:none;">${CBM_ACADEMY_EMAIL}</a></p>
              <p style="margin:0 0 4px; font-size:12.5px; color:#334155;"><strong>Campus Address:</strong> ${CBM_ACADEMY_ADDRESS}</p>
              <p style="margin:0; font-size:12px; color:#64748B;"><strong>Support Hours:</strong> Monday to Saturday, 11:00 AM – 6:00 PM IST</p>
            </td>
          </tr>
        </table>
        <p style="margin:0 0 10px; font-size:14px; color:#334155; line-height:1.65;">
          Thank you for choosing <strong>CBM Academy</strong>. We look forward to welcoming you${cleanTitle ? ` to <strong>${escapeHtml(cleanTitle)}</strong>` : ''} and supporting your learning journey.
        </p>
        <p style="margin:0; font-size:14px; color:#072B57; line-height:1.6;">
          Warm regards,<br />
          <strong>Team CBM Academy</strong><br />
          <span style="font-size:12px; color:#64748B;">CBM Academy Digital Marketing Institute &bull; New Delhi</span>
        </p>
      </td>
    </tr>
    <tr>
      <td style="background-color:#F8FAFC; padding:18px 24px; text-align:center; font-size:12px; color:#64748B; border-top:1px solid #E2E8F0;">
        <p style="margin:0 0 4px; color:#072B57; font-weight:700;">CBM Academy Digital Marketing Institute</p>
        <p style="margin:0;">${CBM_ACADEMY_ADDRESS} &bull; ${CBM_ACADEMY_EMAIL} &bull; ${CBM_WHATSAPP_DISPLAY}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const plainTextBody = [
    `CBM ACADEMY — REGISTRATION CONFIRMED`,
    ``,
    cleanStudentName ? `Dear ${cleanStudentName},` : `Hello,`,
    ``,
    [
      `Thank you for registering with CBM Academy.`,
      isPaid && amountFormatted
        ? `Your payment of ${amountFormatted} has been successfully verified.`
        : isPaid
        ? `Your payment has been successfully verified.`
        : '',
      cleanTitle
        ? `Your registration for "${cleanTitle}" is officially confirmed.`
        : `Your registration is officially confirmed.`,
    ]
      .filter(Boolean)
      .join(' '),
    ...(courseDetails ? [``, `COURSE / MASTERCLASS DETAILS`, courseDetails] : []),
    ``,
    `ENROLLMENT, SCHEDULE & PAYMENT SUMMARY`,
    ...detailRows.map((row) => `- ${row.label}: ${row.valueText}`),
    ...(safeWhatsappGroupUrl ? [`- WhatsApp Group: ${safeWhatsappGroupUrl}`] : []),
    ...(hasSyllabusSection
      ? [
          ``,
          `COURSE SYLLABUS & MODULES`,
          ...syllabusModules.map((item, idx) => `${idx + 1}. ${item}`),
          ...(learningOutcomes.length > 0
            ? [
                ...(syllabusModules.length > 0 ? [``] : []),
                `Key Learning Outcomes:`,
                ...learningOutcomes.map((item) => `- ${item}`),
              ]
            : []),
        ]
      : []),
    ``,
    `IMPORTANT INSTRUCTIONS FOR STUDENTS`,
    ...(customInstructions ? [customInstructions, ``] : []),
    `- Please arrive or join at least 10 minutes prior to the scheduled start time.`,
    `- Keep your Registration Reference ID (${refCode})${isPaid && cleanPaymentId ? ` and Razorpay Payment ID (${cleanPaymentId})` : ''} saved for your records.`,
    ...(safeMeetingUrl
      ? [`- Use your Online Meeting Link above with a stable internet connection to enter on time.`]
      : []),
    ...(cleanClassroomAddress
      ? [
          `- Please report to the classroom address (${cleanClassroomAddress}) with this confirmation email ready.`,
        ]
      : []),
    `- For support, message us on WhatsApp (${CBM_WHATSAPP_DISPLAY}): ${whatsappSupportUrl}`,
    ``,
    `CBM ACADEMY CONTACT DETAILS`,
    `- WhatsApp Support: ${CBM_WHATSAPP_DISPLAY} (${whatsappSupportUrl})`,
    `- Email: ${CBM_ACADEMY_EMAIL}`,
    `- Address: ${CBM_ACADEMY_ADDRESS}`,
    `- Support Hours: Monday to Saturday, 11:00 AM – 6:00 PM IST`,
    ``,
    `Thank you for choosing CBM Academy. We look forward to welcoming you${cleanTitle ? ` to "${cleanTitle}"` : ''}!`,
    ``,
    `Warm regards,`,
    `Team CBM Academy`,
    `CBM Academy Digital Marketing Institute, New Delhi`,
  ].join('\n');

  if (!cleanRecipientEmail || !EMAIL_FORMAT_RE.test(cleanRecipientEmail)) {
    console.error('[Email] Registration confirmation email skipped: missing or invalid recipient email.', {
      paymentId: cleanPaymentId || null,
      registrationReference: refCode,
    });
    return {
      success: false,
      status: 'skipped',
      retryable: false,
      message: cleanRecipientEmail
        ? 'Recipient email address format is invalid'
        : 'Recipient email address is missing',
    };
  }

  const resendApiKey = getResendApiKey();
  const resendFromEmail = (process.env.RESEND_FROM_EMAIL || '').trim();

  if (!resendApiKey || !resendFromEmail) {
    console.error(
      '[Email] Registration confirmation email failed: RESEND_API_KEY or RESEND_FROM_EMAIL is not configured.',
      {
        hasResendApiKey: Boolean(resendApiKey),
        hasResendFromEmail: Boolean(resendFromEmail),
        recipientEmail: cleanRecipientEmail,
        paymentId: cleanPaymentId || null,
      }
    );
    return {
      success: false,
      status: 'skipped',
      retryable: false,
      message: 'RESEND_API_KEY or RESEND_FROM_EMAIL is not configured',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${resendApiKey}`,
  };
  if (!options?.forceResend) {
    if (isPaid && cleanPaymentId) {
      headers['Idempotency-Key'] = `cbm-reg-confirm-${cleanPaymentId}`;
    } else if (!isPaid && (cleanRegistrationId || refCode)) {
      const safeToken = (cleanRegistrationId || refCode)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      if (safeToken) {
        headers['Idempotency-Key'] = `cbm-free-reg-confirm-${safeToken}`;
      }
    }
  }

  const maxAttempts = 3;
  const retryDelaysMs = [400, 900];
  let lastHttpStatus: number | null = null;
  let lastErrorMessage = 'Resend request failed';
  let lastRetryable = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(
        `[Email] Sending Resend confirmation email to ${cleanRecipientEmail} (attempt ${attempt}/${maxAttempts})...`
      );
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers,
        body: JSON.stringify({
          from: resendFromEmail,
          to: [cleanRecipientEmail],
          reply_to: CBM_ACADEMY_EMAIL,
          subject,
          html: htmlBody,
          text: plainTextBody,
        }),
      });

      lastHttpStatus = resendRes.status;
      const rawText = await resendRes.text();
      let resendData: Record<string, any> | null = null;
      try {
        resendData = rawText ? JSON.parse(rawText) : null;
      } catch {
        resendData = null;
      }

      const messageId =
        typeof resendData?.id === 'string' && resendData.id.trim() ? resendData.id.trim() : null;

      if (resendRes.ok && messageId) {
        if (dedupeKey) {
          sentConfirmationKeys.add(dedupeKey);
        }
        console.log(
          `[Email] Resend delivery accepted for ${cleanRecipientEmail} (ID: ${messageId}, attempts: ${attempt})`
        );
        return {
          success: true,
          status: 'sent',
          messageId,
          attempts: attempt,
          httpStatus: resendRes.status,
          retryable: false,
          message: 'Accepted by Resend',
        };
      }

      lastRetryable = resendRes.status === 429 || resendRes.status >= 500;
      lastErrorMessage =
        (typeof resendData?.message === 'string' && resendData.message) ||
        `Resend returned HTTP ${resendRes.status}`;

      console.error('[Email] Resend registration confirmation delivery failed:', {
        attempt,
        maxAttempts,
        retryable: lastRetryable,
        status: resendRes.status,
        statusText: resendRes.statusText,
        response: resendData || rawText || null,
        recipientEmail: cleanRecipientEmail,
        paymentId: cleanPaymentId || null,
        registrationReference: refCode,
      });

      if (!lastRetryable || attempt >= maxAttempts) {
        return {
          success: false,
          status: 'failed',
          attempts: attempt,
          httpStatus: lastHttpStatus,
          retryable: lastRetryable,
          message: lastErrorMessage,
        };
      }
      await sleepMs(retryDelaysMs[attempt - 1] ?? 900);
    } catch (resendErr: any) {
      lastHttpStatus = null;
      lastRetryable = true;
      lastErrorMessage = resendErr?.message || 'Resend request failed';
      console.error('[Email] Resend registration confirmation request error:', {
        attempt,
        maxAttempts,
        message: lastErrorMessage,
        recipientEmail: cleanRecipientEmail,
        paymentId: cleanPaymentId || null,
        registrationReference: refCode,
      });
      if (attempt >= maxAttempts) {
        return {
          success: false,
          status: 'failed',
          attempts: attempt,
          httpStatus: null,
          retryable: true,
          message: lastErrorMessage,
        };
      }
      await sleepMs(retryDelaysMs[attempt - 1] ?? 900);
    }
  }

  return {
    success: false,
    status: 'failed',
    attempts: maxAttempts,
    httpStatus: lastHttpStatus,
    retryable: lastRetryable,
    message: lastErrorMessage,
  };
}

/**
 * Dispatch Scheduled Email Reminder (24h, 1h, 15m before) or Post-Webinar Follow-up
 */
export async function sendWebinarReminderEmail(
  details: WebinarEmailDetails,
  reminderType: ReminderType
): Promise<{ success: boolean; message: string }> {
  if (reminderType === 'post_webinar_followup') {
    return sendPostWebinarFollowupEmail(details);
  }

  let subjectPrefix = 'Reminder';
  let urgencyText = '';

  switch (reminderType) {
    case '24h_before':
      subjectPrefix = 'Tomorrow (24h Reminder)';
      urgencyText = 'Starting in 24 hours. Here is your preparation checklist and event details.';
      break;
    case '1h_before':
      subjectPrefix = 'Starting in 1 Hour';
      urgencyText = 'Starting in 1 hour! Please make sure you are seated at your workstation with a stable connection.';
      break;
    case '15m_before':
      subjectPrefix = 'Starting in 15 Minutes — Join Live Room';
      urgencyText = 'The virtual room is now open! Click below to join the live session.';
      break;
  }

  const subject = `${subjectPrefix}: ${details.webinarTitle} | CBM Academy`;
  const safeReminderTitle = escapeHtml(details.webinarTitle);
  const safeReminderName = escapeHtml(details.recipientName);
  const safeReminderDate = escapeHtml(details.date || 'Today');
  const safeReminderTime = escapeHtml(details.time || 'Upcoming');
  const safeReminderDuration = escapeHtml(details.duration || '60 mins');
  const safeReminderMeetingUrl = safeHttpUrl(details.meetingUrl);
  const safeReminderWhatsappUrl = safeHttpUrl(details.whatsappGroupUrl);
  console.log(`[Reminder Email] Sending ${reminderType} to ${details.recipientEmail} for "${details.webinarTitle}"`);

  // 1. Try Resend if configured
  const resendApiKey = getResendApiKey();
  const resendFromEmail = getResendFromEmail();
  if (resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [details.recipientEmail],
          subject,
          html: `
            <div style="font-family: sans-serif; max-width: 580px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 10px;">
              <h2 style="color: #072B57;">${escapeHtml(subjectPrefix)}: ${safeReminderTitle}</h2>
              <p>Hi ${safeReminderName},</p>
              <p style="color: #334155;">${escapeHtml(urgencyText)}</p>
              <div style="background: #f8fafc; padding: 15px; border-radius: 8px; margin: 15px 0;">
                <p style="margin: 4px 0;"><strong>Date:</strong> ${safeReminderDate}</p>
                <p style="margin: 4px 0;"><strong>Time:</strong> ${safeReminderTime} (IST)</p>
                <p style="margin: 4px 0;"><strong>Duration:</strong> ${safeReminderDuration}</p>
                ${safeReminderMeetingUrl ? `<p style="margin: 4px 0;"><strong>Meeting Link:</strong> <a href="${escapeHtml(safeReminderMeetingUrl)}">${escapeHtml(safeReminderMeetingUrl)}</a></p>` : ''}
              </div>
              ${safeReminderMeetingUrl ? `<a href="${escapeHtml(safeReminderMeetingUrl)}" style="display: inline-block; padding: 10px 20px; background: #FF6B00; color: #fff; text-decoration: none; border-radius: 6px; font-weight: bold;">Join Live Session</a>` : ''}
              ${safeReminderWhatsappUrl ? `<a href="${escapeHtml(safeReminderWhatsappUrl)}" style="display: inline-block; margin-left: 10px; padding: 10px 20px; background: #25D366; color: #fff; text-decoration: none; border-radius: 6px; font-weight: bold;">Join WhatsApp Group</a>` : ''}
              <p style="font-size: 12px; color: #94a3b8; margin-top: 20px;">CBM Academy • E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025 • office@cbmacademy.in • +91 92115 83150</p>
            </div>
          `,
        }),
      });
      if (res.ok) {
        return { success: true, message: `Dispatched ${reminderType} via Resend` };
      }
    } catch (err: any) {
      console.warn(`[Reminder Email] Resend error for ${details.recipientEmail}:`, err?.message || err);
    }
  }

  // 2. Fallback to Web3Forms relay
  try {
    const res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: getWeb3FormsKey(),
        subject,
        from_name: 'CBM Academy Webinars',
        to_email: details.recipientEmail,
        name: details.recipientName,
        email: details.recipientEmail,
        phone: details.recipientPhone,
        webinar: details.webinarTitle,
        reminder_type: reminderType,
        message: `Hi ${details.recipientName}, ${urgencyText} Session: "${details.webinarTitle}" on ${details.date || 'Today'} at ${details.time || 'Upcoming'} IST. ${safeReminderMeetingUrl ? `Join link: ${safeReminderMeetingUrl}` : ''}`,
      }),
    });
    const resData = await res.json().catch(() => ({}));
    if (res.ok && resData.success) {
      return { success: true, message: `Dispatched ${reminderType} via Email Relay` };
    }
  } catch (relayErr: any) {
    console.warn(`[Reminder Email] Relay notice for ${details.recipientEmail}:`, relayErr?.message || relayErr);
  }

  // 3. Fallback safe log
  console.log(`[Reminder Email] ${reminderType} logged for ${details.recipientEmail}`);
  return { success: true, message: `Logged ${reminderType} reminder` };
}

/**
 * Stage 7: Post-Webinar Follow-up Email (Thank You, Resources & Next Steps)
 */
export async function sendPostWebinarFollowupEmail(
  details: WebinarEmailDetails
): Promise<{ success: boolean; message: string }> {
  const subject = `Thank You for Joining: ${details.webinarTitle} | Next Steps from CBM Academy`;
  const safeName = escapeHtml(details.recipientName);
  const safeTitle = escapeHtml(details.webinarTitle);
  const safeRef = escapeHtml(details.registrationReference || 'CBM-WEB');
  const safeWhatsappUrl = safeHttpUrl(details.whatsappGroupUrl);
  const counselingWhatsApp = `https://wa.me/${CBM_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    `Hi CBM Academy, I attended "${details.webinarTitle}" (Ref: ${details.registrationReference || 'N/A'}) and would like to know more about the Digital Marketing & AI Diploma Program.`
  )}`;

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: #072B57; color: #ffffff; padding: 24px; text-align: center;">
        <p style="margin: 0 0 6px; font-size: 12px; color: #FED7AA; text-transform: uppercase; letter-spacing: 1px; font-weight: 700;">CBM Academy • Post-Webinar Follow-up</p>
        <h2 style="margin: 0; font-size: 20px;">Thank You for Being Part of the Masterclass!</h2>
      </div>
      <div style="padding: 24px; color: #334155; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">Hi <strong>${safeName}</strong>,</p>
        <p>Thank you for registering for <strong>${safeTitle}</strong> (Ref: <span style="font-family: monospace; color: #FF6B00;">${safeRef}</span>). We hope the live practical demonstrations and AI workflows gave you actionable ideas you can apply right away.</p>
        <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 10px; padding: 16px; margin: 18px 0;">
          <p style="margin: 0 0 8px; font-weight: 700; color: #072B57;">Your Next Steps:</p>
          <ul style="margin: 0; padding-left: 18px; color: #475569; font-size: 13px;">
            <li>Stay connected in our community for notes, templates, and upcoming masterclasses.</li>
            <li>Have questions about building a career in Digital Marketing &amp; AI? Book a free 1-on-1 career counseling call with our mentors.</li>
            <li>Explore our practical offline &amp; live batches at CBM Academy, Okhla, New Delhi.</li>
          </ul>
        </div>
        <div style="text-align: center; margin: 22px 0;">
          ${safeWhatsappUrl ? `<a href="${escapeHtml(safeWhatsappUrl)}" style="display: inline-block; padding: 11px 20px; background: #25D366; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 700; margin: 4px;">Join Learner Community</a>` : ''}
          <a href="${escapeHtml(counselingWhatsApp)}" style="display: inline-block; padding: 11px 20px; background: #FF6B00; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 700; margin: 4px;">Talk to Admissions on WhatsApp</a>
        </div>
        <p style="font-size: 12px; color: #64748B; margin-bottom: 0;">Warm regards,<br/><strong>CBM Academy Team</strong><br/>E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025 • +91 92115 83150</p>
      </div>
    </div>
  `.trim();

  const resendApiKey = getResendApiKey();
  const resendFromEmail = getResendFromEmail();
  if (resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [details.recipientEmail],
          subject,
          html: htmlBody,
        }),
      });
      if (res.ok) {
        return { success: true, message: 'Dispatched post-webinar follow-up via Resend' };
      }
    } catch (err: any) {
      console.warn(`[Follow-up Email] Resend error for ${details.recipientEmail}:`, err?.message || err);
    }
  }

  try {
    const res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        access_key: getWeb3FormsKey(),
        subject,
        from_name: 'CBM Academy Webinars',
        to_email: details.recipientEmail,
        name: details.recipientName,
        email: details.recipientEmail,
        phone: details.recipientPhone,
        webinar: details.webinarTitle,
        reminder_type: 'post_webinar_followup',
        message: `Hi ${details.recipientName}, thank you for joining "${details.webinarTitle}" with CBM Academy (Ref: ${details.registrationReference || 'N/A'}). Connect with our admissions team anytime on WhatsApp (+91 92115 83150) for session notes and career counseling.`,
      }),
    });
    const resData = await res.json().catch(() => ({}));
    if (res.ok && resData.success) {
      return { success: true, message: 'Dispatched post-webinar follow-up via Email Relay' };
    }
  } catch (relayErr: any) {
    console.warn(`[Follow-up Email] Relay notice for ${details.recipientEmail}:`, relayErr?.message || relayErr);
  }

  console.log(`[Follow-up Email] Post-webinar follow-up logged for ${details.recipientEmail}`);
  return { success: true, message: 'Logged post-webinar follow-up' };
}
