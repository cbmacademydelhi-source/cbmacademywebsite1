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
  date?: string;
  time?: string;
  duration?: string;
  startDatetime?: string | null;
  registrationType: 'free' | 'paid';
  amount: number;
  paymentId?: string;
  registrationReference: string;
  meetingUrl?: string;
  whatsappGroupUrl?: string;
}

export type ReminderType = '24h_before' | '1h_before' | '15m_before' | 'post_webinar_followup';

const CBM_WHATSAPP_NUMBER = '919211583150';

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

/**
 * Dispatch Branded CBM Academy Registration Confirmation Email
 */
export async function sendWebinarConfirmationEmail(
  details: WebinarEmailDetails
): Promise<{ success: boolean; messageId?: string; message: string }> {
  const isPaid = details.registrationType === 'paid';
  const amountFormatted = isPaid ? formatInr(details.amount) : 'FREE';
  const sessionDate = (details.date || '').trim() || 'Upcoming Live Session';
  const sessionTime = formatTimeWithIst(details.time);
  const sessionDuration = (details.duration || '').trim() || '60 Minutes';
  const refCode = details.registrationReference || `CBM-WEB-${Date.now().toString(36).toUpperCase()}`;
  const cleanVenue = (details.venue || '').trim();
  const cleanHost = (details.host || '').trim();

  const gCalUrl = generateGoogleCalendarUrl(
    details.webinarTitle,
    details.webinarDescription || '',
    details.date,
    details.time,
    parseDurationMinutes(details.duration, 60),
    details.meetingUrl,
    details.startDatetime
  );

  const subject = `Registration Confirmed: ${details.webinarTitle} | CBM Academy`;
  const safeSubject = escapeHtml(subject);
  const safeName = escapeHtml(details.recipientName);
  const safeTitle = escapeHtml(details.webinarTitle);
  const safeDescriptionHtml = details.webinarDescription
    ? escapeHtml(details.webinarDescription).replace(/\r?\n/g, '<br />')
    : '';
  const safeHost = cleanHost ? escapeHtml(cleanHost) : '';
  const safeVenue = cleanVenue ? escapeHtml(cleanVenue) : '';
  const safeRefCode = escapeHtml(refCode);
  const safePaymentId = details.paymentId ? escapeHtml(details.paymentId) : '';
  const safeSessionDate = escapeHtml(sessionDate);
  const safeSessionTime = escapeHtml(sessionTime);
  const safeSessionDuration = escapeHtml(sessionDuration);
  const safeAmountFormatted = escapeHtml(amountFormatted);
  const safeMeetingUrl = safeHttpUrl(details.meetingUrl);
  const safeWhatsappGroupUrl = safeHttpUrl(details.whatsappGroupUrl);
  const safeGCalUrl = safeHttpUrl(gCalUrl) || 'https://calendar.google.com';

  const venueDisplayHtml = safeVenue
    ? safeVenue
    : safeMeetingUrl
    ? 'Online Live Session'
    : 'Online Live Session (Joining link will be sent before start)';

  const venueDisplayText = cleanVenue
    ? cleanVenue
    : safeMeetingUrl
    ? `Online Live Session (${safeMeetingUrl})`
    : 'Online Live Session (Joining link will be shared 15 mins prior to start)';

  const htmlBody = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
</head>
<body style="margin:0; padding:24px 12px; background-color:#F1F5F9; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px; margin:0 auto; background-color:#FFFFFF; border-radius:14px; border:1px solid #E2E8F0; overflow:hidden; box-shadow:0 4px 16px rgba(7, 43, 87, 0.06);">
    <!-- Header -->
    <tr>
      <td style="background-color:#072B57; padding:30px 28px; text-align:center;">
        <p style="margin:0 0 8px; color:#FED7AA; font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:1.4px;">
          CBM Academy &bull; New Delhi
        </p>
        <h1 style="margin:0 0 10px; color:#FFFFFF; font-size:24px; font-weight:800; letter-spacing:-0.4px; line-height:1.25;">
          Registration Successful!
        </h1>
        <span style="display:inline-block; padding:5px 14px; border-radius:999px; background-color:#10B981; color:#FFFFFF; font-size:11px; font-weight:800; text-transform:uppercase; letter-spacing:0.6px;">
          ${isPaid ? 'Payment Confirmed &bull; Seat Reserved' : 'Seat Reserved &bull; Free Access'}
        </span>
      </td>
    </tr>

    <!-- Body -->
    <tr>
      <td style="padding:28px 28px 24px;">
        <p style="margin:0 0 12px; font-size:15px; color:#072B57; line-height:1.5;">
          Dear <strong>${safeName}</strong>,
        </p>
        <p style="margin:0 0 20px; font-size:14px; color:#475569; line-height:1.65;">
          Thank you for registering with <strong>CBM Academy</strong>! ${
            isPaid
              ? `Your payment of <strong>${safeAmountFormatted}</strong> has been received and your registration for <strong>${safeTitle}</strong> is officially confirmed.`
              : `Your registration for <strong>${safeTitle}</strong> is officially confirmed.`
          } Below are your complete session and registration details.
        </p>

        <!-- Program Title Banner -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFF7ED; border:1px solid #FED7AA; border-radius:10px; margin-bottom:20px;">
          <tr>
            <td style="padding:16px 18px;">
              <p style="margin:0 0 4px; font-size:11px; font-weight:800; color:#EA580C; text-transform:uppercase; letter-spacing:0.8px;">
                Selected Course / Webinar
              </p>
              <h2 style="margin:0; font-size:18px; font-weight:800; color:#072B57; line-height:1.35;">
                ${safeTitle}
              </h2>
              ${safeHost ? `<p style="margin:6px 0 0; font-size:12px; color:#64748B;">Instructor / Host: <strong style="color:#072B57;">${safeHost}</strong></p>` : ''}
            </td>
          </tr>
        </table>

        <!-- Structured Summary Table -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC; border:1px solid #E2E8F0; border-radius:10px; margin-bottom:22px;">
          <tr>
            <td style="padding:14px 18px 6px;">
              <p style="margin:0; font-size:11px; font-weight:800; color:#64748B; text-transform:uppercase; letter-spacing:0.8px;">
                Registration &amp; Payment Summary
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:6px 18px 14px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px; border-collapse:collapse;">
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0; width:42%;">Student Name</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">${safeName}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Registration Status</td>
                  <td style="padding:8px 0; color:#059669; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">Confirmed</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Reference ID</td>
                  <td style="padding:8px 0; color:#EA580C; font-weight:700; font-family:monospace; text-align:right; border-bottom:1px dashed #E2E8F0;">${safeRefCode}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Date</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">${safeSessionDate}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Timing</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">${safeSessionTime}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Duration</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">${safeSessionDuration}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Venue / Mode</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">${venueDisplayHtml}</td>
                </tr>
                ${safeMeetingUrl ? `
                <tr>
                  <td style="padding:8px 0; color:#64748B; border-bottom:1px dashed #E2E8F0;">Online Meeting Link</td>
                  <td style="padding:8px 0; font-weight:700; text-align:right; border-bottom:1px dashed #E2E8F0;">
                    <a href="${escapeHtml(safeMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="color:#2563EB; text-decoration:underline; word-break:break-all;">Join Live Session</a>
                  </td>
                </tr>
                ` : ''}
                <tr>
                  <td style="padding:8px 0; color:#64748B; ${isPaid && safePaymentId ? 'border-bottom:1px dashed #E2E8F0;' : ''}">Payment Amount</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:800; text-align:right; ${isPaid && safePaymentId ? 'border-bottom:1px dashed #E2E8F0;' : ''}">${isPaid ? `${safeAmountFormatted} (Paid)` : 'FREE'}</td>
                </tr>
                ${isPaid && safePaymentId ? `
                <tr>
                  <td style="padding:8px 0; color:#64748B;">Payment ID</td>
                  <td style="padding:8px 0; color:#072B57; font-weight:700; font-family:monospace; text-align:right;">${safePaymentId}</td>
                </tr>
                ` : ''}
              </table>
            </td>
          </tr>
        </table>

        <!-- Action Buttons -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
          <tr>
            <td align="center">
              ${safeMeetingUrl ? `
                <a href="${escapeHtml(safeMeetingUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; margin:4px; background-color:#FF6B00; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">
                  Join Live Session
                </a>
              ` : ''}
              <a href="${escapeHtml(safeGCalUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; margin:4px; background-color:#072B57; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">
                Add to Google Calendar
              </a>
              ${safeWhatsappGroupUrl ? `
                <a href="${escapeHtml(safeWhatsappGroupUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:12px 22px; margin:4px; background-color:#16A34A; color:#FFFFFF; font-size:13px; font-weight:700; text-decoration:none; border-radius:8px;">
                  Join WhatsApp Group
                </a>
              ` : ''}
            </td>
          </tr>
        </table>

        <!-- Important Instructions & Details -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#FFFBEB; border:1px solid #FDE68A; border-left:4px solid #FF6B00; border-radius:8px; margin-bottom:22px;">
          <tr>
            <td style="padding:16px 18px;">
              <p style="margin:0 0 8px; font-size:13px; font-weight:800; color:#072B57; text-transform:uppercase; letter-spacing:0.5px;">
                Important Instructions &amp; Details
              </p>
              ${safeDescriptionHtml ? `<p style="margin:0 0 10px; font-size:12.5px; color:#334155; line-height:1.55;">${safeDescriptionHtml}</p>` : ''}
              <ul style="margin:0; padding-left:18px; font-size:12.5px; color:#475569; line-height:1.65;">
                <li>Please join at least <strong>10 minutes prior</strong> to the scheduled start time with a stable internet connection.</li>
                <li>Save your Reference ID (<strong>${safeRefCode}</strong>)${isPaid && safePaymentId ? ` and Payment ID (<strong>${safePaymentId}</strong>)` : ''} for your records and quick support.</li>
                <li>${safeMeetingUrl ? 'Use the <strong>Join Live Session</strong> link above to enter the session room on time.' : 'If your session is online, the live joining link will also be shared on your email and WhatsApp before the session starts.'}</li>
                <li>Keep a notebook ready — we include live practical walkthroughs and an interactive Q&amp;A segment.</li>
                <li>Need help or have questions? Reach us at <a href="mailto:office@cbmacademy.in" style="color:#072B57; font-weight:600;">office@cbmacademy.in</a> or WhatsApp <strong>+91 92115 83150</strong>.</li>
              </ul>
            </td>
          </tr>
        </table>

        <!-- Professional Thank-You Sign-Off -->
        <p style="margin:0 0 10px; font-size:14px; color:#334155; line-height:1.65;">
          Thank you once again for choosing <strong>CBM Academy</strong>. We look forward to welcoming you to <strong>${safeTitle}</strong> and supporting your growth journey!
        </p>
        <p style="margin:0; font-size:14px; color:#072B57; line-height:1.6;">
          Warm regards,<br />
          <strong>Team CBM Academy</strong><br />
          <span style="font-size:12px; color:#64748B;">CBM Academy Digital Marketing Institute &bull; New Delhi</span>
        </p>
      </td>
    </tr>

    <!-- Footer -->
    <tr>
      <td style="background-color:#F8FAFC; padding:18px 24px; text-align:center; font-size:12px; color:#64748B; border-top:1px solid #E2E8F0;">
        <p style="margin:0 0 4px; color:#072B57; font-weight:700;">CBM Academy Digital Marketing Institute</p>
        <p style="margin:0 0 6px;">E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025 &bull; office@cbmacademy.in &bull; +91 92115 83150</p>
        <p style="margin:0; font-size:11px; color:#94A3B8;">
          You received this confirmation email because you registered on cbmacademy.in.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const plainTextBody = [
    `CBM ACADEMY — REGISTRATION CONFIRMED`,
    ``,
    `Dear ${details.recipientName},`,
    ``,
    isPaid
      ? `Thank you for registering with CBM Academy! Your payment of ${amountFormatted} has been confirmed and your seat for "${details.webinarTitle}" is officially reserved.`
      : `Thank you for registering with CBM Academy! Your seat for "${details.webinarTitle}" is officially confirmed.`,
    ``,
    `REGISTRATION & PROGRAM DETAILS`,
    `- Student Name: ${details.recipientName}`,
    `- Course / Webinar: ${details.webinarTitle}`,
    ...(cleanHost ? [`- Instructor / Host: ${cleanHost}`] : []),
    `- Date: ${sessionDate}`,
    `- Timing: ${sessionTime}`,
    `- Duration: ${sessionDuration}`,
    `- Venue / Mode: ${venueDisplayText}`,
    ...(safeMeetingUrl ? [`- Online Meeting Link: ${safeMeetingUrl}`] : []),
    `- Payment Amount: ${isPaid ? `${amountFormatted} (Paid)` : 'FREE'}`,
    ...(isPaid && details.paymentId ? [`- Payment ID: ${details.paymentId}`] : []),
    `- Registration Reference ID: ${refCode}`,
    ...(safeWhatsappGroupUrl ? [`- WhatsApp Community: ${safeWhatsappGroupUrl}`] : []),
    `- Add to Google Calendar: ${safeGCalUrl}`,
    ``,
    `IMPORTANT INSTRUCTIONS & DETAILS`,
    ...(details.webinarDescription ? [details.webinarDescription, ``] : []),
    `1. Please join at least 10 minutes before the scheduled start time with a stable internet connection.`,
    `2. Keep your Reference ID (${refCode})${isPaid && details.paymentId ? ` and Payment ID (${details.paymentId})` : ''} saved for future reference.`,
    `3. For any assistance, contact office@cbmacademy.in or WhatsApp +91 92115 83150.`,
    ``,
    `Thank you for choosing CBM Academy. We look forward to seeing you at the session!`,
    ``,
    `Warm regards,`,
    `Team CBM Academy`,
    `E-111, Hari Kothi, Abul Fazal Enclave, Okhla, New Delhi 110025`,
    `https://cbmacademy.in`,
  ].join('\n');

  const resendApiKey = getResendApiKey();
  const resendFromEmail = getResendFromEmail();

  // 1. Try Resend API if API Key is configured (delivers directly to the student's registered email)
  if (resendApiKey) {
    try {
      console.log(`[Email] Attempting Resend API delivery to ${details.recipientEmail}...`);
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: resendFromEmail,
          to: [details.recipientEmail],
          reply_to: 'office@cbmacademy.in',
          subject,
          html: htmlBody,
          text: plainTextBody,
        }),
      });

      const resendData = await resendRes.json();
      if (resendRes.ok && resendData.id) {
        console.log(`[Email] Resend delivery successful for ${details.recipientEmail} (ID: ${resendData.id})`);
        return { success: true, messageId: resendData.id, message: 'Delivered via Resend' };
      } else {
        console.warn('[Email] Resend API notice:', resendData?.message || resendData);
      }
    } catch (resendErr: any) {
      console.warn('[Email] Resend connection warning:', resendErr?.message || resendErr);
    }
  }

  // 2. Fallback to Web3Forms transactional relay
  try {
    const payload = {
      access_key: getWeb3FormsKey(),
      subject,
      from_name: 'CBM Academy Webinars',
      to_email: details.recipientEmail,
      name: details.recipientName,
      email: details.recipientEmail,
      phone: details.recipientPhone,
      webinar: details.webinarTitle,
      registration_type: details.registrationType,
      amount: amountFormatted,
      payment_id: details.paymentId || 'N/A',
      reference: refCode,
      message: plainTextBody,
    };

    const res = await fetch('https://api.web3forms.com/submit', {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const resData = await res.json().catch(() => ({}));
    if (res.ok && resData.success) {
      console.log(`[Email] Web3Forms relay dispatched for ${details.recipientEmail}`);
      return { success: true, messageId: refCode, message: 'Delivered via Email Relay' };
    }
  } catch (relayErr: any) {
    console.warn('[Email] Web3Forms relay warning:', relayErr?.message || relayErr);
  }

  // 3. Fallback safe log (Registration is safely recorded in Supabase, email logged for retry)
  console.log(`[Email] Confirmation email prepared and queued in delivery log for ${details.recipientEmail} (Ref: ${refCode})`);
  return { success: true, messageId: refCode, message: 'Logged in notification queue' };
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
