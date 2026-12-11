// Supabase Edge Function: send-free-webinar-confirmation
// Independent of Razorpay — sends the mandatory CBM Academy registration confirmation email
// via Resend for free webinar registrations (₹0) after the registration is saved in Supabase.
//
// Uses existing Supabase Edge Function Secrets:
//   - RESEND_API_KEY
//   - RESEND_FROM_EMAIL
// Plus auto-injected:
//   - SUPABASE_URL
//   - SUPABASE_SERVICE_ROLE_KEY
//
// Deploy with CLI:
//   supabase functions deploy send-free-webinar-confirmation --no-verify-jwt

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
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sentFreeConfirmationKeys = new Set<string>();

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
  fallbacks?: {
    title?: string;
    date?: string;
    time?: string;
    duration?: string;
  }
): DynamicWebinarEmailFields {
  const title = cleanText(webinar?.title) || cleanText(fallbacks?.title);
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
    date = formatIsoDateForDisplay(
      cleanText(webinar?.display_date || webinar?.date || fallbacks?.date)
    );
  }
  if (!startTime) {
    startTime = format24hTimeForDisplay(
      cleanText(webinar?.display_time || webinar?.time || fallbacks?.time)
    );
  }

  const duration = formatDurationDisplay(
    webinar?.duration_minutes,
    webinar?.duration || fallbacks?.duration
  );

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
  date: string;
  startTime: string;
}): string {
  const scheduleParts = [params.date, params.startTime].filter(Boolean);
  const lines = [
    `Hi CBM Academy, I just registered for "${params.webinarTitle || 'CBM Academy Free Webinar'}".`,
    params.studentName ? `Name: ${params.studentName}` : '',
    params.registrationReference ? `Ref ID: ${params.registrationReference}` : '',
    'Registration Type: Free Access (₹0)',
    scheduleParts.length > 0 ? `Schedule: ${scheduleParts.join(' • ')}` : '',
    'Please share the joining details and session reminders on WhatsApp.',
  ].filter(Boolean);
  return `https://wa.me/${CBM_WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
}

function buildFreeRegistrationConfirmationEmail(params: {
  studentName: string;
  webinar: DynamicWebinarEmailFields;
  registrationReference: string;
  whatsappConfirmationUrl: string;
}): { subject: string; html: string; text: string } {
  const { studentName, webinar, registrationReference, whatsappConfirmationUrl } = params;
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
  detailRows.push({
    label: 'Amount Paid',
    valueHtml: `<span style="color:#059669;font-weight:800;">&#8377;0 (Free Registration)</span>`,
    valueText: '₹0 (Free Registration)',
  });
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
  if (hasTitle) {
    introParts.push(
      `Your free seat for <strong>${escapeHtml(webinar.title)}</strong> is officially confirmed.`
    );
  } else {
    introParts.push('Your free registration is officially confirmed.');
  }

  const hasSyllabusSection =
    webinar.syllabusModules.length > 0 || webinar.learningOutcomes.length > 0;

  const joiningBulletsHtml: string[] = [
    'Please arrive or join at least <strong>10 minutes prior</strong> to the scheduled start time.',
    `Keep your Registration Reference ID (<strong>${escapeHtml(registrationReference)}</strong>) saved for your records.`,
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
        <span style="display:inline-block;padding:5px 14px;border-radius:999px;background-color:#10B981;color:#FFFFFF;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;">Seat Confirmed &bull; Free Registration</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px;font-size:15px;color:#072B57;">${hasStudentName ? `Dear <strong>${escapeHtml(studentName)}</strong>,` : 'Hello,'}</p>
        <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.65;">${introParts.join(' ')} Below are your complete webinar, schedule, and support details.</p>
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
            <p style="margin:0;font-size:11px;font-weight:800;color:#64748B;text-transform:uppercase;letter-spacing:0.8px;">Enrollment &amp; Schedule Summary</p>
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
      hasTitle
        ? `Your free seat for "${webinar.title}" is officially confirmed.`
        : `Your free registration is officially confirmed.`,
    ].join(' '),
    ...(webinar.courseDetails ? [``, `COURSE / MASTERCLASS DETAILS`, webinar.courseDetails] : []),
    ``,
    `ENROLLMENT & SCHEDULE SUMMARY`,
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
    `- Keep your Registration Reference ID (${registrationReference}) saved for your records.`,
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
    return jsonResponse({ success: false, message: 'Method not allowed.' }, 405);
  }

  try {
    const body = await req.json().catch(() => null);
    const webinarId = cleanText(body?.webinarId);
    const registrationId = cleanText(body?.registrationId);
    const requestedReference = cleanText(body?.registrationReference || body?.reference);
    const inputEmail = cleanText(body?.email).toLowerCase();
    const inputName = cleanText(body?.fullName || body?.name);
    const inputPhone = cleanText(body?.whatsappNumber || body?.phone);

    if (!webinarId) {
      return jsonResponse(
        {
          success: false,
          code: 'MISSING_WEBINAR_ID',
          message: 'Webinar ID is required for free registration confirmation.',
        },
        400
      );
    }

    const supabaseUrl = cleanText(Deno.env.get('SUPABASE_URL')).replace(/\/+$/, '');
    const serviceRoleKey = cleanText(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
    const sbHeaders: Record<string, string> | null =
      supabaseUrl && serviceRoleKey
        ? {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }
        : null;

    let webinarDetails: Record<string, any> | null = null;
    let matchedRegRow: Record<string, any> | null = null;
    let matchedSubmissionId: string | null = null;
    let matchedSubmissionFormData: Record<string, any> | null = null;
    let confirmationEmailAlreadySent = false;
    let referenceCode = requestedReference;

    // 1. Fetch authoritative webinar details from Supabase and verify it is a FREE (₹0) webinar
    if (supabaseUrl && sbHeaders) {
      try {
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
      } catch (wErr: any) {
        console.warn('[send-free-webinar-confirmation] Webinar lookup warning:', wErr?.message);
      }

      const dbPrice = parsePositiveNumber(webinarDetails?.price);
      if (dbPrice > 0) {
        return jsonResponse(
          {
            success: false,
            code: 'PAID_WEBINAR_REQUIRES_PAYMENT',
            message:
              'This webinar requires payment verification. Free confirmation email cannot be triggered for paid webinars.',
          },
          400
        );
      }

      // 2. Locate the saved registration in Supabase (webinar_registrations or website_submissions)
      try {
        const regFilters: string[] = [];
        if (registrationId) regFilters.push(`id=eq.${encodeURIComponent(registrationId)}`);
        if (requestedReference) {
          regFilters.push(`payment_reference=eq.${encodeURIComponent(requestedReference)}`);
        }
        if (inputEmail) {
          regFilters.push(
            `email=eq.${encodeURIComponent(inputEmail)}&webinar_id=eq.${encodeURIComponent(webinarId)}&registration_type=eq.free`
          );
        }

        for (const filter of regFilters) {
          if (matchedRegRow) break;
          const rRes = await fetch(
            `${supabaseUrl}/rest/v1/webinar_registrations?${filter}&select=*&order=created_at.desc&limit=1`,
            { headers: sbHeaders }
          );
          if (rRes.ok) {
            const rows = await rRes.json().catch(() => []);
            if (Array.isArray(rows) && rows[0]) {
              matchedRegRow = rows[0];
              if (cleanText(matchedRegRow?.payment_reference)) {
                referenceCode = cleanText(matchedRegRow?.payment_reference);
              }
              if (cleanText(matchedRegRow?.confirmation_email_sent_at)) {
                confirmationEmailAlreadySent = true;
              }
            }
          }
        }
      } catch (regLookupErr: any) {
        console.warn(
          '[send-free-webinar-confirmation] webinar_registrations lookup skipped:',
          regLookupErr?.message
        );
      }

      try {
        const subQueries: string[] = [];
        if (registrationId) {
          subQueries.push(
            `id=eq.${encodeURIComponent(registrationId)}&form_type=eq.webinar_registration&select=id,name,email,phone,course,form_data&limit=1`
          );
          subQueries.push(
            `form_type=eq.webinar_registration&form_data->>id=eq.${encodeURIComponent(registrationId)}&select=id,name,email,phone,course,form_data&limit=1`
          );
        }
        if (requestedReference) {
          subQueries.push(
            `form_type=eq.webinar_registration&form_data->>payment_reference=eq.${encodeURIComponent(requestedReference)}&select=id,name,email,phone,course,form_data&limit=1`
          );
          subQueries.push(
            `form_type=eq.webinar_registration&form_data->>reference=eq.${encodeURIComponent(requestedReference)}&select=id,name,email,phone,course,form_data&limit=1`
          );
        }
        if (inputEmail) {
          subQueries.push(
            `form_type=eq.webinar_registration&email=ilike.${encodeURIComponent(inputEmail)}&form_data->>webinar_id=eq.${encodeURIComponent(webinarId)}&select=id,name,email,phone,course,form_data&order=created_at.desc&limit=1`
          );
        }

        for (const q of subQueries) {
          if (matchedSubmissionId) break;
          const sRes = await fetch(`${supabaseUrl}/rest/v1/website_submissions?${q}`, {
            headers: sbHeaders,
          });
          if (sRes.ok) {
            const rows = await sRes.json().catch(() => []);
            if (Array.isArray(rows) && rows[0]) {
              const row = rows[0];
              matchedSubmissionId = String(row.id);
              const fd =
                row.form_data && typeof row.form_data === 'object' ? row.form_data : {};
              matchedSubmissionFormData = {
                ...fd,
                full_name: cleanText(fd.full_name || row.name),
                email: cleanText(fd.email || row.email).toLowerCase(),
                phone: cleanText(fd.phone || row.phone),
              };
              if (!referenceCode && cleanText(fd.payment_reference || fd.reference)) {
                referenceCode = cleanText(fd.payment_reference || fd.reference);
              }
              if (cleanText(fd.confirmation_email_sent_at) || cleanText(fd.confirmation_email_id)) {
                confirmationEmailAlreadySent = true;
              }
            }
          }
        }
      } catch (subLookupErr: any) {
        console.warn(
          '[send-free-webinar-confirmation] website_submissions lookup skipped:',
          subLookupErr?.message
        );
      }

      // If not saved yet and valid student details were provided, persist the free registration in Supabase first
      if (!matchedRegRow && !matchedSubmissionId && inputEmail && EMAIL_RE.test(inputEmail) && inputName) {
        const generatedId =
          registrationId || `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        const generatedRef =
          referenceCode ||
          `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
        referenceCode = generatedRef;
        const nowIso = new Date().toISOString();
        const webinarTitleForDb =
          cleanText(webinarDetails?.title) || cleanText(body?.webinarTitle) || 'CBM Academy Webinar';

        const regPayload = {
          id: generatedId,
          webinar_id: webinarId,
          webinar_title: webinarTitleForDb,
          full_name: inputName,
          email: inputEmail,
          whatsapp_number: inputPhone,
          phone: inputPhone,
          registration_type: 'free',
          amount: 0,
          currency: 'INR',
          payment_status: 'not_required',
          registration_status: 'approved',
          payment_reference: generatedRef,
          email_reminders_consent: body?.emailRemindersConsent !== false,
          whatsapp_updates_consent: body?.whatsappUpdatesConsent !== false,
          registered_at: nowIso,
          created_at: nowIso,
        };

        try {
          const insertReg = await fetch(`${supabaseUrl}/rest/v1/webinar_registrations`, {
            method: 'POST',
            headers: sbHeaders,
            body: JSON.stringify(regPayload),
          });
          if (insertReg.ok) {
            const inserted = await insertReg.json().catch(() => []);
            if (Array.isArray(inserted) && inserted[0]) {
              matchedRegRow = inserted[0];
            }
          }
        } catch {
          // Fallback to website_submissions below
        }

        if (!matchedRegRow) {
          try {
            const insertSub = await fetch(`${supabaseUrl}/rest/v1/website_submissions`, {
              method: 'POST',
              headers: sbHeaders,
              body: JSON.stringify({
                form_type: 'webinar_registration',
                name: inputName,
                email: inputEmail,
                phone: inputPhone,
                course: webinarTitleForDb,
                message: `[Webinar Registration] ${webinarTitleForDb} (FREE)`,
                form_data: {
                  ...regPayload,
                  reference: generatedRef,
                },
              }),
            });
            if (insertSub.ok) {
              const inserted = await insertSub.json().catch(() => []);
              if (Array.isArray(inserted) && inserted[0]) {
                matchedSubmissionId = String(inserted[0].id);
                matchedSubmissionFormData = inserted[0].form_data || {
                  ...regPayload,
                  reference: generatedRef,
                };
              }
            }
          } catch (subInsErr: any) {
            console.warn(
              '[send-free-webinar-confirmation] website_submissions insert warning:',
              subInsErr?.message
            );
          }
        }
      }
    }

    // 3. Retrieve student's name and email from the saved registration record (with body fallback)
    const recipientEmail = (
      cleanText(matchedRegRow?.email) ||
      cleanText(matchedSubmissionFormData?.email) ||
      inputEmail
    ).toLowerCase();
    const recipientName =
      cleanText(matchedRegRow?.full_name) ||
      cleanText(
        matchedSubmissionFormData?.full_name ||
          matchedSubmissionFormData?.fullName ||
          matchedSubmissionFormData?.name
      ) ||
      inputName;

    if (!recipientEmail || !EMAIL_RE.test(recipientEmail)) {
      return jsonResponse(
        {
          success: false,
          code: 'INVALID_RECIPIENT_EMAIL',
          message: 'A valid student email address is required to send the confirmation email.',
        },
        400
      );
    }

    const finalRegistrationId =
      cleanText(matchedRegRow?.id) ||
      cleanText(matchedSubmissionFormData?.id) ||
      matchedSubmissionId ||
      registrationId;
    const finalReference =
      referenceCode ||
      `CBM-WEB-2026-${(finalRegistrationId || Date.now().toString(36)).slice(-6).toUpperCase()}`;

    const dynamicWebinar = resolveDynamicWebinarEmailFields(webinarDetails, {
      title:
        cleanText(matchedRegRow?.webinar_title) ||
        cleanText(matchedSubmissionFormData?.webinar_title || matchedSubmissionFormData?.webinarTitle) ||
        cleanText(body?.webinarTitle),
      date: cleanText(body?.date),
      time: cleanText(body?.time),
      duration: cleanText(body?.duration),
    });

    const whatsappConfirmationUrl = buildCbmWhatsAppConfirmationUrl({
      studentName: recipientName,
      webinarTitle: dynamicWebinar.title,
      registrationReference: finalReference,
      date: dynamicWebinar.date,
      startTime: dynamicWebinar.startTime,
    });

    const dedupeKey = finalRegistrationId
      ? `reg:${finalRegistrationId}`
      : `free:${webinarId}:${recipientEmail}`;

    // 4. Prevent duplicate confirmation emails for the same registration
    if (confirmationEmailAlreadySent || sentFreeConfirmationKeys.has(dedupeKey)) {
      console.log(
        '[send-free-webinar-confirmation] Skipping duplicate confirmation email for already-notified free registration:',
        { registrationId: finalRegistrationId || null, reference: finalReference, recipientEmail }
      );
      return jsonResponse({
        success: true,
        registrationId: finalRegistrationId || undefined,
        reference: finalReference,
        webinarTitle: dynamicWebinar.title || undefined,
        date: dynamicWebinar.date || undefined,
        time: dynamicWebinar.startTime || undefined,
        duration: dynamicWebinar.duration || undefined,
        meetingUrl: dynamicWebinar.meetingUrl,
        whatsappGroupUrl: dynamicWebinar.whatsappGroupUrl,
        whatsappConfirmationUrl,
        whatsappSupportNumber: CBM_WHATSAPP_DISPLAY,
        emailConfirmationSent: true,
        emailConfirmationDuplicatePrevented: true,
      });
    }

    // 5. Trigger Resend email delivery using RESEND_API_KEY & RESEND_FROM_EMAIL
    const resendApiKey = cleanText(Deno.env.get('RESEND_API_KEY'));
    const resendFromEmail = cleanText(Deno.env.get('RESEND_FROM_EMAIL'));

    if (!resendApiKey || !resendFromEmail) {
      console.error(
        '[send-free-webinar-confirmation] Confirmation email failed: RESEND_API_KEY or RESEND_FROM_EMAIL is not configured in Supabase Edge Function Secrets.',
        {
          hasResendApiKey: Boolean(resendApiKey),
          hasResendFromEmail: Boolean(resendFromEmail),
          registrationId: finalRegistrationId || null,
          reference: finalReference,
          recipientEmail,
        }
      );
      return jsonResponse({
        success: true,
        registrationId: finalRegistrationId || undefined,
        reference: finalReference,
        webinarTitle: dynamicWebinar.title || undefined,
        date: dynamicWebinar.date || undefined,
        time: dynamicWebinar.startTime || undefined,
        duration: dynamicWebinar.duration || undefined,
        meetingUrl: dynamicWebinar.meetingUrl,
        whatsappGroupUrl: dynamicWebinar.whatsappGroupUrl,
        whatsappConfirmationUrl,
        whatsappSupportNumber: CBM_WHATSAPP_DISPLAY,
        emailConfirmationSent: false,
        emailError: 'RESEND_API_KEY or RESEND_FROM_EMAIL is not configured.',
        retryAllowed: true,
      });
    }

    let emailConfirmationSent = false;
    let emailConfirmationId: string | null = null;
    let emailError: string | null = null;

    try {
      const emailPayload = buildFreeRegistrationConfirmationEmail({
        studentName: recipientName,
        webinar: dynamicWebinar,
        registrationReference: finalReference,
        whatsappConfirmationUrl,
      });

      const safeIdempotencyToken = (finalRegistrationId || finalReference)
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const idempotencyKey = `cbm-free-reg-confirm-${safeIdempotencyToken}`;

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
        sentFreeConfirmationKeys.add(dedupeKey);

        const emailSentAtIso = new Date().toISOString();
        console.log(
          '[send-free-webinar-confirmation] Free registration confirmation email delivered via Resend:',
          {
            resendMessageId,
            recipientEmail,
            registrationId: finalRegistrationId || null,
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
                '[send-free-webinar-confirmation] Could not persist confirmation_email_sent_at on webinar_registrations:',
                markErr?.message
              );
            }
          }

          if (matchedSubmissionId && matchedSubmissionFormData) {
            try {
              await fetch(
                `${supabaseUrl}/rest/v1/website_submissions?id=eq.${encodeURIComponent(matchedSubmissionId)}`,
                {
                  method: 'PATCH',
                  headers: sbHeaders,
                  body: JSON.stringify({
                    form_data: {
                      ...matchedSubmissionFormData,
                      confirmation_email_sent_at: emailSentAtIso,
                      confirmation_email_id: resendMessageId,
                    },
                  }),
                }
              );
            } catch (markSubErr: any) {
              console.warn(
                '[send-free-webinar-confirmation] Could not persist confirmation_email_sent_at on website_submissions:',
                markSubErr?.message
              );
            }
          }
        }
      } else {
        emailConfirmationSent = false;
        emailError =
          (typeof resendJson?.message === 'string' && resendJson.message) ||
          `Resend returned HTTP ${emailRes.status}`;
        console.error('[send-free-webinar-confirmation] Resend email delivery failed:', {
          status: emailRes.status,
          statusText: emailRes.statusText,
          response: resendJson || resendRaw || null,
          recipientEmail,
          registrationId: finalRegistrationId || null,
          registrationReference: finalReference,
        });
      }
    } catch (emailErr: any) {
      emailConfirmationSent = false;
      emailError = emailErr?.message || 'Resend email request failed';
      console.error('[send-free-webinar-confirmation] Resend email request error:', {
        message: emailError,
        recipientEmail,
        registrationId: finalRegistrationId || null,
        registrationReference: finalReference,
      });
    }

    return jsonResponse({
      success: true,
      registrationId: finalRegistrationId || undefined,
      reference: finalReference,
      webinarTitle: dynamicWebinar.title || undefined,
      date: dynamicWebinar.date || undefined,
      time: dynamicWebinar.startTime || undefined,
      duration: dynamicWebinar.duration || undefined,
      meetingUrl: dynamicWebinar.meetingUrl,
      whatsappGroupUrl: dynamicWebinar.whatsappGroupUrl,
      whatsappConfirmationUrl,
      whatsappSupportNumber: CBM_WHATSAPP_DISPLAY,
      emailConfirmationSent,
      ...(emailConfirmationId ? { emailConfirmationId } : {}),
      ...(emailError ? { emailError, retryAllowed: true } : {}),
    });
  } catch (err: any) {
    console.error('[send-free-webinar-confirmation] Error:', err?.message || err);
    return jsonResponse(
      {
        success: false,
        code: 'INTERNAL_ERROR',
        message: 'Could not process free registration confirmation email.',
      },
      500
    );
  }
});
