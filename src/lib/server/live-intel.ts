import type { GroundedSource } from "@/lib/types";

if (typeof window !== "undefined") {
  throw new Error("live-intel.ts can only be imported on the server.");
}

function stripTags(html: string): string {
  return html
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;|&ndash;/gi, "-")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCharCode(parseInt(h, 16))
    )
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  ms = 5500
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

async function fetchWeatherSnapshot(
  query: string
): Promise<{ text: string; source?: GroundedSource } | null> {
  if (!/\b(weather|mausam|temperature|temp|forecast|rain|barish)\b/i.test(query)) {
    return null;
  }

  const cityCandidate = query
    .replace(
      /\b(what|is|the|today|todays|today's|current|live|right|now|weather|mausam|temperature|temp|forecast|rain|barish|in|at|of|for|kaisa|hai|kya|batao)\b/gi,
      " "
    )
    .replace(/[^a-zA-Z\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cityCandidate || cityCandidate.length < 2) return null;

  try {
    const geoRes = await fetchWithTimeout(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        cityCandidate
      )}&count=1&language=en&format=json`
    );
    if (!geoRes.ok) return null;
    const geo = (await geoRes.json()) as {
      results?: Array<{
        name?: string;
        country?: string;
        latitude?: number;
        longitude?: number;
        timezone?: string;
      }>;
    };
    const loc = geo.results?.[0];
    if (
      typeof loc?.latitude !== "number" ||
      typeof loc?.longitude !== "number"
    ) {
      return null;
    }

    const wxRes = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`
    );
    if (!wxRes.ok) return null;
    const wx = (await wxRes.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
      };
    };
    if (!wx.current) return null;

    return {
      text: `Live Weather (${loc.name}, ${loc.country || ""}): ${
        wx.current.temperature_2m
      }°C (feels like ${wx.current.apparent_temperature}°C), humidity ${
        wx.current.relative_humidity_2m
      }%, wind ${wx.current.wind_speed_10m} km/h.`,
      source: {
        title: `Open-Meteo Weather: ${loc.name}`,
        url: "https://open-meteo.com/",
      },
    };
  } catch {
    return null;
  }
}

async function fetchFinanceChatHint(
  query: string
): Promise<{ text: string; sources: GroundedSource[] } | null> {
  if (
    !/\b(stock|share|price|market|nifty|sensex|nasdaq|crypto|btc|eth|nvda|aapl|tsla|reliance|tcs|infy|hdfc|tata)\b/i.test(
      query
    )
  ) {
    return null;
  }

  try {
    const cleanQ = query
      .replace(
        /\b(stock|share|price|today|todays|today's|current|live|latest|news|kya|hai|ka|ki|ke|rate|value|check|batao|what|is)\b/gi,
        " "
      )
      .replace(/\s+/g, " ")
      .trim();
    const searchRes = await fetchWithTimeout(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
        cleanQ || query
      )}&quotesCount=3&newsCount=2`,
      { headers: { "User-Agent": "Mozilla/5.0" } }
    );
    if (!searchRes.ok) return null;
    const searchJson = (await searchRes.json()) as {
      quotes?: Array<{ symbol?: string; shortname?: string }>;
    };
    const symbols = (searchJson.quotes || [])
      .map((q) => q.symbol)
      .filter((s): s is string => Boolean(s))
      .slice(0, 3);
    if (symbols.length === 0) return null;

    const snap = await fetchWatchlistMarketSnapshot(symbols);
    return { text: snap.snapshotText, sources: snap.sources };
  } catch {
    return null;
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

  const [ddgRes, wikiRes, newsItems, weatherHint, financeHint] =
    await Promise.all([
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
        RelatedTopics?: Array<{
          Text?: string;
          FirstURL?: string;
          Topics?: Array<{ Text?: string; FirstURL?: string }>;
        }>;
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
      fetchWeatherSnapshot(query),
      fetchFinanceChatHint(query),
    ]);

  const snippets: string[] = [];
  const sources: GroundedSource[] = [];

  if (weatherHint) {
    snippets.push(weatherHint.text);
    if (weatherHint.source) sources.push(weatherHint.source);
  }

  if (financeHint?.text) {
    snippets.push(`Live Market Quotes:\n${financeHint.text}`);
    sources.push(...financeHint.sources);
  }

  if (ddgRes?.AbstractText) {
    snippets.push(`Instant Answer: ${ddgRes.AbstractText}`);
    if (ddgRes.AbstractURL) {
      sources.push({
        title: ddgRes.AbstractSource || "Reference",
        url: ddgRes.AbstractURL,
      });
    }
  }

  const flatTopics: Array<{ Text?: string; FirstURL?: string }> = [];
  for (const topic of ddgRes?.RelatedTopics || []) {
    if (topic.Text) flatTopics.push(topic);
    if (Array.isArray(topic.Topics)) {
      flatTopics.push(...topic.Topics);
    }
  }
  for (const topic of flatTopics.slice(0, 3)) {
    if (!topic.Text) continue;
    snippets.push(`Reference: ${topic.Text}`);
    if (topic.FirstURL) {
      sources.push({
        title: topic.Text.slice(0, 48),
        url: topic.FirstURL,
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
                previousClose?: number;
                chartPreviousClose?: number;
                regularMarketDayHigh?: number;
                regularMarketDayLow?: number;
              };
              indicators?: {
                quote?: Array<{ close?: Array<number | null> }>;
              };
            }>;
          };
        } | null>,
        fetchGoogleNewsRss(`${ticker} stock`, 2),
      ]);

      const result = quote?.chart?.result?.[0];
      const meta = result?.meta;
      const price = meta?.regularMarketPrice;
      const closes = (result?.indicators?.quote?.[0]?.close || []).filter(
        (c): c is number => typeof c === "number" && Number.isFinite(c)
      );
      const prevClose =
        meta?.previousClose ??
        (closes.length >= 2 ? closes[closes.length - 2] : undefined) ??
        meta?.chartPreviousClose;
      const changePct =
        typeof price === "number" &&
        typeof prevClose === "number" &&
        prevClose > 0
          ? (((price - prevClose) / prevClose) * 100).toFixed(2)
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
              ? ` (${Number(item.changePct) >= 0 ? "+" : ""}${item.changePct}%)`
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
        sources.push({
          title: `${item.ticker}: ${n.title.slice(0, 50)}`,
          url: n.url,
        });
      }
    }
  }

  return {
    snapshotText: lines.join("\n"),
    sources: sources.slice(0, 8),
  };
}
