import React, { useEffect, useState } from 'react';

import { Header } from './components/Header';
import { Hero } from './components/Hero';
import { WhyChooseCBM } from './components/WhyChooseCBM';
import { HowWeTeachSection } from './components/HowWeTeachSection';
import { CourseSection } from './components/CourseSection';
import { Testimonials } from './components/Testimonials';
import { StudentVideoReviews } from './components/StudentVideoReviews';
import { JobBoard } from './components/JobBoard';
import { CertificateVerification } from './components/CertificateVerification';
import { BlogSection } from './components/BlogSection';
import { About } from './components/About';
import { Contact } from './components/Contact';
import { Footer } from './components/Footer';
import { ApplyModal } from './components/ApplyModal';
import { BrochureModal } from './components/BrochureModal';
import { PostJobModal } from './components/PostJobModal';
import { AIBot } from './components/AIBot';
import AdminDashboard from './components/AdminDashboard';
import { WebinarsPage } from './components/WebinarsPage';
import { WebinarPromoPopup } from './components/webinars/WebinarPromoPopup';
import { WebinarRegisterModal } from './components/webinars/WebinarRegisterModal';
import { Webinar } from './types';
import {
  getWebinars,
  fetchWebinarsFromDb,
  getMostRecentlyPublishedWebinar,
  subscribeToWebinarChanges,
  WEBINAR_UPDATE_EVENT,
} from './services/webinarStorage';

interface PageSeoConfig {
  title: string;
  description: string;
  canonical: string;
  isPrivate?: boolean;
}

const PAGE_SEO_MAP: Record<string, PageSeoConfig> = {
  home: {
    title: 'Best Digital Marketing Academy in Delhi | CBM Academy',
    description:
      'CBM Academy offers practical digital marketing courses, AI marketing, SEO, Google Ads and career-focused training in Delhi.',
    canonical: 'https://cbmacademy.in/',
  },
  course: {
    title: 'AI Pro Digital Marketing Course | CBM Academy',
    description:
      'Explore practical AI Pro Digital Marketing Course covering SEO, Google Ads, Meta Ads, social media, performance marketing, analytics and AI marketing.',
    canonical: 'https://cbmacademy.in/course',
  },
  webinars: {
    title: 'Digital Marketing Webinars in Delhi | CBM Academy',
    description:
      'Join CBM Academy webinars in Delhi covering digital marketing, AI, SEO, Google Ads, social media, performance marketing and business growth.',
    canonical: 'https://cbmacademy.in/webinars',
  },
  about: {
    title: 'Best Digital Marketing Academy in Okhla, New Delhi | About CBM Academy',
    description:
      'Learn about CBM Academy, a practical digital marketing academy and agency in Okhla, New Delhi focused on digital marketing, AI, SEO, advertising and career-ready skills.',
    canonical: 'https://cbmacademy.in/about',
  },
  services: {
    title: 'Best Digital Marketing Agency in Delhi | CBM Academy',
    description:
      'Explore digital marketing services from CBM Academy including SEO, Google Ads, Meta Ads, social media marketing, performance marketing and AI-powered marketing.',
    canonical: 'https://cbmacademy.in/services',
  },
  blogs: {
    title: 'Digital Marketing & AI Insights | CBM Academy',
    description:
      'Explore practical insights on digital marketing, SEO, Google Ads, AI marketing, social media, analytics and digital growth.',
    canonical: 'https://cbmacademy.in/blogs',
  },
  jobs: {
    title: 'Digital Marketing Jobs & Career Opportunities | CBM Academy',
    description:
      'Explore digital marketing jobs, hiring opportunities, internships, and career placement listings for CBM Academy graduates.',
    canonical: 'https://cbmacademy.in/jobs',
  },
  certificate: {
    title: 'Certificate Verification | CBM Academy',
    description:
      'Verify official CBM Academy digital marketing credentials, course certifications and verified student achievements.',
    canonical: 'https://cbmacademy.in/certificate',
  },
  contact: {
    title: 'Contact CBM Academy | Digital Marketing Academy in Delhi',
    description:
      'Get in touch with CBM Academy in Okhla, New Delhi for digital marketing courses, training, webinars and digital marketing services.',
    canonical: 'https://cbmacademy.in/contact',
  },
  admin: {
    title: 'Admin Dashboard | CBM Academy',
    description: 'Secure Administrative Dashboard for CBM Academy management.',
    canonical: 'https://cbmacademy.in/admin',
    isPrivate: true,
  },
  '404': {
    title: 'Page Not Found (404) | CBM Academy',
    description:
      'The requested page could not be found on CBM Academy. Return to homepage or explore our digital marketing courses.',
    canonical: 'https://cbmacademy.in/',
    isPrivate: true,
  },
};

