import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { BLOG_POSTS } from '../data/cbmData';
import { BlogPost } from '../types';
import {
  Calendar,
  Clock,
  ArrowRight,
  User,
  X,
  Search,
  FileText,
} from 'lucide-react';
import { SMOOTH_EASE_OUT, VIEWPORT_ONCE } from '../lib/animations';
import {
  AdminBlog,
  fetchPublicBlogsWithMeta,
  subscribeToBlogChanges,
  BLOG_UPDATE_EVENT,
  isSafeBlogImageUrl,
} from '../services/adminService';
import { useSiteMedia } from '../context/SiteMediaContext';
import { renderBlogContent } from '../utils/blogRenderer';
import { useScrollLock } from '../utils/useScrollLock';

interface BlogSectionProps {
  isStandalonePage?: boolean;
}

const STATIC_SEED_SLOT_MAP: Record<string, string> = {
  'blog-1': 'blog-1-geo-seo',
  'blog-2': 'blog-2-meta-ads',
  'blog-3': 'blog-3-ai-stack',
};

function formatPublicBlogDate(iso?: string | null): string {
  if (!iso) return 'Recently Published';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Recently Published';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function mapAdminBlogToPost(b: AdminBlog): BlogPost {
  const tags =
    Array.isArray(b.tags) && b.tags.length > 0
      ? b.tags
      : [b.category || 'Digital Marketing'];

  return {
    id: b.id,
    slug: b.slug,
    title: b.title,
    excerpt: b.excerpt,
    content: b.content,
    author: {
      name: b.author || 'CBM Academy Faculty',
      role: b.author_role || 'Digital Marketing Mentor',
    },
    date: formatPublicBlogDate(b.published_at || b.created_at),
    readTime: b.read_time || '5 min read',
    category: b.category || 'Digital Marketing',
    imageUrl: isSafeBlogImageUrl(b.image_url) ? b.image_url : '',
    tags,
    seoTitle: b.seo_title || undefined,
    metaDescription: b.meta_description || undefined,
    status: b.status,
    publishedAt: b.published_at,
    updatedAt: b.updated_at,
  };
}

