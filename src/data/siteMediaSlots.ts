export type SiteMediaPageKey = 'home' | 'courses' | 'about' | 'blog' | 'popups';

export interface SiteMediaPageMeta {
  key: SiteMediaPageKey;
  label: string;
  description: string;
}

export interface SiteMediaSlot {
  id: string;
  page: SiteMediaPageKey;
  pageLabel: string;
  imageNumber: number;
  sectionLabel: string;
  description: string;
  defaultUrl: string;
  aspectHint: string;
}

export const DEFAULT_SITE_LOGO_URL =
  '/assets/aistudio/CBM_Agency_Logo.png_ae66f4fb.png';

export const SITE_LOGO_SLOT_ID = 'site-logo';

export const SITE_LOGO_SLOT = {
  id: SITE_LOGO_SLOT_ID,
  label: 'CBM Academy Logo',
  description:
    'Displayed across the Header, Mobile Menu, Footer, Popups, Certificates, Admin Login, and Browser Favicon.',
  defaultUrl: DEFAULT_SITE_LOGO_URL,
  recommendedHint: 'Transparent PNG or WebP (max 10 MB)',
} as const;

export const SITE_MEDIA_PAGES: SiteMediaPageMeta[] = [
  {
    key: 'home',
    label: 'Home',
    description: 'Homepage hero, Why Choose CBM, How You’ll Learn, and student testimonial images.',
  },
  {
    key: 'courses',
    label: 'Courses',
    description: 'AI Pro Digital Marketing course banner, business opportunities, and career cards.',
  },
  {
    key: 'about',
    label: 'About & Services',
    description: 'About CBM Academy, Who We Are, AI + Digital Marketing, and Agency Services visuals.',
  },
  {
    key: 'blog',
    label: 'Blog',
    description: 'Featured cover images for the Digital Marketing & AI Insights articles.',
  },
  {
    key: 'popups',
    label: 'Popups',
    description: 'Featured promotional popup visual shown to website visitors.',
  },
];

