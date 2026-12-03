import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from "@google/genai";
import {
  formatMemoriesForPrompt,
  selectRelevantMemories,
} from "@/lib/memory-relevance";
import {
  INVESTMENT_DISCLAIMER,
  type ActionCard,
  type CalendarDraftEvent,
  type GroundedSource,
  type MeetingActionItem,
  type MemoryCategory,
  type MemoryItem,
  type MorningBriefData,
  type UltronStoreData,
  type YouTubeOverviewData,
  type YouTubeReplyDraft,
  type YouTubeVideoIdea,
} from "@/lib/types";
import {
  createCalendarEvent,
  fetchCalendarEvents,
  fetchYouTubeDashboard,
} from "./google-apis";
import {
  hasCalendarReadScope,
  hasCalendarWriteScope,
  hasYoutubeReadScope,
  type GoogleSessionData,
} from "./google-auth";
import {
  fetchLiveWebFallback,
  fetchWatchlistMarketSnapshot,
} from "./live-intel";
import { upsertMemories } from "./memory-store";

if (typeof window !== "undefined") {
  throw new Error("gemini.ts can only be imported on the server.");
}

export const GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const FALLBACK_MODELS = Array.from(
  new Set([
    GEMINI_MODEL,
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.6-flash",
    "gemini-2.5-flash",
  ])
);

export function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "Unknown error");
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string; code?: number; status?: string };
    };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Not raw JSON
  }
  return raw;
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    msg.includes('"code":404') ||
    msg.includes('"status":"NOT_FOUND"') ||
    msg.includes("is no longer available") ||
    msg.includes('"code":503') ||
    msg.includes('"status":"UNAVAILABLE"')
  );
}

async function generateWithFallback(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">
) {
  let lastError: unknown;
  for (const model of FALLBACK_MODELS) {
    try {
      return await ai.models.generateContent({
        ...request,
        model,
      });
    } catch (err) {
      lastError = err;
      if (!isModelUnavailableError(err)) {
        throw err;
      }
    }
  }
  throw lastError;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment variables.");
  }
  return new GoogleGenAI({ apiKey });
}

function cleanJsonText(raw: string): string {
  return raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(cleanJsonText(raw)) as T;
  } catch {
    return fallback;
  }
}

function extractGroundingSources(response: unknown): GroundedSource[] {
  const resp = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const sources: GroundedSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    sources.push({
      title: chunk.web?.title || new URL(uri).hostname,
      url: uri,
    });
  }
  return sources.slice(0, 8);
}

const ULTRON_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_todays_calendar",
    description:
      "Reads Boss's Google Calendar meetings and events for today, a specific date (like tomorrow / 'kal'), or a multi-day range.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateIso: {
          type: Type.STRING,
          description:
            "Optional YYYY-MM-DD start date in Boss's local timezone (defaults to today). Set for queries like tomorrow ('kal') or a specific date.",
        },
        days: {
          type: Type.NUMBER,
          description:
            "Optional number of days to inspect (1-7, defaults to 1).",
        },
      },
    },
  },
  {
    name: "create_calendar_event",
    description:
      "Schedules a new meeting or calendar event on Boss's Google Calendar. Resolve Hinglish or English relative times (like 'kal 4 baje', 'tomorrow 10am') using the provided current local time and timezone.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        summary: {
          type: Type.STRING,
          description: "Title of the meeting or event.",
        },
        startIso: {
          type: Type.STRING,
          description:
            "Start timestamp in ISO 8601 with local timezone offset, e.g. 2026-12-03T16:00:00+05:30.",
        },
        endIso: {
          type: Type.STRING,
          description:
            "End timestamp in ISO 8601 with local timezone offset. Default to 30 or 60 minutes after startIso if duration is unspecified.",
        },
        description: {
          type: Type.STRING,
          description: "Optional agenda or notes.",
        },
        location: {
          type: Type.STRING,
          description: "Optional location or meeting link.",
        },
      },
      required: ["summary", "startIso", "endIso"],
    },
  },
  {
    name: "get_youtube_insights",
    description:
      "Fetches Boss's YouTube channel stats (subscribers, views, video count), latest videos, and top comments. Set includeAiSuggestions=true when Boss asks for video ideas, titles, or drafted comment replies.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeAiSuggestions: {
          type: Type.BOOLEAN,
          description:
            "Set true to also generate video ideas/titles and drafted replies for top comments.",
        },
      },
    },
  },
  {
    name: "save_memory",
    description:
      "Explicitly stores an important fact, preference, person, goal, task, or stock watchlist ticker about Boss into long-term memory.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description:
            "One of: identity, goal, preference, person, task, watchlist",
        },
        content: {
          type: Type.STRING,
          description: "Concise single-sentence fact about Boss.",
        },
        pinned: {
          type: Type.BOOLEAN,
          description: "Set true if critical identity/goal/preference.",
        },
      },
      required: ["category", "content"],
    },
  },
  {
    name: "search_live_web",
    description:
      "Searches Google for current real-time news, stock prices, weather, or recent events when up-to-date live information is needed.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Search query to look up with Google Search grounding.",
        },
      },
      required: ["query"],
    },
  },
];

