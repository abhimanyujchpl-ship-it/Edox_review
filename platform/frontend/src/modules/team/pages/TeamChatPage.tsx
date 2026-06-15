import { useEffect, useMemo, useState } from "react";
import { Paperclip, Plus, RefreshCw, Search, Send, Users, X } from "lucide-react";

import { useAuth } from "../../../contexts/AuthContext";
import { useToast } from "../../../contexts/ToastContext";
import { formatDateTime } from "../../../lib/utils";
import {
  addTeamChatThreadMember,
  createTeamDirectThread,
  createTeamGroupThread,
  getTeamChatMentionables,
  getTeamChatMessages,
  getTeamChatThreads,
  markTeamChatRead,
  postTeamChatMessage,
  removeTeamChatThreadMember,
  renameTeamGroupThread,
  searchTeamChatMessages,
  teamErrorMessage,
  type TeamChatMentionable,
  type TeamChatMessage,
  type TeamChatThread,
  type TeamUserOption,
  getTeamMentionables,
} from "../api";
import TeamFormModal from "../components/TeamFormModal";
import { TeamBadge, TeamEmptyState, TeamErrorState, TeamLoadingState, TeamPageHeader, TeamPanel, teamInputClass, teamPrimaryButtonClass, teamSecondaryButtonClass, teamTextareaClass } from "../components/TeamScaffold";

