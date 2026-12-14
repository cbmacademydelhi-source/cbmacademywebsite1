import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import type { WebinarAttendeeRole, WebinarExperienceLevel } from '../src/types.ts';

dotenv.config();

function getSupabaseEnv() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    'https://cxeztssvgaeytdljoned.supabase.co'
  ).trim();

  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    'sb_publishable_sO0rnN9MJzQmBiq-Lm6p3w_EAYKjVOb'
  ).trim();

  return { url, key };
}

let supabaseClient: SupabaseClient | null = null;
let currentClientKey = '';

function withTimeout<T>(promise: PromiseLike<T>, ms = 3000): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('Supabase request timed out')), ms)),
  ]);
}

export function isSupabaseConfiguredOnServer(): boolean {
  const { url, key } = getSupabaseEnv();
  return Boolean(
    url &&
    key &&
    url.startsWith('https://') &&
    !url.includes('your-project') &&
    !url.includes('example.supabase.co')
  );
}

export function getSupabaseServer(): SupabaseClient | null {
  if (!isSupabaseConfiguredOnServer()) {
    return null;
  }
  const { url, key } = getSupabaseEnv();
  const cacheKey = `${url}:${key}`;
  if (!supabaseClient || currentClientKey !== cacheKey) {
    supabaseClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    currentClientKey = cacheKey;
  }
  return supabaseClient;
}

/**
 * Returns a Supabase client authenticated as the service role (if configured)
 * or scoped to the caller's verified Supabase Auth JWT so RLS authorizes admin writes.
 */