export const SITE_MEDIA_SLOTS: SiteMediaSlot[] = [
  // =========================================================================
  // HOME PAGE (Exact Top-to-Bottom Sequence: Image 1 to Image 11)
  // =========================================================================
  {
    id: 'home-2-why-choose-cbm',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 1,
    sectionLabel: 'Why Choose CBM — Classroom Photo',
    description: 'Students working on computers photo in the Why Choose CBM section.',
    defaultUrl: '/assets/cbm_photos/why_choose_cbm_students.jpg',
    aspectHint: '3:2 Landscape',
  },
  {
    id: 'home-3-why-choose-banner',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 2,
    sectionLabel: 'Why Choose CBM — Full-Width Course Banner',
    description: 'Wide landscape course banner below the Why Choose CBM feature cards.',
    defaultUrl:
      'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?q=80&w=1600&auto=format&fit=crop',
    aspectHint: '21:8 Wide Banner',
  },
  {
    id: 'home-4-grow-your-career',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 3,
    sectionLabel: 'Grow Your Career — Main Feature Photo',
    description: 'Main training photo in the "Learn Skills. Build Projects. Grow Your Career." section.',
    defaultUrl: '/assets/cbm_photos/grow_your_career_man.jpg',
    aspectHint: '16:11 Landscape',
  },
  {
    id: 'home-10-testimonial-1',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 4,
    sectionLabel: 'Hear It From Our Students — Google Review 1',
    description: 'Upload actual Google review screenshot #1 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-11-testimonial-2',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 5,
    sectionLabel: 'Hear It From Our Students — Google Review 2',
    description: 'Upload actual Google review screenshot #2 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-12-testimonial-3',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 6,
    sectionLabel: 'Hear It From Our Students — Google Review 3',
    description: 'Upload actual Google review screenshot #3 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-13-testimonial-4',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 7,
    sectionLabel: 'Hear It From Our Students — Google Review 4',
    description: 'Upload actual Google review screenshot #4 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-14-testimonial-5',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 8,
    sectionLabel: 'Hear It From Our Students — Google Review 5',
    description: 'Upload actual Google review screenshot #5 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-15-testimonial-6',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 9,
    sectionLabel: 'Hear It From Our Students — Google Review 6',
    description: 'Upload actual Google review screenshot #6 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-16-testimonial-7',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 10,
    sectionLabel: 'Hear It From Our Students — Google Review 7',
    description: 'Upload actual Google review screenshot #7 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },
  {
    id: 'home-17-testimonial-8',
    page: 'home',
    pageLabel: 'Home',
    imageNumber: 11,
    sectionLabel: 'Hear It From Our Students — Google Review 8',
    description: 'Upload actual Google review screenshot #8 (displayed in full using object-fit: contain).',
    defaultUrl: '',
    aspectHint: 'Google Review Screenshot',
  },

  // =========================================================================
  // COURSES PAGE (Exact Top-to-Bottom Sequence: Image 1)
  // =========================================================================
  {
    id: 'courses-1-hero-poster',
    page: 'courses',
    pageLabel: 'Courses',
    imageNumber: 1,
    sectionLabel: 'AI Pro Digital Marketing Course — Main Banner',
    description: 'Wide landscape banner photo at the top of the Courses page.',
    defaultUrl: '/assets/cbm_photos/courses_group_table.jpg',
    aspectHint: '21:8 Wide Banner',
  },

  // =========================================================================
  // ABOUT & SERVICES PAGE (Exact Top-to-Bottom Sequence: Image 1 to Image 4)
  // =========================================================================
  {
    id: 'about-1-hero-students',
    page: 'about',
    pageLabel: 'About',
    imageNumber: 1,
    sectionLabel: 'About CBM Academy — Hero Photo',
    description: 'Students working together on computers at the top of the About page.',
    defaultUrl: '/assets/cbm_photos/about_cbm_students_together.jpg',
    aspectHint: '3:2 Landscape',
  },
  {
    id: 'about-2-who-we-are',
    page: 'about',
    pageLabel: 'About',
    imageNumber: 2,
    sectionLabel: 'Who We Are — Classroom Photo',
    description: 'CBM Academy classroom photo in the Who We Are section.',
    defaultUrl: '/assets/cbm_photos/who_we_are_empty_classroom.jpg',
    aspectHint: '3:2 Landscape',
  },
  {
    id: 'about-3-ai-meets-dm',
    page: 'about',
    pageLabel: 'About',
    imageNumber: 3,
    sectionLabel: 'Digital Marketing Meets AI — Visual',
    description: 'Feature visual for the AI + Digital Marketing section.',
    defaultUrl:
      'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?q=80&w=1000&auto=format&fit=crop',
    aspectHint: '3:2 Landscape',
  },
  {
    id: 'about-4-agency-services',
    page: 'about',
    pageLabel: 'About',
    imageNumber: 4,
    sectionLabel: 'Digital Marketing Services — Agency Photo',
    description: 'Visual for the Digital Marketing Agency in Okhla, New Delhi section.',
    defaultUrl:
      'https://images.unsplash.com/photo-1460925895917-afdab827c52f?q=80&w=1000&auto=format&fit=crop',
    aspectHint: '3:2 Landscape',
  },

  // =========================================================================
  // BLOG PAGE (Exact Sequence: Image 1 to Image 3)
  // =========================================================================
  {
    id: 'blog-1-geo-seo',
    page: 'blog',
    pageLabel: 'Blog',
    imageNumber: 1,
    sectionLabel: 'Article 1 — Generative Engine Optimization (GEO)',
    description: 'Featured cover image for the first blog article.',
    defaultUrl:
      'https://images.unsplash.com/photo-1460925895917-afdab827c52f?q=80&w=800&auto=format&fit=crop',
    aspectHint: '16:9 Cover',
  },
  {
    id: 'blog-2-meta-ads',
    page: 'blog',
    pageLabel: 'Blog',
    imageNumber: 2,
    sectionLabel: 'Article 2 — Scaling Meta Ads to 4.8x ROAS',
    description: 'Featured cover image for the second blog article.',
    defaultUrl:
      'https://images.unsplash.com/photo-1551836022-d5d88e9218df?q=80&w=800&auto=format&fit=crop',
    aspectHint: '16:9 Cover',
  },
  {
    id: 'blog-3-ai-stack',
    page: 'blog',
    pageLabel: 'Blog',
    imageNumber: 3,
    sectionLabel: 'Article 3 — Modern Digital Marketer’s AI Stack',
    description: 'Featured cover image for the third blog article.',
    defaultUrl:
      'https://images.unsplash.com/photo-1519389950473-47ba0277781c?q=80&w=800&auto=format&fit=crop',
    aspectHint: '16:9 Cover',
  },

  // =========================================================================
  // POPUPS (Exact Sequence: Image 1)
  // =========================================================================
  {
    id: 'popup-1-promo-webinar',
    page: 'popups',
    pageLabel: 'Popups',
    imageNumber: 1,
    sectionLabel: 'Course / Webinar Promo Popup — Featured Visual',
    description: 'AI robot visual shown on the left side of the promotional popup.',
    defaultUrl:
      'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?auto=format&fit=crop&w=800&q=80',
    aspectHint: 'Vertical / Square',
  },
];

export const SITE_MEDIA_SLOT_MAP: Record<string, SiteMediaSlot> = Object.fromEntries(
  SITE_MEDIA_SLOTS.map((slot) => [slot.id, slot])
);

export const ALLOWED_SITE_MEDIA_SLOT_IDS: Set<string> = new Set([
  SITE_LOGO_SLOT_ID,
  ...SITE_MEDIA_SLOTS.map((s) => s.id),
]);

/**
 * Validates that a dynamic image URL is safe to render in <img src> and <link href>.
 * Blocks javascript:, data:, vbscript:, protocol-relative //, and arbitrary local paths.
 */
export function isSafeMediaUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith('/uploads/site-media/') || trimmed.startsWith('/assets/')) {
    return !trimmed.includes('..') && !trimmed.includes('\\');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