export const BlogSection: React.FC<BlogSectionProps> = ({
  isStandalonePage = false,
}) => {
  const [postsList, setPostsList] = useState<BlogPost[]>(BLOG_POSTS);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedPost, setSelectedPost] = useState<BlogPost | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('All');

  const shouldReduceMotion = useReducedMotion();
  const { getImageUrl } = useSiteMedia();

  useScrollLock(Boolean(selectedPost));

  const resolveBlogImage = (post: BlogPost): string => {
    // Always honor uploaded/configured featured image for database-managed blogs
    const slotId = STATIC_SEED_SLOT_MAP[post.id];
    if (slotId && !post.imageUrl.includes('/blogs/')) {
      return getImageUrl(slotId, post.imageUrl);
    }
    if (post.imageUrl && isSafeBlogImageUrl(post.imageUrl)) {
      return post.imageUrl;
    }
    return getImageUrl('blog-1-geo-seo', BLOG_POSTS[0]?.imageUrl || '');
  };

  const loadLiveBlogs = useCallback(async () => {
    try {
      const { blogs: liveBlogs, connected } = await fetchPublicBlogsWithMeta();
      if (connected) {
        // Show ONLY published blogs returned by Supabase/API (even if 0 are published)
        setPostsList(liveBlogs.map(mapAdminBlogToPost));
      } else {
        setPostsList(BLOG_POSTS);
      }
    } catch {
      // Keep fallback state if offline
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLiveBlogs();

    const unsubscribeRealtime = subscribeToBlogChanges(loadLiveBlogs);
    const handleFocus = () => loadLiveBlogs();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadLiveBlogs();
      }
    };

    window.addEventListener(BLOG_UPDATE_EVENT, loadLiveBlogs);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      unsubscribeRealtime();
      window.removeEventListener(BLOG_UPDATE_EVENT, loadLiveBlogs);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadLiveBlogs]);

  // Apply per-article SEO metadata while reader modal is open, restoring previous SEO on close
  useEffect(() => {
    if (!selectedPost) return;

    const prevTitle = document.title;
    const metaDescEl = document.querySelector('meta[name="description"]');
    const prevDesc = metaDescEl?.getAttribute('content') || '';

    document.title = selectedPost.seoTitle || `${selectedPost.title} | CBM Academy`;
    if (metaDescEl) {
      metaDescEl.setAttribute(
        'content',
        selectedPost.metaDescription || selectedPost.excerpt || prevDesc
      );
    }

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedPost(null);
    };
    window.addEventListener('keydown', handleEsc);

    return () => {
      window.removeEventListener('keydown', handleEsc);
      document.title = prevTitle;
      if (metaDescEl && prevDesc) {
        metaDescEl.setAttribute('content', prevDesc);
      }
    };
  }, [selectedPost]);

  const categories = useMemo(() => {
    const unique = Array.from(
      new Set(postsList.map((p) => p.category).filter(Boolean))
    );
    return ['All', ...unique];
  }, [postsList]);

  const visiblePosts = useMemo(() => {
    return postsList.filter((post) => {
      if (activeCategory !== 'All' && post.category !== activeCategory) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          post.title.toLowerCase().includes(q) ||
          post.excerpt.toLowerCase().includes(q) ||
          post.category.toLowerCase().includes(q) ||
          post.author.name.toLowerCase().includes(q) ||
          post.tags.some((t) => t.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [postsList, activeCategory, searchQuery]);

  return (
    <section
      id="blogs"
      className="relative overflow-hidden pt-12 sm:pt-16 pb-12 sm:pb-16 bg-white border-b border-slate-100"
    >
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-6 mb-8 sm:mb-10">
          <div className="space-y-3 max-w-2xl">
            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_ONCE}
              transition={{ duration: 0.6, ease: SMOOTH_EASE_OUT }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-orange-50 text-[#FF6B00] text-xs font-bold uppercase tracking-wider border border-orange-200"
            >
              Insights &amp; Articles
            </motion.div>
            {isStandalonePage ? (
              <motion.h1
                initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={VIEWPORT_ONCE}
                transition={{ duration: 0.6, delay: 0.08, ease: SMOOTH_EASE_OUT }}
                className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#072B57] tracking-tight"
              >
                Digital Marketing &amp; AI Insights
              </motion.h1>
            ) : (
              <motion.h2
                initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={VIEWPORT_ONCE}
                transition={{ duration: 0.6, delay: 0.08, ease: SMOOTH_EASE_OUT }}
                className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#072B57] tracking-tight"
              >
                Digital Marketing &amp; AI Insights
              </motion.h2>
            )}
            <motion.p
              initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT_ONCE}
              transition={{ duration: 0.6, delay: 0.16, ease: SMOOTH_EASE_OUT }}
              className="text-slate-600 text-base leading-relaxed"
            >
              Explore actionable SEO strategies, performance advertising guides, and AI marketing workflows curated by experienced digital marketing trainers at CBM Academy in Okhla, New Delhi.
            </motion.p>
          </div>
        </div>

        {/* Search & Category Filter Bar on Standalone Blogs Page */}
        {isStandalonePage && postsList.length > 0 && (
          <div className="mb-8 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search articles, topics, or tags..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
              />
            </div>

            {categories.length > 2 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategory(cat)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                      activeCategory === cat
                        ? 'bg-[#072B57] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Responsive 3-Column Cards Grid or Empty State */}
        {!isLoading && visiblePosts.length === 0 ? (
          <div className="py-16 text-center rounded-2xl border border-slate-200 bg-slate-50/60 px-6">
            <FileText className="w-9 h-9 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-bold text-[#072B57]">
              {postsList.length === 0
                ? 'No published articles yet'
                : 'No matching articles found'}
            </h3>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              {postsList.length === 0
                ? 'Fresh guides on digital marketing, SEO, and AI workflows will appear here as soon as they are published.'
                : 'Try clearing your search or choosing another category.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {visiblePosts.map((post, index) => (
              <motion.article
                key={post.id}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={VIEWPORT_ONCE}
                transition={{
                  duration: 0.6,
                  delay: Math.min(index * 0.08, 0.32),
                  ease: SMOOTH_EASE_OUT,
                }}
                className="bg-white hover:bg-white rounded-[20px] border border-slate-200/90 hover:border-[#FF6B00]/40 shadow-[0_2px_8px_rgba(0,0,0,0.03)] hover:shadow-[0_12px_28px_rgba(0,0,0,0.08)] hover:-translate-y-[2.5px] transition-all duration-300 overflow-hidden flex flex-col justify-between group"
              >
                <div>
                  {/* Featured Image */}
                  <div className="relative aspect-[16/9] overflow-hidden bg-slate-100">
                    <img
                      src={resolveBlogImage(post)}
                      alt={`${post.title} - CBM Academy Digital Marketing Guide`}
                      title={post.title}
                      width={800}
                      height={450}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    <div className="absolute top-3 left-3 bg-[#072B57]/90 backdrop-blur-xs text-white text-[11px] font-bold px-2.5 py-1 rounded-md shadow-sm">
                      {post.category}
                    </div>
                  </div>

                  {/* Content */}
                  <div className="p-6">
                    {/* Date & Read Time */}
                    <div className="flex items-center gap-3 text-xs text-slate-500 font-medium mb-3">
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {post.date}
                      </span>
                      <span>&bull;</span>
                      <span className="flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {post.readTime}
                      </span>
                    </div>

                    {/* Title */}
                    <h3 className="text-lg font-bold text-[#072B57] group-hover:text-[#FF6B00] transition-colors leading-snug line-clamp-2 mb-3">
                      {post.title}
                    </h3>

                    {/* Excerpt */}
                    <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                      {post.excerpt}
                    </p>
                  </div>
                </div>

                {/* Bottom Action: Author & Read More → */}
                <div className="px-6 pb-6 pt-3 border-t border-slate-100 flex items-center justify-between mt-auto">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-semibold text-slate-800 truncate">
                      {post.author.name}
                    </span>
                  </div>

                  <button
                    onClick={() => setSelectedPost(post)}
                    type="button"
                    id={`read-more-${post.id}`}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#FF6B00] hover:text-[#072B57] transition-colors group/btn cursor-pointer shrink-0 ml-2"
                  >
                    <span>Read More</span>
                    <ArrowRight className="w-4 h-4 transition-transform group-hover/btn:translate-x-1" />
                  </button>
                </div>
              </motion.article>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Blog Reader Modal */}
      {selectedPost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedPost.title}
          onClick={() => setSelectedPost(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 shadow-2xl border border-slate-200 relative text-slate-800"
          >
            <button
              onClick={() => setSelectedPost(null)}
              type="button"
              className="absolute top-5 right-5 p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label="Close article"
            >
              <X className="w-5 h-5" />
            </button>

            {/* Header info */}
            <div className="space-y-3 mb-6 pr-8">
              <div className="text-xs font-bold text-[#FF6B00] uppercase tracking-wider">
                {selectedPost.category}
              </div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-[#072B57] leading-tight">
                {selectedPost.title}
              </h2>
              <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500 pb-4 border-b border-slate-100">
                <span className="font-semibold text-[#072B57]">
                  {selectedPost.author.name}
                  {selectedPost.author.role ? ` (${selectedPost.author.role})` : ''}
                </span>
                <span>&bull;</span>
                <span>{selectedPost.date}</span>
                <span>&bull;</span>
                <span>{selectedPost.readTime}</span>
              </div>
            </div>

            {/* Image */}
            <div className="aspect-[16/9] rounded-xl overflow-hidden mb-6 bg-slate-100">
              <img
                src={resolveBlogImage(selectedPost)}
                alt={`${selectedPost.title} - CBM Academy Industry Insights`}
                title={selectedPost.title}
                width={800}
                height={450}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            {/* Content text */}
            <div className="space-y-4">
              {selectedPost.excerpt && (
                <p className="font-medium text-slate-800 text-base leading-relaxed">
                  {selectedPost.excerpt}
                </p>
              )}

              <div>{renderBlogContent(selectedPost.content)}</div>

              {/* Internal Links for SEO & Next Steps */}
              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                <a
                  href="#course"
                  onClick={() => setSelectedPost(null)}
                  className="font-bold text-[#FF6B00] hover:underline inline-flex items-center gap-1"
                >
                  <span>Explore Courses</span>
                  &rarr;
                </a>
                <a
                  href="#contact"
                  onClick={() => setSelectedPost(null)}
                  className="font-bold text-[#072B57] hover:underline inline-flex items-center gap-1"
                >
                  <span>Contact CBM Academy Admissions</span>
                  &rarr;
                </a>
              </div>
            </div>

            {/* Tags */}
            {selectedPost.tags.length > 0 && (
              <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="font-bold text-slate-500">Topics:</span>
                <span>{selectedPost.tags.map((tag) => `#${tag}`).join(' · ')}</span>
              </div>
            )}

            <div className="mt-8 pt-4 border-t border-slate-100 text-right">
              <button
                onClick={() => setSelectedPost(null)}
                type="button"
                className="px-6 py-2.5 bg-[#FF6B00] hover:bg-[#e05f00] text-white font-bold text-xs rounded-xl shadow-md transition-colors cursor-pointer"
              >
                Close Article
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
