export type MemoryCategory =
  | "identity"
  | "goal"
  | "preference"
  | "person"
  | "task"
  | "meeting"
  | "watchlist";

export interface MemoryItem {
  id: string;
  category: MemoryCategory;
  content: string;
  pinned?: boolean;
  source?: "chat" | "meeting" | "manual";
  createdAt: string;
  updatedAt: string;
}

export type StorageMode = "upstash" | "file" | "ephemeral";

export interface UltronStoreData {
  memories: MemoryItem[];
  watchlist: string[];
  updatedAt: string;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  start: string;
  end: string;
  isAllDay: boolean;
  location?: string;
  description?: string;
  htmlLink?: string;
  attendeesCount?: number;
}

export interface CalendarDraftEvent {
  summary: string;
  startIso: string;
  endIso: string;
  timeZone: string;
  description?: string;
  location?: string;
}

export interface YouTubeChannelStats {
  channelId: string;
  title: string;
  thumbnailUrl?: string;
  subscriberCount: number;
  viewCount: number;
  videoCount: number;
  hiddenSubscriberCount?: boolean;
}

export interface YouTubeVideoItem {
  id: string;
  title: string;
  publishedAt: string;
  thumbnailUrl?: string;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  url: string;
}

export interface YouTubeCommentItem {
  id: string; // top-level comment ID (parentId for replies)
  threadId: string;
  videoId: string;
  videoTitle?: string;
  authorName: string;
  authorAvatar?: string;
  text: string;
  likeCount: number;
  publishedAt: string;
}

export interface YouTubeVideoIdea {
  title: string;
  hook: string;
  angle: string;
}

export interface YouTubeReplyDraft {
  commentId: string;
  authorName: string;
  originalComment: string;
  videoTitle?: string;
  draftReply: string;
  posted?: boolean;
}

export interface YouTubeOverviewData {
  channel: YouTubeChannelStats | null;
  videos: YouTubeVideoItem[];
  comments: YouTubeCommentItem[];
  ideas?: YouTubeVideoIdea[];
  replyDrafts?: YouTubeReplyDraft[];
  note?: string;
}

export interface GroundedSource {
  title: string;
  url: string;
}

export interface MorningBriefData {
  generatedAt: string;
  timeZone: string;
  calendarConnected: boolean;
  calendarEvents: CalendarEventItem[];
  youtubeConnected: boolean;
  youtubeChannel: YouTubeChannelStats | null;
  latestVideo: YouTubeVideoItem | null;
  watchlist: string[];
  briefMarkdown: string;
  marketBrief: string;
  spokenScript: string;
  sources: GroundedSource[];
  disclaimer: string;
}

export interface MeetingActionItem {
  task: string;
  owner?: string;
  due?: string;
}

export interface MeetingSummaryData {
  id: string;
  title: string;
  durationSeconds: number;
  summary: string;
  keyPoints: string[];
  actionItems: MeetingActionItem[];
  savedMemoriesCount: number;
  createdAt: string;
}

export type ActionCard =
  | {
      type: "calendar_created";
      event: CalendarEventItem;
    }
  | {
      type: "calendar_list";
      dateLabel: string;
      events: CalendarEventItem[];
    }
  | {
      type: "calendar_draft";
      draft: CalendarDraftEvent;
      reason: "needs_scope" | "needs_auth";
    }
  | {
      type: "youtube_overview";
      data: YouTubeOverviewData;
    }
  | {
      type: "morning_brief";
      data: MorningBriefData;
    }
  | {
      type: "meeting_summary";
      data: MeetingSummaryData;
    }
  | {
      type: "google_auth_prompt";
      message: string;
      upgrade?: "calendar" | "youtube" | "all";
    };

export interface ChatMessage {
  id: string;
  role: "user" | "ultron";
  text: string;
  timestamp: string;
  savedMemories?: MemoryItem[];
  actionCard?: ActionCard;
  sources?: GroundedSource[];
}

export interface GoogleConnectionStatus {
  configured: boolean;
  connected: boolean;
  user?: {
    name?: string;
    email?: string;
    picture?: string;
  };
  scopes: string[];
  hasCalendarRead: boolean;
  hasCalendarWrite: boolean;
  hasYoutubeRead: boolean;
  hasYoutubeWrite: boolean;
}

export const INVESTMENT_DISCLAIMER = "General info, not investment advice";

export const DEFAULT_WATCHLIST = ["NVDA", "AAPL", "RELIANCE.NS", "TCS.NS"];