const applyPageSeo = (pageKey: string) => {
  const seo = PAGE_SEO_MAP[pageKey] || PAGE_SEO_MAP.home;

  // Title
  document.title = seo.title;

  // Meta description
  let metaDesc = document.querySelector('meta[name="description"]');
  if (!metaDesc) {
    metaDesc = document.createElement('meta');
    metaDesc.setAttribute('name', 'description');
    document.head.appendChild(metaDesc);
  }
  metaDesc.setAttribute('content', seo.description);

  // Canonical link
  let canonicalLink = document.querySelector('link[rel="canonical"]');
  if (!canonicalLink) {
    canonicalLink = document.createElement('link');
    canonicalLink.setAttribute('rel', 'canonical');
    document.head.appendChild(canonicalLink);
  }
  canonicalLink.setAttribute('href', seo.canonical);

  // OpenGraph & Twitter tags
  const ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', seo.title);

  const ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', seo.description);

  const ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) ogUrl.setAttribute('content', seo.canonical);

  const twitterTitle = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitle) twitterTitle.setAttribute('content', seo.title);

  const twitterDesc = document.querySelector('meta[name="twitter:description"]');
  if (twitterDesc) twitterDesc.setAttribute('content', seo.description);

  // Robots indexing (Private admin is noindexed, public pages are indexed)
  let robotsMeta = document.querySelector('meta[name="robots"]');
  if (seo.isPrivate) {
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.setAttribute('name', 'robots');
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.setAttribute('content', 'noindex, nofollow');
  } else if (robotsMeta) {
    robotsMeta.setAttribute('content', 'index, follow');
  }
};

