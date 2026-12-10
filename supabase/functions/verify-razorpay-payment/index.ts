// Supabase Edge Function: verify-razorpay-payment
// Uses the existing RAZORPAY_KEY_SECRET and RAZORPAY_KEY_ID already stored in Supabase Secrets
// (the same credentials used by create-razorpay-order) plus auto-injected SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY to verify payment signatures and mark registrations as paid/approved.
//
// Deploy with CLI:
//   supabase functions deploy verify-razorpay-payment --no-verify-jwt
// Or in Supabase Dashboard -> Edge Functions -> verify-razorpay-payment (disable "Verify JWT").

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve: (handler: (req: Request) => Response | Promise<Response>) => void;
};

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parsePositiveNumber(val: unknown): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
  }
  const cleaned = String(val || '').replace(/[^0-9.]/g, '');
  const parsed = cleaned ? Number(cleaned) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
}

const CONFIRMATION_EMAIL_SUBJECT = 'Registration Confirmed | CBM Academy';
const CBM_WHATSAPP_NUMBER = '919211583150';
const CBM_WHATSAPP_DISPLAY = '+91 92115 83150';
const CBM_ACADEMY_EMAIL = 'office@cbmacademy.in';
const CBM_ACADEMY_ADDRESS =
  'E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025';
const sentConfirmationPaymentIds = new Set<string>();

function cleanText(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function safeHttpUrl(val: unknown): string | null {
  const trimmed = cleanText(val);
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInrAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '';
  return Number.isInteger(amount)
    ? `₹${amount.toLocaleString('en-IN')}`
    : `₹${amount.toFixed(2)}`;
}

function stripListPrefix(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-•*–—]|(?:\d+[.)]))\s+/, '')
    .trim();
}

function normalizeStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return stripListPrefix(item);
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const heading = cleanText(obj.title || obj.name || obj.module || obj.label);
          const detail = cleanText(obj.description || obj.summary || obj.details || obj.topics);
          if (heading && detail) return `${heading} — ${detail}`;
          return heading || detail;
        }
        return '';
      })
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => stripListPrefix(l))
      .filter(Boolean);
  }
  return [];
}

function formatIsoDateForDisplay(rawDate: string): string {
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

function format24hTimeForDisplay(rawTime: string): string {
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

function formatDurationDisplay(durationMinutes: unknown, durationStr: unknown): string {
  const mins = typeof durationMinutes === 'number' ? durationMinutes : Number(durationMinutes);
  if (Number.isFinite(mins) && mins > 0) {
    if (mins >= 60 && mins % 30 === 0) {
      const hours = mins / 60;
      const hrsLabel = hours === 1 ? '1 Hour' : `${hours} Hours`;
      return `${mins} mins (${hrsLabel})`;
    }
    return `${mins} mins`;
  }
  return cleanText(durationStr);
}

const EXPLORE_OR_SYLLABUS_HEADING_RE =
  /^(?:what\s+you(?:'|’)?ll\s+explore|what\s+you\s+will\s+explore|topics?\s+(?:you(?:'|’)?ll|you\s+will)\s+explore|course\s+syllabus(?:\s*(?:&|and)\s*modules?)?|syllabus|course\s+modules?|modules?(?:\s+covered)?|curriculum)\s*:?\s*$/i;
const TAKEAWAYS_HEADING_RE =
  /^(?:key\s+takeaways?|what\s+you(?:'|’)?ll\s+learn|what\s+you\s+will\s+learn|learning\s+outcomes?)\s*:?\s*$/i;
const SCHEDULE_HEADING_RE =
  /^(?:weekly\s+class\s+schedule|weekly\s+schedule|class\s+schedule|batch\s+schedule|schedule)\s*:?\s*$/i;
const INSTRUCTIONS_HEADING_RE =
  /^(?:important\s+instructions?(?:\s+for\s+students?)?|joining\s+instructions?|student\s+instructions?|instructions?)\s*:?\s*$/i;

interface DynamicWebinarEmailFields {
  title: string;
  courseDetails: string;
  date: string;
  startTime: string;
  duration: string;
  weeklySchedule: string;
  classroomAddress: string;
  meetingUrl: string | null;
  host: string;
  syllabusModules: string[];
  learningOutcomes: string[];
  instructions: string;
  whatsappGroupUrl: string | null;
  startDatetime: string | null;
}

function resolveDynamicWebinarEmailFields(
  webinar: Record<string, any> | null,
  fallbackTitle = ''
): DynamicWebinarEmailFields {
  const title = cleanText(webinar?.title) || cleanText(fallbackTitle);
  const host = cleanText(webinar?.host || webinar?.host_name || webinar?.instructor);
  const classroomAddress = cleanText(
    webinar?.classroom_address ||
      webinar?.venue_address ||
      webinar?.venue ||
      webinar?.location ||
      webinar?.address
  );
  const meetingUrl = safeHttpUrl(
    webinar?.meeting_url || webinar?.meeting_link || webinar?.online_meeting_link
  );
  const whatsappGroupUrl = safeHttpUrl(webinar?.whatsapp_group_url);
  const startDatetime = cleanText(webinar?.start_datetime) || null;

  // Parse structured sections from description (introduction, syllabus/modules, outcomes, schedule, instructions)
  const rawDescription = cleanText(webinar?.course_details || webinar?.description).replace(
    /\r\n/g,
    '\n'
  );
  const introLines: string[] = [];
  const parsedModules: string[] = [];
  const parsedOutcomes: string[] = [];
  const parsedScheduleLines: string[] = [];
  const parsedInstructionLines: string[] = [];

  let section: 'intro' | 'modules' | 'outcomes' | 'schedule' | 'instructions' = 'intro';
  for (const rawLine of rawDescription.split('\n')) {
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
      if (cleaned) parsedModules.push(cleaned);
    } else if (section === 'outcomes') {
      const cleaned = stripListPrefix(trimmed);
      if (cleaned) parsedOutcomes.push(cleaned);
    } else if (section === 'schedule') {
      if (trimmed) parsedScheduleLines.push(trimmed);
    } else if (section === 'instructions') {
      if (trimmed) parsedInstructionLines.push(trimmed);
    }
  }

  const courseDetails = introLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const explicitModules = normalizeStringList(
    webinar?.syllabus ||
      webinar?.modules ||
      webinar?.course_modules ||
      webinar?.curriculum ||
      webinar?.what_you_will_explore
  );
  const explicitOutcomes = normalizeStringList(
    webinar?.what_you_will_learn || webinar?.key_takeaways || webinar?.learning_outcomes
  );

  const syllabusModules = explicitModules.length > 0 ? explicitModules : parsedModules;
  const learningOutcomes = explicitOutcomes.length > 0 ? explicitOutcomes : parsedOutcomes;

  const weeklySchedule =
    cleanText(
      webinar?.weekly_schedule ||
        webinar?.class_schedule ||
        webinar?.batch_schedule ||
        webinar?.schedule
    ) || parsedScheduleLines.join('\n');

  const instructions =
    cleanText(
      webinar?.joining_instructions || webinar?.student_instructions || webinar?.instructions
    ) || parsedInstructionLines.join('\n');

  let date = '';
  let startTime = '';

  if (startDatetime) {
    const startDt = new Date(startDatetime);
    if (!Number.isNaN(startDt.getTime())) {
      date = startDt.toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      });
      startTime =
        startDt.toLocaleTimeString('en-IN', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'Asia/Kolkata',
        }) + ' IST';
    }
  }

  if (!date) {
    date = formatIsoDateForDisplay(cleanText(webinar?.display_date || webinar?.date));
  }
  if (!startTime) {
    startTime = format24hTimeForDisplay(cleanText(webinar?.display_time || webinar?.time));
  }

  const duration = formatDurationDisplay(webinar?.duration_minutes, webinar?.duration);

  return {
    title,
    courseDetails,
    date,
    startTime,
    duration,
    weeklySchedule,
    classroomAddress,
    meetingUrl,
    host,
    syllabusModules,
    learningOutcomes,
    instructions,
    whatsappGroupUrl,
    startDatetime,
  };
}

