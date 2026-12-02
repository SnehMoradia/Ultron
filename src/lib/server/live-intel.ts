import type { GroundedSource } from "@/lib/types";

if (typeof window !== "undefined") {
  throw new Error("live-intel.ts can only be imported on the server.");
}

function stripTags(html: string): string {
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  ms = 5000
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGoogleNewsRss(
  query: string,
  limit = 4
): Promise<Array<{ title: string; url: string; pubDate?: string }>> {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
      query
    )}&hl=en-IN&gl=IN&ceid=IN:en`;
    const res = await fetchWithTimeout(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const matches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    return matches.slice(0, limit).map((m) => {
      const block = m[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      return {
        title: stripTags(titleMatch?.[1] || "News item"),
        url: stripTags(linkMatch?.[1] || ""),
        pubDate: dateMatch?.[1]?.trim(),
      };
    });
  } catch {
    return [];
  }
}

export async function fetchLiveWebFallback(query: string): Promise<{
  summaryText: string;
  sources: GroundedSource[];
}> {
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    try {
      const res = await fetchWithTimeout("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: tavilyKey,
          query,
          max_results: 5,
          include_answer: true,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          answer?: string;
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        const sources: GroundedSource[] = (data.results || [])
          .filter((r) => r.url)
          .map((r) => ({ title: r.title || r.url!, url: r.url! }));
        const lines = (data.results || [])
          .map((r) => `- ${r.title}: ${r.content}`)
          .join("\n");
        return {
          summaryText: `${data.answer ? `${data.answer}\n` : ""}${lines}`.trim(),
          sources,
        };
      }
    } catch {
      // Fall through to free endpoints
    }
  }

  const [ddgRes, wikiRes, newsItems] = await Promise.all([
    fetchWithTimeout(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(
        query
      )}&format=json&no_html=1&skip_disambig=1`
    )
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    } | null>,
    fetchWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        query
      )}&format=json&utf8=1&srlimit=3`,
      { headers: { "User-Agent": "ULTRON-Assistant/1.0" } }
    )
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    } | null>,
    fetchGoogleNewsRss(query, 4),
  ]);

  const snippets: string[] = [];
  const sources: GroundedSource[] = [];

  if (ddgRes?.AbstractText) {
    snippets.push(`Instant Answer: ${ddgRes.AbstractText}`);
    if (ddgRes.AbstractURL) {
      sources.push({
        title: ddgRes.AbstractSource || "Reference",
        url: ddgRes.AbstractURL,
      });
    }
  }

  for (const item of wikiRes?.query?.search || []) {
    if (!item.title) continue;
    const clean = stripTags(item.snippet || "");
    snippets.push(`Wikipedia (${item.title}): ${clean}`);
    sources.push({
      title: `Wikipedia: ${item.title}`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(
        item.title.replace(/\s+/g, "_")
      )}`,
    });
  }

  for (const news of newsItems) {
    if (!news.title) continue;
    snippets.push(
      `News: ${news.title}${news.pubDate ? ` (${news.pubDate})` : ""}`
    );
    if (news.url) {
      sources.push({ title: news.title.slice(0, 60), url: news.url });
    }
  }

  return {
    summaryText: snippets.join("\n"),
    sources: sources.slice(0, 8),
  };
}

export async function fetchWatchlistMarketSnapshot(tickers: string[]): Promise<{
  snapshotText: string;
  sources: GroundedSource[];
}> {
  const results = await Promise.all(
    tickers.slice(0, 8).map(async (ticker) => {
      const [quote, news] = await Promise.all([
        fetchWithTimeout(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            ticker
          )}?interval=1d&range=5d`,
          { headers: { "User-Agent": "Mozilla/5.0" } }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null) as Promise<{
          chart?: {
            result?: Array<{
              meta?: {
                currency?: string;
                regularMarketPrice?: number;
                chartPreviousClose?: number;
                regularMarketDayHigh?: number;
                regularMarketDayLow?: number;
              };
            }>;
          };
        } | null>,
        fetchGoogleNewsRss(`${ticker} stock`, 2),
      ]);

      const meta = quote?.chart?.result?.[0]?.meta;
      const price = meta?.regularMarketPrice;
      const prev = meta?.chartPreviousClose;
      const changePct =
        typeof price === "number" && typeof prev === "number" && prev > 0
          ? (((price - prev) / prev) * 100).toFixed(2)
          : null;

      return { ticker, meta, price, changePct, news };
    })
  );

  const lines: string[] = [];
  const sources: GroundedSource[] = [];

  for (const item of results) {
    const priceLine =
      typeof item.price === "number"
        ? `${item.meta?.currency || ""} ${item.price}${
            item.changePct
              ? ` (${Number(item.changePct) >= 0 ? "+" : ""}${item.changePct}% vs 5d prev)`
              : ""
          }`
        : "Price unavailable";

    const headlines =
      item.news.length > 0
        ? item.news.map((n) => `"${n.title}"`).join(" | ")
        : "No recent headlines";

    lines.push(`${item.ticker}: ${priceLine} | Headlines: ${headlines}`);
    for (const n of item.news) {
      if (n.url) {
        sources.push({ title: `${item.ticker}: ${n.title.slice(0, 50)}`, url: n.url });
      }
    }
  }

  return {
    snapshotText: lines.join("\n"),
    sources: sources.slice(0, 8),
  };
}
