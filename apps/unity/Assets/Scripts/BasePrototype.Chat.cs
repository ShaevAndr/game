using System;
using System.Collections;
using System.Linq;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype
    {
        private static readonly string[] ChatViews = { "all", "world", "party", "direct" };
        private BaseChatFeed[] chatFeeds = NewChatFeeds();
        private int chatView, unreadChat;
        private double nextChatPoll;
        private string chatDestination = "world", chatTargetId, chatTargetName, chatError, pendingChat;
        private bool sendingChat;

        private static BaseChatFeed[] NewChatFeeds() =>
            ChatViews.Select(_ => new BaseChatFeed()).ToArray();

        private bool ChatDestinationAvailable => chatDestination switch
        {
            "party" => SocialParty?.id != null && SocialParty.id == chatTargetId,
            "direct" => !string.IsNullOrEmpty(chatTargetId),
            _ => true,
        };

        private void ResetSocialChat()
        {
            chatFeeds = NewChatFeeds();
            chatDestination = "world";
            chatTargetId = chatTargetName = chatError = pendingChat = null;
            chatView = unreadChat = 0;
            nextChatPoll = 0;
            sendingChat = false;
        }

        private void RefreshChatWhenDue(double now)
        {
            if (now < nextChatPoll) return;
            nextChatPoll = now + (socialOverlay.Expanded ? 2 : 5);
            if (!chatFeeds[0].Loading) StartCoroutine(FetchSocialChat(0));
            if (socialOverlay.Expanded && chatView != 0 && !chatFeeds[chatView].Loading)
                StartCoroutine(FetchSocialChat(chatView));
        }

        private void ToggleSocialChat()
        {
            if (socialOverlay == null) return;
            var expand = !socialOverlay.Expanded;
            socialOverlay.Expand(expand);
            if (!expand) return;
            ReleaseMouse();
            nextChatPoll = 0;
            ShowNewChat();
        }

        private void SelectChatView(int index)
        {
            if (index == 2 && SocialParty == null) return;
            if (index == 2 && pendingChat == null) SelectChatDestination("party", SocialParty.id, null);
            chatView = index;
            nextChatPoll = 0;
            ShowNewChat();
            DrawSocialChatState();
        }

        private void SelectChatDestination(string destination, string id, string name)
        {
            if (pendingChat != null) return;
            chatDestination = destination;
            chatTargetId = id;
            chatTargetName = name;
            chatError = null;
        }

        private void DrawAudienceMenu()
        {
            hud.Menu("Адресат", "", CloseSocialParty);
            if (pendingChat == null)
            {
                hud.Choice("Мир", () => ChooseAudience("world"), chatDestination == "world");
                if (SocialParty != null)
                    hud.Choice("Группа", () => ChooseAudience("party", SocialParty.id), chatDestination == "party");
                foreach (var target in partyState?.players ?? Array.Empty<NamedRecord>())
                    hud.Choice("Личное · " + target.name, () => ChooseAudience("direct", target.id, target.name),
                        chatDestination == "direct" && chatTargetId == target.id);
            }
            hud.Choice("Игроки и друзья", () => OpenSocialMenu(SocialMenu.Friends));
        }

        private void ChooseAudience(string destination, string target = null, string name = null)
        {
            SelectChatDestination(destination, target, name);
            CloseSocialParty();
        }

        private void ReplyToSocialPlayer(string target, string name)
        {
            if (pendingChat != null) return;
            SelectChatDestination("direct", target, name);
            chatView = 3;
            nextChatPoll = 0;
            CloseSocialParty();
            socialOverlay.Visible(true);
            socialOverlay.Expand(true);
            ShowNewChat();
            socialOverlay.Focus();
        }

        private void InvalidateChatParty()
        {
            chatFeeds[0] = new BaseChatFeed();
            chatFeeds[2] = new BaseChatFeed();
            if (SocialParty == null && chatView == 2) chatView = 0;
            nextChatPoll = 0;
            if (chatView == 0 || chatView == 2) RenderChat(false);
        }

        private void InvalidateChatPolicy()
        {
            chatFeeds = NewChatFeeds();
            nextChatPoll = 0;
            RenderChat(false);
        }

        private IEnumerator FetchSocialChat(int index, bool older = false)
        {
            var feed = chatFeeds[index];
            var session = socialSession;
            var cursor = older ? feed.Before : feed.After;
            var direction = older ? "before" : "after";
            var path = "/chat/feed?limit=30&view=" + ChatViews[index];
            if (!string.IsNullOrEmpty(cursor)) path += "&" + direction + "=" + Uri.EscapeDataString(cursor);
            feed.Loading = true;
            var reply = new Reply<BaseChatPage>();
            yield return api.Send(path, null, reply);
            if (session != socialSession || feed != chatFeeds[index]) yield break;
            feed.Loading = false;
            if (reply.Status == 410 && !string.IsNullOrEmpty(cursor))
            {
                chatFeeds[index] = new BaseChatFeed();
                if (index == chatView) RenderChat(false);
                yield return FetchSocialChat(index);
                yield break;
            }
            feed.Error = reply.Error;
            if (!reply.Succeeded) yield break;
            var page = reply.Data;
            var initial = string.IsNullOrEmpty(cursor);
            var visible = socialOverlay.Expanded && chatView == index && socialMenu == SocialMenu.None &&
                (world == null || !hud.MenuOpen);
            var incoming = (page.messages ?? Array.Empty<BaseChatMessage>())
                .Where(message => !feed.Messages.Exists(previous => previous.id == message.id)).ToArray();
            if (older || initial)
            {
                feed.Before = page.before;
                feed.HasOlder = page.hasMore;
                feed.Messages.InsertRange(0, incoming);
            }
            else
            {
                feed.Messages.AddRange(incoming);
            }
            if (!older) feed.After = page.after;
            if (!older && !initial && page.hasMore) nextChatPoll = 0;
            if (index == 0 && !initial && !older && (!visible || !socialOverlay.AtBottom))
                unreadChat += incoming.Count(message => message.senderPlayerId != accountId);
            if (!visible)
            {
                if (incoming.Length > 0) feed.Dirty = true;
                yield break;
            }
            if (!older && !initial && incoming.Length == 0) yield break;
            if (!older && !initial && (feed.Pending > 0 || !socialOverlay.AtBottom))
                feed.Pending += incoming.Length;
            else
                RenderChat(older);
        }

        private void LoadOlderChat()
        {
            var feed = chatFeeds[chatView];
            if (feed.HasOlder && !feed.Loading) StartCoroutine(FetchSocialChat(chatView, true));
        }

        private void ShowNewChat()
        {
            unreadChat = 0;
            chatFeeds[chatView].Pending = 0;
            RenderChat(false);
        }

        private void RenderChat(bool keepPosition)
        {
            if (socialOverlay == null || !socialOverlay.Expanded) return;
            var feed = chatFeeds[chatView];
            feed.Dirty = false;
            socialOverlay.Messages(feed.Messages.Take(feed.Messages.Count - feed.Pending),
                accountId, ShowChatAuthor, keepPosition);
        }

        private void DrawSocialChatState()
        {
            var to = chatDestination switch
            {
                "party" => ChatDestinationAvailable ? "Группа" : "Группа недоступна",
                "direct" => chatTargetName ?? SocialPlayerName(chatTargetId),
                _ => "Мир",
            };
            var feed = chatFeeds[chatView];
            var status = chatError ?? (sendingChat ? "Отправка…" : pendingChat != null ? "Повторить отправку" :
                feed.Error ?? (feed.After == null && feed.Loading ? "Загрузка…" : ""));
            var canSubmit = pendingChat != null || ChatDestinationAvailable && !string.IsNullOrWhiteSpace(socialOverlay.Draft);
            socialOverlay.State(chatView, SocialParty != null, "Кому · " + to, status, unreadChat, feed.Pending,
                feed.HasOlder, !sendingChat && canSubmit, pendingChat != null);
        }

        private void SendChatDraft()
        {
            if (sendingChat || socialOverlay == null) return;
            if (pendingChat == null)
            {
                var draft = socialOverlay.Draft.Trim();
                if (draft.Length == 0 || !ChatDestinationAvailable) return;
                var characters = draft.Length - draft.Count(char.IsLowSurrogate);
                if (characters > 1000) { chatError = "Не больше 1000 символов."; return; }
                pendingChat = BaseSocialRequests.Chat(hero.id, chatDestination, chatTargetId, draft);
            }
            StartCoroutine(SubmitSocialChat());
        }

        private IEnumerator SubmitSocialChat()
        {
            sendingChat = true;
            chatError = null;
            var session = socialSession;
            var result = new Reply<BaseChatMessage>();
            yield return api.Send("/chat/messages", pendingChat, result);
            if (session != socialSession) yield break;
            sendingChat = false;
            if (result.Succeeded || result.Rejected) pendingChat = null;
            if (result.Succeeded)
            {
                socialOverlay.Draft = "";
                nextChatPoll = 0;
            }
            else
            {
                chatError = result.Error;
            }
        }
    }
}
