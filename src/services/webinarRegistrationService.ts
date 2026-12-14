import { ReminderLog, WebinarRegistration, WebinarReminderType } from '../types';
import { apiFetch } from '../utils/apiConfig';
import {
  getFreshAdminToken,
  notifyAdminSessionExpired,
} from './adminService';
import { supabase } from '../lib/supabase';
declare global {
  interface Window {
    Razorpay?: any;
  }
}

export interface ConfigStatusResponse {
  supabaseConfigured: boolean;
  razorpayConfigured: boolean;
  razorpayVerificationConfigured?: boolean;
  razorpayKeyId: string | null;
}

export interface FreeRegistrationParams {
  webinarId: string;
  webinarTitle: string;
  fullName: string;
  email: string;
  phone: string;
  message?: string;
  date?: string;
  time?: string;
  duration?: string;
  emailRemindersConsent?: boolean;
  whatsappUpdatesConsent?: boolean;
}

export interface PaidOrderParams {
  webinarId: string;
  webinarTitle: string;
  fullName: string;
  email: string;
  phone: string;
  message?: string;
  price: number;
  date?: string;
  time?: string;
  duration?: string;
  emailRemindersConsent?: boolean;
  whatsappUpdatesConsent?: boolean;
}

export interface PaymentVerificationParams {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  registrationId?: string;
  webinarId: string;
  webinarTitle: string;
  fullName: string;
  email: string;
  phone: string;
  whatsappNumber?: string;
  message?: string;
  amount: number;
  date?: string;
  time?: string;
  duration?: string;
  emailRemindersConsent?: boolean;
  whatsappUpdatesConsent?: boolean;
}

/**
 * Robust JSON fetch wrapper that guarantees:
 * 1. Safe parsing: never throws "Unexpected token '<', <html>... is not valid JSON"
 * 2. Human-readable errors: cleanly converts HTML 404/500 into helpful messages
 * 3. Safe logging: logs unexpected response bodies safely for debugging without exposing secrets
 */
async function safeFetchJson<T = any>(
  url: string,
  options?: RequestInit,
  fallbackMessage = 'Request could not be completed.'
): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(url, options);
  } catch (netErr: any) {
    console.error(`[Webinar Service Network Error] ${url}:`, netErr?.message || netErr);
    throw new Error('Unable to connect to the server. Please check your internet connection and try again.');
  }

  const contentType = res.headers.get('content-type') || '';
  let data: any = null;

  if (contentType.includes('application/json')) {
    try {
      data = await res.json();
    } catch (parseErr) {
      console.error(`[Webinar Service JSON Parse Error] ${url}:`, parseErr);
      throw new Error('Received an unreadable response from the payment server. Please try again.');
    }
  } else {
    // Non-JSON response (e.g., HTML fallback or server error page)
    const rawText = await res.text().catch(() => '');
    console.warn(
      `[Webinar Service Non-JSON Response] ${url} (Status: ${res.status}, Type: ${contentType}):`,
      rawText.slice(0, 160)
    );

    if (res.status === 404) {
      throw new Error('Payment service endpoint not found. Please refresh the page and try again.');
    } else if (res.status >= 500) {
      throw new Error('Payment service is temporarily unavailable. Please try again in a few moments.');
    } else {
      throw new Error(fallbackMessage);
    }
  }

  if (!res.ok) {
    const errorMsg = data?.message || fallbackMessage;
    const err: any = new Error(errorMsg);
    err.status = res.status;
    if (data?.code) err.code = data.code;
    throw err;
  }

  return data as T;
}

async function adminFetchJson<T = any>(
  url: string,
  token: string,
  options?: RequestInit,
  fallbackMessage = 'Admin request failed.'
): Promise<T> {
  const activeToken = (await getFreshAdminToken(false)) || token;

  if (!activeToken) {
    notifyAdminSessionExpired();
    const err: any = new Error('Your admin session has expired. Please sign in again.');
    err.status = 401;
    throw err;
  }

  const buildHeaders = (bearer: string) => ({
    ...(options?.headers || {}),
    Authorization: `Bearer ${bearer}`,
  });

  try {
    return await safeFetchJson<T>(
      url,
      { ...options, headers: buildHeaders(activeToken) },
      fallbackMessage
    );
  } catch (err: any) {
    if (err?.status === 401) {
      const refreshedToken = await getFreshAdminToken(true);
      if (refreshedToken && refreshedToken !== activeToken) {
        try {
          return await safeFetchJson<T>(
            url,
            { ...options, headers: buildHeaders(refreshedToken) },
            fallbackMessage
          );
        } catch (retryErr: any) {
          if (retryErr?.status === 401) {
            notifyAdminSessionExpired();
          }
          throw retryErr;
        }
      }
      notifyAdminSessionExpired();
    }
    throw err;
  }
}

/**
 * Fetch configuration status (whether Razorpay credentials are set)
 */
