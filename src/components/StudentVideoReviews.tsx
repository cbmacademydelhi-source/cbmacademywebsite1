import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  X,
  RotateCcw,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { SMOOTH_EASE_OUT, VIEWPORT_ONCE } from '../lib/animations';
import { useScrollLock } from '../utils/useScrollLock';

import adityaThumb from '../assets/images/student_review_aditya_1796206370517.jpg';
import harshThumb from '../assets/images/student_review_harsh_1796206385356.jpg';
import ananyaThumb from '../assets/images/student_review_ananya_1796206387794.jpg';
import rohanThumb from '../assets/images/student_review_rohan_1796206386442.jpg';
import mehakThumb from '../assets/images/student_review_mehak_1796206387602.jpg';
import kabirThumb from '../assets/images/student_review_kabir_1796206388648.jpg';

export interface StudentVideoReview {
  id: string;
  name: string;
  role: string;
  course: string;
  thumbnail: string;
  initials: string;
  durationSec: number;
  /** Optional direct MP4 or YouTube embed URL for live video playback */
  videoUrl?: string;
  captions: string[];
}

export const STUDENT_VIDEO_REVIEWS: StudentVideoReview[] = [
  {
    id: 'video-review-aditya',
    name: 'Aditya',
    role: 'Student',
    course: 'AI Pro Digital Marketing',
    thumbnail: adityaThumb,
    initials: 'AD',
    durationSec: 36,
    captions: [
      'Before joining CBM Academy, I only knew marketing theory from college textbooks and had never touched a live ad account.',
      'Working on real Meta and Google Ads campaigns with faculty reviews gave me the clarity to manage budgets independently.',
      'Within three weeks of completing my capstone project, I joined a performance agency in Delhi as a Junior Media Buyer.',
    ],
  },
  {
    id: 'video-review-harsh',
    name: 'Harsh',
    role: 'Student',
    course: 'SEO & Performance Marketing',
    thumbnail: harshThumb,
    initials: 'HA',
    durationSec: 42,
    captions: [
      'What sets CBM Academy apart is the agency-floor environment — every session focuses on practical audits and real client briefs.',
      'I built my own SEO strategy portfolio covering technical audits, GA4 tracking, and A/B ad testing from scratch.',
      'That hands-on portfolio helped me transition into a full-time Digital Marketing Executive role with confidence.',
    ],
  },
  {
    id: 'video-review-ananya',
    name: 'Ananya',
    role: 'Student',
    course: 'AI Marketing & Content Growth',
    thumbnail: ananyaThumb,
    initials: 'AN',
    durationSec: 33,
    captions: [
      'I joined CBM Academy to learn how AI workflows fit into content strategy and social media growth for modern brands.',
      'The trainers broke down every tool step by step, from creative scripting to analytics reporting, with weekly feedback.',
      'Today I handle freelance retainers for two D2C brands and cut my campaign planning time in half.',
    ],
  },
  {
    id: 'video-review-rohan',
    name: 'Rohan',
    role: 'Student',
    course: 'Google Ads & Analytics',
    thumbnail: rohanThumb,
    initials: 'RO',
    durationSec: 39,
    captions: [
      'Understanding search intent, conversion tracking, and ROAS optimization used to feel intimidating before this course.',
      'At CBM Academy we practiced live keyword structuring, Tag Manager setups, and real optimization checklists every week.',
      'During my job interview, I walked the hiring manager through my live campaign dashboard and received an offer the next day.',
    ],
  },
  {
    id: 'video-review-mehak',
    name: 'Mehak',
    role: 'Student',
    course: 'SEO & PPC Campaign Strategy',
    thumbnail: mehakThumb,
    initials: 'ME',
    durationSec: 34,
    captions: [
      'Coming from a non-technical background, I was unsure whether I could handle SEO basics and PPC analytics.',
      'The mentors were patient and practical — every doubt was solved live on screen using real dashboards and spreadsheets.',
      'Now I confidently manage organic rankings and paid search campaigns for my family business and freelance clients.',
    ],
  },
  {
    id: 'video-review-kabir',
    name: 'Kabir',
    role: 'Student',
    course: 'Performance & Funnel Growth',
    thumbnail: kabirThumb,
    initials: 'KA',
    durationSec: 40,
    captions: [
      'I enrolled at CBM Academy to upgrade from general marketing into data-backed performance campaigns and funnel analytics.',
      'The case studies and live reporting reviews sharpened how I diagnose landing page drop-offs and ad fatigue.',
      'It directly helped me step into a Growth Associate position leading paid acquisition.',
    ],
  },
];

