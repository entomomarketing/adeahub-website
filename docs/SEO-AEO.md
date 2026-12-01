# Search and answer-engine optimisation (SEO / AEO)

How adeahub.co is set up to be found by search engines (Google, Bing) and cited by answer engines (ChatGPT search,
Perplexity, Gemini and Google AI Overviews, Microsoft Copilot, Claude). Content suggestions that need management
approval are in [SEO-AEO-content-review.md](SEO-AEO-content-review.md); nothing there is applied.

## What the site does (technical, no content changes)

### Crawling and indexing
- **Static HTML.** Every word is in the HTML the server sends, so crawlers that don't run JavaScript (most AI
  crawlers) see the full page. Carousels and tabs keep their content in the markup.
- **robots.txt** allows every crawler, including AI search and answer crawlers; only `/embeds/` (the animated
  product previews, which are pictures) is excluded. See "AI crawlers" below.
- **sitemap.xml** lists every page with `<lastmod>` = the date the page's *own content* last changed. The build
  ignores rebuilds (new stylesheet hashes, header/footer edits), because Google only trusts lastmod that tracks real
  changes (`content_lastmod()` in `tools/build.py`).
- **RSS feed** `/feed.xml` (blog posts and press releases), linked from every page's head; WordPress's `/feed/`
  redirects to it, so existing subscribers keep working.
- **IndexNow** (`tools/indexnow.py`, key file `public/<key>.txt`): after each production release, tell Bing and the
  other IndexNow engines which pages changed (see "Release routine").
- **One canonical address per page** (`https://adeahub.co/<path>/`), trailing slash enforced by the host, unknown
  URLs return a real 404, WordPress-only URLs redirect (`public/_redirects`).
- **Copies kept out of search:** staging and version previews get `X-Robots-Tag: noindex` from Cloudflare; the
  production workers.dev address gets it from `public/_headers`. Only adeahub.co is indexable.
- **Snippet control on mock-ups.** Product mock-ups contain fictional UI text (sample patients, doctors, dashboards).
  They carry `data-nosnippet`, so Google's snippets and AI answers don't quote that text as if it were real.

### Structured data (JSON-LD, generated from `src/site.json` on every page)
- **Organization**: name, logo, description, slogan, parent company (entomo, entomo.ai), headquarters (Kuala Lumpur,
  as shown on Contact), contact points (hello@, sales@, support@, press@, partnerships@, the three regional addresses,
  the Malaysia toll-free number), areas served, topics (`knowsAbout`), LinkedIn profile (`sameAs`), and on About the
  team members as `employee` Persons.
