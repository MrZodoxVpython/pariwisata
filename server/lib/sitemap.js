import { query, isDatabaseConfigured } from './db.js';

// The canonical origin is resolved per request: an explicit env override wins,
// otherwise the host the request arrived on is used. Hardcoding a domain here
// would make every deploy publish a sitemap pointing at a site it does not own.
function isPublicOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1') {
      return false;
    }
    if (/\.local$/.test(host)) return false;
    return true;
  } catch (error) {
    return false;
  }
}

export function siteOrigin(req) {
  const candidates = [
    process.env.SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '',
    process.env.APP_BASE_URL,
  ];
  for (const candidate of candidates) {
    if (candidate && isPublicOrigin(candidate)) {
      return String(candidate).replace(/\/+$/, '');
    }
  }

  // Fall back to the host the request came in on. Vercel forwards the original
  // host in x-forwarded-host; Express's req.get('host') covers local dev.
  const host = (req && (req.get('x-forwarded-host') || req.get('host'))) || '';
  if (host) {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const origin = `${proto}://${host}`;
    if (isPublicOrigin(origin)) return origin.replace(/\/+$/, '');
  }

  return '';
}

function urlEntry(loc, { lastmod, changefreq, priority } = {}) {
  const parts = [`    <loc>${escapeXml(loc)}</loc>`];
  if (lastmod) parts.push(`    <lastmod>${lastmod}</lastmod>`);
  if (changefreq) parts.push(`    <changefreq>${changefreq}</changefreq>`);
  if (priority) parts.push(`    <priority>${priority}</priority>`);
  return `  <url>\n${parts.join('\n')}\n  </url>`;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isoDate(value) {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

// Fixed pages that exist regardless of the data in the database. `/gallery`
// and `/packages` list published rows, so they stay even when those lists are
// temporarily empty.
const STATIC_PATHS = [
  { path: '/', changefreq: 'weekly', priority: '1.0' },
  { path: '/packages', changefreq: 'weekly', priority: '0.9' },
  { path: '/gallery', changefreq: 'weekly', priority: '0.7' },
  { path: '/about', changefreq: 'monthly', priority: '0.7' },
  { path: '/articles', changefreq: 'weekly', priority: '0.8' },
  { path: '/contact', changefreq: 'monthly', priority: '0.6' },
  { path: '/privacy', changefreq: 'yearly', priority: '0.3' },
  { path: '/terms', changefreq: 'yearly', priority: '0.3' },
  { path: '/cancellation', changefreq: 'yearly', priority: '0.3' },
];

async function listTours() {
  const { rows } = await query(
    'select id, updated_at from public.tours where active = true order by sort_order, name'
  );
  return rows;
}

async function listArticles() {
  const { rows } = await query(
    'select slug, created_at from public.articles where published = true order by sort_order, created_at desc'
  );
  return rows;
}

export async function buildSitemap(req) {
  const origin = siteOrigin(req);
  const entries = STATIC_PATHS.map((page) =>
    urlEntry(`${origin}${page.path}`, {
      changefreq: page.changefreq,
      priority: page.priority,
    })
  );

  // A sitemap is a discovery aid, not a health check: if the database is down
  // the static pages are still worth serving rather than returning a 500 that
  // crawlers may cache as a hard failure.
  if (isDatabaseConfigured) {
    try {
      const [tours, articles] = await Promise.all([listTours(), listArticles()]);
      for (const tour of tours) {
        entries.push(
          urlEntry(`${origin}/packages/${encodeURIComponent(tour.id)}`, {
            lastmod: isoDate(tour.updated_at),
            changefreq: 'weekly',
            priority: '0.8',
          })
        );
      }
      for (const article of articles) {
        entries.push(
          urlEntry(`${origin}/articles/${encodeURIComponent(article.slug)}`, {
            lastmod: isoDate(article.created_at),
            changefreq: 'monthly',
            priority: '0.6',
          })
        );
      }
    } catch (error) {
      console.warn('sitemap: falling back to static entries:', error.message);
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`;
}
