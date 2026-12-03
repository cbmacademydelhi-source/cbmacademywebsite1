import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseServer, getSupabaseForRequest } from './supabaseServer.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// Seed data defaults for initial synchronization
import {
  COURSE_MODULES,
  BLOG_POSTS,
  VERIFIED_CERTIFICATES,
} from '../src/data/cbmData.ts';

export interface AdminCourse {
  id: string;
  title: string;
  slug?: string;
  category: string;
  duration: string;
  description: string;
  topics: string[];
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdminJob {
  id: string;
  company_name: string;
  company?: string;
  hr_name?: string;
  hr_email?: string;
  hr_phone?: string;
  job_title: string;
  title?: string;
  job_description: string;
  description?: string;
  location: string;
  salary?: string | null;
  experience?: string | null;
  skills: string[];
  requirements?: string[];
  work_type: string;
  type?: string;
  is_remote?: boolean;
  posted_date?: string;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdminBlog {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: string;
  tags?: string[];
  author: string;
  author_role?: string;
  read_time: string;
  image_url: string;
  seo_title?: string | null;
  meta_description?: string | null;
  status: 'draft' | 'published' | 'pending' | 'approved' | 'rejected';
  rejection_reason?: string | null;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AdminCertificate {
  id: string;
  student_name: string;
  course_name: string;
  issue_date: string;
  completion_date?: string;
  grade?: string;
  status: 'active' | 'revoked' | 'approved' | 'deactivated' | 'pending' | 'rejected';
  rejection_reason?: string | null;
  skills_verified?: string[];
  instructor?: string;
  qr_code_seed?: string;
  credential_url?: string;
  created_at?: string;
  updated_at?: string;
}

export interface AdminTestimonial {
  id: string;
  student_name: string;
  designation: string;
  video_url: string;
  thumbnail_url?: string | null;
  display_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface AdminApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  course: string;
  message?: string;
  status: 'pending' | 'reviewed' | 'approved' | 'rejected';
  notes?: string | null;
  created_at: string;
}

export interface AdminEnquiry {
  id: string;
  name: string;
  email: string;
  phone?: string;
  subject?: string;
  message: string;
  status: 'unread' | 'read' | 'contacted' | 'resolved';
  notes?: string | null;
  created_at: string;
}

export interface AdminImage {
  id: string;
  title: string;
  url: string;
  category: 'banner' | 'webinar' | 'course' | 'campus' | 'logo' | 'other';
  alt?: string;
  description?: string;
  dimensions?: string;
  status: 'active' | 'archived';
  created_at?: string;
  updated_at?: string;
}

// In-memory + persistent disk fallback store to guarantee zero downtime even before DDL is executed
const CACHE_FILE = path.join(process.cwd(), 'server', '.admin_store_cache.json');

interface AdminStore {
  courses: AdminCourse[];
  jobs: AdminJob[];
  blogs: AdminBlog[];
  certificates: AdminCertificate[];
  images?: AdminImage[];
  applicationMeta?: Record<string, { status: 'pending' | 'reviewed' | 'approved' | 'rejected'; notes?: string | null }>;
  enquiryMeta?: Record<string, { status: 'unread' | 'read' | 'contacted' | 'resolved'; notes?: string | null }>;
}

function getInitialStore(): AdminStore {
  // Convert COURSE_MODULES to AdminCourse list
  const courses: AdminCourse[] = COURSE_MODULES.map((m) => ({
    id: `course-${m.id}`,
    title: m.title,
    slug: m.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    category: m.level || 'Digital Marketing',
    duration: m.duration || '16 Weeks',
    description: m.shortDescription || '',
    topics: m.syllabus || [],
    status: 'approved',
    approved_at: new Date().toISOString(),
    approved_by: 'CBM Academic Board',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));

  // Start with no demo jobs; only genuine jobs added through the system are stored
  const jobs: AdminJob[] = [];

  // Convert BLOG_POSTS to AdminBlog list
  const blogs: AdminBlog[] = BLOG_POSTS.map((b) => ({
    id: b.id,
    title: b.title,
    slug: b.id,
    excerpt: b.excerpt,
    content: b.content || b.excerpt,
    category: b.category,
    author: b.author.name,
    author_role: b.author.role,
    read_time: b.readTime || '5 min read',
    image_url: b.imageUrl,
    status: 'approved',
    published_at: b.date,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));

  // Convert VERIFIED_CERTIFICATES to AdminCertificate list
  const certificates: AdminCertificate[] = Object.values(VERIFIED_CERTIFICATES).map((c) => ({
    id: c.id,
    student_name: c.studentName,
    course_name: c.courseName,
    issue_date: c.issueDate,
    completion_date: c.completionDate,
    grade: c.grade,
    status: c.status === 'VERIFIED' ? 'active' : 'revoked',
    skills_verified: c.skillsVerified,
    instructor: c.instructor,
    qr_code_seed: c.qrCodeSeed,
    credential_url: c.credentialUrl,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));

  // Initial Website Images / Banners
  const images: AdminImage[] = [
    {
      id: 'img-cbm-logo',
      title: 'CBM Academy Official Logo',
      url: '/assets/aistudio/CBM_Agency_Logo.png_ae66f4fb.png',
      category: 'logo',
      alt: 'CBM Academy Official Logo',
      dimensions: '512x512',
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'img-hero-preview',
      title: 'Hero Welcome Video Preview',
      url: 'https://images.unsplash.com/photo-1552664730-d307ca884978?auto=format&fit=crop&w=1200&q=80',
      category: 'banner',
      alt: 'CBM Academy Practical Classroom Experience',
      dimensions: '1:1 Square Preview',
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'img-marketing-banner',
      title: 'Digital Marketing & AI Banner',
      url: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=1200&q=80',
      category: 'banner',
      alt: 'Digital Marketing Strategy and Growth',
      dimensions: '16:9 Banner',
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'img-webinar-banner',
      title: 'Live Masterclass Promo Poster',
      url: 'https://images.unsplash.com/photo-1485827404703-89b55fcc595e?auto=format&fit=crop&w=1200&q=80',
      category: 'webinar',
      alt: 'CBM Academy Live Masterclass Session',
      dimensions: '16:9 Landscape',
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'img-campus-lab',
      title: 'Practical Workstation Lab & Classroom',
      url: 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&w=1200&q=80',
      category: 'campus',
      alt: 'CBM Academy Okhla Lab',
      dimensions: '16:10',
      status: 'active',
      created_at: new Date().toISOString(),
    },
    {
      id: 'img-cert-badge',
      title: 'Official CBM Verified Credential Seal',
      url: 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1200&q=80',
      category: 'course',
      alt: 'CBM Academy Verified Certificate Badge',
      dimensions: 'Square Emblem',
      status: 'active',
      created_at: new Date().toISOString(),
    },
  ];

  return { courses, jobs, blogs, certificates, images };
}

let store: AdminStore = getInitialStore();

function loadStore() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = fs.readFileSync(CACHE_FILE, 'utf8');
      const parsed = JSON.parse(data);
      if (parsed && Array.isArray(parsed.courses)) {
        if (Array.isArray(parsed.jobs)) {
          parsed.jobs = parsed.jobs.filter(
            (j: AdminJob) =>
              !/^JOB-10[1-6]$/i.test(String(j?.id || '')) &&
              !/^demo\.hr\./i.test(String(j?.hr_email || ''))
          );
        }
        store = parsed;
      }
    }
  } catch (err) {
    console.warn('[Admin Store] Read notice:', err);
  }
}

function saveStore() {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.warn('[Admin Store] Write notice:', err);
  }
}

loadStore();
if (!fs.existsSync(CACHE_FILE)) {
  saveStore();
}

// Global schema notices for visibility in the Admin UI
export let lastSupabaseNotice: {
  table: string;
  code?: string;
  message?: string;
  timestamp: string;
} | null = null;

// ==============================================================================
// COURSES
// ==============================================================================
export async function getAdminCourses(): Promise<AdminCourse[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('courses')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        return data as AdminCourse[];
      }
      if (error) {
        lastSupabaseNotice = {
          table: 'courses',
          code: error.code,
          message: error.message,
          timestamp: new Date().toISOString(),
        };
      }
    } catch (err: any) {
      lastSupabaseNotice = {
        table: 'courses',
        message: err?.message || 'Connection error',
        timestamp: new Date().toISOString(),
      };
    }
  }
  return store.courses;
}