function buildCbmWhatsAppConfirmationUrl(params: {
  studentName: string;
  webinarTitle: string;
  registrationReference: string;
  paymentId: string;
  amountPaidInINR: number;
  date: string;
  startTime: string;
}): string {
  const amountDisplay = formatInrAmount(params.amountPaidInINR);
  const scheduleParts = [params.date, params.startTime].filter(Boolean);
  const lines = [
    `Hi CBM Academy, I just completed my registration for "${params.webinarTitle || 'CBM Academy Program'}".`,
    params.studentName ? `Name: ${params.studentName}` : '',
    params.registrationReference ? `Ref ID: ${params.registrationReference}` : '',
    params.paymentId
      ? `Payment ID: ${params.paymentId}${amountDisplay ? ` (${amountDisplay} Verified)` : ''}`
      : '',
    scheduleParts.length > 0 ? `Schedule: ${scheduleParts.join(' • ')}` : '',
    'Please share the joining details and session reminders on WhatsApp.',
  ].filter(Boolean);
  return `https://wa.me/${CBM_WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function buildRegistrationConfirmationEmail(params: {
  studentName: string;
  webinar: DynamicWebinarEmailFields;
  amountPaidInINR: number;
  paymentId: string;
  registrationReference: string;
  whatsappConfirmationUrl: string;
}): { subject: string; html: string; text: string } {
  const {
    studentName,
    webinar,
    amountPaidInINR,
    paymentId,
    registrationReference,
    whatsappConfirmationUrl,
  } = params;
  const amountDisplay = formatInrAmount(amountPaidInINR);
  const hasStudentName = Boolean(studentName);
  const hasTitle = Boolean(webinar.title);
  const courseDetailsHtml = webinar.courseDetails
    ? escapeHtml(webinar.courseDetails).replace(/\r?\n/g, '<br />')
    : '';
  const weeklyScheduleHtml = webinar.weeklySchedule
    ? escapeHtml(webinar.weeklySchedule).replace(/\r?\n/g, '<br />')
    : '';
  const instructionsHtml = webinar.instructions
    ? escapeHtml(webinar.instructions).replace(/\r?\n/g, '<br />')
    : '';

  const detailRows: Array<{ label: string; valueHtml: string; valueText: string }> = [];

  if (hasStudentName) {
    detailRows.push({
      label: 'Student Name',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(studentName)}</span>`,
      valueText: studentName,
    });
  }
  detailRows.push({
    label: 'Registration Status',
    valueHtml: `<span style="color:#059669;font-weight:700;">Confirmed</span>`,
    valueText: 'Confirmed',
  });
  if (hasTitle) {
    detailRows.push({
      label: 'Course / Masterclass',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.title)}</span>`,
      valueText: webinar.title,
    });
  }
  if (webinar.duration) {
    detailRows.push({
      label: 'Course Duration',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.duration)}</span>`,
      valueText: webinar.duration,
    });
  }
  if (webinar.date) {
    detailRows.push({
      label: 'Class Date',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.date)}</span>`,
      valueText: webinar.date,
    });
  }
  if (webinar.startTime) {
    detailRows.push({
      label: 'Class Timing',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.startTime)}</span>`,
      valueText: webinar.startTime,
    });
  }
  if (webinar.weeklySchedule) {
    detailRows.push({
      label: 'Weekly Class Schedule',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${weeklyScheduleHtml}</span>`,
      valueText: webinar.weeklySchedule,
    });
  }
  if (webinar.classroomAddress) {
    detailRows.push({
      label: 'Offline Classroom Address',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.classroomAddress)}</span>`,
      valueText: webinar.classroomAddress,
    });
  }
  if (webinar.meetingUrl) {
    detailRows.push({
      label: 'Online Meeting Link',
      valueHtml: `<a href="${escapeHtml(webinar.meetingUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563EB;font-weight:700;text-decoration:underline;word-break:break-all;">${escapeHtml(webinar.meetingUrl)}</a>`,
      valueText: webinar.meetingUrl,
    });
  }
  if (webinar.host) {
    detailRows.push({
      label: 'Instructor / Host',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.host)}</span>`,
      valueText: webinar.host,
    });
  }
  if (amountDisplay) {
    detailRows.push({
      label: 'Amount Paid',
      valueHtml: `<span style="color:#072B57;font-weight:800;">${escapeHtml(amountDisplay)} (Verified)</span>`,
      valueText: `${amountDisplay} (Verified)`,
    });
  }
  if (paymentId) {
    detailRows.push({
      label: 'Razorpay Payment ID',
      valueHtml: `<span style="color:#072B57;font-weight:700;font-family:monospace;">${escapeHtml(paymentId)}</span>`,
      valueText: paymentId,
    });
  }
  if (registrationReference) {
    detailRows.push({
      label: 'Registration Reference ID',
      valueHtml: `<span style="color:#EA580C;font-weight:700;font-family:monospace;">${escapeHtml(registrationReference)}</span>`,
      valueText: registrationReference,
    });
  }

  const rowsHtml = detailRows
    .map((row, idx) => {
      const borderStyle = idx < detailRows.length - 1 ? 'border-bottom:1px dashed #E2E8F0;' : '';
      return `<tr>
                <td style="padding:9px 0;color:#64748B;width:42%;vertical-align:top;${borderStyle}">${escapeHtml(row.label)}</td>
                <td style="padding:9px 0;text-align:right;vertical-align:top;${borderStyle}">${row.valueHtml}</td>
              </tr>`;
    })
    .join('\n');

  const introParts: string[] = [
    'Thank you for registering with <strong>CBM Academy</strong>.',
  ];
  if (amountDisplay) {
    introParts.push(
      `Your payment of <strong>${escapeHtml(amountDisplay)}</strong> has been successfully verified.`
    );
  } else {
    introParts.push('Your payment has been successfully verified.');
  }
  if (hasTitle) {
    introParts.push(
      `Your registration for <strong>${escapeHtml(webinar.title)}</strong> is officially confirmed.`
    );
  } else {
    introParts.push('Your registration is officially confirmed.');
  }

  const hasSyllabusSection =
    webinar.syllabusModules.length > 0 || webinar.learningOutcomes.length > 0;

  const joiningBulletsHtml: string[] = [
    'Please arrive or join at least <strong>10 minutes prior</strong> to the scheduled start time.',
    `Keep your Registration Reference ID (<strong>${escapeHtml(registrationReference)}</strong>) and Razorpay Payment ID (<strong>${escapeHtml(paymentId)}</strong>) saved for your records.`,
  ];
  if (webinar.meetingUrl) {
    joiningBulletsHtml.push(
      'Use the <strong>Join Live Session</strong> button or Online Meeting Link above with a stable internet connection to enter on time.'
    );
  }
  if (webinar.classroomAddress) {
    joiningBulletsHtml.push(
      `Please report to the classroom address listed above (<strong>${escapeHtml(webinar.classroomAddress)}</strong>) with this confirmation email ready.`
    );
  }
  joiningBulletsHtml.push(
    `For joining assistance, schedule queries, or support, message us on WhatsApp at <a href="${escapeHtml(whatsappConfirmationUrl)}" target="_blank" rel="noopener noreferrer" style="color:#15803D;font-weight:700;text-decoration:underline;">${CBM_WHATSAPP_DISPLAY}</a> or email <a href="mailto:${CBM_ACADEMY_EMAIL}" style="color:#072B57;font-weight:600;">${CBM_ACADEMY_EMAIL}</a>.`
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(CONFIRMATION_EMAIL_SUBJECT)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;margin:0 auto;background-color:#FFFFFF;border-radius:14px;border:1px solid #E2E8F0;overflow:hidden;">
    <tr>
      <td style="background-color:#072B57;padding:30px 28px;text-align:center;">
        <p style="margin:0 0 8px;color:#FED7AA;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.4px;">CBM Academy &bull; New Delhi</p>
        <h1 style="margin:0 0 10px;color:#FFFFFF;font-size:24px;font-weight:800;line-height:1.25;">Registration Confirmed!</h1>
        <span style="display:inline-block;padding:5px 14px;border-radius:999px;background-color:#10B981;color:#FFFFFF;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;">Payment Verified &bull; Seat Confirmed</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px;font-size:15px;color:#072B57;">${hasStudentName ? `Dear <strong>${escapeHtml(studentName)}</strong>,` : 'Hello,'}</p>
        <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.65;">${introParts.join(' ')} Below are your complete course, schedule, and support details.</p>
        ${
          hasTitle
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFF7ED;border:1px solid #FED7AA;border-radius:10px;margin-bottom:20px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 4px;font-size:11px;font-weight:800;color:#EA580C;text-transform:uppercase;letter-spacing:0.8px;">Selected Course / Masterclass</p>
            <h2 style="margin:0;font-size:18px;font-weight:800;color:#072B57;line-height:1.35;">${escapeHtml(webinar.title)}</h2>
            ${webinar.host ? `<p style="margin:6px 0 0;font-size:12px;color:#64748B;">Instructor / Host: <strong style="color:#072B57;">${escapeHtml(webinar.host)}</strong></p>` : ''}
            ${courseDetailsHtml ? `<p style="margin:10px 0 0;font-size:13px;color:#334155;line-height:1.6;">${courseDetailsHtml}</p>` : ''}
          </td></tr>
        </table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;margin-bottom:22px;">
          <tr><td style="padding:14px 18px 6px;">
            <p style="margin:0;font-size:11px;font-weight:800;color:#64748B;text-transform:uppercase;letter-spacing:0.8px;">Enrollment, Schedule &amp; Payment Summary</p>
          </td></tr>
          <tr><td style="padding:6px 18px 14px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;border-collapse:collapse;">
              ${rowsHtml}
            </table>
          </td></tr>
        </table>
        ${
          hasSyllabusSection
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;margin-bottom:22px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 10px;font-size:12px;font-weight:800;color:#072B57;text-transform:uppercase;letter-spacing:0.7px;">Course Syllabus &amp; Modules</p>
            ${
              webinar.syllabusModules.length > 0
                ? `<ol style="margin:0${webinar.learningOutcomes.length > 0 ? ' 0 14px' : ''};padding-left:20px;font-size:13px;color:#334155;line-height:1.65;">
              ${webinar.syllabusModules.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`).join('\n              ')}
            </ol>`
                : ''
            }
            ${
              webinar.learningOutcomes.length > 0
                ? `<p style="margin:0 0 6px;font-size:11px;font-weight:800;color:#EA580C;text-transform:uppercase;letter-spacing:0.6px;">Key Learning Outcomes</p>
            <ul style="margin:0;padding-left:18px;font-size:13px;color:#334155;line-height:1.65;">
              ${webinar.learningOutcomes.map((item) => `<li style="margin-bottom:4px;">${escapeHtml(item)}</li>`).join('\n              ')}
            </ul>`
                : ''
            }
          </td></tr>
        </table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
          <tr><td align="center">
            ${
              webinar.meetingUrl
                ? `<a href="${escapeHtml(webinar.meetingUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;margin:4px;background-color:#FF6B00;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join Live Session</a>`
                : ''
            }
            ${
              webinar.whatsappGroupUrl
                ? `<a href="${escapeHtml(webinar.whatsappGroupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;margin:4px;background-color:#15803D;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join WhatsApp Group</a>`
                : ''
            }
            <a href="${escapeHtml(whatsappConfirmationUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 20px;margin:4px;background-color:#16A34A;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">WhatsApp Support (${CBM_WHATSAPP_DISPLAY})</a>
          </td></tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-left:4px solid #FF6B00;border-radius:8px;margin-bottom:22px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 8px;font-size:13px;font-weight:800;color:#072B57;text-transform:uppercase;letter-spacing:0.5px;">Important Instructions for Students</p>
            ${instructionsHtml ? `<p style="margin:0 0 10px;font-size:12.5px;color:#334155;line-height:1.55;">${instructionsHtml}</p>` : ''}
            <ul style="margin:0;padding-left:18px;font-size:12.5px;color:#475569;line-height:1.65;">
              ${joiningBulletsHtml.map((item) => `<li>${item}</li>`).join('\n              ')}
            </ul>
          </td></tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;margin-bottom:22px;">
          <tr><td style="padding:14px 18px;">
            <p style="margin:0 0 6px;font-size:11px;font-weight:800;color:#072B57;text-transform:uppercase;letter-spacing:0.7px;">CBM Academy Contact &amp; Student Support</p>
            <p style="margin:0 0 4px;font-size:12.5px;color:#334155;"><strong>WhatsApp Support:</strong> <a href="${escapeHtml(whatsappConfirmationUrl)}" target="_blank" rel="noopener noreferrer" style="color:#15803D;font-weight:700;text-decoration:none;">${CBM_WHATSAPP_DISPLAY}</a></p>
            <p style="margin:0 0 4px;font-size:12.5px;color:#334155;"><strong>Email:</strong> <a href="mailto:${CBM_ACADEMY_EMAIL}" style="color:#072B57;font-weight:600;text-decoration:none;">${CBM_ACADEMY_EMAIL}</a></p>
            <p style="margin:0 0 4px;font-size:12.5px;color:#334155;"><strong>Campus Address:</strong> ${CBM_ACADEMY_ADDRESS}</p>
            <p style="margin:0;font-size:12px;color:#64748B;"><strong>Support Hours:</strong> Monday to Saturday, 11:00 AM – 6:00 PM IST</p>
          </td></tr>
        </table>
        <p style="margin:0 0 10px;font-size:14px;color:#334155;line-height:1.65;">Thank you for choosing <strong>CBM Academy</strong>. We look forward to welcoming you${hasTitle ? ` to <strong>${escapeHtml(webinar.title)}</strong>` : ''} and supporting your learning journey.</p>
        <p style="margin:0;font-size:14px;color:#072B57;line-height:1.6;">Warm regards,<br /><strong>Team CBM Academy</strong><br /><span style="font-size:12px;color:#64748B;">CBM Academy Digital Marketing Institute &bull; New Delhi</span></p>
      </td>
    </tr>
    <tr>
      <td style="background-color:#F8FAFC;padding:18px 24px;text-align:center;font-size:12px;color:#64748B;border-top:1px solid #E2E8F0;">
        <p style="margin:0 0 4px;color:#072B57;font-weight:700;">CBM Academy Digital Marketing Institute</p>
        <p style="margin:0;">${CBM_ACADEMY_ADDRESS} &bull; ${CBM_ACADEMY_EMAIL} &bull; ${CBM_WHATSAPP_DISPLAY}</p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    `CBM ACADEMY — REGISTRATION CONFIRMED`,
    ``,
    hasStudentName ? `Dear ${studentName},` : `Hello,`,
    ``,
    [
      `Thank you for registering with CBM Academy.`,
      amountDisplay
        ? `Your payment of ${amountDisplay} has been successfully verified.`
        : `Your payment has been successfully verified.`,
      hasTitle
        ? `Your registration for "${webinar.title}" is officially confirmed.`
        : `Your registration is officially confirmed.`,
    ].join(' '),
    ...(webinar.courseDetails ? [``, `COURSE / MASTERCLASS DETAILS`, webinar.courseDetails] : []),
    ``,
    `ENROLLMENT, SCHEDULE & PAYMENT SUMMARY`,
    ...detailRows.map((row) => `- ${row.label}: ${row.valueText}`),
    ...(webinar.whatsappGroupUrl ? [`- WhatsApp Group: ${webinar.whatsappGroupUrl}`] : []),
    ...(hasSyllabusSection
      ? [
          ``,
          `COURSE SYLLABUS & MODULES`,
          ...webinar.syllabusModules.map((item, idx) => `${idx + 1}. ${item}`),
          ...(webinar.learningOutcomes.length > 0
            ? [
                ...(webinar.syllabusModules.length > 0 ? [``] : []),
                `Key Learning Outcomes:`,
                ...webinar.learningOutcomes.map((item) => `- ${item}`),
              ]
            : []),
        ]
      : []),
    ``,
    `IMPORTANT INSTRUCTIONS FOR STUDENTS`,
    ...(webinar.instructions ? [webinar.instructions, ``] : []),
    `- Please arrive or join at least 10 minutes prior to the scheduled start time.`,
    `- Keep your Registration Reference ID (${registrationReference}) and Razorpay Payment ID (${paymentId}) saved for your records.`,
    ...(webinar.meetingUrl
      ? [`- Use your Online Meeting Link above with a stable internet connection to enter on time.`]
      : []),
    ...(webinar.classroomAddress
      ? [
          `- Please report to the classroom address (${webinar.classroomAddress}) with this confirmation email ready.`,
        ]
      : []),
    `- For support, message us on WhatsApp (${CBM_WHATSAPP_DISPLAY}): ${whatsappConfirmationUrl}`,
    ``,
    `CBM ACADEMY CONTACT DETAILS`,
    `- WhatsApp Support: ${CBM_WHATSAPP_DISPLAY} (${whatsappConfirmationUrl})`,
    `- Email: ${CBM_ACADEMY_EMAIL}`,
    `- Address: ${CBM_ACADEMY_ADDRESS}`,
    `- Support Hours: Monday to Saturday, 11:00 AM – 6:00 PM IST`,
    ``,
    `Thank you for choosing CBM Academy. We look forward to welcoming you${hasTitle ? ` to "${webinar.title}"` : ''}!`,
    ``,
    `Warm regards,`,
    `Team CBM Academy`,
    `CBM Academy Digital Marketing Institute, New Delhi`,
  ].join('\n');

  return {
    subject: CONFIRMATION_EMAIL_SUBJECT,
    html,
    text,
  };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, verified: false, message: 'Method not allowed.' }, 405);
  }

  try {
    const keySecret = (Deno.env.get('RAZORPAY_KEY_SECRET') || '').trim();
    const keyId = (Deno.env.get('RAZORPAY_KEY_ID') || '').trim();
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').trim().replace(/\/+$/, '');
    const serviceRoleKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '').trim();

    if (!keySecret) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          code: 'SECRET_NOT_CONFIGURED',
          message: 'RAZORPAY_KEY_SECRET is not configured in Supabase Secrets.',
        },
        503
      );
    }

    const body = await req.json().catch(() => null);
    const orderId =
      typeof body?.razorpay_order_id === 'string'
        ? body.razorpay_order_id.trim()
        : typeof body?.order_id === 'string'
        ? body.order_id.trim()
        : '';
    const expectedOrderId =
      typeof body?.expected_order_id === 'string'
        ? body.expected_order_id.trim()
        : typeof body?.orderId === 'string'
        ? body.orderId.trim()
        : '';
    const paymentId =
      typeof body?.razorpay_payment_id === 'string'
        ? body.razorpay_payment_id.trim()
        : typeof body?.payment_id === 'string'
        ? body.payment_id.trim()
        : '';
    const signature =
      typeof body?.razorpay_signature === 'string'
        ? body.razorpay_signature.trim().toLowerCase()
        : typeof body?.signature === 'string'
        ? body.signature.trim().toLowerCase()
        : '';
    const registrationId =
      typeof body?.registrationId === 'string' ? body.registrationId.trim() : '';
    const webinarId =
      typeof body?.webinarId === 'string' ? body.webinarId.trim() : '';
    const expectedAmountPaiseInput =
      typeof body?.expectedAmountPaise === 'number' && Number.isFinite(body.expectedAmountPaise)
        ? Math.round(body.expectedAmountPaise)
        : typeof body?.amount === 'number' && Number.isFinite(body.amount)
        ? Math.round(body.amount)
        : undefined;

    if (!orderId || !paymentId || !signature) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          code: 'MISSING_PARAMETERS',
          message: 'Missing required payment verification parameters.',
        },
        400
      );
    }

    // 1. Ensure the exact same Razorpay Order ID is used from creation through verification
    if (expectedOrderId && expectedOrderId !== orderId) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          code: 'ORDER_ID_MISMATCH',
          message: 'Payment verification failed. Razorpay Order ID mismatch.',
        },
        400
      );
    }

    if (!/^[a-f0-9]{64}$/.test(signature)) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          code: 'INVALID_SIGNATURE',
          message: 'Payment verification failed. Invalid signature format.',
        },
        400
      );
    }

    // 2. Cryptographic HMAC-SHA256 verification: HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
    const expectedSignature = await computeHmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
    if (!timingSafeEqualHex(expectedSignature, signature)) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          code: 'INVALID_SIGNATURE',
          message: 'Payment verification failed. Invalid transaction signature.',
        },
        400
      );
    }

    // 3. Optional server-side Razorpay Payment API cross-check when RAZORPAY_KEY_ID is configured
    let paidAmountPaise: number | undefined = expectedAmountPaiseInput;
    if (keyId) {
      try {
        const authHeader = `Basic ${btoa(`${keyId}:${keySecret}`)}`;
        const rzpRes = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
          {
            method: 'GET',
            headers: { Authorization: authHeader },
          }
        );

        if (!rzpRes.ok) {
          return jsonResponse(
            {
              success: false,
              verified: false,
              code: 'GATEWAY_CONFIRMATION_FAILED',
              message: 'Unable to confirm payment record with Razorpay.',
            },
            400
          );
        }

        const paymentRecord = await rzpRes.json().catch(() => null);
        if (paymentRecord?.order_id && paymentRecord.order_id !== orderId) {
          return jsonResponse(
            {
              success: false,
              verified: false,
              code: 'ORDER_ID_MISMATCH',
              message: 'Payment does not match the created Razorpay order.',
            },
            400
          );
        }

        const paymentStatus = String(paymentRecord?.status || '').toLowerCase();
        if (paymentStatus && paymentStatus !== 'captured' && paymentStatus !== 'authorized') {
          return jsonResponse(
            {
              success: false,
              verified: false,
              code: 'PAYMENT_NOT_CAPTURED',
              message: `Payment is not completed (status: ${paymentStatus}).`,
            },
            400
          );
        }

        if (
          typeof paymentRecord?.amount === 'number' &&
          Number.isFinite(paymentRecord.amount) &&
          paymentRecord.amount > 0
        ) {
          paidAmountPaise = Math.round(paymentRecord.amount);
        }
      } catch (gwErr: any) {
        console.warn('[verify-razorpay-payment] Gateway verification check failed:', gwErr?.message);
      }
    }

    // 4. Authoritative webinar lookup, amount check, and Supabase registration update (non-fatal)
    let webinarDetails: Record<string, any> | null = null;
    let referenceCode = `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
    let matchedRegRow: Record<string, any> | null = null;
    let matchedSubmissionId: string | null = null;
    let updatedSubmissionFormData: Record<string, any> | null = null;
    let confirmationEmailAlreadySent = false;

    const sbHeaders: Record<string, string> | null =
      supabaseUrl && serviceRoleKey
        ? {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }
        : null;

    if (supabaseUrl && serviceRoleKey && sbHeaders) {
      try {
        // Fetch authoritative webinar details from Supabase
        if (webinarId) {
          const wRes = await fetch(
            `${supabaseUrl}/rest/v1/webinars?id=eq.${encodeURIComponent(webinarId)}&select=*&limit=1`,
            { headers: sbHeaders }
          );
          if (wRes.ok) {
            const wRows = await wRes.json().catch(() => []);
            if (Array.isArray(wRows) && wRows[0]) {
              webinarDetails = wRows[0];
            }
          }
        }

        const authoritativeInr = parsePositiveNumber(webinarDetails?.price);
        if (paidAmountPaise && authoritativeInr > 0) {
          const expectedPaise = Math.round(authoritativeInr * 100);
          if (paidAmountPaise !== expectedPaise) {
            return jsonResponse(
              {
                success: false,
                verified: false,
                code: 'AMOUNT_MISMATCH',
                message: 'Payment verification failed due to amount mismatch.',
              },
              400
            );
          }
        }

        const paidAtIso = new Date().toISOString();
        const paidInrForDb =
          typeof paidAmountPaise === 'number' && paidAmountPaise > 0
            ? paidAmountPaise / 100
            : authoritativeInr || undefined;

        // Update webinar_registrations if present
        const regPatchFilter = registrationId
          ? `id=eq.${encodeURIComponent(registrationId)}`
          : `razorpay_order_id=eq.${encodeURIComponent(orderId)}`;
        try {
          const regUpdateRes = await fetch(
            `${supabaseUrl}/rest/v1/webinar_registrations?${regPatchFilter}`,
            {
              method: 'PATCH',
              headers: sbHeaders,
              body: JSON.stringify({
                payment_status: 'paid',
                registration_status: 'approved',
                razorpay_order_id: orderId,
                razorpay_payment_id: paymentId,
                razorpay_signature: signature,
                paid_at: paidAtIso,
                ...(paidInrForDb ? { amount: paidInrForDb } : {}),
              }),
            }
          );
          if (regUpdateRes.ok) {
            const updatedRows = await regUpdateRes.json().catch(() => []);
            if (Array.isArray(updatedRows) && updatedRows[0]) {
              matchedRegRow = updatedRows[0];
              if (cleanText(matchedRegRow?.payment_reference)) {
                referenceCode = cleanText(matchedRegRow?.payment_reference);
              }
              if (cleanText(matchedRegRow?.confirmation_email_sent_at)) {
                confirmationEmailAlreadySent = true;
              }
            }
          }
        } catch (regErr: any) {
          console.warn(
            '[verify-razorpay-payment] webinar_registrations update skipped:',
            regErr?.message
          );
        }

        // Update website_submissions if present (used when registrations are saved there)
        try {
          const subLookupQueries: string[] = [];
          if (registrationId) {
            subLookupQueries.push(
              `id=eq.${encodeURIComponent(registrationId)}&form_type=eq.webinar_registration&select=id,name,email,phone,course,form_data&limit=1`
            );
            subLookupQueries.push(
              `form_type=eq.webinar_registration&form_data->>id=eq.${encodeURIComponent(registrationId)}&select=id,name,email,phone,course,form_data&limit=1`
            );
          }
          subLookupQueries.push(
            `form_type=eq.webinar_registration&form_data->>razorpay_order_id=eq.${encodeURIComponent(orderId)}&select=id,name,email,phone,course,form_data&limit=1`
          );
          subLookupQueries.push(
            `form_type=eq.webinar_registration&form_data->>orderId=eq.${encodeURIComponent(orderId)}&select=id,name,email,phone,course,form_data&limit=1`
          );
          subLookupQueries.push(
            `form_type=eq.webinar_registration&form_data->>razorpay_payment_id=eq.${encodeURIComponent(paymentId)}&select=id,name,email,phone,course,form_data&limit=1`
          );

          let existingSubmission: Record<string, any> | null = null;
          for (const q of subLookupQueries) {
            const sRes = await fetch(`${supabaseUrl}/rest/v1/website_submissions?${q}`, {
              headers: sbHeaders,
            });
            if (sRes.ok) {
              const sRows = await sRes.json().catch(() => []);
              if (Array.isArray(sRows) && sRows[0]) {
                existingSubmission = sRows[0];
                break;
              }
            }
          }

          if (existingSubmission?.id) {
            matchedSubmissionId = String(existingSubmission.id);
            const prevFormData =
              existingSubmission.form_data && typeof existingSubmission.form_data === 'object'
                ? existingSubmission.form_data
                : {};

            if (cleanText(prevFormData.payment_reference || prevFormData.reference)) {
              referenceCode = cleanText(prevFormData.payment_reference || prevFormData.reference);
            }
            if (
              cleanText(prevFormData.confirmation_email_sent_at) ||
              cleanText(prevFormData.confirmation_email_payment_id) === paymentId
            ) {
              confirmationEmailAlreadySent = true;
            }

            updatedSubmissionFormData = {
              ...prevFormData,
              payment_status: 'paid',
              registration_status: 'approved',
              razorpay_order_id: orderId,
              razorpay_payment_id: paymentId,
              razorpay_signature: signature,
              payment_reference: referenceCode,
              reference: referenceCode,
              paid_at: paidAtIso,
              ...(paidInrForDb ? { amount: paidInrForDb } : {}),
            };

            await fetch(
              `${supabaseUrl}/rest/v1/website_submissions?id=eq.${encodeURIComponent(matchedSubmissionId)}`,
              {
                method: 'PATCH',
                headers: sbHeaders,
                body: JSON.stringify({
                  form_data: updatedSubmissionFormData,
                }),
              }
            );
          }
        } catch (subErr: any) {
          console.warn(
            '[verify-razorpay-payment] website_submissions update skipped:',
            subErr?.message
          );
        }

        // Cross-check duplicate confirmation email status across tables by paymentId
        if (!confirmationEmailAlreadySent) {
          try {
            const dupRegRes = await fetch(
              `${supabaseUrl}/rest/v1/webinar_registrations?razorpay_payment_id=eq.${encodeURIComponent(paymentId)}&confirmation_email_sent_at=not.is.null&select=id&limit=1`,
              { headers: sbHeaders }
            );
            if (dupRegRes.ok) {
              const dupRows = await dupRegRes.json().catch(() => []);
              if (Array.isArray(dupRows) && dupRows.length > 0) {
                confirmationEmailAlreadySent = true;
              }
            }
          } catch {
            // Non-fatal
          }
        }

        if (!confirmationEmailAlreadySent) {
          try {
            const dupSubRes = await fetch(
              `${supabaseUrl}/rest/v1/website_submissions?form_type=eq.webinar_registration&form_data->>confirmation_email_payment_id=eq.${encodeURIComponent(paymentId)}&select=id&limit=1`,
              { headers: sbHeaders }
            );
            if (dupSubRes.ok) {
              const dupSubRows = await dupSubRes.json().catch(() => []);
              if (Array.isArray(dupSubRows) && dupSubRows.length > 0) {
                confirmationEmailAlreadySent = true;
              }
            }
          } catch {
            // Non-fatal
          }
        }

        // Fallback webinar fetch using webinar_id from the matched registration record
        if (!webinarDetails) {
          const fallbackWebinarId =
            cleanText(matchedRegRow?.webinar_id) ||
            cleanText(updatedSubmissionFormData?.webinar_id || updatedSubmissionFormData?.webinarId);
          if (fallbackWebinarId) {
            const wRes2 = await fetch(
              `${supabaseUrl}/rest/v1/webinars?id=eq.${encodeURIComponent(fallbackWebinarId)}&select=*&limit=1`,
              { headers: sbHeaders }
            );
            if (wRes2.ok) {
              const wRows2 = await wRes2.json().catch(() => []);
              if (Array.isArray(wRows2) && wRows2[0]) {
                webinarDetails = wRows2[0];
              }
            }
          }
        }
      } catch (dbErr: any) {
        console.warn('[verify-razorpay-payment] Supabase DB sync error:', dbErr?.message);
      }
    }

    const paidAmountInINR =
      typeof paidAmountPaise === 'number' && paidAmountPaise > 0
        ? paidAmountPaise / 100
        : parsePositiveNumber(webinarDetails?.price) ||
          parsePositiveNumber(matchedRegRow?.amount) ||
          parsePositiveNumber(updatedSubmissionFormData?.amount);

    const finalReference = referenceCode || `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
    const dynamicWebinar = resolveDynamicWebinarEmailFields(
      webinarDetails,
      cleanText(matchedRegRow?.webinar_title) ||
        cleanText(updatedSubmissionFormData?.webinar_title || updatedSubmissionFormData?.webinarTitle)
    );

    // 5. Additional CBM Academy Registration Confirmation Email via Resend
    let emailConfirmationSent = false;
    let emailConfirmationId: string | null = null;
    let emailConfirmationDuplicatePrevented = false;

    const recipientEmail =
      cleanText(body?.email).toLowerCase() ||
      cleanText(matchedRegRow?.email).toLowerCase() ||
      cleanText(updatedSubmissionFormData?.email).toLowerCase();
    const recipientName =
      cleanText(body?.fullName) ||
      cleanText(matchedRegRow?.full_name) ||
      cleanText(
        updatedSubmissionFormData?.full_name ||
          updatedSubmissionFormData?.fullName ||
          updatedSubmissionFormData?.name
      );

    const resendApiKey = cleanText(Deno.env.get('RESEND_API_KEY'));
    const resendFromEmail = cleanText(Deno.env.get('RESEND_FROM_EMAIL'));

    const whatsappConfirmationUrl = buildCbmWhatsAppConfirmationUrl({
      studentName: recipientName,
      webinarTitle: dynamicWebinar.title,
      registrationReference: finalReference,
      paymentId,
      amountPaidInINR: paidAmountInINR,
      date: dynamicWebinar.date,
      startTime: dynamicWebinar.startTime,
    });

    if (sentConfirmationPaymentIds.has(paymentId) || confirmationEmailAlreadySent) {
      emailConfirmationSent = true;
      emailConfirmationDuplicatePrevented = true;
      console.log(
        '[verify-razorpay-payment] Skipping duplicate confirmation email for already-notified payment:',
        { paymentId, recipientEmail: recipientEmail || null }
      );
    } else if (!recipientEmail) {
      console.warn(
        '[verify-razorpay-payment] Confirmation email skipped: student email address is unavailable.',
        { paymentId, registrationId: registrationId || null }
      );
    } else if (!resendApiKey || !resendFromEmail) {
      console.error(
        '[verify-razorpay-payment] Confirmation email failed: RESEND_API_KEY or RESEND_FROM_EMAIL is not configured in Supabase Edge Function Secrets.',
        {
          hasResendApiKey: Boolean(resendApiKey),
          hasResendFromEmail: Boolean(resendFromEmail),
          paymentId,
          recipientEmail,
        }
      );
    } else {
      try {
        const emailPayload = buildRegistrationConfirmationEmail({
          studentName: recipientName,
          webinar: dynamicWebinar,
          amountPaidInINR: paidAmountInINR,
          paymentId,
          registrationReference: finalReference,
          whatsappConfirmationUrl,
        });

        const idempotencyKey = `cbm-reg-confirm-${paymentId}`;
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resendApiKey}`,
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify({
            from: resendFromEmail,
            to: [recipientEmail],
            reply_to: CBM_ACADEMY_EMAIL,
            subject: emailPayload.subject,
            html: emailPayload.html,
            text: emailPayload.text,
          }),
        });

        const resendRaw = await emailRes.text();
        let resendJson: Record<string, any> | null = null;
        try {
          resendJson = resendRaw ? JSON.parse(resendRaw) : null;
        } catch {
          resendJson = null;
        }

        const resendMessageId =
          typeof resendJson?.id === 'string' && resendJson.id.trim() ? resendJson.id.trim() : null;

        if (emailRes.ok && resendMessageId) {
          emailConfirmationSent = true;
          emailConfirmationId = resendMessageId;
          sentConfirmationPaymentIds.add(paymentId);

          const emailSentAtIso = new Date().toISOString();
          console.log(
            '[verify-razorpay-payment] Registration confirmation email delivered via Resend:',
            {
              resendMessageId,
              recipientEmail,
              paymentId,
              registrationReference: finalReference,
              idempotencyKey,
            }
          );

          // Persist confirmation_email_sent_at ONLY after Resend confirms acceptance
          if (supabaseUrl && sbHeaders) {
            if (matchedRegRow?.id) {
              try {
                await fetch(
                  `${supabaseUrl}/rest/v1/webinar_registrations?id=eq.${encodeURIComponent(String(matchedRegRow.id))}&confirmation_email_sent_at=is.null`,
                  {
                    method: 'PATCH',
                    headers: sbHeaders,
                    body: JSON.stringify({
                      confirmation_email_sent_at: emailSentAtIso,
                    }),
                  }
                );
              } catch (markErr: any) {
                console.warn(
                  '[verify-razorpay-payment] Could not persist confirmation_email_sent_at on webinar_registrations:',
                  markErr?.message
                );
              }
            }

            if (matchedSubmissionId && updatedSubmissionFormData) {
              try {
                await fetch(
                  `${supabaseUrl}/rest/v1/website_submissions?id=eq.${encodeURIComponent(matchedSubmissionId)}`,
                  {
                    method: 'PATCH',
                    headers: sbHeaders,
                    body: JSON.stringify({
                      form_data: {
                        ...updatedSubmissionFormData,
                        confirmation_email_sent_at: emailSentAtIso,
                        confirmation_email_payment_id: paymentId,
                        confirmation_email_id: resendMessageId,
                      },
                    }),
                  }
                );
              } catch (markSubErr: any) {
                console.warn(
                  '[verify-razorpay-payment] Could not persist confirmation_email_sent_at on website_submissions:',
                  markSubErr?.message
                );
              }
            }
          }
        } else {
          emailConfirmationSent = false;
          console.error('[verify-razorpay-payment] Resend email delivery failed:', {
            status: emailRes.status,
            statusText: emailRes.statusText,
            response: resendJson || resendRaw || null,
            recipientEmail,
            paymentId,
            registrationId: registrationId || null,
          });
        }
      } catch (emailErr: any) {
        emailConfirmationSent = false;
        console.error('[verify-razorpay-payment] Resend email request error:', {
          message: emailErr?.message || String(emailErr),
          recipientEmail,
          paymentId,
          registrationId: registrationId || null,
        });
      }
    }

    return jsonResponse({
      success: true,
      verified: true,
      message: 'Payment verified! Your webinar registration is confirmed.',
      orderId,
      paymentId,
      registrationId: registrationId || undefined,
      reference: finalReference,
      paymentStatus: 'paid',
      registrationStatus: 'approved',
      ...(typeof paidAmountPaise === 'number' ? { amount: paidAmountPaise } : {}),
      ...(paidAmountInINR > 0 ? { amountInINR: paidAmountInINR } : {}),
      ...(dynamicWebinar.title ? { webinarTitle: dynamicWebinar.title } : {}),
      ...(dynamicWebinar.date ? { date: dynamicWebinar.date } : {}),
      ...(dynamicWebinar.startTime ? { time: dynamicWebinar.startTime } : {}),
      ...(dynamicWebinar.duration ? { duration: dynamicWebinar.duration } : {}),
      meetingUrl: dynamicWebinar.meetingUrl,
      whatsappGroupUrl: dynamicWebinar.whatsappGroupUrl,
      whatsappConfirmationUrl,
      whatsappSupportNumber: CBM_WHATSAPP_DISPLAY,
      emailConfirmationSent,
      ...(emailConfirmationId ? { emailConfirmationId } : {}),
      ...(emailConfirmationDuplicatePrevented
        ? { emailConfirmationDuplicatePrevented: true }
        : {}),
    });
  } catch (err: any) {
    console.error('[verify-razorpay-payment] Error:', err?.message || err);
    return jsonResponse(
      {
        success: false,
        verified: false,
        code: 'INTERNAL_ERROR',
        message: 'Payment verification failed due to an internal error.',
      },
      500
    );
  }
});
