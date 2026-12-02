import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ChevronLeft, ChevronRight, X, Image as ImageIcon } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { SMOOTH_EASE_OUT, VIEWPORT_ONCE } from '../lib/animations';
import { useSiteMedia } from '../context/SiteMediaContext';
import { useScrollLock } from '../utils/useScrollLock';

export interface GoogleReviewSlot {
  id: string;
  slotId: string;
  label: string;
}

/**
 * 8 persistent Supabase Site Media slots for actual uploaded Google Review screenshots.
 * Managed in Admin Panel -> Images & Banners -> Home Page.
 */
export const GOOGLE_REVIEW_SLOTS: GoogleReviewSlot[] = [
  { id: 'google-review-1', slotId: 'home-10-testimonial-1', label: 'Google Review 1' },
  { id: 'google-review-2', slotId: 'home-11-testimonial-2', label: 'Google Review 2' },
  { id: 'google-review-3', slotId: 'home-12-testimonial-3', label: 'Google Review 3' },
  { id: 'google-review-4', slotId: 'home-13-testimonial-4', label: 'Google Review 4' },
  { id: 'google-review-5', slotId: 'home-14-testimonial-5', label: 'Google Review 5' },
  { id: 'google-review-6', slotId: 'home-15-testimonial-6', label: 'Google Review 6' },
  { id: 'google-review-7', slotId: 'home-16-testimonial-7', label: 'Google Review 7' },
  { id: 'google-review-8', slotId: 'home-17-testimonial-8', label: 'Google Review 8' },
];

interface ResolvedReviewItem extends GoogleReviewSlot {
  imageUrl: string;
}

const ReviewScreenshotCard: React.FC<{
  item: ResolvedReviewItem;
  onInspect?: () => void;
}> = ({ item, onInspect }) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [item.imageUrl]);

  const hasImage = Boolean(item.imageUrl) && !imgError;

  const cardInner = (
    <div className="w-full h-full flex items-center justify-center p-3 sm:p-4 bg-white overflow-hidden">
      {hasImage ? (
        <img
          src={item.imageUrl}
          alt={`Student Google review screenshot — ${item.label}`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="max-w-full max-h-full w-auto h-auto object-contain block select-none"
        />
      ) : (
        <div className="flex flex-col items-center justify-center text-center px-4 text-slate-400">
          <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center mb-3">
            <ImageIcon className="w-5 h-5 text-slate-300" />
          </div>
          <span className="text-xs font-semibold text-slate-500">
            {item.label}
          </span>
          <span className="text-[11px] text-slate-400 mt-1">
            Upload Google review screenshot in Admin Panel
          </span>
        </div>
      )}
    </div>
  );

  if (hasImage && onInspect) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label={`View full ${item.label} screenshot`}
        className="w-full h-[300px] sm:h-[320px] lg:h-[340px] bg-white rounded-[16px] border border-[#E5E7EB] shadow-[0_2px_10px_rgba(7,43,87,0.05)] hover:shadow-[0_8px_22px_rgba(7,43,87,0.09)] hover:border-slate-300 transition-all duration-200 overflow-hidden block cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] focus-visible:ring-offset-2"
      >
        {cardInner}
      </button>
    );
  }

  return (
    <article
      id={item.id}
      className="w-full h-[300px] sm:h-[320px] lg:h-[340px] bg-white rounded-[16px] border border-[#E5E7EB] shadow-[0_2px_10px_rgba(7,43,87,0.05)] overflow-hidden"
    >
      {cardInner}
    </article>
  );
};

