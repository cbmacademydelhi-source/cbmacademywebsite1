import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  AdminBlog,
  saveBlog,
  deleteBlog,
  uploadBlogImageFile,
  isBlogPublishedStatus,
  normalizeBlogSlug,
  isSafeBlogImageUrl,
  lastAdminApiError,
} from '../../services/adminService';
import { renderBlogContent, estimateReadTime } from '../../utils/blogRenderer';
import { useScrollLock } from '../../utils/useScrollLock';
import {
  FileText,
  Search,
  Plus,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  Edit2,
  Trash2,
  AlertTriangle,
  X,
  Upload,
  Globe,
  EyeOff,
  Calendar,
  Tag,
  Link2,
  RefreshCw,
  Heading2,
  Heading3,
  Bold,
  List,
  ListOrdered,
  Quote,
  Image as ImageIcon,
  Send,
  Save,
  Sparkles,
} from 'lucide-react';

interface AdminBlogsProps {
  blogs: AdminBlog[];
  onRefresh: () => void;
}

const PRESET_CATEGORIES = [
  'Digital Marketing',
  'SEO & GEO',
  'Google & Meta Ads',
  'AI & Automation',
  'Performance Marketing',
  'Social Media Growth',
  'Analytics & CRO',
  'Career & Agency',
];

interface BlogFormState {
  id?: string;
  title: string;
  slug: string;
  image_url: string;
  author: string;
  author_role: string;
  category: string;
  tags: string[];
  excerpt: string;
  content: string;
  published_date: string; // YYYY-MM-DD
  read_time: string;
  seo_title: string;
  meta_description: string;
  status: 'draft' | 'published';
  created_at?: string;
}

function toDateInputValue(isoOrDate?: string | null): string {
  if (!isoOrDate) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return parsed.toISOString().slice(0, 10);
}

function toIsoFromDateInput(dateStr: string): string {
  const clean = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return new Date(`${clean}T09:00:00.000Z`).toISOString();
  }
  return new Date().toISOString();
}

function formatDisplayDate(iso?: string | null): string {
  if (!iso) return 'Not scheduled';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not scheduled';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function createEmptyFormState(): BlogFormState {
  return {
    title: '',
    slug: '',
    image_url: '',
    author: 'CBM Academy Faculty',
    author_role: 'Digital Marketing Mentor',
    category: 'Digital Marketing',
    tags: [],
    excerpt: '',
    content: '',
    published_date: new Date().toISOString().slice(0, 10),
    read_time: '5 min read',
    seo_title: '',
    meta_description: '',
    status: 'draft',
  };
}

function mapBlogToFormState(blog: AdminBlog): BlogFormState {
  return {
    id: blog.id,
    title: blog.title || '',
    slug: blog.slug || normalizeBlogSlug('', blog.title || '', blog.id),
    image_url: blog.image_url || '',
    author: blog.author || 'CBM Academy Faculty',
    author_role: blog.author_role || 'Digital Marketing Mentor',
    category: blog.category || 'Digital Marketing',
    tags: Array.isArray(blog.tags) ? blog.tags : [],
    excerpt: blog.excerpt || '',
    content: blog.content || '',
    published_date: toDateInputValue(blog.published_at || blog.created_at),
    read_time: blog.read_time || estimateReadTime(blog.content || ''),
    seo_title: blog.seo_title || '',
    meta_description: blog.meta_description || '',
    status: isBlogPublishedStatus(blog.status) ? 'published' : 'draft',
    created_at: blog.created_at,
  };
}