export function getSupabaseForRequest(authToken?: string): SupabaseClient | null {
  if (!isSupabaseConfiguredOnServer()) {
    return null;
  }
  const hasServiceRole = Boolean((process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim());
  if (hasServiceRole) {
    return getSupabaseServer();
  }
  if (authToken && authToken.split('.').length === 3) {
    const { url } = getSupabaseEnv();
    const anonKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      'sb_publishable_sO0rnN9MJzQmBiq-Lm6p3w_EAYKjVOb'
    ).trim();
    if (url && anonKey) {
      return createClient(url, anonKey, {
        global: {
          headers: { Authorization: `Bearer ${authToken}` },
        },
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    }
  }
  return getSupabaseServer();
}

export async function checkSupabaseHealth(): Promise<{
  connected: boolean;
  configured: boolean;
  url: string;
  error?: string | null;
}> {
  const { url, key } = getSupabaseEnv();

  if (!isSupabaseConfiguredOnServer()) {
    const isPlaceholder = url.includes('cxeztsvgaeytdljoned') || url.includes('your-project');
    return {
      connected: false,
      configured: false,
      url: isPlaceholder ? 'Placeholder / Unset' : (url || 'Not configured'),
      error: !url || isPlaceholder
        ? 'SUPABASE_URL is missing or contains placeholder host. Please provide your real Supabase Project URL.'
        : !key
        ? 'SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY is missing.'
        : 'Supabase credentials are incomplete or invalid.',
    };
  }

  try {
    const supabase = getSupabaseServer();
    if (!supabase) {
      return {
        connected: false,
        configured: false,
        url,
        error: 'Failed to initialize Supabase client.',
      };
    }
    const query = supabase.from('webinars').select('id', { count: 'exact', head: true });
    const { error } = await withTimeout(query, 3000);
    if (!error) {
      return { connected: true, configured: true, url, error: null };
    }
    return {
      connected: false,
      configured: true,
      url,
      error: error.message,
    };
  } catch (err: any) {
    return {
      connected: false,
      configured: true,
      url,
      error: err?.message || 'Database host unreachable',
    };
  }
}

export interface ServerWebinarRecord {
  id: string;
  title: string;
  description?: string;
  date?: string | null;
  display_date?: string | null;
  display_time?: string | null;
  start_datetime: string | null;
  timezone: string;
  duration_minutes: number;
  price: number;
  registration_deadline?: string | null;
  capacity: number;
  status: 'upcoming' | 'published' | 'draft' | 'completed' | 'cancelled';
  meeting_url?: string | null;
  whatsapp_group_url?: string | null;
  thumbnail_url?: string | null;
  created_at?: string;
}

export interface NewRegistrationRecord {
  id?: string;
  submission_id?: string | null;
  webinar_id: string;
  webinar_title?: string;
  full_name: string;
  email: string;
  whatsapp_number: string;
  phone?: string;
  role?: WebinarAttendeeRole;
  experience_level?: WebinarExperienceLevel;
  company_or_college?: string | null;
  learning_goal?: string | null;
  email_reminders_consent: boolean;
  whatsapp_updates_consent: boolean;
  message?: string;
  registration_type: 'free' | 'paid';
  amount: number;
  currency: string;
  payment_status: 'not_required' | 'pending' | 'paid' | 'failed' | 'expired';
  registration_status?: 'pending' | 'approved' | 'cancelled' | 'attended';
  payment_reference?: string | null;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  razorpay_signature?: string | null;
  razorpay_qr_id?: string | null;
  registered_at?: string;
  created_at?: string;
  paid_at?: string | null;
  confirmation_email_sent_at?: string | null;
  whatsapp_confirmation_sent_at?: string | null;
  followup_sent_at?: string | null;
  attendance_status?: 'attended' | 'not_attended';
}

export type ServerReminderType =
  | '24h_before'
  | '1h_before'
  | '15m_before'
  | 'post_webinar_followup';

export interface ServerReminderLog {
  id: string;
  registration_id: string;
  reminder_type: ServerReminderType;
  scheduled_at: string;
  sent_at?: string | null;
  delivery_status: 'pending' | 'sent' | 'failed' | 'skipped';
  error_message?: string | null;
  created_at?: string;
}

// In-memory repositories for resilient operation & local dev (empty, ready for real webinars)
const memoryWebinars: ServerWebinarRecord[] = [];

const memoryRegistrations: NewRegistrationRecord[] = [];
const memoryReminderLogs: ServerReminderLog[] = [];

function mapWebsiteSubmissionToRegistration(s: any): NewRegistrationRecord {
  const fd = s?.form_data || {};
  const submissionId = s?.id !== undefined && s?.id !== null ? String(s.id) : null;
  return {
    id: fd.id || submissionId || '',
    submission_id: submissionId,
    webinar_id: fd.webinar_id || 'webinar-live-masterclass',
    webinar_title: fd.webinar_title || s.course || 'Live Webinar',
    full_name: s.name || fd.full_name || '',
    email: (s.email || fd.email || '').trim().toLowerCase(),
    whatsapp_number: s.phone || fd.whatsapp_number || fd.phone || '',
    phone: s.phone || fd.phone || fd.whatsapp_number || '',
    role: fd.role || 'Student',
    experience_level: fd.experience_level || 'Beginner',
    company_or_college: fd.company_or_college || null,
    learning_goal: fd.learning_goal || s.message || null,
    message: s.message || fd.message || null,
    email_reminders_consent: fd.email_reminders_consent ?? true,
    whatsapp_updates_consent: fd.whatsapp_updates_consent ?? true,
    registration_type: fd.registration_type || (Number(fd.amount) > 0 ? 'paid' : 'free'),
    amount: Number(fd.amount) || 0,
    currency: fd.currency || 'INR',
    payment_status: fd.payment_status || 'not_required',
    registration_status: fd.registration_status || 'approved',
    payment_reference: fd.payment_reference || fd.reference || null,
    razorpay_order_id: fd.razorpay_order_id || null,
    razorpay_payment_id: fd.razorpay_payment_id || null,
    razorpay_signature: fd.razorpay_signature || null,
    razorpay_qr_id: fd.razorpay_qr_id || null,
    paid_at: fd.paid_at || null,
    confirmation_email_sent_at: fd.confirmation_email_sent_at || null,
    whatsapp_confirmation_sent_at: fd.whatsapp_confirmation_sent_at || null,
    followup_sent_at: fd.followup_sent_at || null,
    attendance_status: fd.attendance_status || undefined,
    registered_at: fd.registered_at || s.created_at || new Date().toISOString(),
    created_at: s.created_at || fd.created_at || new Date().toISOString(),
  };
}

async function syncWebsiteSubmissionRegistration(
  reg: NewRegistrationRecord,
  patch: Partial<NewRegistrationRecord>
): Promise<void> {
  const supabase = getSupabaseServer();
  if (!supabase) return;

  try {
    const { data: rows, error } = await withTimeout(
      supabase
        .from('website_submissions')
        .select('id, form_data')
        .eq('form_type', 'webinar_registration')
        .order('created_at', { ascending: false })
        .limit(100),
      2000
    );

    if (!error && Array.isArray(rows)) {
      const match = rows.find((row: any) => {
        const fd = row?.form_data || {};
        return (
          (reg.submission_id && String(row.id) === String(reg.submission_id)) ||
          (reg.id && (fd.id === reg.id || String(row.id) === String(reg.id))) ||
          (reg.razorpay_order_id && fd.razorpay_order_id === reg.razorpay_order_id) ||
          (reg.payment_reference &&
            (fd.payment_reference === reg.payment_reference || fd.reference === reg.payment_reference))
        );
      });

      if (match) {
        const mergedFormData = {
          ...(match.form_data || {}),
          ...reg,
          ...patch,
          reference: patch.payment_reference || reg.payment_reference || match.form_data?.reference,
        };
        await withTimeout(
          supabase
            .from('website_submissions')
            .update({ form_data: mergedFormData })
            .eq('id', match.id),
          2000
        );
        return;
      }
    }
  } catch (err) {
    console.warn('[Supabase] syncWebsiteSubmissionRegistration notice:', err);
  }
}

/**
 * Check if the user has already registered for this webinar
 */
export async function checkExistingRegistration(email: string, webinarId: string) {
  const cleanEmail = email.trim().toLowerCase();
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const query = supabase
        .from('webinar_registrations')
        .select('id, payment_status, registration_status, payment_reference, confirmation_email_sent_at')
        .eq('email', cleanEmail)
        .eq('webinar_id', webinarId)
        .in('payment_status', ['paid', 'not_required'])
        .maybeSingle();

      const { data, error } = await withTimeout(query, 2500);
      if (!error && data) {
        return { exists: true, record: data };
      }

      // Fallback check in website_submissions when webinar_registrations is absent
      const subQuery = supabase
        .from('website_submissions')
        .select('*')
        .eq('form_type', 'webinar_registration')
        .ilike('email', cleanEmail)
        .order('created_at', { ascending: false })
        .limit(20);
      const { data: subRows, error: subErr } = await withTimeout(subQuery, 2000);
      if (!subErr && Array.isArray(subRows)) {
        const matched = subRows
          .map(mapWebsiteSubmissionToRegistration)
          .find(
            (r) =>
              r.webinar_id === webinarId &&
              (r.payment_status === 'paid' || r.payment_status === 'not_required')
          );
        if (matched) {
          return { exists: true, record: matched };
        }
      }
    } catch (err) {
      console.warn('[Supabase] checkExistingRegistration notice:', err);
    }
  }

  // Check in-memory fallback
  const inMem = memoryRegistrations.find(
    (r) =>
      r.email.toLowerCase() === cleanEmail &&
      r.webinar_id === webinarId &&
      (r.payment_status === 'paid' || r.payment_status === 'not_required')
  );
  if (inMem) {
    return { exists: true, record: inMem };
  }

  return { exists: false, record: null };
}

