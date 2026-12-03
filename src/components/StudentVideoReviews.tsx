import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Play,
  ChevronLeft,
  ChevronRight,
  X,
  Film,
  AlertCircle,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { SMOOTH_EASE_OUT, VIEWPORT_ONCE } from '../lib/animations';
import {
  AdminTestimonial,
  fetchPublicTestimonialsWithMeta,
  subscribeToTestimonialChanges,
  TESTIMONIALS_UPDATE_EVENT,
  TESTIMONIALS_STORAGE_SYNC_KEY,
  isValidImageKitVideoUrl,
  isSafeTestimonialThumbnailUrl,
  buildImageKitAutoThumbnailUrl,
} from '../services/adminService';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function resolvePosterUrl(testimonial: AdminTestimonial): string {
  if (testimonial.thumbnail_url && isSafeTestimonialThumbnailUrl(testimonial.thumbnail_url)) {
    return testimonial.thumbnail_url;
  }
  return buildImageKitAutoThumbnailUrl(testimonial.video_url);
}

interface VideoReviewCardProps {
  testimonial: AdminTestimonial;
  isPlaying: boolean;
  onRequestPlay: (id: string) => void;
  onStopPlay: (id: string) => void;
  registerVideoRef: (id: string, el: HTMLVideoElement | null) => void;
}