- **WebSite** with `alternateName` (for Google's site name) and **WebPage** per page with `dateModified`.
- **BreadcrumbList** on every page below the homepage (three levels on articles).
- **Service** on each product page; **FAQPage** where a page has an FAQ block (Contact today).
- **BlogPosting / NewsArticle** on articles (headline, dates, image, word count, publisher); **ItemList** of the
  articles on Blog and Newsroom.
- Open Graph and X cards on every page; articles use `og:type=article` with publish and modified times.

### Speed (Core Web Vitals)
Measured 2026-12-01 in Chrome at 1440 and 390 px: no layout shift on any page, the largest element paints in under
0.3 s locally, and pages weigh 190–700 KB. Already in place: WebP/AVIF images with `srcset`, lazy loading below the
first screen, `fetchpriority="high"` on hero images, self-hosted subset fonts with preload, one small stylesheet and
script with year-long caching, Brotli compression by Cloudflare. Done in this round:
- About world map re-encoded on the brand blue it sits on: 214 KB → 77 KB, visually identical.
- Careers team photos: 320 px versions for the small grid (8–12 KB instead of 20–27 KB each), chosen by `srcset`.

### llms.txt
`/llms.txt` summarises the company, products, articles and contacts for AI tools that look for it. It costs nothing
to keep current (the build writes it), but see the research notes below on how little it is used.

## Release routine (production)
1. Merge the release into `main` and deploy (see `CLAUDE.md`).
2. Once it is live on adeahub.co: `python3 tools/indexnow.py --since <date of the previous release>` to check the
   list, then the same with `--send`. On launch day: `python3 tools/indexnow.py --all --send`.
3. In Google Search Console, resubmit `https://adeahub.co/sitemap.xml` after large changes.

## Launch-day checklist for search (when adeahub.co moves to Cloudflare)
- [ ] Verify adeahub.co in **Google Search Console** and **Bing Webmaster Tools** (DNS TXT record, which survives
      the move); submit `sitemap.xml` in both. Bing's index also feeds ChatGPT search and Copilot.
- [ ] Redirect `www.adeahub.co` to `https://adeahub.co` with a single 301 (Cloudflare Redirect Rule).
- [ ] Check Cloudflare's AI crawler settings on the new zone (see below) so answer engines are not blocked.
- [ ] Run `python3 tools/indexnow.py --all --send`.
- [ ] In Search Console, use URL Inspection on the homepage, a product page and an article; check "Page indexing"
      and "Enhancements" (breadcrumbs, articles) for errors over the following two weeks.
- [ ] Keep the WordPress URLs' redirects (`public/_redirects`) permanently.

## AI crawlers and Cloudflare settings

Which crawler does what (owners' documentation; "robots" = whether it follows robots.txt):

| Purpose | Crawlers | Blocking it means |
|---|---|---|
| Search index | Googlebot, Bingbot (also feeds Copilot), Applebot | the site leaves that search engine |
| AI search / answers | OAI-SearchBot (ChatGPT search), Claude-SearchBot, PerplexityBot, DuckAssistBot, meta-webindexer | no citations in that assistant's answers |
| Fetch for a user | ChatGPT-User, Claude-User, Perplexity-User, Google-Agent | these "generally/may" ignore robots.txt anyway |
| Model training | GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, meta-externalagent, CCBot | no effect on citations (Google-Extended also covers Gemini grounding outside Search) |

robots.txt allows all of them. Opting out of training is a management decision (content review A4).

**On the Cloudflare zone, right after adeahub.co moves (these settings override robots.txt):**
- [ ] Security > Bot traffic > **AI Crawler and Agent access policies**: Search = Allow, Agent = Allow,
      Training = Allow. **Never "Block" Training**: since 15 Sep 2026 that also blocks Googlebot, Bingbot and
      Applebot, which Cloudflare counts as mixed-use. To opt out of training, use "Disallow" instead.
      Cloudflare's blog and docs disagree on new-zone defaults, so check the values rather than assume.
- [ ] **Bot Preference Sync / managed robots.txt: off.** When on, Cloudflare puts its own lines in front of this
      robots.txt (Content-signal and Disallow rules for training bots).
- [ ] **Bot Fight Mode: off** (see docs/FORMS-AND-SECURITY.md).
- [ ] **"Markdown for Agents": off.** Google and Bing advise against separate Markdown versions of pages.
- [ ] After a week, check Security > Analytics for challenges or 403s served to Googlebot, Bingbot, OAI-SearchBot,
      Claude-SearchBot or PerplexityBot.
- [ ] Google Search Console > Settings: keep "Search generative AI" on **Include** (the default). Excluding removes
      the site from AI Overviews and AI Mode. Use the Generative AI performance report and Bing's AI Performance report
      to see citations.
- [ ] After launch, redirect the production workers.dev address to adeahub.co (it is already noindex).

## What the research says (December 2026)

Verified against primary sources where marked [P]; [S] is industry research.

- **What answer engines need is crawlable, specific, consistent text.** Google: no special markup or "AI
  optimisation" is needed; snippet controls (`nosnippet`, `data-nosnippet`, `max-snippet`) apply to AI Overviews and
  AI Mode [P]. Bing: question-style headings, short self-contained answers, tables for comparisons, measurable claims,
  and title, h1 and description that agree [P]. A 2024 study (GEO, KDD) found adding statistics, quotations and
  cited sources raised visibility in generated answers by roughly 30–40% [P-research].
- **Structured data:** keep it for search results (Organization, site name, breadcrumbs, articles). A controlled
  test found no measurable increase in AI citations from schema alone [S]. FAQ rich results were retired from Google
  on 7 May 2026 [P], so FAQ blocks are worth having for answer engines, not for Google's result layout. Software
  rich results need public prices and ratings, which adeahub does not publish, so Products stay as `Service`.
- **IndexNow** reaches Bing, Yandex, Seznam, Naver, Yep and Amazon; Bing links it and accurate sitemap lastmod to
  freshness in Copilot answers [P]. Google does not use it. What powers ChatGPT search is not disclosed [S].
- **llms.txt:** Google Search does not use it; a 2026 log study found almost no requests to it from answer engines
  [S]. Kept because it is free; no `llms-full.txt` or Markdown copies.
- **Freshness:** answer engines favour recently updated pages, but only real updates count; dates must match the
  page [P][S].
- **Off-site:** brand mentions in press, partner and customer sites correlate with AI visibility more strongly than
  backlinks [S]; LinkedIn and review sites (G2) appear often in cited sources [S].

Sources: [Google: AI features and your website](https://developers.google.com/search/docs/appearance/ai-features) ·
[Google Search documentation updates](https://developers.google.com/search/updates) ·
[Google: sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) ·
[OpenAI crawlers](https://developers.openai.com/api/docs/bots) ·
[Anthropic crawlers](https://support.claude.com/en/articles/8896518) ·
[Perplexity crawlers](https://docs.perplexity.ai/guides/bots) ·
[Cloudflare: AI crawler policies](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/) ·
[Cloudflare: new AI traffic options](https://blog.cloudflare.com/content-independence-day-ai-options/) ·
[Cloudflare: managed robots.txt](https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/) ·
[Cloudflare: Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/) ·
[Cloudflare: _headers](https://developers.cloudflare.com/workers/static-assets/headers/) ·
[IndexNow FAQ](https://www.indexnow.org/faq) ·
[Bing: AI Performance report](https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview) ·
[Microsoft: content for AI search answers](https://about.ads.microsoft.com/en/blog/post/october-2025/optimizing-your-content-for-inclusion-in-ai-search-answers) ·
[GEO paper](https://arxiv.org/abs/2311.09735) ·
[Ahrefs: schema and AI citations](https://ahrefs.com/blog/schema-ai-citations/) ·
[Ahrefs: llms.txt study](https://www.ahrefs.com/blog/llmstxt-study/) ·
[Ahrefs: brand mentions](https://ahrefs.com/blog/ai-overview-brand-correlation/)