/**
 * Get count of active/confirmed registrations for capacity enforcement
 */
export async function getWebinarRegistrationCount(webinarId: string): Promise<number> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const query = supabase
        .from('webinar_registrations')
        .select('id', { count: 'exact', head: true })
        .eq('webinar_id', webinarId)
        .in('payment_status', ['paid', 'not_required']);

      const { count, error } = await withTimeout(query, 2500);
      if (!error && typeof count === 'number') {
        return count;
      }

      const subQuery = supabase
        .from('website_submissions')
        .select('id, form_data')
        .eq('form_type', 'webinar_registration')
        .limit(500);
      const { data: subRows, error: subErr } = await withTimeout(subQuery, 2000);
      if (!subErr && Array.isArray(subRows)) {
        return subRows.filter((row: any) => {
          const fd = row?.form_data || {};
          return (
            fd.webinar_id === webinarId &&
            (fd.payment_status === 'paid' || fd.payment_status === 'not_required')
          );
        }).length;
      }
    } catch (err) {
      console.warn('[Supabase] Error counting registrations:', err);
    }
  }

  return memoryRegistrations.filter(
    (r) =>
      r.webinar_id === webinarId &&
      (r.payment_status === 'paid' || r.payment_status === 'not_required')
  ).length;
}

/**
 * Save new registration to Supabase with unique reference ID
 */
export async function saveWebinarRegistration(
  record: NewRegistrationRecord
): Promise<{ success: boolean; id: string; submissionId?: string; reference: string; error?: string }> {
  const refCode = record.payment_reference || `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const finalRecord: NewRegistrationRecord = {
    ...record,
    id: record.id || `reg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    email: record.email.trim().toLowerCase(),
    full_name: record.full_name.trim(),
    whatsapp_number: (record.whatsapp_number || record.phone || '').trim(),
    phone: (record.phone || record.whatsapp_number || '').trim(),
    role: record.role || 'Student',
    experience_level: record.experience_level || 'Beginner',
    company_or_college: record.company_or_college || null,
    learning_goal: record.learning_goal || null,
    email_reminders_consent: Boolean(record.email_reminders_consent),
    whatsapp_updates_consent: Boolean(record.whatsapp_updates_consent),
    registration_status:
      record.registration_status ||
      (record.registration_type === 'free' ? 'approved' : 'pending'),
    payment_reference: refCode,
    registered_at: record.registered_at || nowIso,
    created_at: record.created_at || nowIso,
  };

  const supabase = getSupabaseServer();
  let savedToSupabase = false;
  let savedSubmissionId: string | undefined;

  if (supabase) {
    // 1. Primary: Try webinar_registrations table with quick timeout
    try {
      const query = supabase
        .from('webinar_registrations')
        .insert([finalRecord])
        .select()
        .single();

      const { data, error } = await withTimeout(query, 1200);
      if (!error && data) {
        savedToSupabase = true;
        memoryRegistrations.unshift(finalRecord);
        return { success: true, id: data.id || finalRecord.id!, reference: refCode };
      }
    } catch (err: any) {
      console.warn('[Supabase] webinar_registrations table notice:', err?.message);
    }

    // 2. Guaranteed Persistence: Save to existing website_submissions table
    try {
      const isFreeRegistration = record.registration_type === 'free';
      const hasServiceRole = Boolean((process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim());
      const freeSubmissionUuid = isFreeRegistration ? crypto.randomUUID() : undefined;

      const subPayload: Record<string, any> = {
        ...(freeSubmissionUuid ? { id: freeSubmissionUuid } : {}),
        form_type: 'webinar_registration',
        name: finalRecord.full_name,
        email: finalRecord.email,
        phone: finalRecord.whatsapp_number,
        course: finalRecord.webinar_title || finalRecord.webinar_id,
        message:
          finalRecord.message ||
          finalRecord.learning_goal ||
          `Registered for ${finalRecord.webinar_title || finalRecord.webinar_id}`,
        form_data: {
          ...finalRecord,
          ...(freeSubmissionUuid
            ? { id: freeSubmissionUuid, submission_id: freeSubmissionUuid }
            : {}),
          reference: refCode,
        },
      };

      if (isFreeRegistration && !hasServiceRole) {
        // Anon/publishable key has INSERT permission on website_submissions but RLS blocks SELECT/RETURNING (42501).
        // Passing an explicit UUID id without .select() guarantees the row is inserted with that exact website_submissions.id.
        const { error: subError } = await withTimeout(
          supabase.from('website_submissions').insert([subPayload]),
          4000
        );
        if (!subError && freeSubmissionUuid) {
          savedToSupabase = true;
          savedSubmissionId = freeSubmissionUuid;
          finalRecord.submission_id = freeSubmissionUuid;
        } else if (subError) {
          console.error('[Supabase] website_submissions free insert failed:', {
            code: subError.code,
            message: subError.message,
            details: subError.details,
            hint: subError.hint,
          });
        }
      } else {
        const subQuery = supabase
          .from('website_submissions')
          .insert([subPayload])
          .select('id');

        const { data: subData, error: subError } = await withTimeout(subQuery, 4000);
        if (!subError && subData && subData.length > 0) {
          savedToSupabase = true;
          const insertedRowId = (subData[0] as any)?.id;
          if (insertedRowId !== undefined && insertedRowId !== null) {
            savedSubmissionId = String(insertedRowId);
            finalRecord.submission_id = savedSubmissionId;
          }
        } else if (isFreeRegistration && subError?.code === '42501' && freeSubmissionUuid) {
          // RLS blocked RETURNING id — retry insert without .select() using the generated UUID
          const { error: retryErr } = await withTimeout(
            supabase.from('website_submissions').insert([subPayload]),
            4000
          );
          if (!retryErr) {
            savedToSupabase = true;
            savedSubmissionId = freeSubmissionUuid;
            finalRecord.submission_id = freeSubmissionUuid;
          } else {
            console.error('[Supabase] website_submissions free insert retry failed:', {
              code: retryErr.code,
              message: retryErr.message,
              details: retryErr.details,
              hint: retryErr.hint,
            });
          }
        } else if (subError) {
          console.error('[Supabase] website_submissions insert failed:', {
            code: subError.code,
            message: subError.message,
            details: subError.details,
            hint: subError.hint,
          });
        }
      }
    } catch (subErr: any) {
      console.error('[Supabase] website_submissions insert exception:', subErr?.message || subErr);
    }

    // 3. Backup to contact_submissions table
    try {
      const csQuery = supabase.from('contact_submissions').insert([
        {
          full_name: finalRecord.full_name,
          email: finalRecord.email,
          phone: finalRecord.whatsapp_number,
          message: `[Webinar Registration]\nWebinar: ${finalRecord.webinar_title || finalRecord.webinar_id}\nRef: ${refCode}\nStatus: ${finalRecord.registration_status}\n${finalRecord.message ? 'Note: ' + finalRecord.message : ''}`,
        },
      ]);
      await withTimeout(csQuery, 1200);
      savedToSupabase = true;
    } catch (csErr: any) {
      console.warn('[Supabase] contact_submissions backup notice:', csErr?.message);
    }
  }

  memoryRegistrations.unshift(finalRecord);

  const returnedId =
    record.registration_type === 'free' && savedSubmissionId
      ? savedSubmissionId
      : finalRecord.id!;

  return {
    success: true,
    id: returnedId,
    ...(savedSubmissionId ? { submissionId: savedSubmissionId } : {}),
    reference: refCode,
  };
}