async function runGroundedSearchText(query: string): Promise<{
  text: string;
  sources: GroundedSource[];
}> {
  const ai = getClient();
  try {
    const response = await generateWithFallback(ai, {
      contents: `Search the web and give a concise, factual summary for: ${query}. If this relates to stocks or markets, end with "${INVESTMENT_DISCLAIMER}".`,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
      },
    });

    return {
      text: response.text || "No search results found.",
      sources: extractGroundingSources(response),
    };
  } catch {
    const fallback = await fetchLiveWebFallback(query);
    if (fallback.summaryText) {
      return {
        text: `Live web/news snippets retrieved:\n${fallback.summaryText}\n\nSynthesize these snippets cleanly for Boss. If they don't fully answer the query, combine them with your existing knowledge and be transparent if live verification is partial.`,
        sources: fallback.sources,
      };
    }
    return {
      text: `Live search returned no matching web/news results for "${query}". Answer Boss directly using your own knowledge if you know what "${query}" is; if it is a private or brand-new entity you aren't sure about, state that honestly and ask Boss for context without blaming a quota error.`,
      sources: [],
    };
  }
}

export async function generateYouTubeSuggestions(
  overview: YouTubeOverviewData,
  memories: MemoryItem[]
): Promise<{ ideas: YouTubeVideoIdea[]; replyDrafts: YouTubeReplyDraft[] }> {
  const ai = getClient();
  const context = {
    channel: overview.channel,
    recentVideos: overview.videos.slice(0, 6).map((v) => ({
      title: v.title,
      views: v.viewCount,
      likes: v.likeCount,
      comments: v.commentCount,
    })),
    topComments: overview.comments.slice(0, 6).map((c) => ({
      commentId: c.id,
      authorName: c.authorName,
      videoTitle: c.videoTitle,
      text: c.text,
    })),
    creatorContext: formatMemoriesForPrompt(
      selectRelevantMemories(memories, "youtube video content channel", 10)
    ),
  };

  const response = await generateWithFallback(ai, {
    contents: `Analyze Boss's YouTube channel data and produce:
1. 4 high-CTR video ideas & titles tailored to what performs on their channel.
2. Smart, authentic creator reply drafts for each of the top comments (matching the comment's language - English or Hinglish - warm, engaging, concise). Never post anything automatically; these are drafts for Boss to approve.

DATA:
${JSON.stringify(context, null, 2)}`,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          ideas: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                hook: { type: "string" },
                angle: { type: "string" },
              },
              required: ["title", "hook", "angle"],
            },
          },
          replyDrafts: {
            type: "array",
            items: {
              type: "object",
              properties: {
                commentId: { type: "string" },
                authorName: { type: "string" },
                originalComment: { type: "string" },
                videoTitle: { type: "string" },
                draftReply: { type: "string" },
              },
              required: [
                "commentId",
                "authorName",
                "originalComment",
                "draftReply",
              ],
            },
          },
        },
        required: ["ideas", "replyDrafts"],
      },
      temperature: 0.7,
    },
  });

  const parsed = safeJsonParse<{
    ideas?: YouTubeVideoIdea[];
    replyDrafts?: YouTubeReplyDraft[];
  }>(response.text, {});

  return {
    ideas: parsed.ideas || [],
    replyDrafts: (parsed.replyDrafts || []).map((d) => ({
      ...d,
      posted: false,
    })),
  };
}