export async function fetchWebinarConfigStatus(): Promise<ConfigStatusResponse> {
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    return {
      supabaseConfigured: true,
      supabaseConnected: false,
      razorpayConfigured: false,
      razorpayVerificationConfigured: false,
      razorpayKeyId: null,
    };
  }

  return {
    supabaseConfigured: true,
    supabaseConnected: Boolean(data.session),
    razorpayConfigured: true,
    razorpayVerificationConfigured: true,
    razorpayKeyId: null,
  };
}

/**
 * Register for a Free Webinar
 */
export async function submitFreeRegistration(data: FreeRegistrationParams) {
  const { data: result, error } = await supabase.functions.invoke(
    'register-free-webinar',
    {
      body: data,
    }
  );

  if (error) {
    console.error('[Free Webinar Registration Error]', error);
    throw new Error('Registration could not be completed. Please try again.');
  }

  if (!result?.success) {
    throw new Error(result?.message || 'Registration could not be completed.');
  }

  return result;
}

export interface PaidOrderResponse {
  success: boolean;
  registrationId: string;
  orderId: string;
  qrId?: string | null;
  qrImageUrl?: string | null;
  qrPayload?: string | null;
  amount: number; // in paise
  amountInINR: number;
  currency: string;
  keyId: string;
  webinarTitle: string;
  isTestMode?: boolean;
}

export interface RegistrationStatusResponse {
  success: boolean;
  payment_status: 'not_required' | 'pending' | 'paid' | 'failed' | 'expired';
  registration_status: 'pending' | 'approved' | 'cancelled';
  paid_at?: string | null;
  payment_id?: string | null;
  webinar_title?: string;
  message?: string;
}

/**
 * Check registration & payment status by ID (polling)
 */
export async function checkRegistrationStatus(
  registrationId: string
): Promise<RegistrationStatusResponse> {
  return await safeFetchJson<RegistrationStatusResponse>(
    `/api/webinars/registration-status/${encodeURIComponent(registrationId)}`,
    undefined,
    'Failed to check registration status.'
  );
}

/**
 * Create Razorpay Order on Server for Paid Webinar (with automatic fallback to Express route)
 */
export async function createPaidWebinarOrder(data: PaidOrderParams): Promise<PaidOrderResponse> {
  try {
    return await safeFetchJson<PaidOrderResponse>(
      'https://cxeztssvgaeytdljoned.supabase.co/functions/v1/create-razorpay-order',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      },
      'Failed to create payment order.'
    );
  } catch (primaryErr) {
    try {
      return await safeFetchJson<PaidOrderResponse>(
        '/api/webinars/create-order',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        },
        'Failed to create payment order.'
      );
    } catch {
      throw primaryErr;
    }
  }
}

/**
 * Record a failed Razorpay checkout attempt without downgrading an already-paid registration
 */
export async function recordWebinarPaymentFailure(params: {
  registrationId?: string;
  orderId?: string;
}) {
  return await safeFetchJson(
    '/api/webinars/payment-failed',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    'Could not record payment failure.'
  );
}

/**
 * Verify Razorpay Payment Server-Side
 */

export async function verifyPaidWebinarPayment(
  data: PaymentVerificationParams
) {
  const { data: result, error } = await supabase.functions.invoke(
    'verify-razorpay-payment',
    {
      body: data,
    }
  );

  if (error) {
    console.error('[Payment Verification Error]', error);
    throw new Error(
      'Unable to verify payment. Please contact support before trying to pay again.'
    );
  }

  if (!result?.success || !result?.verified) {
    throw new Error(
      result?.message || 'Payment verification failed. Please contact support.'
    );
  }

  return result;
}


/**
 * Dynamically load Razorpay SDK if not already loaded
 */
export function ensureRazorpayLoaded(): Promise<boolean> {
  if (typeof window.Razorpay === 'function') {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      console.error('Failed to load Razorpay checkout script.');
      resolve(false);
    };
    document.body.appendChild(script);
  });
}

/**
 * Launch Razorpay Checkout Modal
 */
export async function launchRazorpayCheckout({
  keyId,
  orderId,
  amountInPaise,
  currency = 'INR',
  webinarTitle,
  userName,
  userEmail,
  userPhone,
  onSuccess,
  onFailure,
  onDismiss,
}: {
  keyId: string;
  orderId: string;
  amountInPaise: number;
  currency?: string;
  webinarTitle: string;
  userName: string;
  userEmail: string;
  userPhone: string;
  onSuccess: (response: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  }) => void;
  onFailure: (errorMsg: string) => void;
  onDismiss?: () => void;
}) {
  const isLoaded = await ensureRazorpayLoaded();
  if (!isLoaded || !window.Razorpay) {
    onFailure('Could not load Razorpay payment gateway. Please check your internet connection.');
    return;
  }

  const options = {
    key: keyId,
    amount: amountInPaise,
    currency,
    name: 'CBM Academy',
    description: webinarTitle,
    image: 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=200&h=200&q=80',
    order_id: orderId,
    prefill: {
      name: userName,
      email: userEmail,
      contact: userPhone,
    },
    theme: {
      color: '#072B57', // CBM Academy primary navy
    },
    modal: {
      ondismiss: () => {
        if (onDismiss) {
          onDismiss();
        }
      },
      escape: true,
      backdropclose: false,
    },
    handler: (response: any) => {
      if (response?.razorpay_payment_id && response?.razorpay_order_id && response?.razorpay_signature) {
        onSuccess(response);
      } else {
        onFailure('Payment response was incomplete. Please contact support.');
      }
    },
  };

  try {
    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', (resp: any) => {
      console.error('[Razorpay] Payment failed event:', resp?.error);
      const desc = resp?.error?.description || 'Payment was declined or cancelled.';
      onFailure(desc);
    });
    rzp.open();
  } catch (err: any) {
    console.error('[Razorpay] Failed to open checkout:', err);
    onFailure(err?.message || 'Failed to initialize payment gateway.');
  }
}