/**
 * Find registration record by ID, Reference, or Razorpay ID
 */
export async function getRegistrationByIdOrRef(
  identifier: string
): Promise<NewRegistrationRecord | null> {
  if (!identifier || !identifier.trim()) return null;
  const cleanId = identifier.trim();

  const supabase = getSupabaseServer();
  if (supabase && /^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) {
    try {
      const query = supabase
        .from('webinar_registrations')
        .select('*')
        .or(`id.eq.${cleanId},payment_reference.eq.${cleanId},razorpay_order_id.eq.${cleanId},razorpay_qr_id.eq.${cleanId}`)
        .limit(1)
        .maybeSingle();

      const { data, error } = await withTimeout(query, 2500);
      if (!error && data) {
        return data as NewRegistrationRecord;
      }
    } catch (err) {
      console.warn('[Supabase] Warning fetching registration by ref:', err);
    }

    // Fallback: locate matching record in website_submissions
    try {
      const { data: subRows, error: subErr } = await withTimeout(
        supabase
          .from('website_submissions')
          .select('*')
          .eq('form_type', 'webinar_registration')
          .order('created_at', { ascending: false })
          .limit(100),
        2000
      );
      if (!subErr && Array.isArray(subRows)) {
        const matchedRow = subRows.find((row: any) => {
          const fd = row?.form_data || {};
          return (
            String(row.id) === cleanId ||
            fd.id === cleanId ||
            fd.payment_reference === cleanId ||
            fd.reference === cleanId ||
            fd.razorpay_order_id === cleanId ||
            fd.razorpay_payment_id === cleanId ||
            fd.razorpay_qr_id === cleanId
          );
        });
        if (matchedRow) {
          return mapWebsiteSubmissionToRegistration(matchedRow);
        }
      }
    } catch (subErr) {
      console.warn('[Supabase] website_submissions lookup notice:', subErr);
    }
  }

  const inMem = memoryRegistrations.find(
    (r) =>
      r.id === cleanId ||
      r.submission_id === cleanId ||
      r.payment_reference === cleanId ||
      r.razorpay_order_id === cleanId ||
      r.razorpay_payment_id === cleanId ||
      r.razorpay_qr_id === cleanId
  );
  return inMem || null;
}

/**
 * Mark confirmation email sent timestamp
 */