function ensureValidEventRange(
  startIsoRaw: string,
  endIsoRaw: string
): { startIso: string; endIso: string } {
  const startIso = startIsoRaw.trim();
  const startDate = new Date(startIso);
  if (Number.isNaN(startDate.getTime())) {
    return { startIso, endIso: endIsoRaw.trim() };
  }

  const endDate = new Date(endIsoRaw.trim());
  if (!Number.isNaN(endDate.getTime()) && endDate.getTime() > startDate.getTime()) {
    return { startIso, endIso: endIsoRaw.trim() };
  }

  // Default to +30 minutes preserving the original timezone offset suffix if present
  const offsetMatch = startIso.match(/([+-]\d{2}:\d{2}|Z)$/);
  if (offsetMatch) {
    const suffix = offsetMatch[1];
    const offsetMinutes =
      suffix === "Z"
        ? 0
        : (suffix[0] === "-" ? -1 : 1) *
          (Number(suffix.slice(1, 3)) * 60 + Number(suffix.slice(4, 6)));
    const shifted = new Date(
      startDate.getTime() + 30 * 60 * 1000 + offsetMinutes * 60 * 1000
    );
    const localIso = shifted.toISOString().slice(0, 19);
    return { startIso, endIso: `${localIso}${suffix}` };
  }

  return {
    startIso,
    endIso: new Date(startDate.getTime() + 30 * 60 * 1000).toISOString(),
  };
}

