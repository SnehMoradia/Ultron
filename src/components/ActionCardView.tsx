"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  ListChecks,
  Loader2,
  Lock,
  MessageSquare,
  Send,
  Sparkles,
  TrendingUp,
  Video,
  Volume2,
} from "lucide-react";
import { savePendingCalendarDraft } from "@/lib/client/local-store";
import {
  INVESTMENT_DISCLAIMER,
  type ActionCard,
  type CalendarDraftEvent,
} from "@/lib/types";

interface ActionCardViewProps {
  card: ActionCard;
  onPlayText?: (text: string) => void;
  onCalendarCreated?: (summary: string, htmlLink?: string) => void;
}

function formatTime(iso: string, isAllDay?: boolean, includeDate = false): string {
  if (!iso) return "";
  if (isAllDay) return includeDate ? iso : "All day";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (includeDate) {
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function ActionCardView({
  card,
  onPlayText,
  onCalendarCreated,
}: ActionCardViewProps) {
  const [creatingEvent, setCreatingEvent] = useState(false);
  const [createdHtmlLink, setCreatedHtmlLink] = useState<string | null>(null);
  const [eventError, setEventError] = useState<string | null>(null);
  const [draftSummary, setDraftSummary] = useState(
    card.type === "calendar_draft" ? card.draft.summary : ""
  );

  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [postingReplyId, setPostingReplyId] = useState<string | null>(null);
  const [postedIds, setPostedIds] = useState<Record<string, boolean>>({});
  const [replyError, setReplyError] = useState<string | null>(null);
  const [needsYoutubeScope, setNeedsYoutubeScope] = useState(false);

  const handleConfirmDraft = async (draft: CalendarDraftEvent) => {
    setCreatingEvent(true);
    setEventError(null);
    try {
      const res = await fetch("/api/google/calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await res.json()) as {
        event?: { summary: string; htmlLink?: string };
        error?: string;
        needsAuth?: boolean;
        needsScopeUpgrade?: boolean;
      };

      if (res.status === 401 || data.needsAuth) {
        savePendingCalendarDraft(draft);
        const loginUrl = new URL("/api/auth/google/login", window.location.origin);
        loginUrl.searchParams.set("returnTo", "/");
        window.location.assign(loginUrl.href);
        return;
      }

      if (res.status === 403 && data.needsScopeUpgrade) {
        savePendingCalendarDraft(draft);
        const upgradeUrl = new URL(
          "/api/auth/google/login",
          window.location.origin
        );
        upgradeUrl.searchParams.set("upgrade", "calendar");
        upgradeUrl.searchParams.set("returnTo", "/");
        window.location.assign(upgradeUrl.href);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Could not create calendar event.");
      }

      setCreatedHtmlLink(data.event?.htmlLink || "created");
      onCalendarCreated?.(
        data.event?.summary || draft.summary,
        data.event?.htmlLink
      );
    } catch (err) {
      setEventError(
        err instanceof Error ? err.message : "Failed to create event."
      );
    } finally {
      setCreatingEvent(false);
    }
  };

  const handleApproveAndPostReply = async (
    commentId: string,
    defaultText: string
  ) => {
    const replyText = (draftEdits[commentId] ?? defaultText).trim();
    if (!replyText) return;
    setPostingReplyId(commentId);
    setReplyError(null);
    try {
      const res = await fetch("/api/google/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reply",
          commentId,
          replyText,
          approved: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        needsScopeUpgrade?: boolean;
      };

      if (res.status === 403 && data.needsScopeUpgrade) {
        setNeedsYoutubeScope(true);
        throw new Error(
          "YouTube write scope is required before posting. Click 'Grant YouTube Reply Scope' below."
        );
      }

      if (!res.ok) {
        throw new Error(data.error || "Failed to post YouTube reply.");
      }

      setPostedIds((prev) => ({ ...prev, [commentId]: true }));
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : "Failed to post reply."
      );
    } finally {
      setPostingReplyId(null);
    }
  };

  if (card.type === "google_auth_prompt") {
    const href = card.upgrade
      ? `/api/auth/google/login?upgrade=${card.upgrade}&returnTo=/`
      : "/api/auth/google/login?returnTo=/";
    return (
      <div className="mt-3 rounded-xl border border-[#00e5ff]/30 bg-[#00e5ff]/5 p-3.5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-[#00e5ff]">
            <Lock className="h-4 w-4 shrink-0" />
            <span>{card.message}</span>
          </div>
          <a
            href={href}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#00e5ff]/20 border border-[#00e5ff]/45 px-3 py-1.5 text-xs font-semibold text-[#00e5ff] hover:bg-[#00e5ff]/30 transition"
          >
            Connect Google (Read-Only First)
          </a>
        </div>
      </div>
    );
  }

  if (card.type === "calendar_list") {
    const isMultiDay = card.dateLabel.includes("–");
    return (
      <div className="mt-3 rounded-xl border border-[#00e5ff]/25 bg-black/50 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#00e5ff]">
            <Calendar className="h-3.5 w-3.5" />
            <span>Schedule // {card.dateLabel}</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-400">
            {card.events.length} events
          </span>
        </div>
        {card.events.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No meetings scheduled for {card.dateLabel || "today"}, Boss.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {card.events.map((ev) => (
              <li
                key={ev.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/5 px-2.5 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-zinc-100 truncate">
                    {ev.summary}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {formatTime(ev.start, ev.isAllDay, isMultiDay)}
                    {ev.end && !ev.isAllDay ? ` – ${formatTime(ev.end)}` : ""}
                    {ev.location ? ` · ${ev.location}` : ""}
                  </p>
                </div>
                {ev.htmlLink && (
                  <a
                    href={ev.htmlLink}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#00e5ff] hover:text-white shrink-0"
                    aria-label="Open event in Google Calendar"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (card.type === "calendar_created") {
    return (
      <div className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-200 truncate">
              Scheduled: {card.event.summary}
            </p>
            <p className="text-[11px] text-emerald-300/80">
              {new Date(card.event.start).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </p>
          </div>
        </div>
        {card.event.htmlLink && (
          <a
            href={card.event.htmlLink}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 px-2.5 py-1 text-[11px] text-emerald-200 hover:bg-emerald-400/15 shrink-0"
          >
            Open <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    );
  }

  if (card.type === "calendar_draft") {
    const editedDraft: CalendarDraftEvent = {
      ...card.draft,
      summary: draftSummary.trim() || card.draft.summary,
    };
    return (
      <div className="mt-3 rounded-xl border border-[#ff3046]/35 bg-[#ff3046]/5 p-3.5 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#ff3046]">
          <Calendar className="h-3.5 w-3.5" />
          <span>Calendar Draft Ready</span>
        </div>
        <div className="text-xs space-y-1.5 text-zinc-200">
          <input
            type="text"
            value={draftSummary}
            disabled={Boolean(createdHtmlLink) || creatingEvent}
            onChange={(e) => setDraftSummary(e.target.value)}
            aria-label="Event title"
            className="w-full rounded-lg border border-white/10 bg-black/55 px-2.5 py-1.5 text-xs font-semibold text-white focus:border-[#00e5ff]/50 focus:outline-none disabled:opacity-60"
          />
          <p className="text-zinc-400">
            {new Date(card.draft.startIso).toLocaleString([], {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            {card.draft.endIso
              ? ` – ${new Date(card.draft.endIso).toLocaleTimeString([], {
                  timeStyle: "short",
                })}`
              : ""}{" "}
            ({card.draft.timeZone})
          </p>
          {card.draft.location && (
            <p className="text-[11px] text-zinc-400">
              Location: {card.draft.location}
            </p>
          )}
        </div>
        {eventError && (
          <p className="text-xs text-red-400">{eventError}</p>
        )}
        {createdHtmlLink ? (
          <div className="flex items-center gap-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            <span>Event added to Google Calendar!</span>
          </div>
        ) : (
          <button
            type="button"
            disabled={creatingEvent}
            onClick={() => handleConfirmDraft(editedDraft)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff3046] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#ff465a] disabled:opacity-60 transition cursor-pointer"
          >
            {creatingEvent && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {card.reason === "needs_auth"
              ? "Connect Google & Create Event"
              : "Grant Calendar Write & Create Event"}
          </button>
        )}
      </div>
    );
  }

  if (card.type === "youtube_overview") {
    const { channel, videos, ideas, replyDrafts, note } = card.data;
    return (
      <div className="mt-3 rounded-xl border border-[#ff3046]/30 bg-black/55 p-3.5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#ff3046]">
            <Video className="h-4 w-4" />
            <span>YouTube Studio Telemetry</span>
          </div>
          {channel && (
            <span className="text-xs font-semibold text-zinc-200 truncate">
              {channel.title}
            </span>
          )}
        </div>

        {note && <p className="text-xs text-zinc-400">{note}</p>}

        {channel && (
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-white/[0.03] border border-white/5 p-2 text-center">
              <div className="text-sm font-bold text-white">
                {channel.subscriberCount.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono uppercase text-zinc-400">
                Subscribers
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/5 p-2 text-center">
              <div className="text-sm font-bold text-[#00e5ff]">
                {channel.viewCount.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono uppercase text-zinc-400">
                Total Views
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/5 p-2 text-center">
              <div className="text-sm font-bold text-zinc-100">
                {channel.videoCount.toLocaleString()}
              </div>
              <div className="text-[10px] font-mono uppercase text-zinc-400">
                Videos
              </div>
            </div>
          </div>
        )}

        {videos.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-mono uppercase text-zinc-400">
              Latest Uploads
            </p>
            <div className="space-y-1.5">
              {videos.slice(0, 4).map((v) => (
                <a
                  key={v.id}
                  href={v.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 px-2.5 py-2 text-xs transition"
                >
                  <span className="text-zinc-100 truncate">{v.title}</span>
                  <span className="font-mono text-[11px] text-[#00e5ff] shrink-0">
                    {v.viewCount.toLocaleString()} views
                  </span>
                </a>
              ))}
            </div>
          </div>
        )}

        {ideas && ideas.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-mono uppercase text-[#00e5ff] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" /> Suggested Video Ideas & Titles
            </p>
            <div className="space-y-1.5">
              {ideas.map((idea, idx) => (
                <div
                  key={`${idea.title}-${idx}`}
                  className="rounded-lg border border-[#00e5ff]/20 bg-[#00e5ff]/5 p-2.5 text-xs space-y-1"
                >
                  <p className="font-semibold text-white">{idea.title}</p>
                  <p className="text-zinc-300 text-[11px]">Hook: {idea.hook}</p>
                  <p className="text-zinc-400 text-[11px]">{idea.angle}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {replyDrafts && replyDrafts.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-mono uppercase text-[#ff3046] flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5" /> Draft Comment Replies
                (Approval Required)
              </p>
              {needsYoutubeScope && (
                <a
                  href="/api/auth/google/login?upgrade=youtube&returnTo=/"
                  className="rounded-md bg-[#ff3046] px-2 py-1 text-[11px] font-semibold text-white"
                >
                  Grant YouTube Reply Scope
                </a>
              )}
            </div>
            {replyError && (
              <p className="text-xs text-red-400">{replyError}</p>
            )}
            <div className="space-y-2">
              {replyDrafts.map((draft) => {
                const isPosted = postedIds[draft.commentId] || draft.posted;
                const value = draftEdits[draft.commentId] ?? draft.draftReply;
                return (
                  <div
                    key={draft.commentId}
                    className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5 space-y-2 text-xs"
                  >
                    <div className="text-[11px] text-zinc-400">
                      <span className="text-zinc-200 font-medium">
                        {draft.authorName}
                      </span>
                      {draft.videoTitle ? ` on "${draft.videoTitle}"` : ""}:{" "}
                      <span className="italic">
                        &ldquo;{draft.originalComment}&rdquo;
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      disabled={Boolean(isPosted)}
                      value={value}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [draft.commentId]: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-white/10 bg-black/60 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#00e5ff]/50 focus:outline-none disabled:opacity-60"
                    />
                    <div className="flex justify-end">
                      {isPosted ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                          <Check className="h-3.5 w-3.5" /> Reply Posted
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={postingReplyId === draft.commentId}
                          onClick={() =>
                            handleApproveAndPostReply(
                              draft.commentId,
                              draft.draftReply
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff3046] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#ff465a] disabled:opacity-60 transition cursor-pointer"
                        >
                          {postingReplyId === draft.commentId ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          Approve & Post Reply
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (card.type === "morning_brief") {
    const { data } = card;
    return (
      <div className="mt-3 rounded-xl border border-[#00e5ff]/30 bg-black/65 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#00e5ff]">
            <TrendingUp className="h-4 w-4 text-[#ff3046]" />
            <span>Morning Brief // Pre-Market Intel</span>
          </div>
          {onPlayText && (
            <button
              type="button"
              onClick={() => onPlayText(data.spokenScript)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#ff3046]/40 bg-[#ff3046]/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#ff3046]/25 transition cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" /> Speak Brief
            </button>
          )}
        </div>

        {/* Mandatory Investment Disclaimer Banner */}
        <div className="flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span>{data.disclaimer || INVESTMENT_DISCLAIMER}</span>
        </div>

        <div className="grid sm:grid-cols-2 gap-2.5">
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5 space-y-1">
            <div className="text-[11px] font-mono uppercase text-[#00e5ff] flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" /> Today&apos;s Calendar
            </div>
            {!data.calendarConnected ? (
              <p className="text-xs text-zinc-400">
                Connect Google to include live meetings.
              </p>
            ) : data.calendarEvents.length === 0 ? (
              <p className="text-xs text-zinc-300">Clear schedule today.</p>
            ) : (
              <ul className="space-y-1 text-xs text-zinc-200">
                {data.calendarEvents.slice(0, 4).map((ev) => (
                  <li key={ev.id} className="truncate">
                    <span className="text-[#00e5ff] font-mono text-[11px]">
                      {formatTime(ev.start, ev.isAllDay)}
                    </span>{" "}
                    — {ev.summary}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-2.5 space-y-1">
            <div className="text-[11px] font-mono uppercase text-[#ff3046] flex items-center gap-1.5">
              <Video className="h-3.5 w-3.5" /> YouTube Pulse
            </div>
            {!data.youtubeConnected || !data.youtubeChannel ? (
              <p className="text-xs text-zinc-400">
                Connect Google to include channel stats.
              </p>
            ) : (
              <div className="text-xs text-zinc-200 space-y-1">
                <p>
                  <strong>
                    {data.youtubeChannel.subscriberCount.toLocaleString()}
                  </strong>{" "}
                  subs ·{" "}
                  <strong>
                    {data.youtubeChannel.viewCount.toLocaleString()}
                  </strong>{" "}
                  views
                </p>
                {data.latestVideo && (
                  <p className="text-[11px] text-zinc-400 truncate">
                    Latest: {data.latestVideo.title} (
                    {data.latestVideo.viewCount.toLocaleString()} views)
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-zinc-400">
              Watchlist ({data.watchlist.join(", ")})
            </span>
            <Link
              href="/memory"
              className="text-[11px] text-[#00e5ff] hover:underline"
            >
              Edit Watchlist
            </Link>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3 text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap">
            {data.marketBrief}
          </div>
        </div>

        {data.sources.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {data.sources.map((src) => (
              <a
                key={src.url}
                href={src.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] text-zinc-300 hover:text-[#00e5ff] hover:border-[#00e5ff]/40 transition"
              >
                {src.title}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            ))}
          </div>
        )}

        <p className="text-[10px] font-mono uppercase tracking-wider text-amber-300/90 text-right">
          {INVESTMENT_DISCLAIMER}
        </p>
      </div>
    );
  }

  if (card.type === "meeting_summary") {
    const { data } = card;
    const mins = Math.floor(data.durationSeconds / 60);
    const secs = data.durationSeconds % 60;
    return (
      <div className="mt-3 rounded-xl border border-amber-400/35 bg-amber-500/5 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-amber-300">
            <ListChecks className="h-4 w-4" />
            <span>Meeting Summary // {data.title}</span>
          </div>
          <span className="text-[11px] font-mono text-zinc-400">
            {mins}m {secs}s
          </span>
        </div>

        <p className="text-xs text-zinc-200 leading-relaxed">{data.summary}</p>

        {data.keyPoints.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase text-zinc-400">
              Key Points
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-xs text-zinc-300">
              {data.keyPoints.map((kp, i) => (
                <li key={i}>{kp}</li>
              ))}
            </ul>
          </div>
        )}

        {data.actionItems.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-mono uppercase text-[#00e5ff]">
              Action Items
            </p>
            <ul className="space-y-1">
              {data.actionItems.map((item, i) => (
                <li
                  key={i}
                  className="rounded-md bg-black/40 border border-white/5 px-2.5 py-1.5 text-xs text-zinc-200 flex items-center justify-between gap-2"
                >
                  <span>{item.task}</span>
                  {(item.owner || item.due) && (
                    <span className="text-[10px] font-mono text-[#00e5ff] shrink-0">
                      {[item.owner, item.due].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-between pt-1 text-[11px]">
          <span className="text-emerald-300">
            Saved {data.savedMemoriesCount} memory item(s)
          </span>
          <Link href="/memory" className="text-[#00e5ff] hover:underline">
            View in Memory →
          </Link>
        </div>
      </div>
    );
  }

  return null;
}