export async function markConfirmationEmailSent(registrationId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase
        .from('webinar_registrations')
        .update({ confirmation_email_sent_at: nowIso })
        .eq('id', registrationId);
    } catch (err) {
      console.warn('[Supabase] markConfirmationEmailSent notice:', err);
    }
  }

  const existing = await getRegistrationByIdOrRef(registrationId);
  if (existing) {
    await syncWebsiteSubmissionRegistration(existing, { confirmation_email_sent_at: nowIso });
  }

  const inMem = memoryRegistrations.find(
    (r) => r.id === registrationId || r.submission_id === registrationId
  );
  if (inMem) {
    inMem.confirmation_email_sent_at = nowIso;
  }
}

/**
 * Mark WhatsApp confirmation dispatched timestamp
 */
export async function markWhatsAppConfirmationSent(registrationId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = await getRegistrationByIdOrRef(registrationId);
  if (existing) {
    await syncWebsiteSubmissionRegistration(existing, { whatsapp_confirmation_sent_at: nowIso });
  }
  const inMem = memoryRegistrations.find((r) => r.id === registrationId);
  if (inMem) {
    inMem.whatsapp_confirmation_sent_at = nowIso;
  }
}

/**
 * Mark post-webinar follow-up sent timestamp
 */
export async function markFollowupSent(registrationId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = await getRegistrationByIdOrRef(registrationId);
  if (existing) {
    await syncWebsiteSubmissionRegistration(existing, { followup_sent_at: nowIso });
  }
  const inMem = memoryRegistrations.find((r) => r.id === registrationId);
  if (inMem) {
    inMem.followup_sent_at = nowIso;
  }
}

/**
 * Approve registration payment after server verification
 */
export async function approveRegistrationPayment(params: {
  registrationId?: string;
  orderId?: string;
  qrId?: string;
  paymentId: string;
  paidAmount: number;
  expectedAmount?: number;
  signature?: string;
}): Promise<{
  success: boolean;
  registration?: NewRegistrationRecord;
  alreadyApproved?: boolean;
  error?: string;
}> {
  const identifier = params.registrationId || params.orderId || params.qrId || '';
  let reg = await getRegistrationByIdOrRef(identifier);
  if (!reg && params.orderId && params.orderId !== identifier) {
    reg = await getRegistrationByIdOrRef(params.orderId);
  }

  if (!reg) {
    return { success: false, error: 'Registration not found' };
  }

  if (reg.payment_status === 'paid' && reg.registration_status === 'approved') {
    return { success: true, registration: reg, alreadyApproved: true };
  }

  if (params.expectedAmount && params.paidAmount + 0.01 < params.expectedAmount) {
    return { success: false, error: 'Payment amount mismatch' };
  }

  const paidAt = new Date().toISOString();
  reg.payment_status = 'paid';
  reg.registration_status = 'approved';
  reg.amount = params.paidAmount;
  reg.razorpay_order_id = params.orderId || reg.razorpay_order_id || null;
  reg.razorpay_payment_id = params.paymentId;
  reg.paid_at = paidAt;
  if (params.signature) {
    reg.razorpay_signature = params.signature;
  }

  try {
    const supabase = getSupabaseServer();
    if (supabase) {
      await supabase
        .from('webinar_registrations')
        .update({
          payment_status: 'paid',
          registration_status: 'approved',
          amount: params.paidAmount,
          razorpay_order_id: reg.razorpay_order_id,
          razorpay_payment_id: params.paymentId,
          razorpay_signature: params.signature || null,
          paid_at: paidAt,
        })
        .eq('id', reg.id);
    }
  } catch (err) {
    console.warn('[Supabase] approveRegistrationPayment DB update warning:', err);
  }

  await syncWebsiteSubmissionRegistration(reg, {
    payment_status: 'paid',
    registration_status: 'approved',
    amount: params.paidAmount,
    razorpay_order_id: reg.razorpay_order_id,
    razorpay_payment_id: params.paymentId,
    razorpay_signature: params.signature || null,
    paid_at: paidAt,
  });

  const inMem = memoryRegistrations.find(
    (r) => r.id === reg!.id || (reg!.razorpay_order_id && r.razorpay_order_id === reg!.razorpay_order_id)
  );
  if (inMem) {
    inMem.payment_status = 'paid';
    inMem.registration_status = 'approved';
    inMem.amount = params.paidAmount;
    inMem.razorpay_order_id = reg.razorpay_order_id;
    inMem.razorpay_payment_id = params.paymentId;
    inMem.paid_at = paidAt;
  } else {
    memoryRegistrations.unshift(reg);
  }

  return { success: true, registration: reg };
}

/**
 * Update registration payment status
 */
export async function updateRegistrationPaymentStatus(
  identifier: string,
  paymentStatus: 'pending' | 'paid' | 'failed' | 'expired' | 'not_required',
  registrationStatus?: 'pending' | 'approved' | 'cancelled' | 'attended'
): Promise<boolean> {
  const reg = await getRegistrationByIdOrRef(identifier);
  if (!reg) return false;

  const updates: any = { payment_status: paymentStatus };
  if (registrationStatus) {
    updates.registration_status = registrationStatus;
  }

  try {
    const supabase = getSupabaseServer();
    if (supabase) {
      await supabase.from('webinar_registrations').update(updates).eq('id', reg.id);
    }
  } catch (err) {
    console.warn('[Supabase] updateRegistrationPaymentStatus notice:', err);
  }

  await syncWebsiteSubmissionRegistration(reg, updates);

  const inMem = memoryRegistrations.find((r) => r.id === reg.id);
  if (inMem) {
    inMem.payment_status = paymentStatus;
    if (registrationStatus) {
      inMem.registration_status = registrationStatus;
    }
  }
  return true;
}