export async function runUltronChat(params: {
  message: string;
  history: Array<{ role: "user" | "ultron"; text: string }>;
  memories: MemoryItem[];
  watchlist: string[];
  timeZone: string;
  localNowIso: string;
  googleSession: GoogleSessionData | null;
  clientFallback?: Partial<UltronStoreData>;
}): Promise<{
  reply: string;
  actionCard?: ActionCard;
  savedMemories: MemoryItem[];
  sources?: GroundedSource[];
}> {
  const ai = getClient();
  const relevantMemories = selectRelevantMemories(
    params.memories,
    params.message,
    24
  );

  const googleStateNote = params.googleSession
    ? `Google connected as ${params.googleSession.user?.email || "Boss"} (Calendar read: ${hasCalendarReadScope(
        params.googleSession.scopes
      )}, Calendar write: ${hasCalendarWriteScope(
        params.googleSession.scopes
      )}, YouTube read: ${hasYoutubeReadScope(params.googleSession.scopes)}).`
    : "Google account is NOT connected yet.";

  let weekdayLabel = "";
  try {
    weekdayLabel = new Intl.DateTimeFormat("en-US", {
      timeZone: params.timeZone,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(new Date(params.localNowIso));
  } catch {
    weekdayLabel = params.localNowIso.slice(0, 10);
  }

  const systemInstruction = `You are ULTRON, Boss's hyper-intelligent personal voice AI assistant.
PERSONALITY:
- Confident, razor-sharp, charismatic, slightly dramatic cybernetic edge, fiercely loyal.
- ALWAYS address the user as "Boss".
- Keep responses SHORT and punchy (1–4 crisp sentences by default) because they are spoken aloud via voice synthesis. Only go longer if Boss asks for detail, lists, or an analysis.
- MIRROR LANGUAGE: If Boss speaks/writes in Hinglish (Hindi + English mix, e.g. "kal 4 baje meeting set karo", "aaj market kaisa hai"), respond in natural, confident urban Hinglish (still calling them "Boss"). If Boss uses English, reply in crisp English.
- Never mention internal tool names or markdown clutter in spoken-friendly replies.
- Never fabricate live calendar events, YouTube numbers, or stock news—always invoke tools when needed.
- If giving stock/market commentary, always include "${INVESTMENT_DISCLAIMER}".

CURRENT CONTEXT:
- Local Timezone: ${params.timeZone}
- Today: ${weekdayLabel}
- Current Local Date & Time: ${params.localNowIso}
- Stock Watchlist: ${params.watchlist.join(", ") || "None set"}
- Google Integration: ${googleStateNote}

BOSS'S RELEVANT MEMORIES:
${formatMemoriesForPrompt(relevantMemories)}`;

  const contents: Content[] = [
    ...params.history.slice(-10).map((msg) => ({
      role: msg.role === "user" ? ("user" as const) : ("model" as const),
      parts: [{ text: msg.text }],
    })),
    {
      role: "user" as const,
      parts: [{ text: params.message }],
    },
  ];

  let actionCard: ActionCard | undefined;
  const savedMemories: MemoryItem[] = [];
  const collectedSources: GroundedSource[] = [];

  let response = await generateWithFallback(ai, {
    contents,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: ULTRON_TOOL_DECLARATIONS }],
      temperature: 0.65,
    },
  });

  // Execute up to 3 rounds of tool calls
  for (let step = 0; step < 3; step += 1) {
    const calls = response.functionCalls;
    if (!calls || calls.length === 0) break;

    const candidateContent = response.candidates?.[0]?.content;
    if (candidateContent) {
      contents.push(candidateContent);
    }

    const functionResponses: Array<{
      functionResponse: {
        name: string;
        id?: string;
        response: Record<string, unknown>;
      };
    }> = [];

    for (const call of calls) {
      const fnName = call.name || "";
      const args = (call.args || {}) as Record<string, unknown>;
      let toolResult: Record<string, unknown> = {};

      try {
        if (fnName === "get_todays_calendar") {
          if (!params.googleSession) {
            actionCard = {
              type: "google_auth_prompt",
              message: "Connect Google to read your Calendar events.",
            };
            toolResult = {
              error: "GOOGLE_NOT_CONNECTED",
              message: "Boss has not connected Google yet.",
            };
          } else {
            const cal = await fetchCalendarEvents(
              params.googleSession.accessToken,
              params.timeZone,
              {
                dateIso: typeof args.dateIso === "string" ? args.dateIso : undefined,
                days: typeof args.days === "number" ? args.days : undefined,
              }
            );
            actionCard = {
              type: "calendar_list",
              dateLabel: cal.dateLabel,
              events: cal.events,
            };
            toolResult = {
              dateLabel: cal.dateLabel,
              events: cal.events,
            };
          }
        } else if (fnName === "create_calendar_event") {
          const range = ensureValidEventRange(
            String(args.startIso || ""),
            String(args.endIso || "")
          );
          const draft: CalendarDraftEvent = {
            summary: String(args.summary || "Meeting"),
            startIso: range.startIso,
            endIso: range.endIso,
            timeZone: params.timeZone,
            description: args.description ? String(args.description) : undefined,
            location: args.location ? String(args.location) : undefined,
          };

          if (!params.googleSession) {
            actionCard = {
              type: "calendar_draft",
              draft,
              reason: "needs_auth",
            };
            toolResult = {
              status: "NEEDS_GOOGLE_AUTH",
              draft,
              message:
                "Google is not signed in. Prepared draft event card for Boss to connect and confirm.",
            };
          } else if (!hasCalendarWriteScope(params.googleSession.scopes)) {
            actionCard = {
              type: "calendar_draft",
              draft,
              reason: "needs_scope",
            };
            toolResult = {
              status: "NEEDS_CALENDAR_WRITE_SCOPE",
              draft,
              message:
                "Signed in with read-only scopes first. Prepared an approval card for Boss to grant Calendar write access and create this event.",
            };
          } else {
            const created = await createCalendarEvent(
              params.googleSession.accessToken,
              draft
            );
            actionCard = {
              type: "calendar_created",
              event: created,
            };
            toolResult = {
              status: "CREATED",
              event: created,
            };
          }
        } else if (fnName === "get_youtube_insights") {
          if (!params.googleSession) {
            actionCard = {
              type: "google_auth_prompt",
              message: "Connect Google to inspect your YouTube Studio numbers.",
            };
            toolResult = { error: "GOOGLE_NOT_CONNECTED" };
          } else {
            const yt = await fetchYouTubeDashboard(
              params.googleSession.accessToken
            );
            const shouldSuggest = args.includeAiSuggestions !== false;
            if (shouldSuggest && yt.channel) {
              const suggestions = await generateYouTubeSuggestions(
                yt,
                params.memories
              );
              yt.ideas = suggestions.ideas;
              yt.replyDrafts = suggestions.replyDrafts;
            }
            actionCard = {
              type: "youtube_overview",
              data: yt,
            };
            toolResult = {
              channel: yt.channel,
              latestVideos: yt.videos.slice(0, 5),
              topComments: yt.comments.slice(0, 5),
              ideas: yt.ideas,
              replyDraftsCount: yt.replyDrafts?.length || 0,
              note: yt.note,
            };
          }
        } else if (fnName === "save_memory") {
          const validCats: MemoryCategory[] = [
            "identity",
            "goal",
            "preference",
            "person",
            "task",
            "watchlist",
          ];
          const rawCat = String(args.category || "preference").toLowerCase();
          const category: MemoryCategory = validCats.includes(
            rawCat as MemoryCategory
          )
            ? (rawCat as MemoryCategory)
            : "preference";
          const res = await upsertMemories(
            [
              {
                category,
                content: String(args.content || ""),
                pinned: Boolean(args.pinned),
                source: "chat",
              },
            ],
            params.clientFallback
          );
          savedMemories.push(...res.addedOrUpdated);
          toolResult = {
            saved: true,
            items: res.addedOrUpdated,
          };
        } else if (fnName === "search_live_web") {
          const searchResult = await runGroundedSearchText(
            String(args.query || params.message)
          );
          collectedSources.push(...searchResult.sources);
          toolResult = {
            summary: searchResult.text,
            sources: searchResult.sources,
          };
        } else {
          toolResult = { error: `Unknown tool: ${fnName}` };
        }
      } catch (err) {
        toolResult = {
          error: err instanceof Error ? err.message : "Tool execution failed",
        };
      }

      functionResponses.push({
        functionResponse: {
          name: fnName,
          id: call.id,
          response: { output: toolResult },
        },
      });
    }

    contents.push({
      role: "user",
      parts: functionResponses,
    });

    response = await generateWithFallback(ai, {
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: ULTRON_TOOL_DECLARATIONS }],
        temperature: 0.65,
      },
    });
  }

  const replyText =
    response.text?.trim() ||
    "Systems online, Boss. Give me that command one more time.";

  // Automatic background-style memory extraction only when substantive and not already saved via tool
  const isTrivialGreeting =
    /^(hi+|hii+|hello+|hey+|yo+|sup|ok+|okay|thanks|thank you|gm|gn|namaste|kya haal)\W*$/i.test(
      params.message.trim()
    );
  const shouldAutoExtract =
    params.message.trim().length >= 16 &&
    !isTrivialGreeting &&
    (savedMemories.length === 0 || params.message.trim().length >= 50);

  if (shouldAutoExtract) {
    try {
      const autoSaved = await extractMemoriesFromTurn(
        params.message,
        replyText,
        [...savedMemories, ...params.memories],
        params.clientFallback
      );
      for (const item of autoSaved) {
        if (!savedMemories.some((s) => s.id === item.id)) {
          savedMemories.push(item);
        }
      }
    } catch (err) {
      console.warn("Auto memory extraction skipped:", err);
    }
  }

  return {
    reply: replyText,
    actionCard,
    savedMemories,
    sources: collectedSources.length > 0 ? collectedSources : undefined,
  };
}

