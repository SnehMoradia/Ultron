import type {
  CalendarDraftEvent,
  CalendarEventItem,
  YouTubeChannelStats,
  YouTubeCommentItem,
  YouTubeOverviewData,
  YouTubeVideoItem,
} from "@/lib/types";

if (typeof window !== "undefined") {
  throw new Error("google-apis.ts can only be imported on the server.");
}

function getTimeZoneOffsetString(timeZone: string, date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset",
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
    if (tzPart === "GMT" || tzPart === "UTC") return "+00:00";
    const match = tzPart.match(/GMT([+-]\d{2}:\d{2})/);
    return match ? match[1] : "+00:00";
  } catch {
    return "+00:00";
  }
}

export function getDayBoundsInTimeZone(
  timeZone: string,
  date = new Date(),
  options?: { dateIso?: string; days?: number }
): { timeMin: string; timeMax: string; dateLabel: string } {
  let validTz = "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(date);
    validTz = timeZone;
  } catch {
    validTz = "UTC";
  }

  const startYmd =
    options?.dateIso && /^\d{4}-\d{2}-\d{2}$/.test(options.dateIso.trim())
      ? options.dateIso.trim()
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: validTz,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(date);

  const days = Math.min(7, Math.max(1, Math.round(options?.days || 1)));
  const anchorStart = new Date(`${startYmd}T12:00:00Z`);
  const anchorEnd = new Date(
    anchorStart.getTime() + (days - 1) * 24 * 60 * 60 * 1000
  );
  const endYmd = anchorEnd.toISOString().slice(0, 10);

  const startOffset = getTimeZoneOffsetString(validTz, anchorStart);
  const endOffset = getTimeZoneOffsetString(validTz, anchorEnd);

  const startFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: validTz,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(anchorStart);

  const dateLabel =
    days > 1
      ? `${startFmt} – ${new Intl.DateTimeFormat("en-IN", {
          timeZone: validTz,
          weekday: "short",
          month: "short",
          day: "numeric",
        }).format(anchorEnd)}`
      : startFmt;

  return {
    timeMin: `${startYmd}T00:00:00${startOffset}`,
    timeMax: `${endYmd}T23:59:59${endOffset}`,
    dateLabel,
  };
}

export async function fetchCalendarEvents(
  accessToken: string,
  timeZone = "Asia/Kolkata",
  options?: { dateIso?: string; days?: number }
): Promise<{ events: CalendarEventItem[]; dateLabel: string }> {
  const { timeMin, timeMax, dateLabel } = getDayBoundsInTimeZone(
    timeZone,
    new Date(),
    options
  );
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin,
    timeMax,
    maxResults: "25",
  });

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Calendar API error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      location?: string;
      description?: string;
      htmlLink?: string;
      attendees?: Array<unknown>;
    }>;
  };

  const events: CalendarEventItem[] = (data.items || []).map((ev) => ({
    id: ev.id,
    summary: ev.summary || "(Untitled Event)",
    start: ev.start?.dateTime || ev.start?.date || "",
    end: ev.end?.dateTime || ev.end?.date || "",
    isAllDay: Boolean(!ev.start?.dateTime && ev.start?.date),
    location: ev.location,
    description: ev.description,
    htmlLink: ev.htmlLink,
    attendeesCount: ev.attendees?.length,
  }));

  return { events, dateLabel };
}

export async function fetchTodaysCalendarEvents(
  accessToken: string,
  timeZone = "Asia/Kolkata"
): Promise<{ events: CalendarEventItem[]; dateLabel: string }> {
  return fetchCalendarEvents(accessToken, timeZone);
}

