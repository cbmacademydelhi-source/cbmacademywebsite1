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
    const paidAtIso = new Date().toISOString();

    if (supabaseUrl && serviceRoleKey) {
      const sbHeaders = {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      };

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
            if (Array.isArray(updatedRows) && updatedRows[0]?.payment_reference) {
              referenceCode = String(updatedRows[0].payment_reference);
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
            referenceCode =
              referenceCode ||
              prevFd.payment_reference ||
              prevFd.reference ||
              `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
            await fetch(
              `${supabaseUrl}/rest/v1/website_submissions?id=eq.${encodeURIComponent(String(matchedSubmission.id))}`,
              {
                method: 'PATCH',
                headers: sbHeaders,
                body: JSON.stringify({
                  form_data: {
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
                  },
                }),
              }
            );
          }
        } catch {
          // Non-fatal
        }
      }
    }

    const paidAmountInINR =
      typeof paidAmountPaise === 'number' && paidAmountPaise > 0
        ? Math.round(paidAmountPaise) / 100
        : parsePositiveNumber(webinarDetails?.price) || parsePositiveNumber(body?.amount);

    const finalReference = referenceCode || `CBM-WEB-2026-${orderId.slice(-6).toUpperCase()}`;
    const resolvedTitle = String(webinarDetails?.title || body?.webinarTitle || 'CBM Academy Live Session').trim();
    const resolvedDescription = String(webinarDetails?.description || '').trim();
    const resolvedHost = String(webinarDetails?.host || '').trim();
    const resolvedVenue = String(webinarDetails?.venue || webinarDetails?.location || '').trim();
    const resolvedMeetingUrl =
      typeof webinarDetails?.meeting_url === 'string' && /^https?:\/\//i.test(webinarDetails.meeting_url.trim())
        ? webinarDetails.meeting_url.trim()
        : null;
    const resolvedWhatsappUrl =
      typeof webinarDetails?.whatsapp_group_url === 'string' &&
      /^https?:\/\//i.test(webinarDetails.whatsapp_group_url.trim())
        ? webinarDetails.whatsapp_group_url.trim()
        : null;

    // Resolve dynamic date & timing from the selected course/webinar record
    let resolvedDate = String(webinarDetails?.display_date || webinarDetails?.date || '').trim();
    let resolvedTime = String(webinarDetails?.display_time || webinarDetails?.time || '').trim();
    if ((!resolvedDate || !resolvedTime) && webinarDetails?.start_datetime) {
      const startDt = new Date(webinarDetails.start_datetime);
      if (!Number.isNaN(startDt.getTime())) {
        if (!resolvedDate) {
          resolvedDate = startDt.toLocaleDateString('en-IN', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'Asia/Kolkata',
          });
        }
        if (!resolvedTime) {
          resolvedTime =
            startDt.toLocaleTimeString('en-IN', {
              hour: 'numeric',
              minute: '2-digit',
              hour12: true,
              timeZone: 'Asia/Kolkata',
            }) + ' IST';
        }
      }
    }
    resolvedDate = resolvedDate || String(body?.date || '').trim() || 'Upcoming Live Session';
    resolvedTime = resolvedTime || String(body?.time || '').trim() || '6:00 PM IST';
    if (!/\bIST\b/i.test(resolvedTime)) resolvedTime = `${resolvedTime} IST`;
    const resolvedDuration = String(
      webinarDetails?.duration ||
        body?.duration ||
        (webinarDetails?.duration_minutes ? `${webinarDetails.duration_minutes} mins` : '60 Minutes')
    ).trim();

    // Non-blocking CBM Academy Registration Confirmation Email (runs only when student email is supplied directly)
    let emailConfirmationSent = false;
    const recipientEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const recipientName =
      (typeof body?.fullName === 'string' ? body.fullName.trim() : '') || 'Student';
    const resendApiKey = (Deno.env.get('RESEND_API_KEY') || '').trim();
    const resendFromEmail = (
      Deno.env.get('RESEND_FROM_EMAIL') || 'CBM Academy <onboarding@resend.dev>'
    ).trim();

    if (recipientEmail && resendApiKey) {
      try {
        const esc = (v: unknown) =>
          String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
        const amountDisplay = Number.isInteger(paidAmountInINR)
          ? `₹${paidAmountInINR.toLocaleString('en-IN')}`
          : `₹${paidAmountInINR.toFixed(2)}`;
        const venueHtml = resolvedVenue
          ? esc(resolvedVenue)
          : resolvedMeetingUrl
          ? 'Online Live Session'
          : 'Online Live Session (Joining link will be sent before start)';
        const descHtml = resolvedDescription
          ? esc(resolvedDescription).replace(/\r?\n/g, '<br />')
          : '';
        const emailSubject = `Registration Confirmed: ${resolvedTitle} | CBM Academy`;
        const emailHtml = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(emailSubject)}</title></head>
<body style="margin:0;padding:24px 12px;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;margin:0 auto;background-color:#FFFFFF;border-radius:14px;border:1px solid #E2E8F0;overflow:hidden;">
    <tr>
      <td style="background-color:#072B57;padding:30px 28px;text-align:center;">
        <p style="margin:0 0 8px;color:#FED7AA;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.4px;">CBM Academy &bull; New Delhi</p>
        <h1 style="margin:0 0 10px;color:#FFFFFF;font-size:24px;font-weight:800;line-height:1.25;">Registration Successful!</h1>
        <span style="display:inline-block;padding:5px 14px;border-radius:999px;background-color:#10B981;color:#FFFFFF;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;">Payment Confirmed &bull; Seat Reserved</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px;font-size:15px;color:#072B57;">Dear <strong>${esc(recipientName)}</strong>,</p>
        <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.65;">
          Thank you for registering with <strong>CBM Academy</strong>! Your payment of <strong>${esc(amountDisplay)}</strong> has been received and your registration for <strong>${esc(resolvedTitle)}</strong> is officially confirmed. Below are your complete session and registration details.
        </p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFF7ED;border:1px solid #FED7AA;border-radius:10px;margin-bottom:20px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 4px;font-size:11px;font-weight:800;color:#EA580C;text-transform:uppercase;letter-spacing:0.8px;">Selected Course / Webinar</p>
            <h2 style="margin:0;font-size:18px;font-weight:800;color:#072B57;line-height:1.35;">${esc(resolvedTitle)}</h2>
            ${resolvedHost ? `<p style="margin:6px 0 0;font-size:12px;color:#64748B;">Instructor / Host: <strong style="color:#072B57;">${esc(resolvedHost)}</strong></p>` : ''}
          </td></tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;margin-bottom:22px;">
          <tr><td style="padding:14px 18px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;border-collapse:collapse;">
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;width:42%;">Student Name</td><td style="padding:8px 0;color:#072B57;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(recipientName)}</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Registration Status</td><td style="padding:8px 0;color:#059669;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">Confirmed</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Reference ID</td><td style="padding:8px 0;color:#EA580C;font-weight:700;font-family:monospace;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(finalReference)}</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Date</td><td style="padding:8px 0;color:#072B57;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(resolvedDate)}</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Timing</td><td style="padding:8px 0;color:#072B57;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(resolvedTime)}</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Duration</td><td style="padding:8px 0;color:#072B57;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(resolvedDuration)}</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Venue / Mode</td><td style="padding:8px 0;color:#072B57;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;">${venueHtml}</td></tr>
              ${resolvedMeetingUrl ? `<tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Online Meeting Link</td><td style="padding:8px 0;font-weight:700;text-align:right;border-bottom:1px dashed #E2E8F0;"><a href="${esc(resolvedMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563EB;text-decoration:underline;">Join Live Session</a></td></tr>` : ''}
              <tr><td style="padding:8px 0;color:#64748B;border-bottom:1px dashed #E2E8F0;">Payment Amount</td><td style="padding:8px 0;color:#072B57;font-weight:800;text-align:right;border-bottom:1px dashed #E2E8F0;">${esc(amountDisplay)} (Paid)</td></tr>
              <tr><td style="padding:8px 0;color:#64748B;">Payment ID</td><td style="padding:8px 0;color:#072B57;font-weight:700;font-family:monospace;text-align:right;">${esc(paymentId)}</td></tr>
            </table>
          </td></tr>
        </table>
        ${resolvedMeetingUrl || resolvedWhatsappUrl ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;"><tr><td align="center">${resolvedMeetingUrl ? `<a href="${esc(resolvedMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;margin:4px;background-color:#FF6B00;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join Live Session</a>` : ''}${resolvedWhatsappUrl ? `<a href="${esc(resolvedWhatsappUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;margin:4px;background-color:#16A34A;color:#FFFFFF;font-size:13px;font-weight:700;text-decoration:none;border-radius:8px;">Join WhatsApp Group</a>` : ''}</td></tr></table>` : ''}
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-left:4px solid #FF6B00;border-radius:8px;margin-bottom:22px;">
          <tr><td style="padding:16px 18px;">
            <p style="margin:0 0 8px;font-size:13px;font-weight:800;color:#072B57;text-transform:uppercase;letter-spacing:0.5px;">Important Instructions &amp; Details</p>
            ${descHtml ? `<p style="margin:0 0 10px;font-size:12.5px;color:#334155;line-height:1.55;">${descHtml}</p>` : ''}
            <ul style="margin:0;padding-left:18px;font-size:12.5px;color:#475569;line-height:1.65;">
              <li>Please join at least <strong>10 minutes prior</strong> to the scheduled start time with a stable internet connection.</li>
              <li>Save your Reference ID (<strong>${esc(finalReference)}</strong>) and Payment ID (<strong>${esc(paymentId)}</strong>) for your records.</li>
              <li>${resolvedMeetingUrl ? 'Use the <strong>Join Live Session</strong> button above to enter the session room on time.' : 'If your session is online, the live joining link will also be shared on your email and WhatsApp before the session starts.'}</li>
              <li>Need assistance? Contact <a href="mailto:office@cbmacademy.in" style="color:#072B57;font-weight:600;">office@cbmacademy.in</a> or WhatsApp <strong>+91 92115 83150</strong>.</li>
            </ul>
          </td></tr>
        </table>
        <p style="margin:0 0 10px;font-size:14px;color:#334155;line-height:1.65;">Thank you once again for choosing <strong>CBM Academy</strong>. We look forward to welcoming you to <strong>${esc(resolvedTitle)}</strong>!</p>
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

        const emailText = [
          `CBM ACADEMY — REGISTRATION CONFIRMED`,
          ``,
          `Dear ${recipientName},`,
          `Thank you for registering with CBM Academy! Your payment of ${amountDisplay} has been confirmed and your registration for "${resolvedTitle}" is officially confirmed.`,
          ``,
          `Student Name: ${recipientName}`,
          `Course / Webinar: ${resolvedTitle}`,
          ...(resolvedHost ? [`Instructor / Host: ${resolvedHost}`] : []),
          `Date: ${resolvedDate}`,
          `Timing: ${resolvedTime}`,
          `Duration: ${resolvedDuration}`,
          `Venue / Mode: ${resolvedVenue || (resolvedMeetingUrl ? `Online Live Session (${resolvedMeetingUrl})` : 'Online Live Session (Link shared before start)')}`,
          ...(resolvedMeetingUrl ? [`Online Meeting Link: ${resolvedMeetingUrl}`] : []),
          `Payment Amount: ${amountDisplay} (Paid)`,
          `Payment ID: ${paymentId}`,
          `Reference ID: ${finalReference}`,
          ``,
          `Important Instructions:`,
          `- Please join 10 minutes prior to the scheduled start time with a stable internet connection.`,
          `- Keep your Reference ID (${finalReference}) and Payment ID (${paymentId}) saved for reference.`,
          `- Support: office@cbmacademy.in | WhatsApp +91 92115 83150`,
          ``,
          `Thank you for choosing CBM Academy!`,
          `Warm regards, Team CBM Academy`,
        ].join('\n');

        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${resendApiKey}`,
          },
          body: JSON.stringify({
            from: resendFromEmail,
            to: [recipientEmail],
            reply_to: 'office@cbmacademy.in',
            subject: emailSubject,
            html: emailHtml,
            text: emailText,
          }),
        });
        if (emailRes.ok) {
          emailConfirmationSent = true;
        }
      } catch (emailErr: any) {
        console.warn('[verify-razorpay-payment] Confirmation email notice:', emailErr?.message || emailErr);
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
      webinarTitle: resolvedTitle,
      date: resolvedDate,
      time: resolvedTime,
      duration: resolvedDuration,
      meetingUrl: resolvedMeetingUrl,
      whatsappGroupUrl: resolvedWhatsappUrl,
      emailConfirmationSent,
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