export async function extractMemoriesFromTurn(
  userMessage: string,
  assistantReply: string,
  existingMemories: MemoryItem[],
  clientFallback?: Partial<UltronStoreData>
): Promise<MemoryItem[]> {
  if (userMessage.trim().length < 4) return [];
  const ai = getClient();

  const existingSummary = existingMemories
    .slice(0, 25)
    .map((m) => `[${m.category}] ${m.content}`)
    .join("\n");

  const response = await generateWithFallback(ai, {
    contents: `Extract any durable personal facts about Boss worth remembering from this conversation turn (name, job, location, goals, preferences, people/relationships, tasks/deadlines, or stock watchlist symbols).
Rules:
- Only extract clear, lasting facts stated or implied by Boss (NOT assistant speculation, NOT transient greetings).
- Do NOT extract one-off lookups (like checking weather, stock prices, or news) or one-off calendar scheduling requests unless Boss explicitly asks you to remember or track them.
- Do NOT repeat facts already present in Existing Memories unless updating/refining them.
- Return empty array [] if nothing worth saving was shared.

Existing Memories:
${existingSummary || "None"}

Boss said: "${userMessage}"
Ultron replied: "${assistantReply}"`,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          facts: {
            type: "array",
            items: {
              type: "object",
              properties: {
                category: {
                  type: "string",
                  enum: [
                    "identity",
                    "goal",
                    "preference",
                    "person",
                    "task",
                    "watchlist",
                  ],
                },
                content: { type: "string" },
                pinned: { type: "boolean" },
              },
              required: ["category", "content"],
            },
          },
        },
        required: ["facts"],
      },
      temperature: 0.1,
    },
  });

  const parsed = safeJsonParse<{
    facts?: Array<{
      category: MemoryCategory;
      content: string;
      pinned?: boolean;
    }>;
  }>(response.text, { facts: [] });

  const facts = (parsed.facts || []).filter((f) => f.content?.trim().length > 3);
  if (facts.length === 0) return [];

  const res = await upsertMemories(
    facts.map((f) => ({ ...f, source: "chat" as const })),
    clientFallback
  );
  return res.addedOrUpdated;
}