export async function saveAdminCourse(course: Partial<AdminCourse>): Promise<AdminCourse> {
  const now = new Date().toISOString();
  const id = course.id || `course-${Date.now()}`;
  const record: AdminCourse = {
    id,
    title: course.title || 'Untitled Course',
    slug: course.slug || course.title?.toLowerCase().replace(/[^a-z0-9]+/g, '-') || id,
    category: course.category || 'Digital Marketing',
    duration: course.duration || '16 Weeks',
    description: course.description || '',
    topics: course.topics || [],
    status: course.status || 'pending',
    rejection_reason: course.rejection_reason || null,
    approved_at: course.status === 'approved' ? (course.approved_at || now) : null,
    approved_by: course.status === 'approved' ? (course.approved_by || 'CBM Administrator') : null,
    created_at: course.created_at || now,
    updated_at: now,
  };

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase.from('courses').upsert([record], { onConflict: 'id' });
    } catch (err) {
      console.warn('[Supabase Courses Upsert Notice]:', err);
    }
  }

  const existingIdx = store.courses.findIndex((c) => c.id === id);
  if (existingIdx >= 0) {
    store.courses[existingIdx] = record;
  } else {
    store.courses.unshift(record);
  }
  saveStore();
  return record;
}

export async function deleteAdminCourse(id: string): Promise<boolean> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase.from('courses').delete().eq('id', id);
    } catch {}
  }
  store.courses = store.courses.filter((c) => c.id !== id);
  saveStore();
  return true;
}

// ==============================================================================
// JOBS
// ==============================================================================
export async function getAdminJobs(): Promise<AdminJob[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      // 1. Query job_listings in Supabase
      const { data: listings, error: listErr } = await supabase
        .from('job_listings')
        .select('*')
        .order('created_at', { ascending: false });
      if (!listErr && listings && listings.length > 0) {
        return listings.map((j: any) => ({
          id: String(j.id),
          company_name: j.company_name || 'Hiring Partner',
          hr_name: j.hr_name || 'Placement Cell',
          hr_email: j.hr_email || 'office@cbmacademy.in',
          hr_phone: j.hr_phone || '+91-92115-83150',
          job_title: j.job_title || 'Marketing Executive',
          job_description: j.job_description || '',
          location: j.location || 'Delhi NCR',
          salary: j.salary || null,
          experience: j.experience || null,
          skills: Array.isArray(j.skills) ? j.skills : [],
          work_type: j.work_type || 'Full-time',
          is_remote: false,
          status: j.status || 'approved',
          created_at: j.created_at || new Date().toISOString(),
          updated_at: j.updated_at || new Date().toISOString(),
        }));
      }

      // 2. Query jobs table
      const { data, error } = await supabase
        .from('jobs')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data && data.length > 0) {
        return data as AdminJob[];
      }
    } catch (err: any) {
      console.warn('[Supabase Jobs read notice]:', err?.message);
    }
  }
  return store.jobs;
}

