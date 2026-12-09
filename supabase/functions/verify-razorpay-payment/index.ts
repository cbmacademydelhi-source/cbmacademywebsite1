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

interface DynamicWebinarEmailFields {
  title: string;
  date: string;
  startTime: string;
  duration: string;
  venue: string;
  meetingUrl: string | null;
  host: string;
  instructions: string;
  whatsappGroupUrl: string | null;
}

function resolveDynamicWebinarEmailFields(
  webinar: Record<string, any> | null,
  fallbackTitle = ''
): DynamicWebinarEmailFields {
  const title = cleanText(webinar?.title) || cleanText(fallbackTitle);
  const host = cleanText(webinar?.host || webinar?.host_name || webinar?.instructor);
  const venue = cleanText(
    webinar?.venue || webinar?.venue_address || webinar?.location || webinar?.address
  );
  const meetingUrl = safeHttpUrl(
    webinar?.meeting_url || webinar?.meeting_link || webinar?.online_meeting_link
  );
  const whatsappGroupUrl = safeHttpUrl(webinar?.whatsapp_group_url);
  const instructions = cleanText(
    webinar?.joining_instructions || webinar?.instructions || webinar?.description
  );

  let date = cleanText(webinar?.display_date || webinar?.date);
  let startTime = cleanText(webinar?.display_time || webinar?.time);

  if ((!date || !startTime) && webinar?.start_datetime) {
    const startDt = new Date(webinar.start_datetime);
    if (!Number.isNaN(startDt.getTime())) {
      if (!date) {
        date = startDt.toLocaleDateString('en-IN', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'Asia/Kolkata',
        });
      }
      if (!startTime) {
        startTime =
          startDt.toLocaleTimeString('en-IN', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
            timeZone: 'Asia/Kolkata',
          }) + ' IST';
      }
    }
  }

  if (startTime && !/\b(IST|UTC|GMT)\b/i.test(startTime)) {
    startTime = `${startTime} IST`;
  }

  let duration = cleanText(webinar?.duration);
  if (!duration && typeof webinar?.duration_minutes === 'number' && webinar.duration_minutes > 0) {
    duration = `${webinar.duration_minutes} mins`;
  }

  return {
    title,
    date,
    startTime,
    duration,
    venue,
    meetingUrl,
    host,
    instructions,
    whatsappGroupUrl,
  };
}