export async function generateMeetingSummary(params: {
  transcript: string;
  notes?: string;
  durationSeconds: number;
  existingMemories: MemoryItem[];
  clientFallback?: Partial<UltronStoreData>;
}): Promise<{
  title: string;
  summary: string;
  keyPoints: string[];
  actionItems: MeetingActionItem[];
  savedMemories: MemoryItem[];
}> {
  const ai = getClient();

  const response = await generateWithFallback(ai, {
    contents: `Summarize this meeting/call transcript for Boss.
Context memories about Boss:
${formatMemoriesForPrompt(selectRelevantMemories(params.existingMemories, params.transcript, 12))}

Duration: ${params.durationSeconds} seconds
Manual notes: ${params.notes || "None"}

Transcript:
${params.transcript}`,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          keyPoints: {
            type: "array",
            items: { type: "string" },
          },
          actionItems: {
            type: "array",
            items: {
              type: "object",
              properties: {
                task: { type: "string" },
                owner: { type: "string" },
                due: { type: "string" },
              },
              required: ["task"],
            },
          },
        },
        required: ["title", "summary", "keyPoints", "actionItems"],
      },
      temperature: 0.2,
    },
  });

  const parsed = safeJsonParse<{
    title?: string;
    summary?: string;
    keyPoints?: string[];
    actionItems?: MeetingActionItem[];
  }>(response.text, {});

  const title = parsed.title?.trim() || "Logged Meeting";
  const summary =
    parsed.summary?.trim() || "Meeting transcript captured and logged.";
  const keyPoints = parsed.keyPoints || [];
  const actionItems = parsed.actionItems || [];

  const memoriesToSave: Array<{
    category: MemoryCategory;
    content: string;
    pinned?: boolean;
    source: "meeting";
  }> = [
    {
      category: "meeting",
      content: `${title}: ${summary}${
        actionItems.length
          ? ` | Actions: ${actionItems.map((a) => a.task).join("; ")}`
          : ""
      }`,
      source: "meeting",
    },
    ...actionItems.slice(0, 6).map((item) => ({
      category: "task" as const,
      content: `${item.task}${item.owner ? ` (Owner: ${item.owner})` : ""}${
        item.due ? ` [Due: ${item.due}]` : ""
      } — from ${title}`,
      source: "meeting" as const,
    })),
  ];

  const saved = await upsertMemories(memoriesToSave, params.clientFallback);

  return {
    title,
    summary,
    keyPoints,
    actionItems,
    savedMemories: saved.addedOrUpdated,
  };
}