export async function getPublicApprovedJobs(): Promise<AdminJob[]> {
  const all = await getAdminJobs();
  return all.filter((j) => j.status === 'approved');
}

export async function saveAdminJob(job: Partial<AdminJob>): Promise<AdminJob> {
  const now = new Date().toISOString();
  const id = job.id || `job-${Date.now()}`;
  const record: AdminJob = {
    id,
    company_name: job.company_name || 'Hiring Company',
    hr_name: job.hr_name || 'Hiring Manager',
    hr_email: job.hr_email || 'hr@company.com',
    hr_phone: job.hr_phone || '+91-92115-83150',
    job_title: job.job_title || 'Marketing Executive',
    job_description: job.job_description || '',
    location: job.location || 'Delhi NCR',
    salary: job.salary || null,
    experience: job.experience || null,
    skills: job.skills || [],
    work_type: job.work_type || 'Full-time',
    is_remote: Boolean(job.is_remote),
    status: job.status || 'pending',
    rejection_reason: job.rejection_reason || null,
    approved_at: job.status === 'approved' ? (job.approved_at || now) : null,
    approved_by: job.status === 'approved' ? (job.approved_by || 'CBM Placement Cell') : null,
    created_at: job.created_at || now,
    updated_at: now,
  };

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      // Upsert to job_listings with matching schema columns
      await supabase.from('job_listings').upsert([
        {
          id: record.id,
          company_name: record.company_name,
          job_title: record.job_title,
          job_description: record.job_description,
          location: record.location,
          salary: record.salary,
          experience: record.experience,
          skills: record.skills,
          work_type: record.work_type,
          hr_name: record.hr_name,
          hr_email: record.hr_email,
          hr_phone: record.hr_phone,
          status: record.status,
          created_at: record.created_at,
          updated_at: record.updated_at,
        },
      ], { onConflict: 'id' });
    } catch (err) {
      console.warn('[Supabase job_listings Upsert Notice]:', err);
    }

    try {
      await supabase.from('jobs').upsert([record], { onConflict: 'id' });
    } catch {}
  }

  const existingIdx = store.jobs.findIndex((j) => j.id === id);
  if (existingIdx >= 0) {
    store.jobs[existingIdx] = record;
  } else {
    store.jobs.unshift(record);
  }
  saveStore();
  return record;
}

export async function deleteAdminJob(id: string): Promise<boolean> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      await supabase.from('job_listings').delete().eq('id', id);
    } catch {}
    try {
      await supabase.from('jobs').delete().eq('id', id);
    } catch {}
  }
  store.jobs = store.jobs.filter((j) => j.id !== id);
  saveStore();
  return true;
}

// ==============================================================================
// BLOGS
// ==============================================================================
function normalizeBlogSlugServer(rawSlug: string, fallbackTitle: string, fallbackId: string): string {
  const source = (rawSlug || fallbackTitle || fallbackId).trim().toLowerCase();
  const slug = source
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/(^-|-$)+/g, '');
  return slug || fallbackId.toLowerCase();
}

export async function getAdminBlogs(authToken?: string): Promise<AdminBlog[]> {
  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('blogs')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        return data as AdminBlog[];
      }
    } catch {}
  }
  return store.blogs;
}

export async function getPublicApprovedBlogs(): Promise<AdminBlog[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('blogs')
        .select('*')
        .in('status', ['published', 'approved'])
        .order('published_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        return data as AdminBlog[];
      }
    } catch {}
  }
  return store.blogs.filter((b) => b.status === 'published' || b.status === 'approved');
}