function labelize(value: string | null | undefined) {
  return String(value || "-").replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export default function TeamChatPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [threads, setThreads] = useState<TeamChatThread[]>([]);
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [selectedThread, setSelectedThread] = useState<TeamChatThread | null>(null);
  const [users, setUsers] = useState<TeamUserOption[]>([]);
  const [mentionables, setMentionables] = useState<TeamChatMentionable[]>([]);
  const [threadSearch, setThreadSearch] = useState("");
  const [messageSearch, setMessageSearch] = useState("");
  const [searchResults, setSearchResults] = useState<TeamChatMessage[]>([]);
  const [composer, setComposer] = useState("");
  const [mentions, setMentions] = useState<number[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [threadType, setThreadType] = useState<"dm" | "group">("dm");
  const [selectedUsers, setSelectedUsers] = useState<number[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [createError, setCreateError] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function loadThreads(nextSelectedId?: number | null) {
    setError("");
    try {
      const [threadRows, userRows, mentionRows] = await Promise.all([getTeamChatThreads(threadSearch || null), getTeamMentionables(), getTeamChatMentionables()]);
      setThreads(threadRows);
      setUsers(userRows);
      setMentionables(mentionRows);
      const nextSelected = threadRows.find((thread) => thread.id === (nextSelectedId || selectedThread?.id)) || threadRows[0] || null;
      setSelectedThread(nextSelected);
      if (nextSelected) {
        const messageRows = await getTeamChatMessages(nextSelected.id);
        setMessages(messageRows);
        await markTeamChatRead(nextSelected.id, messageRows[messageRows.length - 1]?.id || null);
      } else {
        setMessages([]);
      }
    } catch (loadError) {
      setError(teamErrorMessage(loadError, "Could not load TEAM chat."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadThreads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openThread(thread: TeamChatThread) {
    setSelectedThread(thread);
    const rows = await getTeamChatMessages(thread.id);
    setMessages(rows);
    await markTeamChatRead(thread.id, rows[rows.length - 1]?.id || null);
    await loadThreads(thread.id);
  }

  async function sendMessage() {
    if (!selectedThread || !composer.trim()) return;
    setBusy(true);
    try {
      await postTeamChatMessage({ thread_id: selectedThread.id, message: composer.trim(), mentions });
      setComposer("");
      setMentions([]);
      await openThread(selectedThread);
    } catch (sendError) {
      toast.error(teamErrorMessage(sendError, "Could not send message."));
    } finally {
      setBusy(false);
    }
  }

  function resetCreateForm() {
    setCreateOpen(false);
    setThreadType("dm");
    setGroupName("");
    setSelectedUsers([]);
    setMemberSearch("");
    setCreateError("");
  }

  function normalizeUserId(value: unknown) {
    const next = Number(value);
    return Number.isInteger(next) && next > 0 ? next : null;
  }

  function toggleSelectedUser(rawUserId: number, checked?: boolean) {
    const userId = normalizeUserId(rawUserId);
    if (!userId || userId === user?.id) return;
    setCreateError("");
    setSelectedUsers((current) => {
      const existing = current.map(Number).filter((id) => Number.isInteger(id) && id > 0 && id !== user?.id);
      const hasUser = existing.includes(userId);
      if (threadType === "dm") {
        return checked === false ? [] : [userId];
      }
      if (checked === false || hasUser) {
        return existing.filter((id) => id !== userId);
      }
      return [...existing, userId];
    });
  }

  async function createThread() {
    const memberIds = Array.from(new Set(selectedUsers.map(Number).filter((id) => Number.isInteger(id) && id > 0 && id !== user?.id)));
    if (threadType === "dm" && memberIds.length !== 1) {
      setCreateError("Please select a member to start chat.");
      toast.error("Please select a member to start chat.");
      return;
    }
    if (threadType === "group" && !groupName.trim()) {
      setCreateError("Please enter group name.");
      toast.error("Please enter group name.");
      return;
    }
    if (threadType === "group" && memberIds.length < 1) {
      setCreateError("Please select at least one member.");
      toast.error("Please select at least one member.");
      return;
    }
    setCreateError("");
    setBusy(true);
    try {
      const thread = threadType === "dm"
        ? await createTeamDirectThread({ target_user_id: memberIds[0] })
        : await createTeamGroupThread({ member_ids: memberIds, name: groupName.trim() });
      toast.success(threadType === "dm" ? "Direct message opened." : "Group created.");
      resetCreateForm();
      await loadThreads(thread?.id);
    } catch (createError) {
      toast.error(teamErrorMessage(createError, "Could not create chat thread."));
    } finally {
      setBusy(false);
    }
  }

  async function runSearch() {
    if (!messageSearch.trim()) {
      setSearchResults([]);
      return;
    }
    setSearchResults(await searchTeamChatMessages(messageSearch.trim()));
  }

  const userMentionables = useMemo(() => mentionables.filter((item) => item.type === "user"), [mentionables]);
  const availableUsers = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    return users
      .filter((item) => Number(item.id) !== user?.id)
      .filter((item) => {
        if (!query) return true;
        return [item.label, item.email, item.role].filter(Boolean).join(" ").toLowerCase().includes(query);
      });
  }, [memberSearch, user?.id, users]);
  const selectedUserDetails = useMemo(() => {
    const selected = new Set(selectedUsers.map(Number));
    return users.filter((item) => selected.has(Number(item.id)) && Number(item.id) !== user?.id);
  }, [selectedUsers, user?.id, users]);
  const canCreateThread = threadType === "dm"
    ? selectedUserDetails.length === 1
    : Boolean(groupName.trim()) && selectedUserDetails.length > 0;

  return (
    <div className="space-y-5">
      <TeamPageHeader
        title="Chat"
        description="Direct and group conversations for TEAM work. Client filter is hidden unless a thread is explicitly linked to a client."
        actions={<><button onClick={() => loadThreads()} className={teamSecondaryButtonClass}><RefreshCw className="mr-2 h-4 w-4" />Refresh</button><button onClick={() => { setCreateError(""); setCreateOpen(true); }} className={teamPrimaryButtonClass}><Plus className="mr-2 h-4 w-4" />New Chat</button></>}
      />
      <TeamErrorState message={error} />
      <div className="grid gap-5 xl:grid-cols-[360px_1fr]">
        <TeamPanel title="Threads" actions={<TeamBadge label={`${threads.reduce((sum, thread) => sum + (thread.unread_count || 0), 0)} unread`} tone="amber" />}>
          <div className="mb-3 flex gap-2"><input value={threadSearch} onChange={(event) => setThreadSearch(event.target.value)} className={teamInputClass} placeholder="Search threads" /><button onClick={() => loadThreads()} className={teamSecondaryButtonClass}><Search className="h-4 w-4" /></button></div>
          {loading ? <TeamLoadingState message="Loading chat threads..." /> : threads.length ? (
            <div className="space-y-2">
              {threads.map((thread) => (
                <button key={thread.id} onClick={() => openThread(thread)} className={`w-full rounded-xl border px-3 py-3 text-left transition ${selectedThread?.id === thread.id ? "border-slate-300 bg-slate-100" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="text-sm font-semibold text-slate-900">{thread.display_name || thread.name || "Chat"}</p><p className="mt-1 line-clamp-1 text-xs text-slate-500">{thread.last_message_text || "No messages yet"}</p></div>
                    {thread.unread_count ? <TeamBadge label={String(thread.unread_count)} tone="rose" /> : <TeamBadge label={labelize(thread.thread_type)} tone="slate" />}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">{formatDateTime(thread.last_message_at)} · {thread.member_count || 0} members</p>
                </button>
              ))}
            </div>
          ) : <TeamEmptyState message="No chat threads yet." />}
        </TeamPanel>

        <TeamPanel
          title={selectedThread?.display_name || "Conversation"}
          description={selectedThread ? `${labelize(selectedThread.thread_type)} · ${(selectedThread.members || []).map((member) => member.user_name).filter(Boolean).join(", ")}` : "Select a thread to start chatting."}
          actions={selectedThread?.can_manage ? <button onClick={() => { setRenameValue(selectedThread.name || selectedThread.display_name || ""); setRenameOpen(true); }} className={teamSecondaryButtonClass}>Manage Group</button> : null}
        >
          {!selectedThread ? <TeamEmptyState message="Select or create a thread." /> : (
            <div className="space-y-4">
              <div className="flex gap-2"><input value={messageSearch} onChange={(event) => setMessageSearch(event.target.value)} className={teamInputClass} placeholder="Search messages" /><button onClick={runSearch} className={teamSecondaryButtonClass}><Search className="h-4 w-4" /></button></div>
              {searchResults.length ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><p className="mb-2 text-xs font-semibold text-amber-800">Search Results</p>{searchResults.map((message) => <p key={message.id} className="text-sm text-amber-900">{message.author_name}: {message.message}</p>)}</div> : null}
              <div className="max-h-[520px] space-y-3 overflow-y-auto rounded-2xl bg-slate-50 p-4">
                {messages.length ? messages.map((message) => {
                  const mine = message.sender_id === user?.id;
                  return <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}><div className={`max-w-[78%] rounded-2xl px-4 py-3 shadow-sm ${mine ? "bg-slate-900 text-white" : "bg-white text-slate-800"}`}><p className={`text-[11px] font-semibold ${mine ? "text-white/80" : "text-slate-500"}`}>{message.author_name} · {formatDateTime(message.created_at)}</p><p className="mt-1 whitespace-pre-wrap text-sm">{message.message}</p></div></div>;
                }) : <TeamEmptyState message="No messages in this thread yet." />}
              </div>
              <div className="rounded-2xl border border-slate-200 p-3">
                <textarea value={composer} onChange={(event) => setComposer(event.target.value)} className={teamTextareaClass} placeholder="Write a message. Use mentions below to notify people." />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex max-w-full flex-wrap gap-1">{userMentionables.slice(0, 8).map((item) => <button key={item.id} onClick={() => setMentions((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])} className={mentions.includes(item.id) ? teamPrimaryButtonClass : teamSecondaryButtonClass}>@{item.label}</button>)}</div>
                  <div className="flex gap-2"><button onClick={() => toast.info("Use TEAM Attachments for file uploads linked to generated work items.")} className={teamSecondaryButtonClass}><Paperclip className="h-4 w-4" /></button><button onClick={sendMessage} disabled={busy || !composer.trim()} className={teamPrimaryButtonClass}><Send className="mr-2 h-4 w-4" />Send</button></div>
                </div>
              </div>
            </div>
          )}
        </TeamPanel>
      </div>

      <TeamFormModal open={createOpen} title="Create Chat" onClose={resetCreateForm} footer={<div className="flex justify-end gap-2"><button onClick={resetCreateForm} className={teamSecondaryButtonClass}>Cancel</button><button onClick={createThread} disabled={busy || !canCreateThread} className={teamPrimaryButtonClass}>{threadType === "dm" ? "Create DM" : "Create Group"}</button></div>}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {(["dm", "group"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setThreadType(item);
                  setSelectedUsers([]);
                  setCreateError("");
                }}
                className={threadType === item ? teamPrimaryButtonClass : teamSecondaryButtonClass}
              >
                {item === "dm" ? "Direct Message" : "Group Chat"}
              </button>
            ))}
          </div>
          {threadType === "group" ? (
            <div>
              <input value={groupName} onChange={(event) => { setGroupName(event.target.value); setCreateError(""); }} className={teamInputClass} placeholder="Group name" />
            </div>
          ) : null}
          <div className="space-y-3">
            <input value={memberSearch} onChange={(event) => setMemberSearch(event.target.value)} className={teamInputClass} placeholder="Search members by name or email" />
            {selectedUserDetails.length ? (
              <div className="flex flex-wrap gap-2">
                {selectedUserDetails.map((item) => (
                  <span key={item.id} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700">
                    {item.label}
                    <button type="button" onClick={() => toggleSelectedUser(item.id, false)} className="text-slate-400 hover:text-slate-700" aria-label={`Remove ${item.label}`}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
              {availableUsers.length ? availableUsers.map((item) => {
                const itemId = Number(item.id);
                const checked = selectedUsers.map(Number).includes(itemId);
                return (
                  <label key={item.id} className="flex cursor-pointer items-start gap-3 border-b border-slate-100 px-3 py-2 text-sm text-slate-700 last:border-b-0 hover:bg-slate-50">
                    <input
                      type={threadType === "dm" ? "radio" : "checkbox"}
                      name="team-chat-member"
                      className="mt-1"
                      checked={checked}
                      onChange={(event) => toggleSelectedUser(itemId, event.target.checked)}
                    />
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-800">{item.label || item.email || `User ${item.id}`}</span>
                      <span className="block truncate text-xs text-slate-500">{[item.email, item.role].filter(Boolean).join(" · ") || "TEAM member"}</span>
                    </span>
                  </label>
                );
              }) : <div className="px-4 py-8 text-center text-sm text-slate-500">No members available. Add users to this entity/workspace first.</div>}
            </div>
            {createError ? <p className="text-sm font-medium text-rose-600">{createError}</p> : null}
          </div>
        </div>
      </TeamFormModal>

      <TeamFormModal open={renameOpen && Boolean(selectedThread)} title="Manage Group" onClose={() => setRenameOpen(false)} footer={<div className="flex justify-end gap-2"><button onClick={() => setRenameOpen(false)} className={teamSecondaryButtonClass}>Close</button><button onClick={async () => { if (!selectedThread) return; await renameTeamGroupThread(selectedThread.id, renameValue); toast.success("Group renamed."); setRenameOpen(false); await loadThreads(selectedThread.id); }} className={teamPrimaryButtonClass}>Save</button></div>}>
        <div className="space-y-4">
          <input value={renameValue} onChange={(event) => setRenameValue(event.target.value)} className={teamInputClass} placeholder="Group name" />
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="mb-2 text-sm font-semibold text-slate-800">Members</p>
            {(selectedThread?.members || []).map((member) => <div key={member.id} className="flex items-center justify-between border-t border-slate-100 py-2 text-sm"><span>{member.user_name || `User ${member.user_id}`} · {member.role}</span>{member.user_id !== user?.id ? <button onClick={async () => { if (!selectedThread) return; await removeTeamChatThreadMember(selectedThread.id, member.id); await loadThreads(selectedThread.id); }} className={teamSecondaryButtonClass}>Remove</button> : null}</div>)}
          </div>
          <div className="rounded-xl border border-slate-200 p-3"><p className="mb-2 text-sm font-semibold text-slate-800">Add Member</p>{users.filter((item) => !(selectedThread?.members || []).some((member) => member.user_id === item.id)).slice(0, 10).map((item) => <button key={item.id} onClick={async () => { if (!selectedThread) return; await addTeamChatThreadMember(selectedThread.id, { user_id: item.id }); await loadThreads(selectedThread.id); }} className={`${teamSecondaryButtonClass} mr-2 mb-2`}><Users className="mr-2 h-4 w-4" />{item.label}</button>)}</div>
        </div>
      </TeamFormModal>
    </div>
  );
}