/**
 * Fetch Admin Registrations
 */
export async function fetchAdminRegistrations(
  token: string,
  filters?: { type?: 'free' | 'paid'; status?: string }
): Promise<WebinarRegistration[]> {
  const { data: rows, error } = await supabase
    .from('website_submissions')
    .select('id, name, email, phone, course, form_data, created_at')
    .eq('form_type', 'webinar_registration')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to fetch webinar registrations:', error);
    throw new Error('Failed to fetch registrations: ' + error.message);
  }

  const registrations: WebinarRegistration[] = (rows || []).map((row: any) => {
    const fd = row.form_data || {};
    const amount = Number(fd.amount ?? 0);
    const isPaid = fd.paymentStatus === 'paid' ||
      fd.payment_status === 'paid';

    return {
      id: row.id,
      webinar_id: fd.webinarId || fd.webinar_id || '',
      webinar_title: fd.webinarTitle || fd.webinar_title || row.course || '',
      full_name: fd.fullName || fd.full_name || row.name || '',
      email: fd.email || row.email || '',
      phone: fd.phone || row.phone || '',
      whatsapp_number: fd.whatsappNumber || fd.whatsapp_number || row.phone || '',
      registration_type: amount > 0 ? 'paid' : 'free',
      amount,
      currency: fd.currency || 'INR',
      payment_status: isPaid ? 'paid' : amount > 0 ? 'pending' : 'not_required',
      registration_status: fd.registrationStatus || fd.registration_status || 'approved',
      payment_reference: fd.payment_reference || fd.reference || fd.receipt || '',
      razorpay_order_id: fd.razorpayOrderId || fd.razorpay_order_id || '',
      razorpay_payment_id: fd.razorpayPaymentId || fd.razorpay_payment_id || '',
      razorpay_signature: fd.razorpaySignature || fd.razorpay_signature || '',
      paid_at: fd.paidAt || fd.paid_at || null,
      created_at: row.created_at,
      registered_at: row.created_at,
      attendance_status: fd.attendanceStatus || fd.attendance_status || 'registered',
      email_reminders_consent: Boolean(fd.emailRemindersConsent ?? fd.email_reminders_consent),
      whatsapp_updates_consent: Boolean(fd.whatsappUpdatesConsent ?? fd.whatsapp_updates_consent),
    } as WebinarRegistration;
  });

  return registrations.filter((reg) => {
    if (filters?.type && reg.registration_type !== filters.type) return false;
    if (filters?.status && filters.status !== 'all') {
      if (reg.payment_status !== filters.status &&
          reg.registration_status !== filters.status) return false;
    }
    return true;
  });
}

/**
 * Fetch Admin Reminder & Follow-up Logs
 */
export async function fetchWebinarReminderLogs(token: string): Promise<ReminderLog[]> {
  const json = await adminFetchJson<{ logs?: ReminderLog[] }>(
    '/api/webinars/reminder-logs',
    token,
    undefined,
    'Failed to fetch reminder logs.'
  );
  return json.logs || [];
}

/**
 * Resend Confirmation Email (Admin)
 */
export async function resendWebinarConfirmationEmail(
  token: string,
  registrationId: string
): Promise<{ success: boolean; message?: string; whatsappUrl?: string }> {
  return await adminFetchJson(
    '/api/webinars/resend-email',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId }),
    },
    'Failed to resend confirmation email.'
  );
}

/**
 * Send Reminder or Post-Webinar Follow-up (Admin)
 */
export async function sendWebinarReminder(
  token: string,
  registrationId: string,
  reminderType: WebinarReminderType
): Promise<{ success: boolean; message?: string; whatsappUrl?: string }> {
  return await adminFetchJson(
    '/api/webinars/send-reminder',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId, reminderType }),
    },
    'Failed to send webinar notification.'
  );
}

/**
 * Toggle Attendee Attendance (Admin)
 */
export async function toggleWebinarAttendeeAttendance(
  token: string,
  registrationId: string,
  attended: boolean
): Promise<{ success: boolean }> {
  return await adminFetchJson(
    '/api/webinars/toggle-attendance',
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId, attended }),
    },
    'Failed to update attendance.'
  );
}