export async function saveAdminBlog(
  blog: Partial<AdminBlog>,
  authToken?: string
): Promise<AdminBlog> {
  const now = new Date().toISOString();
  const id = (blog.id || '').trim() || `blog-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const normalizedStatus: AdminBlog['status'] =
    blog.status === 'published' ||
    blog.status === 'draft' ||
    blog.status === 'approved' ||
    blog.status === 'pending' ||
    blog.status === 'rejected'
      ? blog.status
      : 'draft';

  const isPublished = normalizedStatus === 'published' || normalizedStatus === 'approved';
  const tags = Array.isArray(blog.tags)
    ? blog.tags.map((t) => String(t).trim()).filter(Boolean)
    : [];

  const rawImageUrl = String(blog.image_url || '').trim();
  const isSafeServerImageUrl = (u: string) => {
    if (!u) return false;
    if (u.startsWith('/assets/')) return true;
    try {
      const parsed = new URL(u);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const record: AdminBlog = {
    id,
    title: String(blog.title || 'Untitled Post').trim(),
    slug: normalizeBlogSlugServer(String(blog.slug || ''), String(blog.title || ''), id),
    excerpt: String(blog.excerpt || '').trim(),
    content: String(blog.content || blog.excerpt || '').trim(),
    category: String(blog.category || 'Digital Marketing').trim() || 'Digital Marketing',
    tags,
    author: String(blog.author || 'CBM Academy Faculty').trim() || 'CBM Academy Faculty',
    author_role: String(blog.author_role || 'Digital Marketing Mentor').trim(),
    read_time: String(blog.read_time || '5 min read').trim() || '5 min read',
    image_url: isSafeServerImageUrl(rawImageUrl) ? rawImageUrl : '',
    seo_title: blog.seo_title ? String(blog.seo_title).trim() : null,
    meta_description: blog.meta_description ? String(blog.meta_description).trim() : null,
    status: normalizedStatus,
    rejection_reason: blog.rejection_reason || null,
    published_at: isPublished ? blog.published_at || now : blog.published_at || null,
    created_at: blog.created_at || now,
    updated_at: now,
  };

  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      let { data, error } = await supabase
        .from('blogs')
        .upsert([record], { onConflict: 'id' })
        .select()
        .maybeSingle();

      if (error && (error.code === 'PGRST204' || error.code === '42703' || /column/i.test(error.message || ''))) {
        const legacyPayload = {
          id: record.id,
          title: record.title,
          slug: record.slug,
          excerpt: record.excerpt,
          content: record.content,
          category: record.category,
          author: record.author,
          read_time: record.read_time,
          image_url: record.image_url,
          status: isPublished ? 'approved' : 'pending',
          published_at: record.published_at,
          created_at: record.created_at,
          updated_at: record.updated_at,
        };
        const retry = await supabase
          .from('blogs')
          .upsert([legacyPayload], { onConflict: 'id' })
          .select()
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (!error && data) {
        return { ...record, ...(data as AdminBlog) };
      }
      if (error) {
        throw new Error(error.message || 'Failed to save blog post to database.');
      }
    } catch (err: any) {
      console.warn('[Supabase Blogs Upsert Notice]:', err?.message || err);
      throw err;
    }
  }

  const existingIdx = store.blogs.findIndex((b) => b.id === id);
  if (existingIdx >= 0) {
    store.blogs[existingIdx] = record;
  } else {
    store.blogs.unshift(record);
  }
  saveStore();
  return record;
}

export async function deleteAdminBlog(id: string, authToken?: string): Promise<boolean> {
  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    const { error } = await supabase.from('blogs').delete().eq('id', id);
    if (error) {
      throw new Error(error.message || 'Failed to delete blog post from database.');
    }
  }
  store.blogs = store.blogs.filter((b) => b.id !== id);
  saveStore();
  return true;
}

// ==============================================================================
// CERTIFICATES
// ==============================================================================
export async function getAdminCertificates(authToken?: string): Promise<AdminCertificate[]> {
  const supabase = getSupabaseForRequest(authToken);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('certificates')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && Array.isArray(data)) {
        return data as AdminCertificate[];
      }
    } catch {}
  }
  return store.certificates;
}

export async function verifyCertificateById(certId: string): Promise<AdminCertificate | null> {
  const cleanId = certId.trim().toUpperCase();
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('certificates')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      if (!error && data) {
        return data as AdminCertificate;
      }
    } catch {}
  }
  const all = await getAdminCertificates();
  const match = all.find((c) => c.id.toUpperCase() === cleanId);
  if (match) {
    return match;
  }
  return null;
}

export async function saveAdminCertificate(
  cert: Partial<AdminCertificate>,
  authToken?: string
): Promise<AdminCertificate> {
  const now = new Date().toISOString();
  const id = (cert.id || `CBM-2026-${Math.floor(1000 + Math.random() * 9000)}`).trim().toUpperCase();
  const record: AdminCertificate = {
    id,
    student_name: cert.student_name || 'Graduate Student',
    course_name: cert.course_name || 'Master in AI-Powered Digital Marketing & Growth Specialization',
    issue_date: cert.issue_date || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    completion_date: cert.completion_date || cert.issue_date || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }),
    grade: cert.grade || 'Grade A+ (Distinction)',
    status: cert.status || 'active',
    rejection_reason: cert.rejection_reason || null,
    skills_verified: cert.skills_verified || ['AI SEO', 'Meta Ads', 'Google Ads PMax', 'GA4 Analytics'],
    instructor: cert.instructor || 'CBM Academic Board & Directorate',
    qr_code_seed: cert.qr_code_seed || `CBM-SECURE-AUTH-${id}`,
    credential_url: cert.credential_url || `https://cbmacademy.in/#certificate?id=${id}`,
    created_at: cert.created_at || now,
    updated_at: now,
  };

  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw new Error('Supabase is not configured on the server.');
  }

  const { data, error } = await supabase
    .from('certificates')
    .upsert([record], { onConflict: 'id' })
    .select()
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Failed to save certificate to Supabase.');
  }

  return (data as AdminCertificate) || record;
}

export async function deleteAdminCertificate(id: string, authToken?: string): Promise<boolean> {
  const cleanId = id.trim().toUpperCase();
  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw new Error('Supabase is not configured on the server.');
  }

  const { error } = await supabase.from('certificates').delete().eq('id', cleanId);
  if (error) {
    throw new Error(error.message || 'Failed to delete certificate from Supabase.');
  }
  return true;
}

