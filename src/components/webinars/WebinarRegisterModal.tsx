import React, { useState, useEffect } from 'react';
import {
  X,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Clock,
  Loader2,
  Sparkles,
  Mail,
  MessageCircle,
  Bell,
  Video,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';
import { Webinar } from '../../types';
import { supabase } from '../../lib/supabase';
import { apiFetch } from '../../utils/apiConfig';
import { useScrollLock } from '../../utils/useScrollLock';
import { resolveWebinarPricing, formatInrAmount } from '../../utils/webinarPricing';

function getSafeHttpUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface WebinarRegisterModalProps {
  isOpen: boolean;
  onClose: () => void;
  webinar?: Webinar | null;
  selectedWebinar?: Webinar | null;
  availableWebinars?: Webinar[];
}

type PaymentStage = 'idle' | 'creating_order' | 'awaiting_payment' | 'verifying_payment';

interface SubmittedRegistrationData {
  name: string;
  email: string;
  phone: string;
  webinarTitle: string;
  date: string;
  time: string;
  duration: string;
  paidAmount?: number;
  reference?: string;
  registrationId?: string;
  webinarId?: string;
  isFree?: boolean;
  paymentId?: string;
  meetingUrl?: string | null;
  whatsappGroupUrl?: string | null;
  calendarUrl?: string | null;
  whatsappConfirmationUrl?: string | null;
  emailConfirmationSent?: boolean;
  emailConfirmationError?: string | null;
  remindersScheduled?: boolean;
  postWebinarFollowupScheduled?: boolean;
  emailRemindersConsent?: boolean;
  whatsappUpdatesConsent?: boolean;
}

export const WebinarRegisterModal: React.FC<WebinarRegisterModalProps> = ({
  isOpen,
  onClose,
  webinar,
  selectedWebinar,
  availableWebinars,
}) => {
  useScrollLock(isOpen);
  // Resolve the active webinar from either prop or fallback to first available
  const activeWebinar: Webinar | null =
    webinar ||
    selectedWebinar ||
    (availableWebinars && availableWebinars.length > 0 ? availableWebinars[0] : null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [emailRemindersConsent, setEmailRemindersConsent] = useState(true);
  const [whatsappUpdatesConsent, setWhatsappUpdatesConsent] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentStage, setPaymentStage] = useState<PaymentStage>('idle');
  const [isSuccess, setIsSuccess] = useState(false);
  const [submittedData, setSubmittedData] = useState<SubmittedRegistrationData | null>(null);
  const [isRetryingEmail, setIsRetryingEmail] = useState(false);
  const [emailRetryNotice, setEmailRetryNotice] = useState<string>('');

  // Reset form when modal opens or active webinar changes
  useEffect(() => {
    if (isOpen) {
      setFullName('');
      setEmail('');
      setPhone('');
      setEmailRemindersConsent(true);
      setWhatsappUpdatesConsent(true);
      setErrors({});
      setServerError('');
      setIsSubmitting(false);
      setPaymentStage('idle');
      setIsSuccess(false);
      setSubmittedData(null);
      setIsRetryingEmail(false);
      setEmailRetryNotice('');
    }
  }, [isOpen, activeWebinar?.id]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const webinarTitle = activeWebinar?.title || 'Digital Marketing Live Masterclass';
  const webinarDate = activeWebinar?.date || 'Upcoming Live Session';
  const webinarTime = activeWebinar?.time || '6:00 PM IST';
  const webinarDuration = activeWebinar?.duration || '60 mins';
  const webinarId = activeWebinar?.id || 'webinar-live-masterclass';

  // Dynamic pricing calculation strictly from activeWebinar (zero hardcoded fallback)
  const pricing = resolveWebinarPricing(activeWebinar);
  const isPaid = pricing.isPaid;
  const priceValue = pricing.priceValue;
  const expectedAmountInPaise = pricing.amountInPaise;
  const displayPrice = pricing.formattedAmount;

  const validatePhone = (value: string): boolean => {
    const cleaned = value.replace(/[\s\-\(\)\+]/g, '');
    if (cleaned.length === 10 && /^[6-9]\d{9}$/.test(cleaned)) return true;
    if (cleaned.length === 12 && cleaned.startsWith('91') && /^91[6-9]\d{9}$/.test(cleaned)) return true;
    // Allow standard 10+ digits international format as well
    if (cleaned.length >= 10 && /^\d{10,13}$/.test(cleaned)) return true;
    return false;
  };

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!fullName.trim()) {
      newErrors.fullName = 'Full Name is required';
    }

    if (!email.trim()) {
      newErrors.email = 'Email Address is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      newErrors.email = 'Please enter a valid email address';
    }

    if (!phone.trim()) {
      newErrors.phone = 'Phone / WhatsApp Number is required';
    } else if (!validatePhone(phone.trim())) {
      newErrors.phone = 'Please enter a valid 10-digit mobile number';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const CBM_WHATSAPP_NUMBER = '919211583150';

  const buildFallbackWhatsAppUrl = (details: {
    name: string;
    reference?: string;
    paymentId?: string;
  }): string => {
    const lines = [
      `Hi CBM Academy, I just registered for "${webinarTitle}".`,
      `Name: ${details.name}`,
      details.reference ? `Ref: ${details.reference}` : '',
      details.paymentId ? `Payment ID: ${details.paymentId}` : '',
      `Schedule: ${webinarDate} at ${webinarTime}`,
      'Please send me the joining link and session reminders on WhatsApp.',
    ].filter(Boolean);
    return `https://wa.me/${CBM_WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setServerError('');

    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);

    const cleanFullName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    // =========================================================================
    // 1. PAID WEBINAR FLOW (Razorpay Checkout & Server Verification)
    // =========================================================================
    if (isPaid) {
      if (priceValue <= 0 || expectedAmountInPaise <= 0) {
        setIsSubmitting(false);
        setPaymentStage('idle');
        setServerError('Invalid webinar fee amount. Please refresh the page and try again.');
        return;
      }

      setPaymentStage('creating_order');

      try {
        const orderPayload = {
          webinarId,
          webinarTitle,
          fullName: cleanFullName,
          email: cleanEmail,
          whatsappNumber: cleanPhone,
          phone: cleanPhone,
          price: priceValue,
          amount: priceValue,
          amountInINR: priceValue,
          date: webinarDate,
          time: webinarTime,
          duration: webinarDuration,
          emailRemindersConsent,
          whatsappUpdatesConsent,
          type: 'paid',
        };

        // Step A: Create order on payment endpoint using the exact webinar price
        const requestOrder = async (endpoint: string) => {
          const res = await apiFetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(orderPayload),
          });
          const data = await res.json().catch(() => null);
          return { res, data };
        };

        let { res: orderRes, data: orderData } = await requestOrder(
          'https://cxeztssvgaeytdljoned.supabase.co/functions/v1/create-razorpay-order'
        );

        const isOrderAmountMatching = (data: any): boolean => {
          if (!data?.success || !data?.orderId) return false;
          const returnedPaise = Number(data.amount);
          return Number.isFinite(returnedPaise) && returnedPaise === expectedAmountInPaise;
        };

      // Use Supabase Edge Function only. Do not use the old API route.
if (!orderRes.ok || !isOrderAmountMatching(orderData)) {
  throw new Error(
    orderData?.message ||
    'Unable to create a secure payment order. Please try again.'
  );
 }

        

        const returnedAmountInPaise = Number(orderData.amount);
        if (!Number.isFinite(returnedAmountInPaise) || returnedAmountInPaise !== expectedAmountInPaise) {
          const returnedInr = Number.isFinite(returnedAmountInPaise)
            ? formatInrAmount(returnedAmountInPaise / 100)
            : 'unknown amount';
          throw new Error(
            `Payment amount verification failed (expected ${displayPrice}, gateway returned ${returnedInr}). Checkout was paused for your protection. Please contact CBM Academy admissions.`
          );
        }

        // Step B: Ensure Razorpay Checkout script is ready
        const loadRazorpay = (): Promise<boolean> => {
          return new Promise((resolve) => {
            if (typeof (window as any).Razorpay !== 'undefined') {
              resolve(true);
              return;
            }
            const existingScript = document.querySelector('script[src*="checkout.razorpay.com"]');
            if (existingScript) {
              existingScript.addEventListener('load', () => resolve(true));
              let attempts = 0;
              const poll = setInterval(() => {
                attempts++;
                if (typeof (window as any).Razorpay !== 'undefined') {
                  clearInterval(poll);
                  resolve(true);
                } else if (attempts >= 20) {
                  clearInterval(poll);
                  resolve(false);
                }
              }, 100);
              return;
            }
            const script = document.createElement('script');
            script.src = 'https://checkout.razorpay.com/v1/checkout.js';
            script.async = true;
            script.onload = () => resolve(true);
            script.onerror = () => resolve(false);
            document.body.appendChild(script);
          });
        };

        const isLoaded = await loadRazorpay();
        if (!isLoaded || typeof (window as any).Razorpay === 'undefined') {
          throw new Error('Unable to open payment gateway. Please check your internet connection.');
        }

        const razorpayKey = (
          orderData.keyId ||
          (import.meta as any).env?.VITE_RAZORPAY_KEY_ID ||
          ''
        ).trim();

        if (!razorpayKey) {
          throw new Error('Online payment gateway key is not configured. Please contact admissions.');
        }

        setPaymentStage('awaiting_payment');

        // Step C: Open Razorpay Checkout Modal
        const options = {
          key: razorpayKey,
          amount: orderData.amount, // in paise
          currency: orderData.currency || 'INR',
          name: 'CBM Academy',
          description: `${webinarTitle} • Live Access`,
          order_id: orderData.orderId,
          prefill: {
            name: cleanFullName,
            email: cleanEmail,
            contact: cleanPhone,
          },
          notes: {
            webinar_id: webinarId,
            registration_id: orderData.registrationId || '',
          },
          theme: {
            color: '#FF6B00',
          },
          modal: {
            ondismiss: () => {
              setIsSubmitting(false);
              setPaymentStage('idle');
            },
          },
          handler: async (paymentResponse: {
            razorpay_payment_id: string;
            razorpay_order_id: string;
            razorpay_signature: string;
          }) => {
            try {
              setIsSubmitting(true);
              setPaymentStage('verifying_payment');

              // Step D: Server-side payment signature verification
             
const { data: verifyData, error: verifyError } =
  await supabase.functions.invoke('verify-razorpay-payment', {
    body: {
      razorpay_order_id: paymentResponse.razorpay_order_id,
      razorpay_payment_id: paymentResponse.razorpay_payment_id,
      razorpay_signature: paymentResponse.razorpay_signature,
      registrationId: orderData.registrationId,
      email: cleanEmail,
      fullName: cleanFullName,
      phone: cleanPhone,
      whatsappNumber: cleanPhone,
      amount: priceValue,
      webinarId,
      webinarTitle,
      date: webinarDate,
      time: webinarTime,
      duration: webinarDuration,
      emailRemindersConsent,
      whatsappUpdatesConsent,
    },
  });

if (verifyError) {
  console.error(verifyError);
  throw new Error('Payment verification is unavailable. Please contact support.');
}

              

              if (verifyData?.success && verifyData?.verified) {
                const confirmedPaidAmount =
                  typeof verifyData.amountInINR === 'number' && verifyData.amountInINR > 0
                    ? verifyData.amountInINR
                    : priceValue;
                const refCode = verifyData.reference || verifyData.registrationId;
                const confirmedPaymentId =
                  verifyData.paymentId || paymentResponse.razorpay_payment_id;
                setSubmittedData({
                  name: cleanFullName,
                  email: cleanEmail,
                  phone: cleanPhone,
                  webinarTitle,
                  date: verifyData.date || webinarDate,
                  time: verifyData.time || webinarTime,
                  duration: verifyData.duration || webinarDuration,
                  paidAmount: confirmedPaidAmount,
                  reference: refCode,
                  paymentId: confirmedPaymentId,
                  meetingUrl: verifyData.meetingUrl ?? activeWebinar?.meeting_url ?? null,
                  whatsappGroupUrl:
                    verifyData.whatsappGroupUrl ?? activeWebinar?.whatsapp_group_url ?? null,
                  calendarUrl: verifyData.calendarUrl ?? null,
                  whatsappConfirmationUrl:
                    verifyData.whatsappConfirmationUrl ||
                    buildFallbackWhatsAppUrl({
                      name: cleanFullName,
                      reference: refCode,
                      paymentId: confirmedPaymentId,
                    }),
                  emailConfirmationSent: Boolean(verifyData.emailConfirmationSent),
                  remindersScheduled: verifyData.remindersScheduled ?? emailRemindersConsent,
                  postWebinarFollowupScheduled:
                    verifyData.postWebinarFollowupScheduled ?? emailRemindersConsent,
                  emailRemindersConsent,
                  whatsappUpdatesConsent,
                });
                setIsSuccess(true);

              } else {
                setServerError(
                  verifyData?.message ||
                    'Payment signature verification failed. Please contact admissions support if your card or UPI was charged.'
                );
              }
            } catch (vErr: any) {
              console.error('Payment verification failed:', vErr);
              const txId = paymentResponse?.razorpay_payment_id;
              setServerError(
                txId
                  ? `Could not confirm payment status with server (Payment ID: ${txId}). Please save this Payment ID — if your account was debited, your seat will be confirmed automatically.`
                  : 'Could not verify payment status with server. If your account was debited, your seat will be confirmed automatically.'
              );
            } finally {
              setIsSubmitting(false);
              setPaymentStage('idle');
            }
          },
        };

        const rzp = new (window as any).Razorpay(options);
        rzp.on('payment.failed', (resp: any) => {
          setIsSubmitting(false);
          setPaymentStage('idle');
          apiFetch('/api/webinars/payment-failed', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              registrationId: orderData.registrationId,
              orderId: orderData.orderId,
            }),
          }).catch(() => null);
          setServerError(
            resp?.error?.description || 'Payment was unsuccessful or cancelled. Please try again.'
          );
        });
        rzp.open();
        return;
      } catch (payErr: any) {
        console.error('Razorpay order initiation failed:', payErr);
        setIsSubmitting(false);
        setPaymentStage('idle');
        setServerError(payErr?.message || 'Could not connect to payment gateway. Please try again.');
        return;
      }
    }

    // =========================================================================
    // 2. FREE WEBINAR FLOW (Server-First Registration, Email, & Reminders)
    // =========================================================================
    let savedSuccessfully = false;
    let submissionErrorMessage = '';
    let serverConfirmation: any = null;

    // Primary: Server API handles duplicate checks, persistence, confirmation email, & reminder scheduling
    try {
      const response = await apiFetch('/api/webinars/register-free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webinarId,
          webinarTitle,
          fullName: cleanFullName,
          email: cleanEmail,
          whatsappNumber: cleanPhone,
          phone: cleanPhone,
          date: webinarDate,
          time: webinarTime,
          duration: webinarDuration,
          emailRemindersConsent,
          whatsappUpdatesConsent,
          price: 0,
          type: 'free',
        }),
      });

      const result = await response.json().catch(() => null);
      if (response.ok && result?.success) {
        savedSuccessfully = true;
        serverConfirmation = result;
      } else if (result?.message) {
        submissionErrorMessage = result.message;
      }
    } catch (apiErr: any) {
      console.warn('Server registration dispatch notice:', apiErr);
    }

    const SUBMISSION_UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    const isValidUuid = (value: unknown): value is string =>
      typeof value === 'string' && SUBMISSION_UUID_RE.test(value.trim());

    const generateUuidV4 = (): string => {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      });
    };

    const parseFreeConfirmationResponse = (data: any) => {
      const duplicatePrevented = Boolean(
        data?.duplicatePrevented ||
          data?.emailConfirmationDuplicatePrevented ||
          data?.alreadySent ||
          data?.duplicate ||
          data?.status === 'duplicate_prevented'
      );
      const sent =
        data?.emailConfirmationSent === true ||
        data?.sent === true ||
        duplicatePrevented ||
        (data?.success === true &&
          data?.emailConfirmationSent !== false &&
          data?.sent !== false);
      const errorMsg =
        data?.emailError || data?.error || (sent ? '' : data?.message || '');
      return { sent, duplicatePrevented, errorMsg };
    };

    const extractInvokeError = async (edgeErr: any): Promise<string> => {
      let msg = edgeErr?.message || 'Confirmation email could not be delivered yet.';
      try {
        const ctx = edgeErr?.context;
        if (ctx && typeof ctx.json === 'function') {
          const errBody = await ctx.json().catch(() => null);
          if (errBody?.emailError || errBody?.error || errBody?.message) {
            msg = String(errBody.emailError || errBody.error || errBody.message);
          }
        } else if (ctx && typeof ctx.text === 'function') {
          const errText = await ctx.text().catch(() => '');
          if (errText) msg = errText.slice(0, 300);
        }
      } catch {
        // Keep fallback message
      }
      return msg;
    };

    // Fallback: Direct Supabase persistence when Express API route is unavailable (e.g. static hosting)
    let savedSubmissionId: string | undefined;
    let fallbackReference: string | undefined;

    if (!savedSuccessfully && !submissionErrorMessage) {
      const submissionUuid = generateUuidV4();
      fallbackReference = `CBM-WEB-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
      try {
        // Insert into website_submissions with an explicit UUID v4 id and WITHOUT .select('id'):
        // Public/anon RLS allows INSERT on website_submissions but blocks SELECT/RETURNING (42501).
        const { error: subError } = await supabase
          .from('website_submissions')
          .insert([
            {
              id: submissionUuid,
              form_type: 'webinar_registration',
              name: cleanFullName,
              email: cleanEmail,
              phone: cleanPhone,
              course: webinarTitle,
              message: `[Webinar Registration] ${webinarTitle} - Date: ${webinarDate} ${webinarTime} (FREE)`,
              form_data: {
                id: submissionUuid,
                submission_id: submissionUuid,
                full_name: cleanFullName,
                email: cleanEmail,
                phone: cleanPhone,
                webinar_id: webinarId,
                webinar_title: webinarTitle,
                date: webinarDate,
                time: webinarTime,
                duration: webinarDuration,
                registration_type: 'free',
                amount: 0,
                payment_status: 'not_required',
                registration_status: 'approved',
                payment_reference: fallbackReference,
                reference: fallbackReference,
                email_reminders_consent: emailRemindersConsent,
                whatsapp_updates_consent: whatsappUpdatesConsent,
              },
            },
          ]);

        if (!subError) {
          savedSuccessfully = true;
          savedSubmissionId = submissionUuid;
        } else {
          console.error('[Free Registration] website_submissions insert failed:', {
            code: subError.code,
            message: subError.message,
            details: subError.details,
            hint: subError.hint,
          });
        }

        const { error: contactError } = await supabase.from('contact_submissions').insert([
          {
            full_name: cleanFullName,
            email: cleanEmail,
            phone: cleanPhone,
            message: `[Webinar Registration]\nWebinar: ${webinarTitle}\nRef: ${fallbackReference}\nStatus: Approved (Free Access)`,
          },
        ]);

        if (!contactError) {
          savedSuccessfully = true;
        } else {
          console.warn('[Free Registration] contact_submissions backup insert notice:', contactError.message);
        }
      } catch (dbErr: any) {
        console.error('[Free Registration] Direct Supabase fallback insert exception:', dbErr);
      }
    }

    // Automatically invoke deployed send-free-webinar-confirmation Edge Function with actual website_submissions.id UUID
    // for fallback direct-Supabase saves (server route already invokes it once to prevent duplicate emails).
    let edgeFreeConfirm: { sent: boolean; duplicatePrevented: boolean; errorMsg: string; raw?: any } | null = null;
    if (savedSuccessfully && !serverConfirmation) {
      if (isValidUuid(savedSubmissionId)) {
        try {
          const { data: edgeData, error: edgeErr } = await supabase.functions.invoke(
            'send-free-webinar-confirmation',
            {
              body: { registrationId: savedSubmissionId },
            }
          );
          if (!edgeErr) {
            const parsed = parseFreeConfirmationResponse(edgeData);
            if (!parsed.sent) {
              console.error('[Free Registration] send-free-webinar-confirmation returned unsent response:', {
                registrationId: savedSubmissionId,
                response: edgeData,
              });
            }
            edgeFreeConfirm = { ...parsed, raw: edgeData };
          } else {
            const detailedMsg = await extractInvokeError(edgeErr);
            console.error('[Free Registration] send-free-webinar-confirmation invoke error:', {
              registrationId: savedSubmissionId,
              error: detailedMsg,
              rawError: edgeErr,
            });
            edgeFreeConfirm = {
              sent: false,
              duplicatePrevented: false,
              errorMsg: detailedMsg,
            };
          }
        } catch (edgeInvokeErr: any) {
          console.error('[Free Registration] send-free-webinar-confirmation invoke exception:', {
            registrationId: savedSubmissionId,
            error: edgeInvokeErr?.message || String(edgeInvokeErr),
          });
          edgeFreeConfirm = {
            sent: false,
            duplicatePrevented: false,
            errorMsg: edgeInvokeErr?.message || 'Confirmation email could not be delivered yet.',
          };
        }
      } else {
        console.error('[Free Registration] Skipping confirmation email: missing valid website_submissions UUID.', {
          savedSubmissionId: savedSubmissionId || null,
        });
        edgeFreeConfirm = {
          sent: false,
          duplicatePrevented: false,
          errorMsg: 'Registration was saved without a website_submissions UUID. Please contact support or retry.',
        };
      }
    }

    setIsSubmitting(false);

    if (savedSuccessfully) {
      const confirmedUuid = [
        serverConfirmation?.submissionId,
        serverConfirmation?.registrationId,
        savedSubmissionId,
        edgeFreeConfirm?.raw?.registrationId,
      ].find((candidate) => isValidUuid(candidate));

      const refCode =
        serverConfirmation?.reference ||
        edgeFreeConfirm?.raw?.reference ||
        fallbackReference ||
        confirmedUuid;
      const confirmedEmailSent = Boolean(
        serverConfirmation?.emailConfirmationSent || edgeFreeConfirm?.sent
      );
      const confirmedEmailError = confirmedEmailSent
        ? null
        : edgeFreeConfirm?.errorMsg ||
          serverConfirmation?.emailConfirmationError ||
          'Confirmation email could not be delivered yet. You can safely retry below.';

      if (!confirmedEmailSent && confirmedEmailError) {
        console.warn('[Free Registration] Registration confirmed with pending email:', {
          registrationId: confirmedUuid || null,
          reference: refCode || null,
          error: confirmedEmailError,
        });
      }

      setSubmittedData({
        name: cleanFullName,
        email: cleanEmail,
        phone: cleanPhone,
        webinarId,
        webinarTitle:
          serverConfirmation?.webinarTitle || edgeFreeConfirm?.raw?.webinarTitle || webinarTitle,
        date: serverConfirmation?.date || edgeFreeConfirm?.raw?.date || webinarDate,
        time: serverConfirmation?.time || edgeFreeConfirm?.raw?.time || webinarTime,
        duration: serverConfirmation?.duration || edgeFreeConfirm?.raw?.duration || webinarDuration,
        registrationId: confirmedUuid,
        reference: refCode,
        isFree: true,
        meetingUrl:
          serverConfirmation?.meetingUrl ??
          edgeFreeConfirm?.raw?.meetingUrl ??
          activeWebinar?.meeting_url ??
          null,
        whatsappGroupUrl:
          serverConfirmation?.whatsappGroupUrl ??
          edgeFreeConfirm?.raw?.whatsappGroupUrl ??
          activeWebinar?.whatsapp_group_url ??
          null,
        calendarUrl: serverConfirmation?.calendarUrl ?? null,
        whatsappConfirmationUrl:
          serverConfirmation?.whatsappConfirmationUrl ||
          edgeFreeConfirm?.raw?.whatsappConfirmationUrl ||
          buildFallbackWhatsAppUrl({ name: cleanFullName, reference: refCode }),
        emailConfirmationSent: confirmedEmailSent,
        emailConfirmationError: confirmedEmailError,
        remindersScheduled: serverConfirmation?.remindersScheduled ?? emailRemindersConsent,
        postWebinarFollowupScheduled:
          serverConfirmation?.postWebinarFollowupScheduled ?? emailRemindersConsent,
        emailRemindersConsent,
        whatsappUpdatesConsent,
      });
      setIsSuccess(true);
    } else {
      setServerError(
        submissionErrorMessage ||
          'Failed to record your registration in the database. Please check your network connection and try again.'
      );
    }
  };

  const handleRetryFreeConfirmationEmail = async () => {
    if (
      !submittedData ||
      !submittedData.isFree ||
      submittedData.emailConfirmationSent ||
      isRetryingEmail
    ) {
      return;
    }

    const UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const isUuid = (val: unknown): val is string =>
      typeof val === 'string' && UUID_RE.test(val.trim());

    setIsRetryingEmail(true);
    setEmailRetryNotice('');
    try {
      let sent = false;
      let errMsg = '';
      const registrationId = submittedData.registrationId
        ? String(submittedData.registrationId).trim()
        : '';

      const parseRetryResponse = (data: any) => {
        const duplicatePrevented = Boolean(
          data?.duplicatePrevented ||
            data?.emailConfirmationDuplicatePrevented ||
            data?.alreadySent ||
            data?.duplicate ||
            data?.status === 'duplicate_prevented'
        );
        const isSent =
          data?.emailConfirmationSent === true ||
          data?.sent === true ||
          duplicatePrevented ||
          (data?.success === true &&
            data?.emailConfirmationSent !== false &&
            data?.sent !== false);
        const message = data?.emailError || data?.error || (isSent ? '' : data?.message || '');
        return { isSent, message };
      };

      // Primary: Invoke deployed send-free-webinar-confirmation directly with actual website_submissions.id UUID
      if (isUuid(registrationId)) {
        const { data: edgeData, error: edgeErr } = await supabase.functions.invoke(
          'send-free-webinar-confirmation',
          {
            body: { registrationId },
          }
        );
        if (!edgeErr) {
          const parsed = parseRetryResponse(edgeData);
          if (parsed.isSent) {
            sent = true;
          } else {
            errMsg = parsed.message || 'Confirmation email was not accepted by the email service.';
            console.error('[Retry Confirmation Email] Edge Function returned unsent response:', {
              registrationId,
              response: edgeData,
            });
          }
        } else {
          errMsg = edgeErr?.message || 'Confirmation email request failed.';
          try {
            const ctx = (edgeErr as any)?.context;
            if (ctx && typeof ctx.json === 'function') {
              const errBody = await ctx.json().catch(() => null);
              if (errBody?.emailError || errBody?.error || errBody?.message) {
                errMsg = String(errBody.emailError || errBody.error || errBody.message);
              }
            }
          } catch {
            // keep default errMsg
          }
          console.error('[Retry Confirmation Email] Edge Function invoke error:', {
            registrationId,
            error: errMsg,
            rawError: edgeErr,
          });
        }
      } else {
        console.warn(
          '[Retry Confirmation Email] Valid website_submissions UUID not present on client; attempting server lookup.',
          { receivedRegistrationId: registrationId || null, reference: submittedData.reference || null }
        );
        // Fallback only if valid UUID is unavailable in client state: let server resolve website_submissions.id
        const res = await apiFetch('/api/webinars/retry-confirmation-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reference: submittedData.reference,
            webinarId: submittedData.webinarId || webinarId,
            webinarTitle: submittedData.webinarTitle,
            fullName: submittedData.name,
            email: submittedData.email,
            phone: submittedData.phone,
            date: submittedData.date,
            time: submittedData.time,
            duration: submittedData.duration,
          }),
        });
        const data = await res.json().catch(() => null);
        const parsed = parseRetryResponse(data);
        if (res.ok && parsed.isSent) {
          sent = true;
        } else if (data?.emailConfirmationError || parsed.message) {
          errMsg = data?.emailConfirmationError || parsed.message;
        }
      }

      if (sent) {
        setSubmittedData((prev) =>
          prev
            ? { ...prev, emailConfirmationSent: true, emailConfirmationError: null }
            : prev
        );
        setEmailRetryNotice('Confirmation email sent successfully!');
      } else {
        setEmailRetryNotice(
          errMsg || 'Email delivery is still pending. Your registration is safe — please try again shortly.'
        );
      }
    } catch (retryErr: any) {
      console.error('[Retry Confirmation Email] Exception:', retryErr);
      setEmailRetryNotice('Unable to resend right now. Your registration is saved — please try again.');
    } finally {
      setIsRetryingEmail(false);
    }
  };

  const handleCloseModal = () => {
    setIsSuccess(false);
    setErrors({});
    setServerError('');
    setEmailRetryNotice('');
    setPaymentStage('idle');
    onClose();
  };

  const safeMeetingUrl = getSafeHttpUrl(submittedData?.meetingUrl);
  const safeWhatsappGroupUrl = getSafeHttpUrl(submittedData?.whatsappGroupUrl);
  const safeWhatsappConfirmUrl = getSafeHttpUrl(submittedData?.whatsappConfirmationUrl);
  const safeCalendarUrl = getSafeHttpUrl(submittedData?.calendarUrl);
  const primaryWhatsappUrl = safeWhatsappGroupUrl || safeWhatsappConfirmUrl;

  const submitButtonLabel = () => {
    if (!isSubmitting) {
      return isPaid ? `Book Seat / Pay ${displayPrice}` : 'Register Now';
    }
    if (!isPaid) return 'Confirming Seat...';
    if (paymentStage === 'creating_order') return 'Initiating Payment...';
    if (paymentStage === 'awaiting_payment') return 'Awaiting Payment...';
    if (paymentStage === 'verifying_payment') return 'Verifying Payment...';
    return 'Connecting to Payment...';
  };

  return (
    <div
      id="webinar-register-modal-overlay"
      className="fixed inset-0 z-[10020] flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 overflow-y-auto"
      onClick={handleCloseModal}
      role="dialog"
      aria-modal="true"
      aria-labelledby="webinar-register-title"
    >
      <div
        id="webinar-register-modal-content"
        className="relative my-8 w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 bg-[#072B57] px-6 py-5 text-white">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider ${
                isPaid ? 'bg-orange-500 text-white font-extrabold' : 'bg-emerald-600 text-white'
              }`}>
                <Sparkles className="w-3 h-3" />
                {isPaid ? `PAID • ${displayPrice}` : 'FREE'}
              </span>
            </div>
            <h2 id="webinar-register-title" className="text-lg sm:text-xl font-black tracking-tight text-white">
              {isSuccess ? 'Registration Confirmed' : 'Register for Webinar'}
            </h2>
            <p className="text-xs text-slate-300 leading-snug">
              {isSuccess
                ? 'Your seat has been reserved. See you at the live session!'
                : isPaid
                ? `Fill in your details below to secure your seat for ${displayPrice}.`
                : 'Fill in your details below to secure your free live access.'}
            </p>
          </div>

          <button
            type="button"
            id="btn-close-register-modal"
            onClick={handleCloseModal}
            aria-label="Close modal"
            className="rounded-xl p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#FF6B00]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 sm:p-7 max-h-[82vh] overflow-y-auto">
          {isSuccess && submittedData ? (
            /* ===================================================
               SUCCESS VIEW (Full Confirmation & Workflow Summary)
            =================================================== */
            <div id="webinar-register-success-view" className="text-center py-2 space-y-4">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-8 w-8" />
              </div>

              <div>
                <h3 className="text-xl sm:text-2xl font-black text-[#072B57]">
                  Registration Confirmed!
                </h3>
                <p className="mt-1 text-xs sm:text-sm text-slate-600">
                  Thank you, <span className="font-bold text-[#072B57]">{submittedData.name}</span>! Your seat for the live session is confirmed.
                </p>
              </div>

              {/* Webinar Details Card */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-left space-y-2.5 max-w-md mx-auto">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Confirmed Webinar
                  </span>
                  {submittedData.paymentId && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      <ShieldCheck className="w-3 h-3" />
                      Payment Verified
                    </span>
                  )}
                </div>
                <div className="text-sm font-extrabold text-[#072B57] leading-snug">
                  {submittedData.webinarTitle}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs text-slate-600">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" />
                    <span>{submittedData.date}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#FF6B00] shrink-0" />
                    <span>{submittedData.time}</span>
                  </div>
                  <div className="col-span-2 text-[11px] text-slate-500 flex items-center justify-between">
                    <span>
                      Duration:{' '}
                      <span className="font-semibold text-slate-700">{submittedData.duration}</span>
                    </span>
                    <span className="font-extrabold text-[#072B57]">
                      {isPaid
                        ? `PAID • ${formatInrAmount(submittedData.paidAmount ?? priceValue)}`
                        : 'FREE'}
                    </span>
                  </div>
                </div>

                {(submittedData.reference || submittedData.paymentId) && (
                  <div className="pt-2 border-t border-slate-200 space-y-1 text-[11px] text-slate-500">
                    {submittedData.reference && (
                      <div className="flex items-center justify-between gap-2">
                        <span>Reference ID</span>
                        <span className="font-mono font-bold text-[#072B57]">
                          {submittedData.reference}
                        </span>
                      </div>
                    )}
                    {submittedData.paymentId && (
                      <div className="flex items-center justify-between gap-2">
                        <span>Payment ID</span>
                        <span className="font-mono font-semibold text-slate-700">
                          {submittedData.paymentId}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 7-Stage Confirmation & Reminder Status */}
              <div className="rounded-xl bg-white border border-slate-200 p-3.5 text-left space-y-2 max-w-md mx-auto">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  What Happens Next
                </div>
                <div className="space-y-1.5 text-xs text-slate-600">
                  <div className="flex items-start gap-2">
                    <Mail
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        submittedData.emailConfirmationSent ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    />
                    <div className="space-y-1">
                      <span>
                        {submittedData.emailConfirmationSent
                          ? 'Confirmation email sent to '
                          : 'Confirmation email pending for '}
                        <span className="font-semibold text-[#072B57]">{submittedData.email}</span>
                      </span>
                      {!submittedData.emailConfirmationSent && submittedData.isFree && (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            onClick={handleRetryFreeConfirmationEmail}
                            disabled={isRetryingEmail}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 px-2.5 py-1 text-[11px] font-bold text-amber-900 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            {isRetryingEmail ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Sending Confirmation Email...</span>
                              </>
                            ) : (
                              <span>Retry Confirmation Email</span>
                            )}
                          </button>
                        </div>
                      )}
                      {emailRetryNotice && (
                        <p className="text-[11px] font-medium text-slate-600">{emailRetryNotice}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>
                      WhatsApp joining updates ready for{' '}
                      <span className="font-semibold text-[#072B57]">{submittedData.phone}</span>
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <Bell className="w-3.5 h-3.5 text-[#FF6B00] shrink-0 mt-0.5" />
                    <span>
                      Automated reminders (24h, 1h &amp; 15m before start) and post-webinar follow-up resources{' '}
                      {submittedData.remindersScheduled ? 'scheduled' : 'available'}.
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              {(primaryWhatsappUrl || safeCalendarUrl || safeMeetingUrl) && (
                <div className="flex flex-wrap items-center justify-center gap-2 max-w-md mx-auto pt-1">
                  {primaryWhatsappUrl && (
                    <a
                      href={primaryWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2.5 text-xs font-bold text-white transition-colors shadow-xs"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>{safeWhatsappGroupUrl ? 'Join WhatsApp Group' : 'Confirm on WhatsApp'}</span>
                    </a>
                  )}
                  {safeCalendarUrl && (
                    <a
                      href={safeCalendarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 px-3.5 py-2.5 text-xs font-bold text-[#072B57] transition-colors"
                    >
                      <Calendar className="w-3.5 h-3.5 text-[#FF6B00]" />
                      <span>Add to Calendar</span>
                    </a>
                  )}
                  {safeMeetingUrl && (
                    <a
                      href={safeMeetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF6B00] hover:bg-[#e05f00] px-3.5 py-2.5 text-xs font-bold text-white transition-colors shadow-xs"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>Join Live Room</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              <div className="pt-1">
                <button
                  type="button"
                  id="btn-close-register-success"
                  onClick={handleCloseModal}
                  className="inline-flex items-center justify-center rounded-xl bg-[#072B57] px-8 py-3 text-xs sm:text-sm font-bold text-white transition-all hover:bg-[#0c3c78] cursor-pointer shadow-sm active:scale-98"
                >
                  Explore More Webinars
                </button>
              </div>
            </div>
          ) : (
            /* ===================================================
               REGISTRATION FORM
            =================================================== */
            <form onSubmit={handleSubmit} className="space-y-4" noValidate autoComplete="off">
              {/* Trap browser autofill heuristics */}
              <input type="text" name="chrome_autofill_trap_1" style={{ display: 'none' }} tabIndex={-1} autoComplete="off" />
              <input type="email" name="chrome_autofill_trap_2" style={{ display: 'none' }} tabIndex={-1} autoComplete="off" />
              <input type="tel" name="chrome_autofill_trap_3" style={{ display: 'none' }} tabIndex={-1} autoComplete="off" />
              {serverError && (
                <div
                  id="webinar-register-server-error"
                  className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs font-medium leading-relaxed">
                    {serverError}
                  </div>
                </div>
              )}

              {Object.keys(errors).length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="text-xs font-medium leading-relaxed">
                    Please correct the highlighted fields below.
                  </div>
                </div>
              )}

              {/* 1. Selected Webinar (Pre-filled automatically) */}
              <div>
                <label
                  htmlFor="register-webinar-prefilled"
                  className="block text-xs font-bold text-[#072B57] uppercase tracking-wider mb-1.5"
                >
                  Selected Webinar
                </label>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <p
                        id="register-webinar-prefilled"
                        className="text-xs sm:text-sm font-extrabold text-[#072B57] leading-snug"
                      >
                        {webinarTitle}
                      </p>
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-slate-500 flex-wrap">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>{webinarDate}</span>
                        </span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span>{webinarTime} ({webinarDuration})</span>
                        </span>
                      </div>
                    </div>
                    <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider ${
                      isPaid
                        ? 'bg-orange-50 text-[#FF6B00] border border-orange-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}>
                      {isPaid ? `PAID • ${displayPrice}` : 'FREE'}
                    </span>
                  </div>
                </div>
              </div>

              {/* 2. Full Name */}
              <div>
                <label
                  htmlFor="cbm-reg-fullname"
                  className="block text-xs font-bold text-[#072B57] uppercase tracking-wider mb-1.5"
                >
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  id="cbm-reg-fullname"
                  name="cbm_student_name"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  autoCapitalize="words"
                  spellCheck={false}
                  data-lpignore="true"
                  data-form-type="other"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: '' }));
                    if (serverError) setServerError('');
                  }}
                  disabled={isSubmitting}
                  className={`w-full px-4 py-2.5 sm:py-3 rounded-xl border text-xs sm:text-sm text-[#072B57] placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-all [text-decoration:none] ${
                    errors.fullName
                      ? 'border-rose-300 ring-1 ring-rose-300 bg-rose-50/20'
                      : 'border-slate-300 focus:ring-[#FF6B00] focus:border-[#FF6B00]'
                  }`}
                />
                {errors.fullName && (
                  <p className="text-xs text-rose-600 mt-1 font-medium">{errors.fullName}</p>
                )}
              </div>

              {/* 3. Email Address */}
              <div>
                <label
                  htmlFor="cbm-reg-email"
                  className="block text-xs font-bold text-[#072B57] uppercase tracking-wider mb-1.5"
                >
                  Email Address <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  inputMode="email"
                  id="cbm-reg-email"
                  name="cbm_student_email"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  data-form-type="other"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                    if (serverError) setServerError('');
                  }}
                  disabled={isSubmitting}
                  className={`w-full px-4 py-2.5 sm:py-3 rounded-xl border text-xs sm:text-sm text-[#072B57] placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-all [text-decoration:none] ${
                    errors.email
                      ? 'border-rose-300 ring-1 ring-rose-300 bg-rose-50/20'
                      : 'border-slate-300 focus:ring-[#FF6B00] focus:border-[#FF6B00]'
                  }`}
                />
                {errors.email && (
                  <p className="text-xs text-rose-600 mt-1 font-medium">{errors.email}</p>
                )}
              </div>

              {/* 4. Phone/WhatsApp Number */}
              <div>
                <label
                  htmlFor="cbm-reg-phone"
                  className="block text-xs font-bold text-[#072B57] uppercase tracking-wider mb-1.5"
                >
                  Phone/WhatsApp Number <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  inputMode="tel"
                  id="cbm-reg-phone"
                  name="cbm_student_phone"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  data-form-type="other"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    if (errors.phone) setErrors((prev) => ({ ...prev, phone: '' }));
                    if (serverError) setServerError('');
                  }}
                  disabled={isSubmitting}
                  className={`w-full px-4 py-2.5 sm:py-3 rounded-xl border text-xs sm:text-sm text-[#072B57] placeholder:text-slate-400 focus:outline-none focus:ring-2 transition-all [text-decoration:none] ${
                    errors.phone
                      ? 'border-rose-300 ring-1 ring-rose-300 bg-rose-50/20'
                      : 'border-slate-300 focus:ring-[#FF6B00] focus:border-[#FF6B00]'
                  }`}
                />
                {errors.phone && (
                  <p className="text-xs text-rose-600 mt-1 font-medium">{errors.phone}</p>
                )}
              </div>

              {/* 5. Email & WhatsApp Confirmation / Reminder Preferences */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 space-y-2">
                <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={emailRemindersConsent}
                    onChange={(e) => setEmailRemindersConsent(e.target.checked)}
                    disabled={isSubmitting}
                    className="mt-0.5 rounded border-slate-300 text-[#FF6B00] focus:ring-[#FF6B00]"
                  />
                  <span>
                    Send registration confirmation, automated reminders (24h, 1h, 15m), and post-webinar follow-up by Email
                  </span>
                </label>
                <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={whatsappUpdatesConsent}
                    onChange={(e) => setWhatsappUpdatesConsent(e.target.checked)}
                    disabled={isSubmitting}
                    className="mt-0.5 rounded border-slate-300 text-[#FF6B00] focus:ring-[#FF6B00]"
                  />
                  <span>
                    Send joining link &amp; session updates on WhatsApp
                  </span>
                </label>
              </div>

              {/* Clear "Register Now" Submit Button */}
              <div className="pt-1">
                <button
                  type="submit"
                  id="btn-register-now"
                  disabled={isSubmitting}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#FF6B00] py-3.5 text-xs sm:text-sm font-bold text-white transition-all hover:bg-[#e05f00] disabled:bg-slate-300 disabled:cursor-not-allowed cursor-pointer shadow-md active:scale-98"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>{submitButtonLabel()}</span>
                    </>
                  ) : (
                    <span>{submitButtonLabel()}</span>
                  )}
                </button>
              </div>

              <p className="text-center text-[11px] text-slate-400">
                {isPaid
                  ? `Official Live Masterclass (${displayPrice}) • Verified payment confirmation, reminders & joining details sent via Email & WhatsApp.`
                  : '100% Free Live Session • Confirmation, reminders & joining details sent via Email & WhatsApp.'}
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