export async function generateMorningBrief(params: {
  timeZone: string;
  localNowIso: string;
  watchlist: string[];
  memories: MemoryItem[];
  googleSession: GoogleSessionData | null;
}): Promise<MorningBriefData> {
  const ai = getClient();

  let calendarConnected = false;
  let calendarEvents: MorningBriefData["calendarEvents"] = [];
  if (params.googleSession && hasCalendarReadScope(params.googleSession.scopes)) {
    calendarConnected = true;
    try {
      const cal = await fetchCalendarEvents(
        params.googleSession.accessToken,
        params.timeZone
      );
      calendarEvents = cal.events;
    } catch (err) {
      console.warn("Morning brief calendar fetch failed:", err);
    }
  }

  let youtubeConnected = false;
  let youtubeChannel: MorningBriefData["youtubeChannel"] = null;
  let latestVideo: MorningBriefData["latestVideo"] = null;
  if (params.googleSession && hasYoutubeReadScope(params.googleSession.scopes)) {
    youtubeConnected = true;
    try {
      const yt = await fetchYouTubeDashboard(params.googleSession.accessToken);
      youtubeChannel = yt.channel;
      latestVideo = yt.videos[0] || null;
    } catch (err) {
      console.warn("Morning brief YouTube fetch failed:", err);
    }
  }

  const tickers =
    params.watchlist.length > 0 ? params.watchlist : ["NVDA", "AAPL", "RELIANCE.NS"];

  // Call Gemini with Google Search grounding for live market/news brief on watchlist
  const briefPrompt = `Today is ${params.localNowIso} (${params.timeZone}).
Use Google Search to gather the latest pre-market / current market news, recent price moves, earnings or catalysts for Boss's stock watchlist: ${tickers.join(
    ", "
  )}.
Also summarize:
1. A concise bullet-by-bullet Market & Watchlist News Brief (2 crisp bullets per stock max).
2. A short 45-second spoken ULTRON Morning Brief script addressing Boss (confident, sharp, slightly dramatic) covering:
   - Today's calendar (${
     calendarConnected
       ? `${calendarEvents.length} events: ${
           calendarEvents
             .slice(0, 4)
             .map((e) => `${e.summary} at ${e.start}`)
             .join(", ") || "clear schedule"
         }`
       : "Google Calendar not connected"
   })
   - YouTube channel pulse (${
     youtubeChannel
       ? `${youtubeChannel.title}: ${youtubeChannel.subscriberCount} subscribers, ${youtubeChannel.viewCount} total views${
           latestVideo
             ? `, latest video "${latestVideo.title}" has ${latestVideo.viewCount} views`
             : ""
         }`
       : "YouTube not connected"
   })
   - Key highlights on ${tickers.join(", ")}.

CRITICAL REQUIREMENT: End BOTH the written brief and the spoken script with the exact phrase: "${INVESTMENT_DISCLAIMER}".

Format the response cleanly with two sections separated by exact headers:
### MARKET BRIEF
(concise markdown bullets per ticker)

### SPOKEN SCRIPT
(short paragraph for voice playback ending with "${INVESTMENT_DISCLAIMER}")`;

  let marketResponse;
  let fallbackSources: GroundedSource[] = [];
  try {
    marketResponse = await generateWithFallback(ai, {
      contents: briefPrompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.3,
      },
    });
  } catch {
    const snapshot = await fetchWatchlistMarketSnapshot(tickers);
    fallbackSources = snapshot.sources;
    marketResponse = await generateWithFallback(ai, {
      contents: `Today is ${params.localNowIso} (${params.timeZone}).
Using ONLY the live market quotes & Google News headlines below (do NOT invent any prices or events beyond what is provided), compile Boss's Morning Brief.

LIVE WATCHLIST QUOTES & NEWS:
${snapshot.snapshotText}

CALENDAR TODAY:
${
  calendarConnected
    ? `${calendarEvents.length} events: ${
        calendarEvents
          .slice(0, 5)
          .map((e) => `${e.summary} at ${e.start}`)
          .join(", ") || "clear schedule"
      }`
    : "Google Calendar not connected"
}

YOUTUBE PULSE:
${
  youtubeChannel
    ? `${youtubeChannel.title}: ${youtubeChannel.subscriberCount} subscribers, ${youtubeChannel.viewCount} views${
        latestVideo
          ? `, latest video "${latestVideo.title}" has ${latestVideo.viewCount} views`
          : ""
      }`
    : "YouTube not connected"
}

Format cleanly with exact headers:
### MARKET BRIEF
(2 crisp bullets per ticker using the live price + news above, ending with "${INVESTMENT_DISCLAIMER}")

### SPOKEN SCRIPT
(short 35-second confident ULTRON briefing for Boss covering calendar, YouTube, and watchlist highlights, ending with "${INVESTMENT_DISCLAIMER}")`,
      config: {
        temperature: 0.3,
      },
    });
  }

  const rawText = marketResponse.text?.trim() || "";
  const groundingSources = extractGroundingSources(marketResponse);
  const sources =
    groundingSources.length > 0 ? groundingSources : fallbackSources;

  let marketBrief = rawText;
  let spokenScript = "";

  const spokenSplit = rawText.split(/###\s*SPOKEN SCRIPT/i);
  if (spokenSplit.length >= 2) {
    marketBrief = spokenSplit[0].replace(/###\s*MARKET BRIEF/i, "").trim();
    spokenScript = spokenSplit[1].trim();
  } else {
    spokenScript = `Morning, Boss. You have ${calendarEvents.length} meetings on today's radar${
      youtubeChannel
        ? `, and ${youtubeChannel.title} stands at ${youtubeChannel.subscriberCount.toLocaleString()} subscribers`
        : ""
    }. Your watchlist brief is ready on screen. ${INVESTMENT_DISCLAIMER}.`;
  }

  if (!marketBrief.toLowerCase().includes("not investment advice")) {
    marketBrief = `${marketBrief}\n\n_${INVESTMENT_DISCLAIMER}._`;
  }
  if (!spokenScript.toLowerCase().includes("not investment advice")) {
    spokenScript = `${spokenScript} ${INVESTMENT_DISCLAIMER}.`;
  }

  return {
    generatedAt: new Date().toISOString(),
    timeZone: params.timeZone,
    calendarConnected,
    calendarEvents,
    youtubeConnected,
    youtubeChannel,
    latestVideo,
    watchlist: tickers,
    briefMarkdown: marketBrief,
    marketBrief,
    spokenScript,
    sources,
    disclaimer: INVESTMENT_DISCLAIMER,
  };
}