// ==============================================================================
// APPLICATIONS (form_submissions in Supabase)
// ==============================================================================
export async function getAdminApplications(): Promise<AdminApplication[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('form_submissions')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data) {
        return data.map((row: any) => {
          const id = String(row.Id || row.id || '');
          const meta = store.applicationMeta?.[id];
          return {
            id,
            name: row.Name || row.name || 'Anonymous Applicant',
            email: row.Email || row.email || '',
            phone: row.Phone || row.phone || '',
            course: row.Course || row.course || 'Digital Marketing',
            message: row.Message || row.message || '',
            status: meta?.status || row.status || 'pending',
            notes: meta?.notes !== undefined ? meta.notes : (row.notes || null),
            created_at: row.created_at || new Date().toISOString(),
          };
        });
      }
    } catch (err) {
      console.warn('[Supabase form_submissions read notice]:', err);
    }
  }
  return [];
}

export async function updateApplicationStatus(
  id: string,
  status: 'pending' | 'reviewed' | 'approved' | 'rejected',
  notes?: string
): Promise<boolean> {
  if (!store.applicationMeta) store.applicationMeta = {};
  store.applicationMeta[id] = {
    status,
    notes: notes !== undefined ? notes : (store.applicationMeta[id]?.notes || null),
  };
  saveStore();

  const supabase = getSupabaseServer();
  const safeId = String(id || '').trim();
  if (supabase && /^[a-zA-Z0-9_-]{1,128}$/.test(safeId)) {
    try {
      const updates: any = { status };
      if (typeof notes === 'string') updates.notes = notes;
      await supabase
        .from('form_submissions')
        .update(updates)
        .or(`Id.eq.${safeId},id.eq.${safeId}`);
    } catch {}
  }
  return true;
}

export async function deleteApplication(id: string): Promise<boolean> {
  if (store.applicationMeta?.[id]) {
    delete store.applicationMeta[id];
    saveStore();
  }
  const supabase = getSupabaseServer();
  const safeId = String(id || '').trim();
  if (supabase && /^[a-zA-Z0-9_-]{1,128}$/.test(safeId)) {
    try {
      const { error } = await supabase
        .from('form_submissions')
        .delete()
        .or(`Id.eq.${safeId},id.eq.${safeId}`);
      return !error;
    } catch {
      return false;
    }
  }
  return false;
}

// ==============================================================================
// ENQUIRIES (contact_submissions in Supabase)
// ==============================================================================
export async function getAdminEnquiries(): Promise<AdminEnquiry[]> {
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('contact_submissions')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && data) {
        return data.map((row: any) => {
          const id = String(row.id || row.Id || '');
          const meta = store.enquiryMeta?.[id];
          return {
            id,
            name: row.name || row.full_name || row.Name || 'Visitor',
            full_name: row.full_name || row.Name || 'Visitor',
            email: row.email || row.Email || '',
            phone: row.phone || row.Phone || '',
            subject: row.subject || row.Subject || '',
            message: row.message || row.Message || '',
            status: meta?.status || row.status || 'unread',
            notes: meta?.notes !== undefined ? meta.notes : (row.notes || null),
            created_at: row.created_at || new Date().toISOString(),
          };
        });
      }
    } catch (err) {
      console.warn('[Supabase contact_submissions read notice]:', err);
    }
  }
  return [];
}

export async function updateEnquiryStatus(
  id: string,
  status: 'unread' | 'read' | 'contacted' | 'resolved',
  notes?: string
): Promise<boolean> {
  if (!store.enquiryMeta) store.enquiryMeta = {};
  store.enquiryMeta[id] = {
    status,
    notes: notes !== undefined ? notes : (store.enquiryMeta[id]?.notes || null),
  };
  saveStore();

  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const updates: any = { status };
      if (typeof notes === 'string') updates.notes = notes;
      await supabase
        .from('contact_submissions')
        .update(updates)
        .eq('id', id);
    } catch {}
  }
  return true;
}

export async function deleteEnquiry(id: string): Promise<boolean> {
  if (store.enquiryMeta?.[id]) {
    delete store.enquiryMeta[id];
    saveStore();
  }
  const supabase = getSupabaseServer();
  if (supabase) {
    try {
      const { error } = await supabase
        .from('contact_submissions')
        .delete()
        .eq('id', id);
      return !error;
    } catch {
      return false;
    }
  }
  return false;
}