/**
 * Mark registration payment as failed
 */
export async function markRegistrationPaymentFailed(identifier: string): Promise<boolean> {
  return updateRegistrationPaymentStatus(identifier, 'failed', 'cancelled');
}

/**
 * Mark registration payment as expired
 */
export async function markRegistrationPaymentExpired(identifier: string): Promise<boolean> {
  return updateRegistrationPaymentStatus(identifier, 'expired', 'cancelled');
}

/**
 * Toggle attendance for an attendee
 */
export async function toggleRegistrationAttendance(
  registrationId: string,
  attended: boolean
): Promise<{ success: boolean; status: string }> {
  const newStatus = attended ? 'attended' : 'approved';
  const attendanceStatus = attended ? 'attended' : 'not_attended';
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase
        .from('webinar_registrations')
        .update({ registration_status: newStatus })
        .eq('id', registrationId);
    } catch (err) {
      console.warn('[Supabase] toggleAttendance notice:', err);
    }
  }

  const existing = await getRegistrationByIdOrRef(registrationId);
  if (existing) {
    await syncWebsiteSubmissionRegistration(existing, {
      registration_status: newStatus as any,
      attendance_status: attendanceStatus,
    });
  }

  const inMem = memoryRegistrations.find((r) => r.id === registrationId);
  if (inMem) {
    inMem.registration_status = newStatus as any;
    inMem.attendance_status = attendanceStatus;
  }

  return { success: true, status: newStatus };
}

const DEMO_WEBINAR_IDS = new Set([
  'webinar-ai-tools-2026',
  'webinar-meta-ads-masterclass',
  'webinar-seo-basics',
  'webinar-wordpress-elementor',
  'webinar-canva-graphic-design',
  'webinar-google-ads-growth',
  'webinar-content-copywriting-ai',
  'webinar-linkedin-branding',
  'webinar-email-automation',
  'webinar-youtube-growth',
  'webinar-ecommerce-scaling',
  'webinar-ga4-analytics',
]);

/**
 * Fetch all webinars from database / memory (excluding legacy demo entries)
 */
export async function getAllWebinars(): Promise<ServerWebinarRecord[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const query = supabase.from('webinars').select('*').order('created_at', { ascending: false });
      const { data, error } = await withTimeout(query, 3000);
      if (!error && Array.isArray(data)) {
        return (data as ServerWebinarRecord[]).filter((w) => !DEMO_WEBINAR_IDS.has(w.id));
      }
    } catch (err) {
      console.warn('[Supabase] Error fetching webinars:', err);
    }
  }
  return memoryWebinars.filter((w) => !DEMO_WEBINAR_IDS.has(w.id));
}

/**
 * Fetch single webinar by ID
 */
export async function getWebinarById(id: string): Promise<ServerWebinarRecord | null> {
  const webinars = await getAllWebinars();
  return webinars.find((w) => w.id === id) || null;
}

/**
 * Update webinar details (dates, capacity, meeting link, WhatsApp link, status)
 */
export async function updateWebinarDetails(
  id: string,
  updates: Partial<ServerWebinarRecord>,
  authToken?: string
): Promise<{ success: boolean; webinar?: ServerWebinarRecord; error?: string }> {
  const cleanUpdates: Partial<ServerWebinarRecord> = {};
  for (const [k, v] of Object.entries(updates)) {
    if (v !== undefined) {
      (cleanUpdates as any)[k] = v;
    }
  }

  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      const runUpdate = async (payload: Record<string, any>) =>
        supabase
          .from('webinars')
          .update(payload)
          .eq('id', id)
          .select()
          .maybeSingle();

      let payload: Record<string, any> = { ...cleanUpdates };
      let { data, error } = await runUpdate(payload);

      if (error && (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || ''))) {
        const stripped = { ...payload };
        delete stripped.display_date;
        delete stripped.display_time;
        ({ data, error } = await runUpdate(stripped));
        payload = stripped;
      }

      if (error && error.code === '23502' && /start_datetime/i.test(error.message || '') && payload.start_datetime === null) {
        const withoutStart = { ...payload };
        delete withoutStart.start_datetime;
        ({ data, error } = await runUpdate(withoutStart));
      }

      if (!error && data) {
        const inMem = memoryWebinars.find((w) => w.id === id);
        if (inMem) {
          Object.assign(inMem, data);
        }
        return { success: true, webinar: data as ServerWebinarRecord };
      }
      if (error) {
        console.warn('[Supabase] updateWebinarDetails error:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.warn('[Supabase] updateWebinarDetails exception:', err);
      return { success: false, error: err?.message || 'Database update failed' };
    }
  }

  const inMem = memoryWebinars.find((w) => w.id === id);
  if (inMem) {
    Object.assign(inMem, cleanUpdates);
    return { success: true, webinar: inMem };
  }

  return { success: false, error: 'Webinar not found in database.' };
}

/**
 * Create a new webinar in Supabase
 */
