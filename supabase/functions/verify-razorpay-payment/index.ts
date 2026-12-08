// Supabase Edge Function: verify-razorpay-payment
// Uses the existing RAZORPAY_KEY_SECRET (and optional RAZORPAY_KEY_ID) already stored in Supabase Secrets.
// Deploy with: supabase functions deploy verify-razorpay-payment --no-verify-jwt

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

    if (!keySecret) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          message: 'Payment verification secret is not configured.',
        },
        503
      );
    }

    const body = await req.json().catch(() => null);
    const orderId = typeof body?.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
    const paymentId =
      typeof body?.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
    const signature =
      typeof body?.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

    if (!orderId || !paymentId || !signature) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          message: 'Missing required payment verification parameters.',
        },
        400
      );
    }

    // 1. Cryptographic HMAC-SHA256 verification (order_id|payment_id)
    const expectedSignature = await computeHmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
    if (!timingSafeEqualHex(expectedSignature, signature.toLowerCase())) {
      return jsonResponse(
        {
          success: false,
          verified: false,
          message: 'Invalid payment signature.',
        },
        400
      );
    }

    // 2. Cross-check captured/authorized status and amount directly with Razorpay API when keyId is present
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
            message: 'Unable to confirm payment record with payment gateway.',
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
            message: 'Payment does not match the created order.',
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
            message: `Payment is not completed (status: ${status || 'unknown'}).`,
          },
          400
        );
      }

      if (typeof paymentRecord?.amount === 'number' && Number.isFinite(paymentRecord.amount)) {
        paidAmountPaise = paymentRecord.amount;
      }
    }

    return jsonResponse({
      success: true,
      verified: true,
      orderId,
      paymentId,
      ...(typeof paidAmountPaise === 'number' ? { amount: paidAmountPaise } : {}),
    });
  } catch (err: any) {
    console.error('[verify-razorpay-payment] Error:', err?.message || err);
    return jsonResponse(
      {
        success: false,
        verified: false,
        message: 'Payment verification failed due to an internal error.',
      },
      500
    );
  }
});