// ==============================================================================
// STATS / PENDING APPROVAL QUEUE
// ==============================================================================
export async function getDashboardStats() {
  const [courses, jobs, blogs, certificates, applications, enquiries] = await Promise.all([
    getAdminCourses(),
    getAdminJobs(),
    getAdminBlogs(),
    getAdminCertificates(),
    getAdminApplications(),
    getAdminEnquiries(),
  ]);

  const pendingCourses = courses.filter((c) => c.status === 'pending');
  const approvedCourses = courses.filter((c) => c.status === 'approved');
  const rejectedCourses = courses.filter((c) => c.status === 'rejected');

  const pendingJobs = jobs.filter((j) => j.status === 'pending');
  const approvedJobs = jobs.filter((j) => j.status === 'approved');
  const rejectedJobs = jobs.filter((j) => j.status === 'rejected');

  const pendingBlogs = blogs.filter((b) => b.status === 'pending');
  const approvedBlogs = blogs.filter((b) => b.status === 'approved');

  const pendingApplications = applications.filter((a) => a.status === 'pending');
  const unreadEnquiries = enquiries.filter((e) => e.status === 'unread');

  return {
    courses: {
      total: courses.length,
      pending: pendingCourses.length,
      approved: approvedCourses.length,
      rejected: rejectedCourses.length,
    },
    jobs: {
      total: jobs.length,
      pending: pendingJobs.length,
      approved: approvedJobs.length,
      rejected: rejectedJobs.length,
    },
    blogs: {
      total: blogs.length,
      pending: pendingBlogs.length,
      approved: approvedBlogs.length,
    },
    certificates: {
      total: certificates.length,
      active: certificates.filter((c) => c.status === 'approved' || c.status === 'active').length,
    },
    applications: {
      total: applications.length,
      pending: pendingApplications.length,
    },
    enquiries: {
      total: enquiries.length,
      unread: unreadEnquiries.length,
    },
    pendingQueue: {
      courses: pendingCourses,
      jobs: pendingJobs,
      blogs: pendingBlogs,
      applications: pendingApplications,
      enquiries: unreadEnquiries,
    },
    dbNotice: lastSupabaseNotice,
  };
}

// -----------------------------------------------------------------------------
// IMAGES & BANNERS ADMIN
// -----------------------------------------------------------------------------
export async function getAdminImages(): Promise<AdminImage[]> {
  loadStore();
  if (!store.images || store.images.length === 0) {
    store.images = getInitialStore().images || [];
    saveStore();
  }
  return store.images;
}