export async function createWebinar(
  data: Partial<ServerWebinarRecord>,
  authToken?: string
): Promise<{ success: boolean; webinar?: ServerWebinarRecord; error?: string }> {
  const newId = data.id || `webinar-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const nowIso = new Date().toISOString();

  const cleanDate =
    typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date.trim())
      ? data.date.trim()
      : null;

  const newWebinar: ServerWebinarRecord = {
    id: newId,
    title: (data.title || 'Untitled Webinar').trim(),
    description: (data.description || '').trim(),
    date: cleanDate,
    start_datetime: data.start_datetime ?? null,
    timezone: data.timezone || 'Asia/Kolkata',
    duration_minutes: data.duration_minutes ? Number(data.duration_minutes) : 60,
    price: data.price !== undefined ? Number(data.price) : 0,
    capacity: data.capacity ? Number(data.capacity) : 100,
    status: (data.status as any) || 'published',
    thumbnail_url: data.thumbnail_url || 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&w=800&q=80',
    meeting_url: data.meeting_url || null,
    whatsapp_group_url: data.whatsapp_group_url || null,
    created_at: nowIso,
  };

  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      const runUpsert = async (payload: Record<string, any>) =>
        supabase
          .from('webinars')
          .upsert([payload], { onConflict: 'id' })
          .select()
          .single();

      let payload: Record<string, any> = { ...newWebinar };
      let { data: dbData, error } = await runUpsert(payload);

      if (error && (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || ''))) {
        const stripped = { ...payload };
        delete stripped.date;
        ({ data: dbData, error } = await runUpsert(stripped));
        payload = stripped;
      }

      if (error && error.code === '23502' && /start_datetime/i.test(error.message || '') && payload.start_datetime === null) {
        const withoutStart = { ...payload };
        delete withoutStart.start_datetime;
        ({ data: dbData, error } = await runUpsert(withoutStart));
        if (error && error.code === '23502' && /start_datetime/i.test(error.message || '')) {
          ({ data: dbData, error } = await runUpsert({ ...payload, start_datetime: nowIso }));
        }
      }

      if (!error && dbData) {
        const idx = memoryWebinars.findIndex((w) => w.id === dbData.id);
        if (idx >= 0) {
          memoryWebinars[idx] = dbData as ServerWebinarRecord;
        } else {
          memoryWebinars.unshift(dbData as ServerWebinarRecord);
        }
        return { success: true, webinar: dbData as ServerWebinarRecord };
      }
      if (error) {
        console.warn('[Supabase] createWebinar error:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.warn('[Supabase] createWebinar exception:', err?.message);
      return { success: false, error: err?.message || 'Failed to save webinar to Supabase.' };
    }
  }

  return { success: false, error: 'Supabase is not configured on the server.' };
}

/**
 * Delete webinar by ID in Supabase
 */
export async function deleteWebinarServer(
  id: string,
  authToken?: string
): Promise<{ success: boolean; error?: string }> {
  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      const { error } = await supabase.from('webinars').delete().eq('id', id);
      if (error) {
        console.warn('[Supabase] deleteWebinar error:', error.message);
        return { success: false, error: error.message };
      }
    } catch (err: any) {
      console.warn('[Supabase] deleteWebinar exception:', err?.message);
      return { success: false, error: err?.message || 'Failed to delete webinar from Supabase.' };
    }
  }

  const idx = memoryWebinars.findIndex((w) => w.id === id);
  if (idx !== -1) {
    memoryWebinars.splice(idx, 1);
  }
  return { success: true };
}

/**
 * Fetch all registrations for admin with optional filters
 */
export async function getAllRegistrations(filters?: {
  webinarId?: string;
  type?: 'free' | 'paid' | 'all';
  status?: string;
  role?: string;
}): Promise<NewRegistrationRecord[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      let query = supabase
        .from('webinar_registrations')
        .select('*')
        .order('registered_at', { ascending: false });

      if (filters?.webinarId && filters.webinarId !== 'all') {
        query = query.eq('webinar_id', filters.webinarId);
      }
      if (filters?.type && filters.type !== 'all') {
        query = query.eq('registration_type', filters.type);
      }
      if (filters?.status && filters.status !== 'all') {
        query = query.eq('payment_status', filters.status);
      }
      if (filters?.role && filters.role !== 'all') {
        query = query.eq('role', filters.role);
      }

      const { data, error } = await withTimeout(query, 2500);
      if (!error && Array.isArray(data) && data.length > 0) {
        const dbIds = new Set(data.map((r: any) => r.id));
        const extraMem = memoryRegistrations.filter((m) => m.id && !dbIds.has(m.id));
        return [...data, ...extraMem];
      }

      // Fallback: Query website_submissions table for webinar registrations
      try {
        const { data: subData } = await supabase
          .from('website_submissions')
          .select('*')
          .eq('form_type', 'webinar_registration')
          .order('created_at', { ascending: false });

        if (subData && subData.length > 0) {
          const mappedSub: NewRegistrationRecord[] = subData
            .map(mapWebsiteSubmissionToRegistration)
            .filter((r) => {
              if (filters?.webinarId && filters.webinarId !== 'all' && r.webinar_id !== filters.webinarId) return false;
              if (filters?.type && filters.type !== 'all' && r.registration_type !== filters.type) return false;
              if (filters?.status && filters.status !== 'all' && r.payment_status !== filters.status) return false;
              if (filters?.role && filters.role !== 'all' && r.role !== filters.role) return false;
              return true;
            });
          const dbIds = new Set(mappedSub.map((r: any) => r.id));
          const extraMem = memoryRegistrations.filter((m) => {
            if (!m.id || dbIds.has(m.id)) return false;
            if (filters?.webinarId && filters.webinarId !== 'all' && m.webinar_id !== filters.webinarId) return false;
            if (filters?.type && filters.type !== 'all' && m.registration_type !== filters.type) return false;
            if (filters?.status && filters.status !== 'all' && m.payment_status !== filters.status) return false;
            if (filters?.role && filters.role !== 'all' && m.role !== filters.role) return false;
            return true;
          });
          return [...mappedSub, ...extraMem];
        }
      } catch (wsErr) {
        console.warn('[Supabase] website_submissions query notice:', wsErr);
      }
    } catch (err) {
      console.warn('[Supabase] Error querying registrations:', err);
    }
  }

  return memoryRegistrations.filter((r) => {
    if (filters?.webinarId && filters.webinarId !== 'all' && r.webinar_id !== filters.webinarId) return false;
    if (filters?.type && filters.type !== 'all' && r.registration_type !== filters.type) return false;
    if (filters?.status && filters.status !== 'all' && r.payment_status !== filters.status) return false;
    if (filters?.role && filters.role !== 'all' && r.role !== filters.role) return false;
    return true;
  });
}

/**
 * Log reminder or post-webinar follow-up dispatch attempt (idempotent tracking)
 */
export async function logReminderAttempt(log: {
  registration_id: string;
  reminder_type: ServerReminderType;
  scheduled_at: string;
  sent_at?: string | null;
  delivery_status: 'pending' | 'sent' | 'failed' | 'skipped';
  error_message?: string | null;
}): Promise<void> {
  const fullLog: ServerReminderLog = {
    id: `rem_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    ...log,
    created_at: new Date().toISOString(),
  };

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase.from('reminder_logs').upsert([fullLog], { onConflict: 'registration_id,reminder_type' });
    } catch (err) {
      console.warn('[Supabase] logReminderAttempt notice:', err);
    }
  }

  const existingIdx = memoryReminderLogs.findIndex(
    (item) =>
      item.registration_id === log.registration_id &&
      item.reminder_type === log.reminder_type
  );
  if (existingIdx >= 0) {
    memoryReminderLogs[existingIdx] = fullLog;
  } else {
    memoryReminderLogs.unshift(fullLog);
  }
}