export default function App() {
  const [applyModalOpen, setApplyModalOpen] = useState(false);

  const [selectedCourseForApply, setSelectedCourseForApply] =
    useState<string | undefined>(undefined);

  const [brochureModalOpen, setBrochureModalOpen] =
    useState(false);

  const [postJobModalOpen, setPostJobModalOpen] =
    useState(false);

  const [currentPage, setCurrentPage] = useState('home');

  // Webinar system state
  const [webinars, setWebinars] = useState<Webinar[]>([]);
  const [promoRegisterWebinar, setPromoRegisterWebinar] = useState<Webinar | null>(null);
  const [promoRegisterModalOpen, setPromoRegisterModalOpen] = useState(false);

  useEffect(() => {
    const loadWebinarData = () => {
      setWebinars(getWebinars());
    };

    const syncLiveWebinars = () => {
      fetchWebinarsFromDb().then((fresh) => {
        setWebinars(fresh);
      });
    };

    loadWebinarData();
    syncLiveWebinars();

    const unsubscribeRealtime = subscribeToWebinarChanges(syncLiveWebinars);

    const handleFocus = () => {
      syncLiveWebinars();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncLiveWebinars();
      }
    };

    window.addEventListener(WEBINAR_UPDATE_EVENT, loadWebinarData);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener(WEBINAR_UPDATE_EVENT, loadWebinarData);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribeRealtime();
    };
  }, []);

  useEffect(() => {
    let hasHandledInitialReload = false;

    const updatePage = () => {
      // Whenever the website is reloaded/refreshed, always redirect to Home ('/')
      if (!hasHandledInitialReload) {
        hasHandledInitialReload = true;
        try {
          const navEntries = performance.getEntriesByType('navigation');
          const isReload = navEntries.length > 0
            ? (navEntries[0] as PerformanceNavigationTiming).type === 'reload'
            : (performance as any)?.navigation?.type === 1;

          if (isReload) {
            window.history.replaceState(null, '', '/');
            window.location.hash = '';
            setCurrentPage('home');
            applyPageSeo('home');
            window.scrollTo({ top: 0, behavior: 'instant' });
            return;
          }
        } catch {
          // Ignore
        }
      }

      const rawHash = window.location.hash.replace('#', '').trim();
      const rawPath = window.location.pathname.replace(/^\/|\/$/g, '').trim();

      // Normalize common aliases to prevent broken external links
      const aliasMap: Record<string, string> = {
        courses: 'course',
        training: 'course',
        tools: 'course',
        'ai-tools': 'course',
        webinar: 'webinars',
        events: 'webinars',
        blog: 'blogs',
        articles: 'blogs',
        agency: 'services',
        verify: 'certificate',
        careers: 'jobs',
      };

      const candidateRaw = rawHash || rawPath;
      const candidate = aliasMap[candidateRaw] || candidateRaw;

      const validPages = [
        'home',
        'course',
        'webinars',
        'about',
        'services',
        'certificate',
        'jobs',
        'blogs',
        'contact',
        'admin',
      ];

      if (!candidate || candidate === 'home') {
        setCurrentPage('home');
        applyPageSeo('home');
      } else if (candidate.startsWith('admin') || candidateRaw.startsWith('admin')) {
        setCurrentPage('admin');
        applyPageSeo('admin');
      } else if (validPages.includes(candidate)) {
        setCurrentPage(candidate);
        applyPageSeo(candidate);
      } else {
        // Unknown route / broken URL: show 404 and set noindex, nofollow to avoid soft-404 indexing
        setCurrentPage('404');
        applyPageSeo('404');
      }

      window.scrollTo({
        top: 0,
        behavior: 'instant',
      });
    };

    updatePage();

    window.addEventListener('hashchange', updatePage);

    return () => {
      window.removeEventListener('hashchange', updatePage);
    };
  }, []);

  const handleOpenApply = (courseOrJobTitle?: string) => {
    setSelectedCourseForApply(
      courseOrJobTitle ||
        'Master in AI-Powered Digital Marketing & Performance Growth'
    );

    setApplyModalOpen(true);
  };

  const handleOpenBrochure = () => {
    setBrochureModalOpen(true);
  };

  const handleOpenPostJob = () => {
    setPostJobModalOpen(true);
  };

  const handleOpenPromoRegister = (webinar: Webinar) => {
    setPromoRegisterWebinar(webinar);
    setPromoRegisterModalOpen(true);
  };

  const renderHomePage = () => {
    return (
      <div className="relative isolate">
        <Hero
          onOpenApply={() => handleOpenApply()}
          onOpenBrochure={handleOpenBrochure}
          onExploreCourses={() => {
            window.location.hash = 'course';
            setCurrentPage('course');
          }}
        />

        <WhyChooseCBM
          onOpenApply={() => handleOpenApply()}
          onOpenBrochure={handleOpenBrochure}
          onExploreCourses={() => {
            window.location.hash = 'course';
            setCurrentPage('course');
          }}
        />

        <HowWeTeachSection />

        <Testimonials />

        <StudentVideoReviews />

        <Contact />
      </div>
    );
  };

  const renderPage = () => {
    switch (currentPage) {
      case 'course':
        return (
          <CourseSection
            onOpenApply={handleOpenApply}
            onOpenBrochure={handleOpenBrochure}
            isStandalonePage={true}
          />
        );

      case 'about':
        return <About />;

      case 'services':
        return <About isServicesPage={true} />;

      case 'certificate':
        return <CertificateVerification />;

      case 'jobs':
        return (
          <JobBoard
            onOpenApply={handleOpenApply}
            onPostJob={handleOpenPostJob}
          />
        );

      case 'blogs':
        return <BlogSection isStandalonePage={true} />;

      case 'webinars':
        return (
          <WebinarsPage
            onOpenApply={handleOpenApply}
            onOpenBrochure={handleOpenBrochure}
          />
        );

      case 'contact':
        return <Contact isStandalonePage={true} />;

      case 'admin':
        return <AdminDashboard />;

      case '404':
        return (
          <section className="min-h-[70vh] flex items-center justify-center py-20 px-4">
            <div className="max-w-md mx-auto text-center">
              <span className="text-6xl sm:text-7xl font-black text-[#FF6B00] block mb-3">404</span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-[#072B57] tracking-tight mb-3">
                Page Not Found
              </h1>
              <p className="text-slate-600 text-sm leading-relaxed mb-8">
                The page you are looking for doesn't exist, has been moved, or an invalid address was entered.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <a
                  href="#"
                  className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-xl bg-[#072B57] text-white text-xs sm:text-sm font-bold shadow-md hover:bg-[#0c3c78] transition-colors"
                >
                  Return to Home
                </a>
                <a
                  href="#course"
                  className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-xl bg-orange-50 text-[#FF6B00] border border-orange-200 text-xs sm:text-sm font-bold hover:bg-orange-100 transition-colors"
                >
                  Explore Courses
                </a>
              </div>
            </div>
          </section>
        );

      case 'home':
      default:
        return renderHomePage();
    }
  };

  /*
    ADMIN PAGE
    When #admin is opened, we show only the
    Admin Dashboard. Existing website UI and
    AI Bot remain untouched.
  */

  const isAdminPage = currentPage === 'admin';

  // Automatically pick the most recently published webinar for the promo popup
  const upcomingWebinarForPromo = getMostRecentlyPublishedWebinar(webinars);

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#072B57] font-['Plus_Jakarta_Sans',sans-serif] flex flex-col selection:bg-[#FF6B00] selection:text-white overflow-x-clip">
      {/* Header */}
      {!isAdminPage && (
        <Header
          onOpenApply={handleOpenApply}
          onOpenBrochure={handleOpenBrochure}
          isHomePage={currentPage === 'home'}
        />
      )}

      {/* Main Content */}
      <main className={isAdminPage ? '' : 'flex-grow'}>
        {renderPage()}
      </main>

      {/* Footer */}
      {!isAdminPage && (
        <Footer
          onOpenApply={() => handleOpenApply()}
          onOpenBrochure={handleOpenBrochure}
        />
      )}

      {/* Course / Job Apply Modal */}
      <ApplyModal
        isOpen={applyModalOpen}
        onClose={() => setApplyModalOpen(false)}
        initialCourse={selectedCourseForApply}
      />

      {/* Brochure Modal */}
      <BrochureModal
        isOpen={brochureModalOpen}
        onClose={() => setBrochureModalOpen(false)}
      />

      {/* Employer Post Job Modal */}
      <PostJobModal
        isOpen={postJobModalOpen}
        onClose={() => setPostJobModalOpen(false)}
      />

      {/* Promo Registration Modal (Triggered by session popup) */}
      <WebinarRegisterModal
        isOpen={promoRegisterModalOpen}
        onClose={() => setPromoRegisterModalOpen(false)}
        selectedWebinar={promoRegisterWebinar}
        availableWebinars={
          webinars.filter((w) => w.status === 'published' || w.status === 'upcoming').length > 0
            ? webinars.filter((w) => w.status === 'published' || w.status === 'upcoming')
            : promoRegisterWebinar
            ? [promoRegisterWebinar]
            : []
        }
      />

      {/* Promotional Session-based Upcoming Webinar Popup */}
      {!isAdminPage && (
        <WebinarPromoPopup
          upcomingWebinar={upcomingWebinarForPromo}
          onRegister={handleOpenPromoRegister}
        />
      )}

      {/* =====================================================
          FLOATING WHATSAPP + CBM AI BOT
          Hidden on Admin page only.
          Dedicated viewport fixed coordinates (no layout shifts).
      ===================================================== */}

      {!isAdminPage && (
        <>
          {/* FLOATING WHATSAPP */}
          <a
            href="https://wa.me/919211583150?text=Hi%20CBM%20Academy%2C%20I%20want%20to%20know%20more%20about%20your%20Digital%20Marketing%20course."
            target="_blank"
            rel="noopener noreferrer"
            aria-label="WhatsApp"
            className="fixed z-[9998] right-[16px] bottom-[16px] sm:right-[24px] sm:bottom-[24px] flex flex-col items-center gap-1.5"
          >
            <span className="rounded-full bg-white px-3 py-1 text-[11px] font-extrabold text-[#072B57] border border-slate-200 shadow-sm whitespace-nowrap">
              WhatsApp
            </span>

            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] shadow-lg transition-all duration-200 hover:scale-105 hover:shadow-xl">
              {/* WhatsApp Logo */}
              <svg
                viewBox="0 0 48 48"
                className="h-8 w-8"
                aria-hidden="true"
              >
                <path
                  fill="white"
                  d="M24 4C12.95 4 4 12.95 4 24c0 3.52.91 6.82 2.51 9.69L4 44l10.63-2.79A19.91 19.91 0 0 0 24 44c11.05 0 20-8.95 20-20S35.05 4 24 4Z"
                />

                <path
                  fill="#25D366"
                  d="M24 8.5C15.45 8.5 8.5 15.45 8.5 24c0 3.02.88 5.84 2.39 8.21l-1.56 5.72 5.9-1.54A15.42 15.42 0 0 0 24 39.5c8.55 0 15.5-6.95 15.5-15.5S32.55 8.5 24 8.5Z"
                />

                <path
                  fill="white"
                  d="M31.1 27.55c-.39-.2-2.3-1.13-2.66-1.26-.36-.13-.62-.2-.89.2-.26.39-1 1.26-1.23 1.52-.23.26-.46.3-.85.1-.39-.2-1.65-.61-3.14-1.95-1.16-1.03-1.94-2.3-2.17-2.69-.23-.39-.02-.6.18-.8.18-.18.39-.46.59-.69.2-.23.26-.39.39-.65.13-.26.07-.49-.03-.69-.1-.2-.89-2.14-1.22-2.93-.32-.77-.65-.67-.89-.68h-.76c-.26 0-.69.1-1.05.49-.36.39-1.38 1.35-1.38 3.29s1.41 3.81 1.61 4.08c.2.26 2.77 4.23 6.71 5.93.94.4 1.67.64 2.24.82.94.3 1.79.26 2.46.16.75-.11 2.3-.94 2.62-1.84.33-.91.33-1.68.23-1.84-.1-.16-.36-.26-.75-.46Z"
                />
              </svg>
            </span>
          </a>

          {/* FLOATING CBM AI BOT (Fixed button + popup rendered directly) */}
          <AIBot />
        </>
      )}

    </div>
  );
}
