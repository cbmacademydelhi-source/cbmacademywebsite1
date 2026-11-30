/**
 * Shared Webinar Pricing Helpers
 * Always resolves the exact price configured by the administrator with zero hardcoded fallback amounts.
 */

export function parseWebinarPrice(rawPrice: number | string | null | undefined): number {
  if (typeof rawPrice === 'number') {
    return Number.isFinite(rawPrice) && rawPrice > 0
      ? Math.round(rawPrice * 100) / 100
      : 0;
  }

  if (typeof rawPrice === 'string') {
    const trimmed = rawPrice.trim();
    if (!trimmed || /^free$/i.test(trimmed)) {
      return 0;
    }
    const cleaned = trimmed.replace(/[^0-9.]/g, '');
    if (!cleaned) {
      return 0;
    }
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.round(parsed * 100) / 100
      : 0;
  }

  return 0;
}

export function formatInrAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 'FREE';
  }
  const rounded = Math.round(amount * 100) / 100;
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `₹${formatted}`;
}

export interface ResolvedWebinarPricing {
  priceValue: number;
  amountInPaise: number;
  isPaid: boolean;
  isFree: boolean;
  formattedAmount: string;
  badgeText: string;
}

export function resolveWebinarPricing(
  webinar?: { price?: number | string | null; type?: string | null } | null
): ResolvedWebinarPricing {
  const priceValue = parseWebinarPrice(webinar?.price);
  const isPaid = priceValue > 0;
  const isFree = !isPaid;
  const amountInPaise = isPaid ? Math.round(priceValue * 100) : 0;
  const formattedAmount = isPaid ? formatInrAmount(priceValue) : 'FREE';
  const badgeText = isPaid ? `PAID • ${formattedAmount}` : 'FREE';

  return {
    priceValue,
    amountInPaise,
    isPaid,
    isFree,
    formattedAmount,
    badgeText,
  };
}