export const AdminBlogs: React.FC<AdminBlogsProps> = ({ blogs, onRefresh }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  const [previewBlog, setPreviewBlog] = useState<AdminBlog | null>(null);
  const [formState, setFormState] = useState<BlogFormState | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [readTimeTouched, setReadTimeTouched] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const [editorTab, setEditorTab] = useState<'write' | 'preview'>('write');
  const [deleteTarget, setDeleteTarget] = useState<AdminBlog | null>(null);

  const [actionLoading, setActionLoading] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const contentTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useScrollLock(Boolean(previewBlog || formState || deleteTarget));

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  };

  // Close active modal on Escape
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (previewBlog) {
        setPreviewBlog(null);
      } else if (formState && !actionLoading) {
        setFormState(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deleteTarget, previewBlog, formState, actionLoading]);

  const stats = useMemo(() => {
    const published = blogs.filter((b) => isBlogPublishedStatus(b.status)).length;
    const drafts = blogs.length - published;
    return { total: blogs.length, published, drafts };
  }, [blogs]);

  const categories = useMemo(() => {
    const set = new Set<string>(PRESET_CATEGORIES);
    blogs.forEach((b) => {
      if (b.category?.trim()) set.add(b.category.trim());
    });
    return Array.from(set);
  }, [blogs]);

  const filteredBlogs = useMemo(() => {
    return blogs.filter((b) => {
      const isPub = isBlogPublishedStatus(b.status);
      if (statusFilter === 'published' && !isPub) return false;
      if (statusFilter === 'draft' && isPub) return false;
      if (categoryFilter !== 'all' && b.category !== categoryFilter) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const tagsStr = Array.isArray(b.tags) ? b.tags.join(' ').toLowerCase() : '';
        return (
          b.title.toLowerCase().includes(q) ||
          b.slug.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.excerpt.toLowerCase().includes(q) ||
          tagsStr.includes(q)
        );
      }
      return true;
    });
  }, [blogs, statusFilter, categoryFilter, search]);

  const openCreateModal = () => {
    setFormState(createEmptyFormState());
    setSlugTouched(false);
    setReadTimeTouched(false);
    setTagInput('');
    setEditorTab('write');
    setFormError(null);
  };

  const openEditModal = (blog: AdminBlog) => {
    setFormState(mapBlogToFormState(blog));
    setSlugTouched(true);
    setReadTimeTouched(true);
    setTagInput('');
    setEditorTab('write');
    setFormError(null);
  };

  const handleTitleChange = (nextTitle: string) => {
    setFormState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        title: nextTitle,
        slug: slugTouched ? prev.slug : normalizeBlogSlug('', nextTitle),
      };
    });
  };

  const handleContentChange = (nextContent: string) => {
    setFormState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        content: nextContent,
        read_time: readTimeTouched ? prev.read_time : estimateReadTime(nextContent),
      };
    });
  };

  const insertFormatting = (prefix: string, suffix = '', placeholder = '') => {
    const textarea = contentTextareaRef.current;
    if (!textarea || !formState) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const current = formState.content;
    const selected = current.slice(start, end) || placeholder;

    const needsNewlineBefore =
      (prefix.startsWith('##') || prefix.startsWith('- ') || prefix.startsWith('1. ') || prefix.startsWith('> ')) &&
      start > 0 &&
      current[start - 1] !== '\n';

    const leading = needsNewlineBefore ? '\n\n' : '';
    const replacement = `${leading}${prefix}${selected}${suffix}`;
    const updated = current.slice(0, start) + replacement + current.slice(end);

    handleContentChange(updated);

    window.requestAnimationFrame(() => {
      textarea.focus();
      const cursorStart = start + leading.length + prefix.length;
      const cursorEnd = cursorStart + selected.length;
      textarea.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const addTagsFromInput = (raw: string) => {
    const incoming = raw
      .split(',')
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean);
    if (incoming.length === 0) return;

    setFormState((prev) => {
      if (!prev) return prev;
      const existingLower = new Set(prev.tags.map((t) => t.toLowerCase()));
      const nextTags = [...prev.tags];
      incoming.forEach((tag) => {
        if (!existingLower.has(tag.toLowerCase()) && nextTags.length < 12) {
          nextTags.push(tag);
          existingLower.add(tag.toLowerCase());
        }
      });
      return { ...prev, tags: nextTags };
    });
    setTagInput('');
  };

  const removeTag = (tagToRemove: string) => {
    setFormState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        tags: prev.tags.filter((t) => t !== tagToRemove),
      };
    });
  };

  const handleImageFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setUploadingImage(true);
    setFormError(null);
    try {
      const result = await uploadBlogImageFile(file);
      if (result.success && result.url) {
        setFormState((prev) => (prev ? { ...prev, image_url: result.url! } : prev));
        showToast('success', 'Featured image uploaded to cloud storage.');
      } else {
        setFormError(result.message || 'Failed to upload image.');
      }
    } catch (err: any) {
      setFormError(err?.message || 'Unexpected error uploading image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveBlog = async (targetStatus?: 'draft' | 'published') => {
    if (!formState) return;
    setFormError(null);

    const title = formState.title.trim();
    const excerpt = formState.excerpt.trim();
    const content = formState.content.trim();
    const author = formState.author.trim();
    const imageUrl = formState.image_url.trim();

    if (!title) {
      setFormError('Blog title is required.');
      return;
    }
    if (!excerpt) {
      setFormError('Short description is required.');
      return;
    }
    if (!content) {
      setFormError('Full blog content is required.');
      return;
    }
    if (!author) {
      setFormError('Author name is required.');
      return;
    }
    if (imageUrl && !isSafeBlogImageUrl(imageUrl)) {
      setFormError('Featured image URL must start with https:// or http://.');
      return;
    }

    // Include any pending typed tag not yet submitted with Enter
    let finalTags = [...formState.tags];
    if (tagInput.trim()) {
      const extra = tagInput
        .split(',')
        .map((t) => t.trim().replace(/^#+/, ''))
        .filter(Boolean);
      const lower = new Set(finalTags.map((t) => t.toLowerCase()));
      extra.forEach((t) => {
        if (!lower.has(t.toLowerCase())) {
          finalTags.push(t);
          lower.add(t.toLowerCase());
        }
      });
    }

    const finalStatus = targetStatus || formState.status;
    const finalSlug = normalizeBlogSlug(formState.slug, title, formState.id);

    // Client-side unique slug check against loaded blogs
    const slugConflict = blogs.find(
      (b) => b.slug.toLowerCase() === finalSlug.toLowerCase() && b.id !== formState.id
    );
    if (slugConflict) {
      setFormError(`URL slug "${finalSlug}" is already used by "${slugConflict.title}". Please choose a unique slug.`);
      return;
    }

    setActionLoading(true);
    try {
      const payload: Partial<AdminBlog> = {
        id: formState.id,
        title,
        slug: finalSlug,
        image_url: imageUrl,
        author,
        author_role: formState.author_role.trim() || 'Digital Marketing Mentor',
        category: formState.category.trim() || 'Digital Marketing',
        tags: finalTags,
        excerpt,
        content,
        read_time: formState.read_time.trim() || estimateReadTime(content),
        seo_title: formState.seo_title.trim() || null,
        meta_description: formState.meta_description.trim() || null,
        status: finalStatus,
        published_at: formState.published_date
          ? toIsoFromDateInput(formState.published_date)
          : finalStatus === 'published'
          ? new Date().toISOString()
          : null,
        created_at: formState.created_at,
      };

      const saved = await saveBlog(payload);
      if (saved) {
        showToast(
          'success',
          finalStatus === 'published'
            ? `"${saved.title}" published and live on the website.`
            : `"${saved.title}" saved as Draft.`
        );
        setFormState(null);
        onRefresh();
      } else {
        setFormError(lastAdminApiError || 'Failed to save blog post to database.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleTogglePublish = async (blog: AdminBlog) => {
    const currentlyPublished = isBlogPublishedStatus(blog.status);
    const nextStatus: 'draft' | 'published' = currentlyPublished ? 'draft' : 'published';

    setActionLoading(true);
    try {
      const updated = await saveBlog({
        ...blog,
        status: nextStatus,
        published_at:
          nextStatus === 'published'
            ? blog.published_at || new Date().toISOString()
            : blog.published_at,
      });

      if (updated) {
        showToast(
          'success',
          nextStatus === 'published'
            ? `"${blog.title}" is now Published on the public website.`
            : `"${blog.title}" unpublished and moved to Drafts.`
        );
        if (previewBlog?.id === blog.id) {
          setPreviewBlog(updated);
        }
        onRefresh();
      } else {
        showToast('error', lastAdminApiError || 'Failed to update blog status.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;

    setActionLoading(true);
    try {
      const ok = await deleteBlog(target.id);
      if (ok) {
        showToast('success', `"${target.title}" was permanently deleted.`);
        if (previewBlog?.id === target.id) setPreviewBlog(null);
        setDeleteTarget(null);
        onRefresh();
      } else {
        showToast('error', lastAdminApiError || 'Failed to delete blog post.');
      }
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed top-4 right-4 z-[60] px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-semibold flex items-center gap-2.5 border transition-all max-w-md ${
            toast.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : 'bg-rose-50 text-rose-900 border-rose-200'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header & Create CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#072B57] flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#FF6B00]" />
            <span>Blog Management</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Create, edit, preview, and publish articles directly to Supabase. Only <strong>Published</strong> blogs appear on the public website.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#FF6B00] hover:bg-[#e55f00] text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm transition cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Blog Post</span>
        </button>
      </div>

      {/* Summary Stats Cards */}
      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Total Posts</div>
          <div className="text-2xl font-extrabold text-[#072B57] mt-1 tabular-nums">
            {stats.total}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Published (Live)</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {stats.published}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500">Drafts</div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1 tabular-nums">
            {stats.drafts}
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by title, slug, author, category, or tags..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Category Filter */}
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20"
          >
            <option value="all">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          {/* Status Segmented Filter */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg shrink-0">
            {(
              [
                { id: 'all', label: `All (${stats.total})` },
                { id: 'published', label: `Published (${stats.published})` },
                { id: 'draft', label: `Drafts (${stats.drafts})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition cursor-pointer whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#072B57] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Blogs Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-[11px] uppercase font-bold tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3.5">Blog Post</th>
                <th className="px-4 py-3.5">Author</th>
                <th className="px-4 py-3.5">Category</th>
                <th className="px-4 py-3.5">Publish Date</th>
                <th className="px-4 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredBlogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-14 text-center">
                    <div className="max-w-sm mx-auto space-y-2">
                      <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                      <div className="text-sm font-bold text-slate-700">
                        {blogs.length === 0
                          ? 'No blog posts yet'
                          : 'No matching blog posts'}
                      </div>
                      <p className="text-xs text-slate-500">
                        {blogs.length === 0
                          ? 'Create your first blog post to start publishing SEO-ready content on CBM Academy.'
                          : 'Try adjusting your search query, category, or status filter.'}
                      </p>
                      {blogs.length === 0 && (
                        <button
                          type="button"
                          onClick={openCreateModal}
                          className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 bg-[#072B57] hover:bg-[#0A3D78] text-white text-xs font-bold rounded-lg transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create First Blog</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredBlogs.map((blog) => {
                  const isPublished = isBlogPublishedStatus(blog.status);
                  return (
                    <tr key={blog.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-5 py-4 max-w-md">
                        <div className="flex items-start gap-3">
                          {blog.image_url ? (
                            <img
                              src={blog.image_url}
                              alt={blog.title}
                              referrerPolicy="no-referrer"
                              className="w-16 h-11 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                            />
                          ) : (
                            <div className="w-16 h-11 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center shrink-0 text-slate-400">
                              <ImageIcon className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 text-xs sm:text-sm line-clamp-1">
                              {blog.title}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                              /blogs/{blog.slug}
                            </div>
                            {Array.isArray(blog.tags) && blog.tags.length > 0 && (
                              <div className="text-[11px] text-slate-500 truncate mt-1">
                                {blog.tags.slice(0, 3).map((t) => `#${t}`).join(' · ')}
                                {blog.tags.length > 3 ? ` +${blog.tags.length - 3}` : ''}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4 text-xs whitespace-nowrap">
                        <div className="font-semibold text-slate-800">{blog.author}</div>
                        {blog.author_role && (
                          <div className="text-[11px] text-slate-400">{blog.author_role}</div>
                        )}
                      </td>

                      <td className="px-4 py-4 text-xs font-semibold text-[#072B57] whitespace-nowrap">
                        {blog.category}
                      </td>

                      <td className="px-4 py-4 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                        {formatDisplayDate(blog.published_at || blog.created_at)}
                      </td>

                      <td className="px-4 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                            isPublished
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {isPublished ? (
                            <Globe className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Clock className="w-3 h-3 text-amber-600" />
                          )}
                          <span>{isPublished ? 'Published' : 'Draft'}</span>
                        </span>
                      </td>

                      <td className="px-5 py-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewBlog(blog)}
                            className="p-2 text-slate-500 hover:text-[#072B57] hover:bg-slate-100 rounded-lg transition cursor-pointer"
                            title="Preview Blog"
                            aria-label={`Preview ${blog.title}`}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(blog)}
                            className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            title="Edit Blog"
                            aria-label={`Edit ${blog.title}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={actionLoading}
                            onClick={() => handleTogglePublish(blog)}
                            className={`p-2 rounded-lg transition cursor-pointer disabled:opacity-50 ${
                              isPublished
                                ? 'text-amber-600 hover:bg-amber-50'
                                : 'text-emerald-600 hover:bg-emerald-50'
                            }`}
                            title={
                              isPublished
                                ? 'Unpublish (Move to Draft)'
                                : 'Publish to Public Website'
                            }
                            aria-label={
                              isPublished
                                ? `Unpublish ${blog.title}`
                                : `Publish ${blog.title}`
                            }
                          >
                            {isPublished ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Send className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={actionLoading}
                            onClick={() => setDeleteTarget(blog)}
                            className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer disabled:opacity-50"
                            title="Delete Blog"
                            aria-label={`Delete ${blog.title}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* =================================================================== */}
      {/* CREATE / EDIT BLOG MODAL                                            */}
      {/* =================================================================== */}
      {formState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={formState.id ? 'Edit Blog Post' : 'Create Blog Post'}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
        >
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div>
                <h3 className="text-base sm:text-lg font-extrabold text-[#072B57]">
                  {formState.id ? 'Edit Blog Post' : 'Create New Blog Post'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All changes save directly to Supabase. Drafts stay private until published.
                </p>
              </div>
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setFormState(null)}
                aria-label="Close editor"
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {formError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2.5">
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Title & URL Slug */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-7">
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    placeholder="e.g. Complete Guide to AI-Powered SEO in 2026"
                    className="w-full px-3 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                </div>

                <div className="md:col-span-5">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-700">
                      URL Slug *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSlugTouched(false);
                        setFormState((prev) =>
                          prev ? { ...prev, slug: normalizeBlogSlug('', prev.title) } : prev
                        );
                      }}
                      className="text-[11px] font-semibold text-[#FF6B00] hover:underline cursor-pointer"
                    >
                      Auto-generate
                    </button>
                  </div>
                  <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-[#072B57]/20 focus-within:border-[#072B57]">
                    <span className="px-2.5 py-2.5 bg-slate-50 text-slate-400 text-xs font-mono border-r border-slate-200 shrink-0">
                      /blogs/
                    </span>
                    <input
                      type="text"
                      value={formState.slug}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setFormState({
                          ...formState,
                          slug: e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9-\s]/g, '')
                            .replace(/\s+/g, '-'),
                        });
                      }}
                      placeholder="ai-powered-seo-guide"
                      className="w-full px-2.5 py-2.5 text-xs font-mono text-slate-800 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Featured Image Upload & URL */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block">
                      Featured Image
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Upload a 16:9 cover image (PNG, JPG, WebP, max 10 MB) or paste an image URL.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleImageFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#072B57] hover:bg-[#0A3D78] text-white rounded-lg transition cursor-pointer disabled:opacity-60"
                    >
                      {uploadingImage ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      <span>{uploadingImage ? 'Uploading...' : 'Upload Image'}</span>
                    </button>
                    {formState.image_url && (
                      <button
                        type="button"
                        onClick={() => setFormState({ ...formState, image_url: '' })}
                        className="px-2.5 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-8">
                    <div className="relative">
                      <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        value={formState.image_url}
                        onChange={(e) =>
                          setFormState({ ...formState, image_url: e.target.value })
                        }
                        placeholder="https://... (uploaded automatically or paste direct image URL)"
                        className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-4">
                    <div className="aspect-[16/9] rounded-lg overflow-hidden border border-slate-200 bg-white flex items-center justify-center">
                      {formState.image_url && isSafeBlogImageUrl(formState.image_url) ? (
                        <img
                          src={formState.image_url}
                          alt="Featured preview"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>No cover selected</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Author, Role, Category, Publish Date, Read Time */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Author *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.author}
                    onChange={(e) =>
                      setFormState({ ...formState, author: e.target.value })
                    }
                    placeholder="CBM Academy Faculty"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Author Role
                  </label>
                  <input
                    type="text"
                    value={formState.author_role}
                    onChange={(e) =>
                      setFormState({ ...formState, author_role: e.target.value })
                    }
                    placeholder="Digital Marketing Mentor"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Category *
                  </label>
                  <input
                    type="text"
                    list="cbm-blog-categories"
                    value={formState.category}
                    onChange={(e) =>
                      setFormState({ ...formState, category: e.target.value })
                    }
                    placeholder="Digital Marketing"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                  <datalist id="cbm-blog-categories">
                    {categories.map((cat) => (
                      <option key={cat} value={cat} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Publish Date
                  </label>
                  <input
                    type="date"
                    value={formState.published_date}
                    onChange={(e) =>
                      setFormState({ ...formState, published_date: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                </div>
              </div>

              {/* Tags & Read Time */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                <div className="sm:col-span-9">
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Tags
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 p-2 border border-slate-200 rounded-lg bg-white focus-within:ring-2 focus-within:ring-[#072B57]/20 focus-within:border-[#072B57]">
                    {formState.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-[#072B57] text-xs font-semibold border border-slate-200"
                      >
                        <span>#{tag}</span>
                        <button
                          type="button"
                          onClick={() => removeTag(tag)}
                          aria-label={`Remove tag ${tag}`}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          addTagsFromInput(tagInput);
                        } else if (
                          e.key === 'Backspace' &&
                          !tagInput &&
                          formState.tags.length > 0
                        ) {
                          removeTag(formState.tags[formState.tags.length - 1]);
                        }
                      }}
                      onBlur={() => {
                        if (tagInput.trim()) addTagsFromInput(tagInput);
                      }}
                      placeholder="Type tag and press Enter (e.g. SEO, Meta Ads, AI)"
                      className="flex-1 min-w-[160px] px-1.5 py-0.5 text-xs focus:outline-none"
                    />
                  </div>
                </div>

                <div className="sm:col-span-3">
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    Read Time
                  </label>
                  <input
                    type="text"
                    value={formState.read_time}
                    onChange={(e) => {
                      setReadTimeTouched(true);
                      setFormState({ ...formState, read_time: e.target.value });
                    }}
                    placeholder="5 min read"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                  />
                </div>
              </div>

              {/* Short Description */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Short Description *
                </label>
                <textarea
                  rows={2}
                  required
                  value={formState.excerpt}
                  onChange={(e) =>
                    setFormState({ ...formState, excerpt: e.target.value })
                  }
                  placeholder="Write a crisp 1–2 sentence summary shown on blog cards and article intros..."
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                />
              </div>

              {/* Full Content with Formatting Toolbar & Live Preview */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700">
                    Full Content *
                  </label>

                  <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setEditorTab('write')}
                      className={`px-3 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                        editorTab === 'write'
                          ? 'bg-white text-[#072B57] shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Write
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorTab('preview')}
                      className={`px-3 py-1 text-[11px] font-bold rounded-md transition cursor-pointer ${
                        editorTab === 'preview'
                          ? 'bg-white text-[#072B57] shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Live Preview
                    </button>
                  </div>
                </div>

                {editorTab === 'write' ? (
                  <div className="border border-slate-200 rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-[#072B57]/20 focus-within:border-[#072B57]">
                    {/* Rich Formatting Toolbar */}
                    <div className="flex flex-wrap items-center gap-1 px-2.5 py-2 bg-slate-50 border-b border-slate-200">
                      <button
                        type="button"
                        onClick={() => insertFormatting('## ', '', 'Section Heading')}
                        title="Insert Heading (H2)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <Heading2 className="w-3.5 h-3.5" />
                        <span>H2</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertFormatting('### ', '', 'Subheading')}
                        title="Insert Subheading (H3)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <Heading3 className="w-3.5 h-3.5" />
                        <span>H3</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertFormatting('**', '**', 'bold text')}
                        title="Bold"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <Bold className="w-3.5 h-3.5" />
                        <span>Bold</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertFormatting('- ', '', 'Bullet point')}
                        title="Bullet List"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <List className="w-3.5 h-3.5" />
                        <span>Bullets</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertFormatting('1. ', '', 'Step one')}
                        title="Numbered List"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <ListOrdered className="w-3.5 h-3.5" />
                        <span>Numbered</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => insertFormatting('> ', '', 'Key takeaway or quote')}
                        title="Blockquote"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white hover:text-[#072B57] rounded border border-transparent hover:border-slate-200 transition cursor-pointer"
                      >
                        <Quote className="w-3.5 h-3.5" />
                        <span>Quote</span>
                      </button>
                    </div>

                    <textarea
                      ref={contentTextareaRef}
                      rows={10}
                      required
                      value={formState.content}
                      onChange={(e) => handleContentChange(e.target.value)}
                      placeholder="Write the full article here. Use ## for headings, **bold** for emphasis, - for bullet points, and > for callout quotes."
                      className="w-full p-3.5 text-xs sm:text-sm text-slate-800 leading-relaxed focus:outline-none resize-y"
                    />
                  </div>
                ) : (
                  <div className="min-h-[240px] p-5 rounded-xl border border-slate-200 bg-white">
                    {formState.content.trim() ? (
                      renderBlogContent(formState.content)
                    ) : (
                      <p className="text-xs text-slate-400 italic">
                        Nothing written yet. Switch to Write mode to compose your article.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* SEO Metadata & Google Preview */}
              <div className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-4">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#FF6B00]" />
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#072B57]">
                    SEO & Search Settings
                  </h4>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700">
                        SEO Meta Title
                      </label>
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          (formState.seo_title || formState.title).length > 60
                            ? 'text-amber-600 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {(formState.seo_title || formState.title).length}/60
                      </span>
                    </div>
                    <input
                      type="text"
                      value={formState.seo_title}
                      onChange={(e) =>
                        setFormState({ ...formState, seo_title: e.target.value })
                      }
                      placeholder={formState.title || 'Defaults to Blog Title if left blank'}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700">
                        Meta Description
                      </label>
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          (formState.meta_description || formState.excerpt).length > 160
                            ? 'text-amber-600 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {(formState.meta_description || formState.excerpt).length}/160
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={formState.meta_description}
                      onChange={(e) =>
                        setFormState({ ...formState, meta_description: e.target.value })
                      }
                      placeholder={
                        formState.excerpt || 'Defaults to Short Description if left blank'
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#072B57]/20 focus:border-[#072B57]"
                    />
                  </div>
                </div>

                {/* Live Search Snippet Preview */}
                <div className="p-3.5 rounded-lg bg-white border border-slate-200">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Search Result Preview
                  </div>
                  <div className="text-xs text-emerald-700 font-medium truncate">
                    https://cbmacademy.in/blogs/
                    {normalizeBlogSlug(formState.slug, formState.title)}
                  </div>
                  <div className="text-sm font-bold text-[#1a0dab] truncate mt-0.5">
                    {formState.seo_title.trim() ||
                      formState.title.trim() ||
                      'Blog Post Title | CBM Academy'}
                  </div>
                  <p className="text-xs text-slate-600 line-clamp-2 mt-0.5">
                    {formState.meta_description.trim() ||
                      formState.excerpt.trim() ||
                      'Your article meta description will appear here in search results.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Current status:</span>
                <span
                  className={`font-bold ${
                    formState.status === 'published' ? 'text-emerald-700' : 'text-amber-600'
                  }`}
                >
                  {formState.status === 'published' ? 'Published' : 'Draft'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => setFormState(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/70 rounded-lg transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionLoading || uploadingImage}
                  onClick={() => handleSaveBlog('draft')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded-lg transition cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  disabled={actionLoading || uploadingImage}
                  onClick={() => handleSaveBlog('published')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#FF6B00] hover:bg-[#e55f00] text-white rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {actionLoading ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {formState.id && formState.status === 'published'
                      ? 'Update Published'
                      : 'Publish Blog'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* LIVE ARTICLE PREVIEW MODAL                                          */}
      {/* =================================================================== */}
      {previewBlog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview: ${previewBlog.title}`}
          onClick={() => setPreviewBlog(null)}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
          >
            {/* Preview Top Bar */}
            <div className="px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-2.5 text-xs">
                <span className="font-bold text-[#072B57]">{previewBlog.category}</span>
                <span className="text-slate-300">·</span>
                <span
                  className={`font-bold ${
                    isBlogPublishedStatus(previewBlog.status)
                      ? 'text-emerald-700'
                      : 'text-amber-600'
                  }`}
                >
                  {isBlogPublishedStatus(previewBlog.status)
                    ? 'Published on Website'
                    : 'Draft (Private)'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = previewBlog;
                    setPreviewBlog(null);
                    openEditModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#072B57] bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => handleTogglePublish(previewBlog)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white rounded-lg transition cursor-pointer disabled:opacity-50 ${
                    isBlogPublishedStatus(previewBlog.status)
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {isBlogPublishedStatus(previewBlog.status) ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Unpublish</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Publish Now</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewBlog(null)}
                  aria-label="Close preview"
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Preview Content */}
            <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-5">
              {previewBlog.image_url && isSafeBlogImageUrl(previewBlog.image_url) && (
                <div className="aspect-[16/9] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src={previewBlog.image_url}
                    alt={previewBlog.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#072B57] leading-tight">
                  {previewBlog.title}
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-2.5">
                  <span className="font-semibold text-[#072B57]">
                    {previewBlog.author}
                    {previewBlog.author_role ? ` (${previewBlog.author_role})` : ''}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {formatDisplayDate(previewBlog.published_at || previewBlog.created_at)}
                  </span>
                  <span>·</span>
                  <span>{previewBlog.read_time}</span>
                </div>
              </div>

              {previewBlog.excerpt && (
                <p className="text-sm sm:text-base font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  {previewBlog.excerpt}
                </p>
              )}

              <div>{renderBlogContent(previewBlog.content)}</div>

              {Array.isArray(previewBlog.tags) && previewBlog.tags.length > 0 && (
                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <Tag className="w-3.5 h-3.5 text-[#FF6B00]" />
                  <span>{previewBlog.tags.map((t) => `#${t}`).join(' · ')}</span>
                </div>
              )}

              {/* SEO Metadata Summary */}
              <div className="pt-4 border-t border-slate-100 text-xs space-y-1 text-slate-500">
                <div>
                  <strong className="text-slate-700">URL Slug:</strong>{' '}
                  <span className="font-mono">/blogs/{previewBlog.slug}</span>
                </div>
                <div>
                  <strong className="text-slate-700">SEO Title:</strong>{' '}
                  {previewBlog.seo_title || previewBlog.title}
                </div>
                <div>
                  <strong className="text-slate-700">Meta Description:</strong>{' '}
                  {previewBlog.meta_description || previewBlog.excerpt}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* DELETE CONFIRMATION MODAL                                           */}
      {/* =================================================================== */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete blog post"
          onClick={() => !actionLoading && setDeleteTarget(null)}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Blog Post?</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Are you sure you want to permanently delete{' '}
                  <strong className="text-slate-900">&ldquo;{deleteTarget.title}&rdquo;</strong>?
                  This removes it from Supabase and the public website immediately and cannot be undone.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition cursor-pointer disabled:opacity-50"
              >
                {actionLoading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Delete Permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
