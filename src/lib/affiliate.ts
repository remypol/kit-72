/**
 * Affiliate link engine — the single place where outbound shop links get
 * their partner IDs. Used three ways:
 *   1. src/middleware.ts rewrites every shop <a> in the built HTML
 *   2. React components call decorateUrl() for links rendered client-side
 *   3. src/scripts/outbound.ts reports clicks to analytics
 *
 * IDs come from PUBLIC_* env vars (see .env.example). A merchant with no ID
 * configured keeps its plain link, so nothing breaks before sign-up.
 */

export type Merchant = 'amazon' | 'bol' | 'ration1' | 'sichersatt' | 'ecoflow' | 'allpowers';

export interface AffiliateConfig {
  amazonTags: Partial<Record<'es' | 'de' | 'nl', string>>;
  bolPartnerId?: string;
  awinPublisherId?: string;
}

/**
 * Awin advertiser IDs. Only programmes that accepted publisher 2996923 belong
 * here; Awin forwards a link for any other programme but pays nothing for it.
 * EcoFlow NL and ALLPOWERS NL accepted on 3 Dec 2026 (5 % each). ration1.de
 * declined, so its links stay plain.
 */
const AWIN_MERCHANT_IDS: Partial<Record<Merchant, string>> = {
  ecoflow: '123332',
  allpowers: '125964',
};

/**
 * Awin publisher account 2996923 is shared with tapwater.uk. Every Kit-72 link
 * carries clickref "kit72", so Awin's reports can split Kit-72's sales out.
 */
const AWIN_PUBLISHER_ID = '2996923';
const AWIN_CLICKREF = 'kit72';

export interface DecoratedLink {
  url: string;
  merchant: Merchant | null;
  /** true when a partner ID was applied */
  tagged: boolean;
}

/**
 * Read each partner ID by its full name. Vite replaces every
 * `import.meta.env.PUBLIC_X` with its value; reading the env object as a whole
 * would ship all PUBLIC_ variables (including Vercel's git metadata) in the
 * client bundle. Outside Vite (scripts, tests) import.meta.env is undefined.
 */
function readEnv(): Record<string, string | undefined> {
  try {
    return {
      PUBLIC_AMAZON_TAG: import.meta.env.PUBLIC_AMAZON_TAG,
      PUBLIC_AMAZON_TAG_ES: import.meta.env.PUBLIC_AMAZON_TAG_ES,
      PUBLIC_AMAZON_TAG_DE: import.meta.env.PUBLIC_AMAZON_TAG_DE,
      PUBLIC_AMAZON_TAG_NL: import.meta.env.PUBLIC_AMAZON_TAG_NL,
      PUBLIC_BOL_PARTNER_ID: import.meta.env.PUBLIC_BOL_PARTNER_ID,
      PUBLIC_AWIN_PUBLISHER_ID: import.meta.env.PUBLIC_AWIN_PUBLISHER_ID,
    };
  } catch {
    return {};
  }
}
const env = readEnv();

export function configFromEnv(e: Record<string, string | undefined> = env): AffiliateConfig {
  const clean = (v?: string) => (v && v.trim() ? v.trim() : undefined);
  return {
    amazonTags: {
      es: clean(e.PUBLIC_AMAZON_TAG_ES) ?? clean(e.PUBLIC_AMAZON_TAG),
      de: clean(e.PUBLIC_AMAZON_TAG_DE),
      nl: clean(e.PUBLIC_AMAZON_TAG_NL),
    },
    bolPartnerId: clean(e.PUBLIC_BOL_PARTNER_ID),
    awinPublisherId: clean(e.PUBLIC_AWIN_PUBLISHER_ID) ?? AWIN_PUBLISHER_ID,
  };
}

export function merchantOf(rawUrl: string): Merchant | null {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
  if (/^amazon\.(es|de|nl)$/.test(host)) return 'amazon';
  if (host === 'bol.com' || host === 'partner.bol.com') return 'bol';
  if (host === 'ration1.de') return 'ration1';
  if (host === 'sichersatt.de') return 'sichersatt';
  if (host === 'nl.ecoflow.com') return 'ecoflow';
  if (host === 'iallpowers.nl') return 'allpowers';
  return null;
}

export function decorateUrl(rawUrl: string, cfg: AffiliateConfig = configFromEnv()): DecoratedLink {
  const merchant = merchantOf(rawUrl);
  if (!merchant) return { url: rawUrl, merchant: null, tagged: false };

  const url = new URL(rawUrl);

  if (merchant === 'amazon') {
    const tld = url.hostname.split('.').pop() as 'es' | 'de' | 'nl';
    const tag = cfg.amazonTags[tld];
    if (!tag) return { url: rawUrl, merchant, tagged: false };
    url.searchParams.set('tag', tag);
    return { url: url.toString(), merchant, tagged: true };
  }

  if (merchant === 'bol') {
    if (url.hostname === 'partner.bol.com') return { url: rawUrl, merchant, tagged: true };
    if (!cfg.bolPartnerId) return { url: rawUrl, merchant, tagged: false };
    const out = new URL('https://partner.bol.com/click/click');
    out.searchParams.set('p', '2');
    out.searchParams.set('t', 'url');
    out.searchParams.set('s', cfg.bolPartnerId);
    out.searchParams.set('f', 'TXL');
    out.searchParams.set('url', rawUrl);
    out.searchParams.set('name', 'kit-72');
    return { url: out.toString(), merchant, tagged: true };
  }

  // sichersatt.de runs an in-house programme whose link format is issued on
  // sign-up; recognised here for click tracking only until that is known.
  const mid = AWIN_MERCHANT_IDS[merchant];
  if (mid && cfg.awinPublisherId) {
    const out = new URL('https://www.awin1.com/cread.php');
    out.searchParams.set('awinmid', mid);
    out.searchParams.set('awinaffid', cfg.awinPublisherId);
    out.searchParams.set('clickref', AWIN_CLICKREF);
    out.searchParams.set('ued', rawUrl);
    return { url: out.toString(), merchant, tagged: true };
  }
  return { url: rawUrl, merchant, tagged: false };
}

const ANCHOR_RE = /<a\b([^>]*?)\bhref="(https:\/\/(?:www\.)?(?:amazon\.(?:es|de|nl)|bol\.com|ration1\.de|sichersatt\.de|nl\.ecoflow\.com|iallpowers\.nl)[^"]*)"([^>]*)>/g;

/** Rewrites every shop anchor in an HTML document. Pure; used by the middleware. */
export function decorateHtml(html: string, cfg: AffiliateConfig = configFromEnv()): string {
  return html.replace(ANCHOR_RE, (_m, before: string, href: string, after: string) => {
    const { url, merchant, tagged } = decorateUrl(href.replace(/&amp;/g, '&'), cfg);
    let attrs = `${before} ${after}`
      .replace(/\s*\brel="[^"]*"/g, '')
      .replace(/\s*\bdata-aff(?:-tagged)?="[^"]*"/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/\btarget=/.test(attrs)) attrs += ' target="_blank"';
    const safe = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<a href="${safe}" rel="sponsored nofollow noopener" data-aff="${merchant}" data-aff-tagged="${tagged ? '1' : '0'}" ${attrs}>`;
  });
}