/**
 * Fetch all reminder logs for admin view & idempotency checks
 */
export async function getAllReminderLogs(): Promise<ServerReminderLog[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase.from('reminder_logs').select('*').order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        const dbKeys = new Set(data.map((l: any) => `${l.registration_id}:${l.reminder_type}`));
        const extraMem = memoryReminderLogs.filter(
          (m) => !dbKeys.has(`${m.registration_id}:${m.reminder_type}`)
        );
        return [...(data as ServerReminderLog[]), ...extraMem];
      }
    } catch (err) {
      console.warn('[Supabase] Error fetching reminder logs:', err);
    }
  }
  return memoryReminderLogs;
}

/**
 * Save contact or application form submission to contact_submissions table
 */
export async function saveContactSubmission(data: {
  fullName: string;
  email: string;
  phone: string;
  message: string;
}): Promise<{ success: boolean; id?: string; error?: string }> {
  const supabase = getSupabaseServer();
  if (!supabase) {
    return { success: false, error: 'Supabase server is not configured.' };
  }

  try {
    const { data: records, error } = await withTimeout(
      supabase
        .from('contact_submissions')
        .insert([
          {
            full_name: data.fullName.trim(),
            email: data.email.trim(),
            phone: data.phone.trim(),
            message: data.message.trim(),
          },
        ])
        .select()
    );

    if (error) {
      console.error('[Supabase Server] saveContactSubmission error:', error);
      return { success: false, error: error.message };
    }

    return { success: true, id: records?.[0]?.id };
  } catch (err: any) {
    console.error('[Supabase Server] saveContactSubmission exception:', err);
    return { success: false, error: err?.message || 'Database insert failed' };
  }
}

/**
 * Save application form submission directly to form_submissions table
 * Columns: Name, Email, Phone, Course, Message
 */
export async function saveFormSubmission(data: {
  Name: string;
  Email: string;
  Phone: string;
  Course: string;
  Message: string;
}): Promise<{ success: boolean; id?: string; error?: string }> {
  const supabase = getSupabaseServer();
  if (!supabase) {
    return { success: false, error: 'Supabase server is not configured.' };
  }

  try {
    const { data: records, error } = await withTimeout(
      supabase
        .from('form_submissions')
        .insert([
          {
            Name: data.Name.trim(),
            Email: data.Email.trim(),
            Phone: data.Phone.trim(),
            Course: data.Course.trim(),
            Message: data.Message.trim(),
          },
        ])
        .select()
    );

    if (error) {
      console.error('[Supabase Server] saveFormSubmission error:', error);
      return { success: false, error: error.message };
    }

    return { success: true, id: records?.[0]?.Id || records?.[0]?.id };
  } catch (err: any) {
    console.error('[Supabase Server] saveFormSubmission exception:', err);
    return { success: false, error: err?.message || 'Database insert failed' };
  }
}