export async function createCalendarEvent(
  accessToken: string,
  draft: CalendarDraftEvent
): Promise<CalendarEventItem> {
  const res = await fetch(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: draft.summary,
        description: draft.description,
        location: draft.location,
        start: {
          dateTime: draft.startIso,
          timeZone: draft.timeZone || "Asia/Kolkata",
        },
        end: {
          dateTime: draft.endIso,
          timeZone: draft.timeZone || "Asia/Kolkata",
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Calendar create error (${res.status}): ${errText}`);
  }

  const ev = (await res.json()) as {
    id: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    location?: string;
    description?: string;
    htmlLink?: string;
  };

  return {
    id: ev.id,
    summary: ev.summary || draft.summary,
    start: ev.start?.dateTime || ev.start?.date || draft.startIso,
    end: ev.end?.dateTime || ev.end?.date || draft.endIso,
    isAllDay: false,
    location: ev.location,
    description: ev.description,
    htmlLink: ev.htmlLink,
  };
}

export async function fetchYouTubeDashboard(
  accessToken: string
): Promise<YouTubeOverviewData> {
  const headers = { Authorization: `Bearer ${accessToken}` };

  const channelRes = await fetch(
    "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&mine=true",
    { headers, cache: "no-store" }
  );

  if (!channelRes.ok) {
    const errText = await channelRes.text();
    throw new Error(`YouTube Channels API error (${channelRes.status}): ${errText}`);
  }

  const channelJson = (await channelRes.json()) as {
    items?: Array<{
      id: string;
      snippet?: {
        title?: string;
        thumbnails?: {
          medium?: { url?: string };
          default?: { url?: string };
        };
      };
      statistics?: {
        subscriberCount?: string;
        viewCount?: string;
        videoCount?: string;
        hiddenSubscriberCount?: boolean;
      };
      contentDetails?: {
        relatedPlaylists?: { uploads?: string };
      };
    }>;
  };

  const ch = channelJson.items?.[0];
  if (!ch) {
    return {
      channel: null,
      videos: [],
      comments: [],
      note: "No YouTube channel found on the connected Google account.",
    };
  }

  const channel: YouTubeChannelStats = {
    channelId: ch.id,
    title: ch.snippet?.title || "My Channel",
    thumbnailUrl:
      ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url,
    subscriberCount: Number(ch.statistics?.subscriberCount || 0),
    viewCount: Number(ch.statistics?.viewCount || 0),
    videoCount: Number(ch.statistics?.videoCount || 0),
    hiddenSubscriberCount: Boolean(ch.statistics?.hiddenSubscriberCount),
  };

  const uploadsPlaylistId = ch.contentDetails?.relatedPlaylists?.uploads;
  let videos: YouTubeVideoItem[] = [];

  if (uploadsPlaylistId) {
    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(
        uploadsPlaylistId
      )}&maxResults=8`,
      { headers, cache: "no-store" }
    );

    if (plRes.ok) {
      const plJson = (await plRes.json()) as {
        items?: Array<{
          contentDetails?: { videoId?: string };
        }>;
      };
      const videoIds = (plJson.items || [])
        .map((item) => item.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id));

      if (videoIds.length > 0) {
        const vidRes = await fetch(
          `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics&id=${encodeURIComponent(
            videoIds.join(",")
          )}`,
          { headers, cache: "no-store" }
        );
        if (vidRes.ok) {
          const vidJson = (await vidRes.json()) as {
            items?: Array<{
              id: string;
              snippet?: {
                title?: string;
                publishedAt?: string;
                thumbnails?: {
                  medium?: { url?: string };
                  default?: { url?: string };
                };
              };
              statistics?: {
                viewCount?: string;
                likeCount?: string;
                commentCount?: string;
              };
            }>;
          };

          videos = (vidJson.items || []).map((v) => ({
            id: v.id,
            title: v.snippet?.title || "Untitled Video",
            publishedAt: v.snippet?.publishedAt || "",
            thumbnailUrl:
              v.snippet?.thumbnails?.medium?.url ||
              v.snippet?.thumbnails?.default?.url,
            viewCount: Number(v.statistics?.viewCount || 0),
            likeCount: Number(v.statistics?.likeCount || 0),
            commentCount: Number(v.statistics?.commentCount || 0),
            url: `https://www.youtube.com/watch?v=${v.id}`,
          }));
        }
      }
    }
  }

  const videoTitleMap = new Map(videos.map((v) => [v.id, v.title]));
  let comments: YouTubeCommentItem[] = [];

  const threadRes = await fetch(
    `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=${encodeURIComponent(
      channel.channelId
    )}&order=relevance&maxResults=10&textFormat=plainText`,
    { headers, cache: "no-store" }
  );

  if (threadRes.ok) {
    const threadJson = (await threadRes.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          videoId?: string;
          topLevelComment?: {
            id: string;
            snippet?: {
              authorDisplayName?: string;
              authorProfileImageUrl?: string;
              textDisplay?: string;
              likeCount?: number;
              publishedAt?: string;
            };
          };
        };
      }>;
    };

    comments = (threadJson.items || [])
      .map((item) => {
        const top = item.snippet?.topLevelComment;
        const vidId = item.snippet?.videoId || "";
        return {
          id: top?.id || item.id,
          threadId: item.id,
          videoId: vidId,
          videoTitle: videoTitleMap.get(vidId),
          authorName: top?.snippet?.authorDisplayName || "Viewer",
          authorAvatar: top?.snippet?.authorProfileImageUrl,
          text: top?.snippet?.textDisplay || "",
          likeCount: Number(top?.snippet?.likeCount || 0),
          publishedAt: top?.snippet?.publishedAt || "",
        };
      })
      .filter((c) => Boolean(c.text));
  }

  if (comments.length === 0 && videos.length > 0) {
    // Fallback across recent videos if channel-wide thread query fails or returns empty
    for (const vid of videos.slice(0, 3)) {
      const fallbackRes = await fetch(
        `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&videoId=${encodeURIComponent(
          vid.id
        )}&order=relevance&maxResults=10&textFormat=plainText`,
        { headers, cache: "no-store" }
      );
      if (!fallbackRes.ok) continue;
      const fbJson = (await fallbackRes.json()) as {
        items?: Array<{
          id: string;
          snippet?: {
            videoId?: string;
            topLevelComment?: {
              id: string;
              snippet?: {
                authorDisplayName?: string;
                authorProfileImageUrl?: string;
                textDisplay?: string;
                likeCount?: number;
                publishedAt?: string;
              };
            };
          };
        }>;
      };
      const items = (fbJson.items || [])
        .map((item) => {
          const top = item.snippet?.topLevelComment;
          return {
            id: top?.id || item.id,
            threadId: item.id,
            videoId: vid.id,
            videoTitle: vid.title,
            authorName: top?.snippet?.authorDisplayName || "Viewer",
            authorAvatar: top?.snippet?.authorProfileImageUrl,
            text: top?.snippet?.textDisplay || "",
            likeCount: Number(top?.snippet?.likeCount || 0),
            publishedAt: top?.snippet?.publishedAt || "",
          };
        })
        .filter((c) => Boolean(c.text));
      comments.push(...items);
      if (comments.length >= 6) break;
    }
    comments = comments.slice(0, 10);
  }

  return {
    channel,
    videos,
    comments,
  };
}

export async function postYouTubeCommentReply(
  accessToken: string,
  parentCommentId: string,
  textOriginal: string
): Promise<{ id: string; text: string }> {
  const res = await fetch(
    "https://www.googleapis.com/youtube/v3/comments?part=snippet",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          parentId: parentCommentId,
          textOriginal,
        },
      }),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`YouTube reply error (${res.status}): ${errText}`);
  }

  const data = (await res.json()) as {
    id: string;
    snippet?: { textOriginal?: string };
  };

  return {
    id: data.id,
    text: data.snippet?.textOriginal || textOriginal,
  };
}