function buildRegistrationConfirmationEmail(params: {
  studentName: string;
  webinar: DynamicWebinarEmailFields;
  amountPaidInINR: number;
  paymentId: string;
  registrationReference: string;
}): { subject: string; html: string; text: string } {
  const { studentName, webinar, amountPaidInINR, paymentId, registrationReference } = params;
  const amountDisplay = formatInrAmount(amountPaidInINR);
  const hasStudentName = Boolean(studentName);
  const hasTitle = Boolean(webinar.title);
  const instructionsHtml = webinar.instructions
    ? escapeHtml(webinar.instructions).replace(/\r?\n/g, '<br />')
    : '';

  const detailRows: Array<{ label: string; valueHtml: string; valueText: string; mono?: boolean }> =
    [];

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
      label: 'Course / Webinar',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.title)}</span>`,
      valueText: webinar.title,
    });
  }
  if (webinar.date) {
    detailRows.push({
      label: 'Date',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.date)}</span>`,
      valueText: webinar.date,
    });
  }
  if (webinar.startTime) {
    detailRows.push({
      label: 'Start Time',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.startTime)}</span>`,
      valueText: webinar.startTime,
    });
  }
  if (webinar.duration) {
    detailRows.push({
      label: 'Duration',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.duration)}</span>`,
      valueText: webinar.duration,
    });
  }
  if (webinar.venue) {
    detailRows.push({
      label: 'Venue',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.venue)}</span>`,
      valueText: webinar.venue,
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
      label: 'Host',
      valueHtml: `<span style="color:#072B57;font-weight:700;">${escapeHtml(webinar.host)}</span>`,
      valueText: webinar.host,
    });
  }
  if (amountDisplay) {
    detailRows.push({
      label: 'Amount Paid',
      valueHtml: `<span style="color:#072B57;font-weight:800;">${escapeHtml(amountDisplay)} (Paid)</span>`,
      valueText: `${amountDisplay} (Paid)`,
    });
  }
  if (paymentId) {
    detailRows.push({
      label: 'Razorpay Payment ID',
      valueHtml: `<span style="color:#072B57;font-weight:700;font-family:monospace;">${escapeHtml(paymentId)}</span>`,
      valueText: paymentId,
      mono: true,
    });
  }
  if (registrationReference) {
    detailRows.push({
      label: 'Registration Reference ID',
      valueHtml: `<span style="color:#EA580C;font-weight:700;font-family:monospace;">${escapeHtml(registrationReference)}</span>`,
      valueText: registrationReference,
      mono: true,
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
    introParts.push(`Your payment of <strong>${escapeHtml(amountDisplay)}</strong> has been successfully verified.`);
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

  const joiningBulletsHtml: string[] = [
    'Please arrive or join at least <strong>10 minutes prior</strong> to the scheduled start time.',
    `Keep your Registration Reference ID (<strong>${escapeHtml(registrationReference)}</strong>) and Razorpay Payment ID (<strong>${escapeHtml(paymentId)}</strong>) saved for your records.`,
  ];
  if (webinar.meetingUrl) {
    joiningBulletsHtml.push(
      'Use the <strong>Join Live Session</strong> button or Online Meeting Link above with a stable internet connection to enter on time.'
    );
  }
  if (webinar.venue) {
    joiningBulletsHtml.push(
      `Please report to the venue address listed above (<strong>${escapeHtml(webinar.venue)}</strong>) with this confirmation email ready.`
    );
  }
  joiningBulletsHtml.push(
    'For any assistance, contact <a href="mailto:office@cbmacademy.in" style="color:#072B57;font-weight:600;">office@cbmacademy.in</a> or WhatsApp <strong>+91 92115 83150</strong>.'
  );

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(CONFIRMATION_EMAIL_SUBJECT)}</title>
</head>
<body style="margin:0;padding:24px 12px;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;margin:0 auto;background-color:#FFFFFF;border-radius:14px;border:1px solid #E2E8F0;overflow:hidden;">
    <tr>
      <td style="background-color:#072B57;padding:30px 28px;text-align:center;">
        <p style="margin:0 0 8px;color:#FED7AA;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.4px;">CBM Academy &bull; New Delhi</p>
        <h1 style="margin:0 0 10px;color:#FFFFFF;font-size:24px;font-weight:800;line-height:1.25;">Registration Successful!</h1>
        <span style="display:inline-block;padding:5px 14px;border-radius:999px;background-color:#10B981;color:#FFFFFF;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;">Payment Verified &bull; Seat Confirmed</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px;font-size:15px;color:#072B57;">${hasStudentName ? `Dear <strong>${escapeHtml(studentName)}</strong>,` : 'Hello,'}</p>
        <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.65;">${introParts.join(' ')}</p>
        ${
          hasTitle
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFF7ED;border:1px solid #FED7AA;border-radius:10px;margin-bottom:20px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 4px;font-size:11px;font-weight:800;color:#EA580C;text-transform:uppercase;letter-spacing:0.8px;">Selected Course / Webinar</p>
            <h2 style="margin:0;font-size:18px;font-weight:800;color:#072B57;line-height:1.35;">${escapeHtml(webinar.title)}</h2>
            ${webinar.host ? `<p style="margin:6px 0 0;font-size:12px;color:#64748B;">Host: <strong style="color:#072B57;">${escapeHtml(webinar.host)}</strong></p>` : ''}
          </td></tr>
        </table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;margin-bottom:22px;">
          <tr><td style="padding:14px 18px 6px;">
            <p style="margin:0;font-size:11px;font-weight:800;color:#64748B;text-transform:uppercase;letter-spacing:0.8px;">Registration &amp; Payment Details</p>
          </td></tr>
          <tr><td style="padding:6px 18px 14px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;border-collapse:collapse;">
              ${rowsHtml}
            </table>
          </td></tr>
        </table>
        ${
          webinar.meetingUrl || webinar.whatsappGroupUrl
            ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;"><tr><td align="center">${
                webinar.meetingUrl
                  ? `<a href="${escapeHtml(webinar.meetingUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;margin:4px;background-color:#FF6B00;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join Live Session</a>`
                  : ''
              }${
                webinar.whatsappGroupUrl
                  ? `<a href="${escapeHtml(webinar.whatsappGroupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;margin:4px;background-color:#16A34A;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join WhatsApp Group</a>`
                  : ''
              }</td></tr></table>`
            : ''
        }
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-left:4px solid #FF6B00;border-radius:8px;margin-bottom:22px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 8px;font-size:13px;font-weight:800;color:#072B57;text-transform:uppercase;letter-spacing:0.5px;">Important Joining Instructions &amp; Details</p>
            ${instructionsHtml ? `<p style="margin:0 0 10px;font-size:12.5px;color:#334155;line-height:1.55;">${instructionsHtml}</p>` : ''}
            <ul style="margin:0;padding-left:18px;font-size:12.5px;color:#475569;line-height:1.65;">
              ${joiningBulletsHtml.map((item) => `<li>${item}</li>`).join('\n              ')}
            </ul>
          </td></tr>
        </table>
        <p style="margin:0 0 10px;font-size:14px;color:#334155;line-height:1.65;">Thank you for choosing <strong>CBM Academy</strong>. We look forward to welcoming you${hasTitle ? ` to <strong>${escapeHtml(webinar.title)}</strong>` : ''} and supporting your learning journey.</p>
        <p style="margin:0;font-size:14px;color:#072B57;line-height:1.6;">Warm regards,<br /><strong>Team CBM Academy</strong><br /><span style="font-size:12px;color:#64748B;">CBM Academy Digital Marketing Institute &bull; New Delhi</span></p>
      </td>
    </tr>
    <tr>
      <td style="background-color:#F8FAFC;padding:18px 24px;text-align:center;font-size:12px;color:#64748B;border-top:1px solid #E2E8F0;">
        <p style="margin:0 0 4px;color:#072B57;font-weight:700;">CBM Academy Digital Marketing Institute</p>
        <p style="margin:0;">E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025 &bull; office@cbmacademy.in &bull; +91 92115 83150</p>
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
    ``,
    `REGISTRATION & PAYMENT DETAILS`,
    ...detailRows.map((row) => `- ${row.label}: ${row.valueText}`),
    ...(webinar.whatsappGroupUrl ? [`- WhatsApp Group: ${webinar.whatsappGroupUrl}`] : []),
    ``,
    `IMPORTANT JOINING INSTRUCTIONS & DETAILS`,
    ...(webinar.instructions ? [webinar.instructions, ``] : []),
    `- Please arrive or join at least 10 minutes prior to the scheduled start time.`,
    `- Keep your Registration Reference ID (${registrationReference}) and Razorpay Payment ID (${paymentId}) saved for your records.`,
    ...(webinar.meetingUrl
      ? [`- Use your Online Meeting Link above with a stable internet connection to enter on time.`]
      : []),
    ...(webinar.venue
      ? [`- Please report to the venue address (${webinar.venue}) with this confirmation email ready.`]
      : []),
    `- For assistance, contact office@cbmacademy.in or WhatsApp +91 92115 83150.`,
    ``,
    `Thank you for choosing CBM Academy. We look forward to welcoming you${hasTitle ? ` to "${webinar.title}"` : ''}!`,
    ``,
    `Warm regards,`,
    `Team CBM Academy`,
    `CBM Academy Digital Marketing Institute, New Delhi`,
    `E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025`,
    `office@cbmacademy.in | +91 92115 83150`,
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
          message: 'Payment verification secret is not configured in Supabase Secrets.',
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
      typeof body?.expected_amount_paise === 'number' && Number.isFinite(body.expected_amount_paise)
        ? Math.round(body.expected_amount_paise)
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

    // 3. Cross-check payment record directly with Razorpay API when RAZORPAY_KEY_ID is present
    let paidAmountPaise: number | undefined;
    if (keyId) {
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

      const paymentRecord = await rzpRes.json();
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

      const status = String(paymentRecord?.status || '').toLowerCase();
      if (status !== 'captured' && status !== 'authorized') {
        return jsonResponse(
          {
            success: false,
            verified: false,
            code: 'PAYMENT_NOT_CAPTURED',
            message: `Payment is not completed (status: ${status || 'unknown'}).`,
          },
          400
        );
      }

      if (typeof paymentRecord?.amount === 'number' && Number.isFinite(paymentRecord.amount)) {
        paidAmountPaise = Math.round(paymentRecord.amount);
      }
    }

    // 4. Optional Supabase DB cross-check & direct persistence (supports static hosting too)
    let webinarDetails: Record<string, any> | null = null;
    let referenceCode: string | null = null;
    let matchedRegRow: Record<string, any> | null = null;
    let matchedSubmissionId: string | null = null;
    let updatedSubmissionFormData: Record<string, any> | null = null;
    let confirmationEmailAlreadySent = sentConfirmationPaymentIds.has(paymentId);
    const paidAtIso = new Date().toISOString();

    const sbHeaders =
      supabaseUrl && serviceRoleKey
        ? {
            apikey: serviceRoleKey,
            Authorization: `Bearer ${serviceRoleKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=representation',
          }
        : null;

    if (supabaseUrl && serviceRoleKey && sbHeaders) {
      // Fetch authoritative webinar details for price & meeting/WhatsApp links
      if (webinarId) {
        try {
          const wRes = await fetch(
            `${supabaseUrl}/rest/v1/webinars?id=eq.${encodeURIComponent(webinarId)}&select=*&limit=1`,
            { headers: sbHeaders }
          );
          if (wRes.ok) {
            const wRows = await wRes.json();
            if (Array.isArray(wRows) && wRows[0]) {
              webinarDetails = wRows[0];
            }
          }
        } catch {
          // Non-fatal
        }
      }

      const authoritativeInr =
        parsePositiveNumber(webinarDetails?.price) ||
        (typeof expectedAmountPaiseInput === 'number' && expectedAmountPaiseInput > 0
          ? expectedAmountPaiseInput / 100
          : parsePositiveNumber(body?.amount));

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

      const paidAmountInINR =
        typeof paidAmountPaise === 'number' && paidAmountPaise > 0
          ? Math.round(paidAmountPaise) / 100
          : authoritativeInr;

      // Update matching registration in webinar_registrations (if table exists)
      if (registrationId || orderId) {
        try {
          const filter = registrationId
            ? `id=eq.${encodeURIComponent(registrationId)}`
            : `razorpay_order_id=eq.${encodeURIComponent(orderId)}`;
          const updRes = await fetch(
            `${supabaseUrl}/rest/v1/webinar_registrations?${filter}`,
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
                ...(paidAmountInINR > 0 ? { amount: paidAmountInINR } : {}),
              }),
            }
          );
          if (updRes.ok) {
            const updatedRows = await updRes.json().catch(() => []);
            if (Array.isArray(updatedRows) && updatedRows[0]) {
              matchedRegRow = updatedRows[0];
              if (updatedRows[0].payment_reference) {
                referenceCode = String(updatedRows[0].payment_reference);
              }
              if (updatedRows[0].confirmation_email_sent_at) {
                confirmationEmailAlreadySent = true;
              }
            }
          }
        } catch {
          // Non-fatal if table does not exist in this project
        }

        // Update matching registration in website_submissions (used when webinar_registrations is absent)
        try {
          let matchedSubmission: any = null;
          if (registrationId) {
            const byIdRes = await fetch(
              `${supabaseUrl}/rest/v1/website_submissions?id=eq.${encodeURIComponent(registrationId)}&select=id,form_data&limit=1`,
              { headers: sbHeaders }
            );
            if (byIdRes.ok) {
              const rows = await byIdRes.json().catch(() => []);
              if (Array.isArray(rows) && rows[0]) matchedSubmission = rows[0];
            }
          }

          if (!matchedSubmission) {
            const recentRes = await fetch(
              `${supabaseUrl}/rest/v1/website_submissions?form_type=eq.webinar_registration&select=id,form_data&order=created_at.desc&limit=50`,
              { headers: sbHeaders }
            );
            if (recentRes.ok) {
              const rows = await recentRes.json().catch(() => []);
              if (Array.isArray(rows)) {
                if (
                  rows.some((row: any) => {
                    const fd = row?.form_data || {};
                    return (
                      (fd.razorpay_payment_id === paymentId ||
                        fd.confirmation_email_payment_id === paymentId) &&
                      Boolean(fd.confirmation_email_sent_at)
                    );
                  })
                ) {
                  confirmationEmailAlreadySent = true;
                }
                matchedSubmission = rows.find((row: any) => {
                  const fd = row?.form_data || {};
                  return (
                    (registrationId && (String(row.id) === registrationId || fd.id === registrationId)) ||
                    fd.razorpay_order_id === orderId ||
                    fd.orderId === orderId
                  );
                });
              }
            }
          }

          if (matchedSubmission) {
            const prevFd = matchedSubmission.form_data || {};
            if (
              Boolean(prevFd.confirmation_email_sent_at) ||
              prevFd.confirmation_email_payment_id === paymentId
            ) {
              confirmationEmailAlreadySent = true;
            }
            referenceCode =
              referenceCode ||
              prevFd.payment_reference ||
              prevFd.reference ||
              `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
            matchedSubmissionId = String(matchedSubmission.id);
            updatedSubmissionFormData = {
              ...prevFd,
              payment_status: 'paid',
              registration_status: 'approved',
              razorpay_order_id: orderId,
              razorpay_payment_id: paymentId,
              razorpay_signature: signature,
              payment_reference: referenceCode,
              reference: referenceCode,
              paid_at: paidAtIso,
              ...(paidAmountInINR > 0 ? { amount: paidAmountInINR } : {}),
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
        } catch {
          // Non-fatal
        }
      }

      // Cross-check duplicate email delivery by razorpay_payment_id across stored registrations
      if (!confirmationEmailAlreadySent && paymentId) {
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
      }

      // If webinarId was not in the request body, resolve it from the saved registration and fetch webinar details
      if (!webinarDetails) {
        const effectiveWebinarId =
          webinarId ||
          cleanText(matchedRegRow?.webinar_id) ||
          cleanText(updatedSubmissionFormData?.webinar_id || updatedSubmissionFormData?.webinarId);
        if (effectiveWebinarId) {
          try {
            const wRes = await fetch(
              `${supabaseUrl}/rest/v1/webinars?id=eq.${encodeURIComponent(effectiveWebinarId)}&select=*&limit=1`,
              { headers: sbHeaders }
            );
            if (wRes.ok) {
              const wRows = await wRes.json().catch(() => []);
              if (Array.isArray(wRows) && wRows[0]) {
                webinarDetails = wRows[0];
              }
            }
          } catch {
            // Non-fatal
          }
        }
      }
    }

    const paidAmountInINR =
      typeof paidAmountPaise === 'number' && paidAmountPaise > 0
        ? Math.round(paidAmountPaise) / 100
        : parsePositiveNumber(webinarDetails?.price) || parsePositiveNumber(body?.amount);

    const finalReference = referenceCode || `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
    const dynamicWebinar = resolveDynamicWebinarEmailFields(
      webinarDetails,
      cleanText(updatedSubmissionFormData?.webinar_title || updatedSubmissionFormData?.webinarTitle) ||
        cleanText(body?.webinarTitle)
    );

    // 5. Additional CBM Academy Registration Confirmation Email via Resend (only after successful server-side verification)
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

    if (confirmationEmailAlreadySent) {
      emailConfirmationSent = true;
      emailConfirmationDuplicatePrevented = true;
      console.log(
        '[verify-razorpay-payment] Skipping duplicate confirmation email for already-notified payment:',
        { paymentId, recipientEmail: recipientEmail || null }
      );
    } else if (!recipientEmail) {
      console.error(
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
        });

        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resendApiKey}`,
            'Idempotency-Key': `cbm-reg-confirm-${paymentId}`,
          },
          body: JSON.stringify({
            from: resendFromEmail,
            to: [recipientEmail],
            reply_to: 'office@cbmacademy.in',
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
            }
          );

          // Persist confirmation_email_sent_at ONLY after Resend confirms acceptance
          if (supabaseUrl && sbHeaders) {
            if (matchedRegRow?.id) {
              try {
                await fetch(
                  `${supabaseUrl}/rest/v1/webinar_registrations?id=eq.${encodeURIComponent(String(matchedRegRow.id))}`,
                  {
                    method: 'PATCH',
                    headers: sbHeaders,
                    body: JSON.stringify({
                      confirmation_email_sent_at: emailSentAtIso,
                    }),
                  }
                );
              } catch (markErr: any) {
                console.error(
                  '[verify-razorpay-payment] Failed to record confirmation_email_sent_at in webinar_registrations:',
                  markErr?.message || markErr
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
                console.error(
                  '[verify-razorpay-payment] Failed to record confirmation_email_sent_at in website_submissions:',
                  markSubErr?.message || markSubErr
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