export async function saveAdminImage(data: Partial<AdminImage>): Promise<AdminImage> {
  loadStore();
  if (!store.images) store.images = [];
  const id = data.id || `img-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
  const existingIdx = store.images.findIndex((i) => i.id === id);

  const record: AdminImage = {
    id,
    title: data.title || 'Untitled Image',
    url: data.url || '',
    category: data.category || 'banner',
    alt: data.alt || data.title || '',
    description: data.description || '',
    dimensions: data.dimensions || '',
    status: data.status || 'active',
    created_at: existingIdx >= 0 ? store.images[existingIdx].created_at : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    store.images[existingIdx] = record;
  } else {
    store.images.unshift(record);
  }

  saveStore();
  return record;
}

export async function deleteAdminImage(id: string): Promise<boolean> {
  loadStore();
  if (!store.images) return true;
  store.images = store.images.filter((i) => i.id !== id);
  saveStore();
  return true;
}

// ==============================================================================
// STUDENT VIDEO TESTIMONIALS (Persistent Supabase `testimonials` table)
// ==============================================================================

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const IMAGEKIT_VIDEO_EXT_REGEX = /\.(mp4|webm|mov|m4v|m3u8|ogg|ogv)$/i;
const MAX_URL_LENGTH = 2048;

function createHttpError(message: string, status: number): Error {
  const err = new Error(message);
  (err as any).status = status;
  return err;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  );
}

export function isValidImageKitVideoUrlServer(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return false;
  if (/(?:^|\/)\.\.?(?:\/|$)|%2e%2e/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;

    const host = parsed.hostname.toLowerCase();
    const isImageKitHost =
      host === 'ik.imagekit.io' ||
      (host.endsWith('.imagekit.io') && host.length > '.imagekit.io'.length);
    if (!isImageKitHost) return false;

    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.some((seg) => seg === '.' || seg === '..')) return false;

    // ik.imagekit.io URLs must include /<imagekit_id>/<file_path>
    if (host === 'ik.imagekit.io' && segments.length < 2) return false;
    if (segments.length < 1) return false;

    const lastSegment = decodeURIComponent(segments[segments.length - 1]);
    return IMAGEKIT_VIDEO_EXT_REGEX.test(lastSegment);
  } catch {
    return false;
  }
}

export function isSafeThumbnailUrlServer(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLocalHostname(parsed.hostname)) return false;
    return parsed.pathname.length > 1;
  } catch {
    return false;
  }
}

function isMissingTestimonialColumnError(error: any, columnName: string): boolean {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    new RegExp(`\\b${columnName}\\b`, 'i').test(msg)
  );
}

function mapTestimonialSupabaseError(error: any, fallbackMessage: string): Error {
  const code = String(error?.code || '');
  const msg = String(error?.message || '');

  if (code === '42501' || /row-level security|permission denied/i.test(msg)) {
    return createHttpError(
      'Forbidden: Supabase RLS rejected this write. Sign in with an authorized Supabase admin account or configure SUPABASE_SERVICE_ROLE_KEY on the server.',
      403
    );
  }
  if (code === '42P01' || code === 'PGRST205' || /relation .*testimonials.* does not exist/i.test(msg)) {
    return createHttpError(
      "Supabase 'testimonials' table is not initialized yet. Run supabase_testimonials_schema.sql in Supabase SQL Editor.",
      503
    );
  }
  if (code === '23514') {
    return createHttpError(
      'Invalid testimonial field values. Ensure video_url is a valid HTTPS ImageKit video URL and display_order is non-negative.',
      400
    );
  }
  return createHttpError(msg || fallbackMessage, 500);
}

function normalizeServerTestimonialRow(raw: any): AdminTestimonial {
  const isActive =
    typeof raw?.is_active === 'boolean'
      ? raw.is_active
      : typeof raw?.is_published === 'boolean'
      ? raw.is_published
      : true;

  const rawOrder = Number(raw?.display_order);
  const displayOrder = Number.isFinite(rawOrder) && rawOrder >= 0 ? Math.floor(rawOrder) : 1;

  return {
    id: String(raw?.id || '').trim(),
    student_name: String(raw?.student_name || '').trim(),
    designation: String(raw?.designation || 'Student').trim() || 'Student',
    video_url: String(raw?.video_url || '').trim(),
    thumbnail_url: raw?.thumbnail_url ? String(raw.thumbnail_url).trim() : null,
    display_order: displayOrder,
    is_active: isActive,
    created_at: raw?.created_at ? String(raw.created_at) : undefined,
    updated_at: raw?.updated_at ? String(raw.updated_at) : undefined,
  };
}

export async function getAdminTestimonials(authToken?: string): Promise<AdminTestimonial[]> {
  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw createHttpError('Supabase is not configured on the server.', 503);
  }

  const { data, error } = await supabase
    .from('testimonials')
    .select('*')
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) {
    throw mapTestimonialSupabaseError(error, 'Failed to load testimonials from Supabase.');
  }

  return Array.isArray(data) ? data.map(normalizeServerTestimonialRow) : [];
}

export async function getPublicActiveTestimonials(): Promise<AdminTestimonial[]> {
  const supabase = getSupabaseServer();
  if (!supabase) {
    return [];
  }

  const queryByCol = async (col: 'is_active' | 'is_published') =>
    supabase
      .from('testimonials')
      .select('*')
      .eq(col, true)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: false });

  let { data, error } = await queryByCol('is_active');

  if (error && isMissingTestimonialColumnError(error, 'is_active')) {
    const retry = await queryByCol('is_published');
    data = retry.data;
    error = retry.error;
  }

  if (error || !Array.isArray(data)) {
    return [];
  }

  return data
    .map(normalizeServerTestimonialRow)
    .filter((item) => item.is_active && isValidImageKitVideoUrlServer(item.video_url));
}

export async function saveAdminTestimonial(
  input: Partial<AdminTestimonial>,
  authToken?: string
): Promise<AdminTestimonial> {
  const studentName = String(input.student_name || '').trim();
  if (!studentName || studentName.length > 120) {
    throw createHttpError('Student Name is required (up to 120 characters).', 400);
  }

  const videoUrl = String(input.video_url || '').trim();
  if (!isValidImageKitVideoUrlServer(videoUrl)) {
    throw createHttpError(
      'Please provide a valid ImageKit HTTPS video URL ending in a supported video format (.mp4, .webm, .mov, .m4v, .m3u8, .ogg, .ogv), e.g. https://ik.imagekit.io/your_id/video.mp4.',
      400
    );
  }

  const rawThumb = String(input.thumbnail_url || '').trim();
  let thumbnailUrl: string | null = null;
  if (rawThumb) {
    if (!isSafeThumbnailUrlServer(rawThumb)) {
      throw createHttpError('Thumbnail URL must be a valid public HTTPS image URL.', 400);
    }
    thumbnailUrl = rawThumb;
  }

  const designation = String(input.designation || 'Student').trim().slice(0, 120) || 'Student';
  const parsedOrder = Number(input.display_order);
  const displayOrder =
    Number.isFinite(parsedOrder) && parsedOrder >= 0 ? Math.floor(parsedOrder) : 1;
  const isActive = typeof input.is_active === 'boolean' ? input.is_active : true;

  const incomingId = String(input.id || '').trim();
  const isEditingExisting = Boolean(incomingId);
  if (isEditingExisting && !UUID_REGEX.test(incomingId)) {
    throw createHttpError('Invalid testimonial identifier.', 400);
  }

  const id = isEditingExisting ? incomingId : crypto.randomUUID();
  const now = new Date().toISOString();

  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw createHttpError('Supabase is not configured on the server.', 503);
  }

  const buildPayload = (activeCol: 'is_active' | 'is_published') => {
    const base: Record<string, any> = {
      id,
      student_name: studentName,
      designation,
      video_url: videoUrl,
      thumbnail_url: thumbnailUrl,
      display_order: displayOrder,
      updated_at: now,
    };
    base[activeCol] = isActive;
    if (!isEditingExisting) {
      base.created_at = input.created_at || now;
    }
    return base;
  };

  const runUpsert = async (activeCol: 'is_active' | 'is_published') =>
    supabase
      .from('testimonials')
      .upsert([buildPayload(activeCol)], { onConflict: 'id' })
      .select()
      .maybeSingle();

  let { data, error } = await runUpsert('is_active');

  if (error && isMissingTestimonialColumnError(error, 'is_active')) {
    const retry = await runUpsert('is_published');
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    throw mapTestimonialSupabaseError(error, 'Failed to save testimonial to Supabase.');
  }

  return normalizeServerTestimonialRow(
    data || {
      id,
      student_name: studentName,
      designation,
      video_url: videoUrl,
      thumbnail_url: thumbnailUrl,
      display_order: displayOrder,
      is_active: isActive,
      created_at: input.created_at || now,
      updated_at: now,
    }
  );
}

export async function updateAdminTestimonial(
  id: string,
  input: Partial<AdminTestimonial>,
  authToken?: string
): Promise<AdminTestimonial> {
  const cleanId = String(id || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    throw createHttpError('Invalid testimonial identifier.', 400);
  }

  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw createHttpError('Supabase is not configured on the server.', 503);
  }

  const updates: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };

  if (input.student_name !== undefined) {
    const studentName = String(input.student_name || '').trim();
    if (!studentName || studentName.length > 120) {
      throw createHttpError('Student Name is required (up to 120 characters).', 400);
    }
    updates.student_name = studentName;
  }

  if (input.designation !== undefined) {
    const designation = String(input.designation || '').trim().slice(0, 120);
    if (!designation) {
      throw createHttpError('Designation cannot be empty.', 400);
    }
    updates.designation = designation;
  }

  if (input.video_url !== undefined) {
    const videoUrl = String(input.video_url || '').trim();
    if (!isValidImageKitVideoUrlServer(videoUrl)) {
      throw createHttpError(
        'Please provide a valid ImageKit HTTPS video URL ending in a supported video format (.mp4, .webm, .mov, .m4v, .m3u8, .ogg, .ogv).',
        400
      );
    }
    updates.video_url = videoUrl;
  }

  if (input.thumbnail_url !== undefined) {
    const rawThumb = String(input.thumbnail_url || '').trim();
    if (!rawThumb) {
      updates.thumbnail_url = null;
    } else if (!isSafeThumbnailUrlServer(rawThumb)) {
      throw createHttpError('Thumbnail URL must be a valid public HTTPS image URL.', 400);
    } else {
      updates.thumbnail_url = rawThumb;
    }
  }

  if (input.display_order !== undefined) {
    const parsedOrder = Number(input.display_order);
    if (!Number.isFinite(parsedOrder) || parsedOrder < 0) {
      throw createHttpError('Display order must be a non-negative integer.', 400);
    }
    updates.display_order = Math.floor(parsedOrder);
  }

  const hasActiveUpdate = typeof input.is_active === 'boolean';
  if (input.is_active !== undefined && !hasActiveUpdate) {
    throw createHttpError('is_active must be a boolean.', 400);
  }

  if (Object.keys(updates).length === 1 && !hasActiveUpdate) {
    throw createHttpError('No valid fields provided to update.', 400);
  }

  const runUpdate = async (activeCol: 'is_active' | 'is_published') => {
    const payload = { ...updates };
    if (hasActiveUpdate) {
      payload[activeCol] = input.is_active;
    }
    return supabase
      .from('testimonials')
      .update(payload)
      .eq('id', cleanId)
      .select()
      .maybeSingle();
  };

  let { data, error } = await runUpdate('is_active');

  if (hasActiveUpdate && error && isMissingTestimonialColumnError(error, 'is_active')) {
    const retry = await runUpdate('is_published');
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    throw mapTestimonialSupabaseError(error, 'Failed to update testimonial in Supabase.');
  }

  if (!data) {
    throw createHttpError('Testimonial not found.', 404);
  }

  return normalizeServerTestimonialRow(data);
}

export async function setAdminTestimonialStatus(
  id: string,
  isActive: boolean,
  authToken?: string
): Promise<AdminTestimonial> {
  if (typeof isActive !== 'boolean') {
    throw createHttpError('is_active boolean flag is required.', 400);
  }
  return updateAdminTestimonial(id, { is_active: isActive }, authToken);
}

export async function reorderAdminTestimonials(
  orderedIds: string[],
  authToken?: string
): Promise<AdminTestimonial[]> {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0 || orderedIds.length > 200) {
    throw createHttpError('A valid list of testimonial IDs is required to reorder.', 400);
  }

  const cleanIds = orderedIds
    .map((id) => String(id || '').trim())
    .filter((id) => UUID_REGEX.test(id));

  if (cleanIds.length !== orderedIds.length) {
    throw createHttpError('One or more testimonial IDs are invalid.', 400);
  }

  if (new Set(cleanIds).size !== cleanIds.length) {
    throw createHttpError('Duplicate testimonial IDs are not allowed when reordering.', 400);
  }

  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw createHttpError('Supabase is not configured on the server.', 503);
  }

  const now = new Date().toISOString();
  for (let i = 0; i < cleanIds.length; i++) {
    const { data, error } = await supabase
      .from('testimonials')
      .update({ display_order: i + 1, updated_at: now })
      .eq('id', cleanIds[i])
      .select('id');
    if (error) {
      throw mapTestimonialSupabaseError(error, 'Failed to update testimonial display order.');
    }
    if (!Array.isArray(data) || data.length === 0) {
      throw createHttpError(
        'Could not update testimonial display order (record not found or blocked by permissions).',
        404
      );
    }
  }

  return getAdminTestimonials(authToken);
}

export async function deleteAdminTestimonial(
  id: string,
  authToken?: string
): Promise<boolean> {
  const cleanId = String(id || '').trim();
  if (!UUID_REGEX.test(cleanId)) {
    throw createHttpError('Invalid testimonial identifier.', 400);
  }

  const supabase = getSupabaseForRequest(authToken);
  if (!supabase) {
    throw createHttpError('Supabase is not configured on the server.', 503);
  }

  const { data, error } = await supabase
    .from('testimonials')
    .delete()
    .eq('id', cleanId)
    .select('id');

  if (error) {
    throw mapTestimonialSupabaseError(error, 'Failed to delete testimonial from Supabase.');
  }

  if (!Array.isArray(data) || data.length === 0) {
    throw createHttpError('Testimonial not found.', 404);
  }

  return true;
}