const VideoReviewCard: React.FC<VideoReviewCardProps> = ({
  testimonial,
  isPlaying,
  onRequestPlay,
  onStopPlay,
  registerVideoRef,
}) => {
  const [imgError, setImgError] = useState(false);
  const [videoError, setVideoError] = useState(false);

  const posterUrl = resolvePosterUrl(testimonial);
  const initials = getInitials(testimonial.student_name);

  useEffect(() => {
    setImgError(false);
  }, [posterUrl]);

  useEffect(() => {
    if (!isPlaying) {
      setVideoError(false);
    }
  }, [isPlaying, testimonial.video_url]);

  return (
    <div className="group w-full text-center rounded-[20px]">
      {/* Vertical 9:16 Video Frame */}
      <div className="relative w-full aspect-[9/16] rounded-[18px] sm:rounded-[20px] overflow-hidden bg-slate-900 shadow-[0_2px_10px_rgba(7,43,87,0.08)] group-hover:shadow-[0_10px_24px_rgba(7,43,87,0.14)] transition-shadow duration-200">
        {isPlaying ? (
          <div className="relative w-full h-full bg-slate-950 flex items-center justify-center">
            {videoError ? (
              <div className="p-4 text-center text-white/90 space-y-2">
                <AlertCircle className="w-6 h-6 text-[#FF6B00] mx-auto" />
                <p className="text-xs font-semibold">Video unavailable</p>
                <button
                  type="button"
                  onClick={() => onStopPlay(testimonial.id)}
                  className="px-3 py-1 text-[11px] font-semibold bg-white/15 hover:bg-white/25 rounded-full text-white transition cursor-pointer"
                >
                  Back to preview
                </button>
              </div>
            ) : (
              <video
                ref={(el) => registerVideoRef(testimonial.id, el)}
                src={testimonial.video_url}
                poster={posterUrl || undefined}
                controls
                autoPlay
                playsInline
                preload="metadata"
                onPlay={() => onRequestPlay(testimonial.id)}
                onEnded={() => onStopPlay(testimonial.id)}
                onError={() => setVideoError(true)}
                className="w-full h-full object-cover bg-black"
              />
            )}

            {/* Close Active Video Button */}
            <button
              type="button"
              onClick={() => onStopPlay(testimonial.id)}
              aria-label={`Close video review from ${testimonial.student_name}`}
              className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onRequestPlay(testimonial.id)}
            aria-label={`Play video review from ${testimonial.student_name}, ${testimonial.designation}`}
            className="relative block w-full h-full text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] focus-visible:ring-inset rounded-[18px] sm:rounded-[20px] cursor-pointer"
          >
            {posterUrl && !imgError ? (
              <img
                src={posterUrl}
                alt={`${testimonial.student_name} — CBM Academy student video testimonial`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover object-top transition-transform duration-300 ease-out group-hover:scale-[1.03]"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#072B57] to-[#0E4380] text-white p-4">
                <span className="text-2xl font-extrabold tracking-wide opacity-90">
                  {initials}
                </span>
                <span className="text-xs text-white/75 mt-1 line-clamp-2">
                  {testimonial.designation}
                </span>
              </div>
            )}

            {/* Subtle Dark Contrast Layer */}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-black/15 group-hover:bg-black/25 transition-colors duration-200"
            />

            {/* Centered Translucent Play Button */}
            <div
              aria-hidden="true"
              className="absolute inset-0 flex items-center justify-center"
            >
              <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-black/45 backdrop-blur-[2px] border border-white/25 flex items-center justify-center shadow-md transition-all duration-200 group-hover:scale-110 group-hover:bg-[#FF6B00]/90 group-hover:border-[#FF6B00]">
                <Play className="w-5 h-5 sm:w-6 sm:h-6 text-white fill-white ml-0.5" />
              </span>
            </div>
          </button>
        )}
      </div>

      {/* Student Name & Designation Below Card */}
      <div className="mt-2.5 sm:mt-3 px-1">
        <h3 className="text-[15px] sm:text-base font-bold text-[#072B57] leading-snug truncate">
          {testimonial.student_name}
        </h3>
        <p className="text-xs sm:text-[13px] text-slate-500 leading-tight mt-0.5 truncate">
          {testimonial.designation}
        </p>
      </div>
    </div>
  );
};

export const StudentVideoReviews: React.FC = () => {
  const shouldReduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  const [testimonials, setTestimonials] = useState<AdminTestimonial[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeDot, setActiveDot] = useState(0);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const loadTestimonials = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setLoading(true);
    }
    try {
      const { testimonials: liveItems } = await fetchPublicTestimonialsWithMeta();
      const activeOnly = liveItems
        .filter((item) => item.is_active && isValidImageKitVideoUrl(item.video_url))
        .sort((a, b) => {
          if (a.display_order !== b.display_order) {
            return a.display_order - b.display_order;
          }
          const aTime = a.created_at ? new Date(a.created_at).getTime() : 0;
          const bTime = b.created_at ? new Date(b.created_at).getTime() : 0;
          return bTime - aTime;
        });

      setTestimonials(activeOnly);
      setActiveDot((prev) =>
        activeOnly.length === 0 ? 0 : Math.min(prev, activeOnly.length - 1)
      );
      setPlayingId((prev) =>
        prev && activeOnly.some((item) => item.id === prev) ? prev : null
      );
    } finally {
      if (isInitial) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadTestimonials(true);

    const unsubscribeRealtime = subscribeToTestimonialChanges(() => {
      loadTestimonials(false);
    });

    const handleLocalUpdate = () => {
      loadTestimonials(false);
    };

    const handleFocus = () => {
      loadTestimonials(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadTestimonials(false);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === TESTIMONIALS_STORAGE_SYNC_KEY) {
        loadTestimonials(false);
      }
    };

    window.addEventListener(TESTIMONIALS_UPDATE_EVENT, handleLocalUpdate);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      unsubscribeRealtime();
      window.removeEventListener(TESTIMONIALS_UPDATE_EVENT, handleLocalUpdate);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadTestimonials]);

  const registerVideoRef = useCallback((id: string, el: HTMLVideoElement | null) => {
    if (el) {
      videoRefs.current[id] = el;
    } else {
      delete videoRefs.current[id];
    }
  }, []);

  const pauseAllVideosExcept = useCallback((keepId: string | null) => {
    Object.keys(videoRefs.current).forEach((id) => {
      const videoEl = videoRefs.current[id];
      if (id !== keepId && videoEl && !videoEl.paused) {
        videoEl.pause();
      }
    });
  }, []);

  const handleRequestPlay = useCallback(
    (id: string) => {
      pauseAllVideosExcept(id);
      setPlayingId(id);
    },
    [pauseAllVideosExcept]
  );

  const handleStopPlay = useCallback((id: string) => {
    const videoEl = videoRefs.current[id];
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
    }
    setPlayingId((prev) => (prev === id ? null : prev));
  }, []);

  const scrollToCard = useCallback(
    (index: number) => {
      if (testimonials.length === 0) return;
      const clamped = Math.max(0, Math.min(testimonials.length - 1, index));
      setActiveDot(clamped);

      const container = scrollRef.current;
      const card = cardRefs.current[clamped];
      if (container && card) {
        const targetLeft = card.offsetLeft - container.offsetLeft;
        container.scrollTo({
          left: targetLeft,
          behavior: 'smooth',
        });
      }
    },
    [testimonials.length]
  );

  const handlePrev = useCallback(() => {
    if (testimonials.length <= 1) return;
    const nextIdx = activeDot <= 0 ? testimonials.length - 1 : activeDot - 1;
    scrollToCard(nextIdx);
  }, [activeDot, scrollToCard, testimonials.length]);

  const handleNext = useCallback(() => {
    if (testimonials.length <= 1) return;
    const nextIdx = activeDot >= testimonials.length - 1 ? 0 : activeDot + 1;
    scrollToCard(nextIdx);
  }, [activeDot, scrollToCard, testimonials.length]);

  // Sync active pagination dot when user swipes/scrolls horizontally
  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container || testimonials.length === 0) return;

    const scrollLeft = container.scrollLeft;
    let closestIdx = 0;
    let smallestDist = Number.POSITIVE_INFINITY;

    cardRefs.current.slice(0, testimonials.length).forEach((card, idx) => {
      if (!card) return;
      const dist = Math.abs(card.offsetLeft - container.offsetLeft - scrollLeft);
      if (dist < smallestDist) {
        smallestDist = dist;
        closestIdx = idx;
      }
    });

    setActiveDot(closestIdx);
  }, [testimonials.length]);

  const showNavigation = !loading && testimonials.length > 1;

  return (
    <section
      id="video-reviews"
      aria-labelledby="video-reviews-heading"
      className="w-full bg-white py-[48px] sm:py-[56px] lg:py-[64px] border-b border-[#E5E7EB] overflow-hidden"
    >
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8">
        {/* Centered Two-Line Heading Matching Reference Composition */}
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={VIEWPORT_ONCE}
          transition={{ duration: 0.4, ease: SMOOTH_EASE_OUT }}
          className="text-center max-w-xl mx-auto mb-7 sm:mb-9"
        >
          <h2
            id="video-reviews-heading"
            className="text-[26px] sm:text-3xl lg:text-[34px] tracking-tight leading-[1.2] text-balance"
          >
            <span className="block font-medium text-[#072B57]">
              Video Reviews from
            </span>
            <span className="block font-extrabold text-[#FF6B00] mt-0.5">
              Our Students!
            </span>
          </h2>
        </motion.div>

        {/* Loading State */}
        {loading ? (
          <div
            className="relative max-w-[1140px] mx-auto"
            aria-busy="true"
            aria-label="Loading student video testimonials"
          >
            <div className="flex items-start gap-3.5 sm:gap-5 overflow-hidden pb-2 px-0.5">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="shrink-0 w-[44%] min-w-[152px] sm:w-[216px] md:w-[232px] lg:w-[258px]"
                >
                  <div className="w-full aspect-[9/16] rounded-[18px] sm:rounded-[20px] bg-slate-100 animate-pulse" />
                  <div className="mt-2.5 sm:mt-3 px-1 flex flex-col items-center gap-1.5">
                    <div className="h-4 w-24 rounded bg-slate-200/80 animate-pulse" />
                    <div className="h-3 w-32 rounded bg-slate-100 animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : testimonials.length === 0 ? (
          /* Empty State */
          <div className="max-w-lg mx-auto rounded-2xl border border-slate-200 bg-slate-50/70 px-6 py-10 text-center">
            <div className="w-11 h-11 rounded-full bg-orange-50 text-[#FF6B00] flex items-center justify-center mx-auto mb-3">
              <Film className="w-5 h-5" />
            </div>
            <h3 className="text-base font-bold text-[#072B57]">
              Student Video Stories Coming Soon
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-1.5 leading-relaxed">
              Verified student video testimonials published by CBM Academy will appear here automatically.
            </p>
          </div>
        ) : (
          <>
            {/* Horizontal Portrait Video Cards Carousel */}
            <div className="relative max-w-[1140px] mx-auto">
              {/* Desktop / Tablet Previous Button */}
              {showNavigation && (
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="Previous video reviews"
                  className="hidden sm:flex absolute -left-4 lg:-left-5 top-[42%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
                >
                  <ChevronLeft className="w-4.5 h-4.5 stroke-[2.2]" />
                </button>
              )}

              {/* Scroll-Snap Track (Mobile peeks 3rd card; Desktop displays 4 cleanly) */}
              <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="flex items-start gap-3.5 sm:gap-5 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {testimonials.map((testimonial, idx) => (
                  <div
                    key={testimonial.id}
                    ref={(el) => {
                      cardRefs.current[idx] = el;
                    }}
                    className="snap-start shrink-0 w-[44%] min-w-[152px] sm:w-[216px] md:w-[232px] lg:w-[258px]"
                  >
                    <VideoReviewCard
                      testimonial={testimonial}
                      isPlaying={playingId === testimonial.id}
                      onRequestPlay={handleRequestPlay}
                      onStopPlay={handleStopPlay}
                      registerVideoRef={registerVideoRef}
                    />
                  </div>
                ))}
              </div>

              {/* Desktop / Tablet Next Button */}
              {showNavigation && (
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Next video reviews"
                  className="hidden sm:flex absolute -right-4 lg:-right-5 top-[42%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
                >
                  <ChevronRight className="w-4.5 h-4.5 stroke-[2.2]" />
                </button>
              )}
            </div>

            {/* Pagination Dots Below Carousel */}
            {showNavigation && (
              <div
                className="flex items-center justify-center gap-2.5 mt-6 sm:mt-7"
                role="tablist"
                aria-label="Student video reviews pagination"
              >
                {testimonials.map((testimonial, idx) => {
                  const isActive = activeDot === idx;
                  return (
                    <button
                      key={testimonial.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={`View video review from ${testimonial.student_name}`}
                      onClick={() => scrollToCard(idx)}
                      className="p-1.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] rounded-full"
                    >
                      <span
                        className={`block w-2.5 h-2.5 rounded-full transition-all duration-200 ${
                          isActive
                            ? 'bg-[#FF6B00] scale-110'
                            : 'bg-slate-300 hover:bg-slate-400'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