function formatTime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface VideoReviewCardProps {
  review: StudentVideoReview;
  onSelect: (review: StudentVideoReview) => void;
}

const VideoReviewCard: React.FC<VideoReviewCardProps> = ({ review, onSelect }) => {
  const [imgError, setImgError] = useState(false);

  return (
    <button
      type="button"
      onClick={() => onSelect(review)}
      aria-label={`Play video review from ${review.name}, ${review.role}`}
      className="group w-full text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] focus-visible:ring-offset-2 rounded-[20px] cursor-pointer"
    >
      {/* Vertical 9:16 Video Thumbnail Frame */}
      <div className="relative w-full aspect-[9/16] rounded-[18px] sm:rounded-[20px] overflow-hidden bg-slate-900 shadow-[0_2px_10px_rgba(7,43,87,0.08)] group-hover:shadow-[0_10px_24px_rgba(7,43,87,0.14)] transition-shadow duration-200">
        {!imgError ? (
          <img
            src={review.thumbnail}
            alt={`${review.name} — CBM Academy student video review`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover object-top transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#072B57] to-[#0E4380] text-white p-4">
            <span className="text-2xl font-extrabold tracking-wide opacity-90">
              {review.initials}
            </span>
            <span className="text-xs text-white/75 mt-1">{review.course}</span>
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
      </div>

      {/* Student Name & Subtitle Below Card */}
      <div className="mt-2.5 sm:mt-3 px-1">
        <h3 className="text-[15px] sm:text-base font-bold text-[#072B57] leading-snug truncate">
          {review.name}
        </h3>
        <p className="text-xs sm:text-[13px] text-slate-500 leading-tight mt-0.5 truncate">
          {review.role}
        </p>
      </div>
    </button>
  );
};

interface VideoReviewModalProps {
  reviews: StudentVideoReview[];
  activeIndex: number | null;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
}

const VideoReviewModal: React.FC<VideoReviewModalProps> = ({
  reviews,
  activeIndex,
  onClose,
  onNavigate,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const isOpen = activeIndex !== null;
  const review = isOpen ? reviews[activeIndex] : null;

  useScrollLock(isOpen);

  const [isPlaying, setIsPlaying] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [imgError, setImgError] = useState(false);

  // Reset player state when switching review
  useEffect(() => {
    if (review) {
      setIsPlaying(true);
      setElapsed(0);
      setImgError(false);
    }
  }, [review?.id]);

  // Simulated reel playback timer when no external videoUrl is attached
  useEffect(() => {
    if (!review || review.videoUrl || !isPlaying) return;

    const tickMs = 100;
    const interval = window.setInterval(() => {
      setElapsed((prev) => {
        const next = prev + tickMs / 1000;
        if (next >= review.durationSec) {
          setIsPlaying(false);
          return review.durationSec;
        }
        return next;
      });
    }, tickMs);

    return () => window.clearInterval(interval);
  }, [review, isPlaying]);

  // Keyboard shortcuts (Escape, Left/Right arrows, Space)
  useEffect(() => {
    if (!isOpen || activeIndex === null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight') {
        onNavigate((activeIndex + 1) % reviews.length);
      } else if (e.key === 'ArrowLeft') {
        onNavigate((activeIndex - 1 + reviews.length) % reviews.length);
      } else if (e.key === ' ' && !reviews[activeIndex]?.videoUrl) {
        e.preventDefault();
        setIsPlaying((prev) => {
          if (!prev && elapsed >= reviews[activeIndex].durationSec) {
            setElapsed(0);
          }
          return !prev;
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, activeIndex, reviews, onClose, onNavigate, elapsed]);

  if (!isOpen || !review || activeIndex === null) return null;

  const progressPct = Math.min(100, (elapsed / review.durationSec) * 100);
  const captionIndex = Math.min(
    review.captions.length - 1,
    Math.floor((elapsed / review.durationSec) * review.captions.length)
  );
  const isFinished = elapsed >= review.durationSec;

  const handleTogglePlay = () => {
    if (isFinished) {
      setElapsed(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Video review from ${review.name}`}
      className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-[360px] sm:max-w-[390px] flex items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Previous Review Arrow (Desktop) */}
        <button
          type="button"
          onClick={() => onNavigate((activeIndex - 1 + reviews.length) % reviews.length)}
          aria-label="Previous student video review"
          className="hidden sm:flex absolute -left-14 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/20 items-center justify-center transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>

        {/* Vertical 9:16 Video Frame */}
        <div className="relative w-full aspect-[9/16] max-h-[84vh] rounded-[22px] overflow-hidden bg-slate-950 shadow-2xl border border-white/10">
          {review.videoUrl ? (
            <video
              src={review.videoUrl}
              poster={review.thumbnail}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-cover"
            />
          ) : (
            <>
              {/* Portrait Backdrop */}
              {!imgError ? (
                <img
                  src={review.thumbnail}
                  alt={`${review.name} speaking in CBM Academy student review`}
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className={`w-full h-full object-cover object-top transition-transform duration-[8000ms] ease-linear ${
                    isPlaying && !shouldReduceMotion ? 'scale-[1.06]' : 'scale-100'
                  }`}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#072B57] to-[#0E4380] text-white">
                  <span className="text-4xl font-extrabold">{review.initials}</span>
                </div>
              )}

              {/* Top Scrim & Progress Bar */}
              <div className="absolute inset-x-0 top-0 p-4 bg-gradient-to-b from-black/75 via-black/35 to-transparent">
                <div className="w-full h-1 bg-white/25 rounded-full overflow-hidden mb-3">
                  <div
                    className="h-full bg-[#FF6B00] transition-all duration-100 ease-linear"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 text-left">
                    <div className="text-sm font-bold text-white leading-tight truncate">
                      {review.name}
                    </div>
                    <div className="text-xs text-white/80 leading-tight mt-0.5 truncate">
                      {review.role} · {review.course}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close video review"
                    className="w-10 h-10 rounded-full bg-black/45 hover:bg-black/70 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Tap Center Area to Play/Pause */}
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause review' : 'Play review'}
                className="absolute inset-0 top-20 bottom-36 flex items-center justify-center cursor-pointer focus:outline-none"
              >
                {!isPlaying && (
                  <span className="w-14 h-14 rounded-full bg-black/55 backdrop-blur-xs border border-white/25 flex items-center justify-center text-white shadow-lg">
                    {isFinished ? (
                      <RotateCcw className="w-6 h-6" />
                    ) : (
                      <Play className="w-6 h-6 fill-white ml-0.5" />
                    )}
                  </span>
                )}
              </button>

              {/* Bottom Scrim with Synced Captions & Controls */}
              <div className="absolute inset-x-0 bottom-0 p-4 pt-12 bg-gradient-to-t from-black/90 via-black/65 to-transparent text-left">
                <p className="text-[13px] sm:text-sm text-white/95 leading-relaxed font-medium min-h-[60px]">
                  “{review.captions[captionIndex]}”
                </p>

                <div className="mt-3 pt-3 border-t border-white/15 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? 'Pause' : isFinished ? 'Replay' : 'Play'}
                      className="w-10 h-10 rounded-full bg-[#FF6B00] hover:bg-[#e55f00] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-white" />
                      ) : isFinished ? (
                        <RotateCcw className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 fill-white ml-0.5" />
                      )}
                    </button>
                    <span className="text-xs text-white/85 font-mono tabular-nums">
                      {formatTime(elapsed)} / {formatTime(review.durationSec)}
                    </span>
                  </div>

                  {/* Mobile Prev/Next Review Controls */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate((activeIndex - 1 + reviews.length) % reviews.length)
                      }
                      aria-label="Previous video review"
                      className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate((activeIndex + 1) % reviews.length)}
                      aria-label="Next video review"
                      className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Close Button for Native Video Mode */}
          {review.videoUrl && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close video review"
              className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center transition-colors cursor-pointer z-10"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Next Review Arrow (Desktop) */}
        <button
          type="button"
          onClick={() => onNavigate((activeIndex + 1) % reviews.length)}
          aria-label="Next student video review"
          className="hidden sm:flex absolute -right-14 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/20 items-center justify-center transition-colors cursor-pointer"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};

export const StudentVideoReviews: React.FC = () => {
  const shouldReduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [activeDot, setActiveDot] = useState(0);
  const [modalIndex, setModalIndex] = useState<number | null>(null);

  const scrollToCard = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(STUDENT_VIDEO_REVIEWS.length - 1, index));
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
  }, []);

  const handlePrev = useCallback(() => {
    const nextIdx =
      activeDot <= 0 ? STUDENT_VIDEO_REVIEWS.length - 1 : activeDot - 1;
    scrollToCard(nextIdx);
  }, [activeDot, scrollToCard]);

  const handleNext = useCallback(() => {
    const nextIdx =
      activeDot >= STUDENT_VIDEO_REVIEWS.length - 1 ? 0 : activeDot + 1;
    scrollToCard(nextIdx);
  }, [activeDot, scrollToCard]);

  // Sync active pagination dot when user swipes/scrolls horizontally
  const handleScroll = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;

    const scrollLeft = container.scrollLeft;
    let closestIdx = 0;
    let smallestDist = Number.POSITIVE_INFINITY;

    cardRefs.current.forEach((card, idx) => {
      if (!card) return;
      const dist = Math.abs(card.offsetLeft - container.offsetLeft - scrollLeft);
      if (dist < smallestDist) {
        smallestDist = dist;
        closestIdx = idx;
      }
    });

    setActiveDot(closestIdx);
  }, []);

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

        {/* Horizontal Portrait Video Cards Carousel */}
        <div className="relative max-w-[1140px] mx-auto">
          {/* Desktop / Tablet Previous Button */}
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous video reviews"
            className="hidden sm:flex absolute -left-4 lg:-left-5 top-[42%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
          >
            <ChevronLeft className="w-4.5 h-4.5 stroke-[2.2]" />
          </button>

          {/* Scroll-Snap Track (Mobile peeks 3rd card just like reference; Desktop displays 4 cleanly) */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="flex items-start gap-3.5 sm:gap-5 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {STUDENT_VIDEO_REVIEWS.map((review, idx) => (
              <div
                key={review.id}
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                className="snap-start shrink-0 w-[44%] min-w-[152px] sm:w-[216px] md:w-[232px] lg:w-[258px]"
              >
                <VideoReviewCard
                  review={review}
                  onSelect={() => setModalIndex(idx)}
                />
              </div>
            ))}
          </div>

          {/* Desktop / Tablet Next Button */}
          <button
            type="button"
            onClick={handleNext}
            aria-label="Next video reviews"
            className="hidden sm:flex absolute -right-4 lg:-right-5 top-[42%] -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white border border-[#E5E7EB] text-[#072B57] hover:border-[#FF6B00] hover:text-[#FF6B00] hover:bg-orange-50/50 shadow-xs items-center justify-center transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00]"
          >
            <ChevronRight className="w-4.5 h-4.5 stroke-[2.2]" />
          </button>
        </div>

        {/* Pagination Dots Below Carousel */}
        <div
          className="flex items-center justify-center gap-2.5 mt-6 sm:mt-7"
          role="tablist"
          aria-label="Student video reviews pagination"
        >
          {STUDENT_VIDEO_REVIEWS.map((review, idx) => {
            const isActive = activeDot === idx;
            return (
              <button
                key={review.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`View video review from ${review.name}`}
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
      </div>

      {/* Interactive Vertical Video Review Modal */}
      <VideoReviewModal
        reviews={STUDENT_VIDEO_REVIEWS}
        activeIndex={modalIndex}
        onClose={() => setModalIndex(null)}
        onNavigate={(nextIdx) => setModalIndex(nextIdx)}
      />
    </section>
  );
};