export const Testimonials: React.FC = () => {
  const shouldReduceMotion = useReducedMotion();
  const { getImageUrl, hasOverride } = useSiteMedia();

  const uploadedReviews = useMemo<ResolvedReviewItem[]>(() => {
    return GOOGLE_REVIEW_SLOTS.filter((slot) => hasOverride(slot.slotId))
      .map((slot) => ({
        ...slot,
        imageUrl: getImageUrl(slot.slotId, ''),
      }))
      .filter((item) => Boolean(item.imageUrl));
  }, [getImageUrl, hasOverride]);

  const displayItems = useMemo<ResolvedReviewItem[]>(() => {
    if (uploadedReviews.length > 0) {
      return uploadedReviews;
    }
    // Show 3 uniform empty frames ready for Google review screenshot uploads (no fabricated text)
    return GOOGLE_REVIEW_SLOTS.slice(0, 3).map((slot) => ({
      ...slot,
      imageUrl: '',
    }));
  }, [uploadedReviews]);

  // Responsive visible count: Desktop = 3, Tablet = 2, Mobile = 1
  const [visibleCount, setVisibleCount] = useState<number>(3);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  useScrollLock(lightboxIndex !== null);

  // Touch tracking for mobile swipe
  const touchStartX = useRef<number | null>(null);
  const touchDeltaX = useRef<number>(0);

  useEffect(() => {
    const updateVisibleCount = () => {
      if (typeof window === 'undefined') return;
      if (window.innerWidth >= 1024) {
        setVisibleCount(3);
      } else if (window.innerWidth >= 640) {
        setVisibleCount(2);
      } else {
        setVisibleCount(1);
      }
    };

    updateVisibleCount();
    window.addEventListener('resize', updateVisibleCount);
    return () => window.removeEventListener('resize', updateVisibleCount);
  }, []);

  const totalItems = displayItems.length;
  const canSlide = totalItems > visibleCount;
  const maxIndex = Math.max(0, totalItems - visibleCount);

  // Clamp index if item count or viewport changes
  useEffect(() => {
    setCurrentIndex((prev) => Math.min(prev, maxIndex));
  }, [maxIndex]);

  const handleNext = useCallback(() => {
    if (!canSlide) return;
    setCurrentIndex((prev) => (prev >= maxIndex ? 0 : prev + 1));
  }, [canSlide, maxIndex]);

  const handlePrev = useCallback(() => {
    if (!canSlide) return;
    setCurrentIndex((prev) => (prev <= 0 ? maxIndex : prev - 1));
  }, [canSlide, maxIndex]);

  // Gentle auto-slide when there are more screenshots than visible slots
  useEffect(() => {
    if (!canSlide || isPaused || shouldReduceMotion || lightboxIndex !== null) return;

    const timer = window.setInterval(() => {
      handleNext();
    }, 5000);

    return () => window.clearInterval(timer);
  }, [canSlide, isPaused, shouldReduceMotion, lightboxIndex, handleNext]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (lightboxIndex === null || uploadedReviews.length === 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight') {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev + 1) % uploadedReviews.length
        );
      } else if (e.key === 'ArrowLeft') {
        setLightboxIndex((prev) =>
          prev === null
            ? null
            : (prev - 1 + uploadedReviews.length) % uploadedReviews.length
        );
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxIndex, uploadedReviews.length]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchDeltaX.current = 0;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartX.current !== null) {
      touchDeltaX.current = e.touches[0].clientX - touchStartX.current;
    }
  };

  const handleTouchEnd = () => {
    if (touchStartX.current !== null && canSlide) {
      if (touchDeltaX.current > 45) {
        handlePrev();
      } else if (touchDeltaX.current < -45) {
        handleNext();
      }
    }
    touchStartX.current = null;
    touchDeltaX.current = 0;
  };

  const totalPositions = maxIndex + 1;
  const activeLightboxItem =
    lightboxIndex !== null ? uploadedReviews[lightboxIndex] || null : null;

  return (
    <section
      id="testimonials"
      aria-labelledby="testimonials-heading"
      className="w-full bg-[#F8FAFC] py-[44px] sm:py-[52px] lg:py-[60px] border-b border-[#E5E7EB] overflow-hidden"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={VIEWPORT_ONCE}
          transition={{ duration: 0.4, ease: SMOOTH_EASE_OUT }}
          className="text-center max-w-2xl mx-auto mb-7 sm:mb-8"
        >
          <h2
            id="testimonials-heading"
            className="text-2xl sm:text-3xl font-extrabold text-[#072B57] tracking-tight"
          >
            Hear It From Our Students
          </h2>
        </motion.div>

        {/* Uniform Fixed-Size Google Review Screenshot Cards Container */}
        <div
          className="relative max-w-[1140px] mx-auto"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
        >
          {/* Desktop / Tablet Previous Button */}
          {canSlide && (
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Previous student reviews"
              className="hidden sm:flex absolute -left-4 lg:-left-5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 lg:w-10 lg:h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
            >
              <ChevronLeft className="w-4.5 h-4.5 stroke-[2.2]" />
            </button>
          )}

          {/* Viewport */}
          <div
            className="overflow-hidden w-full py-1"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            {/* Track with equal card widths and equal horizontal spacing */}
            <div
              className={`flex items-stretch ${!canSlide ? 'justify-center' : ''}`}
              style={{
                transform: canSlide
                  ? `translateX(-${currentIndex * (100 / visibleCount)}%)`
                  : 'none',
                transition: 'transform 450ms cubic-bezier(0.25, 1, 0.5, 1)',
              }}
            >
              {displayItems.map((item, idx) => (
                <div
                  key={item.id}
                  style={{
                    width: `${100 / visibleCount}%`,
                    flexShrink: 0,
                  }}
                  className="px-2.5 sm:px-3"
                >
                  <ReviewScreenshotCard
                    item={item}
                    onInspect={
                      item.imageUrl
                        ? () => setLightboxIndex(idx)
                        : undefined
                    }
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Desktop / Tablet Next Button */}
          {canSlide && (
            <button
              type="button"
              onClick={handleNext}
              aria-label="Next student reviews"
              className="hidden sm:flex absolute -right-4 lg:-right-5 top-1/2 -translate-y-1/2 z-20 w-9 h-9 lg:w-10 lg:h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
            >
              <ChevronRight className="w-4.5 h-4.5 stroke-[2.2]" />
            </button>
          )}
        </div>

        {/* Bottom Navigation Controls & Pagination Dots */}
        {canSlide && (
          <div className="flex items-center justify-center gap-3 mt-5 sm:mt-6">
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Previous review slide"
              className="sm:hidden flex w-8 h-8 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:text-[#FF6B00] hover:border-[#FF6B00] items-center justify-center shadow-xs transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 stroke-[2.2]" />
            </button>

            <div
              className="flex items-center gap-1.5"
              role="tablist"
              aria-label="Student reviews pagination"
            >
              {Array.from({ length: totalPositions }).map((_, dotIndex) => {
                const isActive = currentIndex === dotIndex;
                return (
                  <button
                    key={dotIndex}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Go to review slide ${dotIndex + 1}`}
                    onClick={() => setCurrentIndex(dotIndex)}
                    className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                      isActive
                        ? 'w-5 bg-[#FF6B00]'
                        : 'w-2 bg-slate-300 hover:bg-slate-400'
                    }`}
                  />
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleNext}
              aria-label="Next review slide"
              className="sm:hidden flex w-8 h-8 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:text-[#FF6B00] hover:border-[#FF6B00] items-center justify-center shadow-xs transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4 stroke-[2.2]" />
            </button>
          </div>
        )}
      </div>

      {/* Full-Resolution Screenshot Lightbox */}
      {activeLightboxItem && lightboxIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Full view of ${activeLightboxItem.label}`}
          onClick={() => setLightboxIndex(null)}
          className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between">
              <span className="text-xs font-bold text-[#072B57]">
                {activeLightboxItem.label} ({lightboxIndex + 1} / {uploadedReviews.length})
              </span>
              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                aria-label="Close review preview"
                className="w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative bg-white p-4 sm:p-6 flex items-center justify-center min-h-[320px] max-h-[78vh]">
              {uploadedReviews.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex(
                      (lightboxIndex - 1 + uploadedReviews.length) %
                        uploadedReviews.length
                    )
                  }
                  aria-label="Previous screenshot"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 border border-slate-200 text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] shadow-sm flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <img
                src={activeLightboxItem.imageUrl}
                alt={`Full student Google review screenshot — ${activeLightboxItem.label}`}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[68vh] w-auto h-auto object-contain rounded-lg"
              />

              {uploadedReviews.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((lightboxIndex + 1) % uploadedReviews.length)
                  }
                  aria-label="Next screenshot"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/95 border border-slate-200 text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] shadow-sm flex items-center justify-center transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
