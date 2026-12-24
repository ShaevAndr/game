using System;
using System.Collections;
using System.Linq;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype
    {
        private enum SocialMenu { None, Party, Audience, Author, Friends, Disband }

        private BaseSocialOverlay socialOverlay;
        private SocialMenu socialMenu;
        private int socialSession;
        private int partyCommandEpoch;
        private int relationshipCommandEpoch;
        private BasePartyState partyState;
        private BaseSocialState relationshipState;
        private BaseChatMessage socialAuthor;
        private string membershipAccess;
        private string partyError, relationshipError;
        private string pendingParty;
        private BaseSocialAction pendingRelationship;
        private bool fetchingParty, sendingParty, fetchingRelationships, sendingRelationship;
        private double nextPartyPoll, nextRelationshipsPoll, partyReceivedAt;

        private BaseParty SocialParty => string.IsNullOrEmpty(partyState?.party?.id) ? null : partyState.party;
        private bool CanInvite => partyState != null && (SocialParty == null || SocialParty.leaderPlayerId == accountId &&
            (SocialParty.members?.Length ?? 0) < partyState.capacity);

        private void ResetSocial()
        {
            socialSession++;
            socialOverlay?.Dispose();
            socialOverlay = null;
            HideSocialParty();
            partyState = null;
            relationshipState = null;
            membershipAccess = null;
            partyError = relationshipError = pendingParty = null;
            pendingRelationship = null;
            fetchingParty = sendingParty = fetchingRelationships = sendingRelationship = false;
            nextPartyPoll = nextRelationshipsPoll = 0;
            ResetSocialChat();
        }

        private bool UpdateSocial()
        {
            if (api == null || hero == null || string.IsNullOrEmpty(accountId) || map == null) return false;
            socialOverlay ??= new BaseSocialOverlay(hud.transform, ToggleSocialChat, ShowSocialParty, SelectChatView,
                () => OpenSocialMenu(SocialMenu.Audience), SendChatDraft, LoadOlderChat, ShowNewChat);
            var now = Time.realtimeSinceStartupAsDouble;
            if (!fetchingParty && !sendingParty && now >= nextPartyPoll) StartCoroutine(RefreshSocialParty());
            if ((socialMenu == SocialMenu.Author || socialMenu == SocialMenu.Friends) &&
                !fetchingRelationships && !sendingRelationship && now >= nextRelationshipsPoll)
                StartCoroutine(RefreshRelationships());
            RefreshChatWhenDue(now);
            var visible = socialMenu == SocialMenu.None && (world == null || !hud.MenuOpen);
            socialOverlay.Visible(visible);
            if (visible)
            {
                socialOverlay.Raise();
                if (socialOverlay.Expanded && chatFeeds[chatView].Dirty) RenderChat(false);
            }
            var invitation = CurrentInvitation();
            socialOverlay.Invite(invitation == null ? null : $"{invitation.inviterCharacterName} приглашает в группу");
            DrawSocialChatState();

            if (Input.GetKeyDown(KeyCode.Escape))
            {
                if (socialMenu != SocialMenu.None)
                {
                    if (socialMenu == SocialMenu.Party && invitation != null && SocialParty == null)
                        BeginPartyAction("decline", "invitationId", invitation.id);
                    else
                        CloseSocialParty();
                    return true;
                }
                if (socialOverlay.Typing)
                {
                    socialOverlay.Unfocus();
                    return true;
                }
                if (visible && socialOverlay.Expanded)
                {
                    ToggleSocialChat();
                    return true;
                }
            }
            if (visible && !busy && (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter)))
            {
                if (socialOverlay.Typing)
                    SendChatDraft();
                else
                {
                    if (!socialOverlay.Expanded) ToggleSocialChat();
                    socialOverlay.Focus();
                }
                return true;
            }
            return socialMenu != SocialMenu.None || socialOverlay.Typing;
        }

        private void ShowSocialParty() => OpenSocialMenu(SocialMenu.Party);

        private void OpenSocialMenu(SocialMenu menu)
        {
            if (busy || socialOverlay == null) return;
            ReleaseMouse();
            socialOverlay.Unfocus();
            socialMenu = menu;
            if (menu == SocialMenu.Author || menu == SocialMenu.Friends) StartCoroutine(RefreshRelationships());
            DrawSocialMenu();
            socialOverlay.Visible(false);
        }

        private void HideSocialParty()
        {
            socialMenu = SocialMenu.None;
            socialAuthor = null;
        }

        private void CloseSocialParty()
        {
            HideSocialParty();
            if (world == null) ShowMap();
            else CloseInventory();
        }

        private void DrawSocialMenu()
        {
            switch (socialMenu)
            {
                case SocialMenu.Party: DrawPartyMenu(); break;
                case SocialMenu.Audience: DrawAudienceMenu(); break;
                case SocialMenu.Author: DrawAuthorMenu(); break;
                case SocialMenu.Friends: DrawFriendsMenu(); break;
                case SocialMenu.Disband: DrawDisbandMenu(); break;
            }
        }

        private BaseInvitation CurrentInvitation()
        {
            var now = PartyServerTime;
            return partyState?.incoming?.FirstOrDefault(invitation => invitation.expiresAt > now);
        }

        private long PartyServerTime => (partyState?.serverTime ?? 0) +
            (long)((Time.realtimeSinceStartupAsDouble - partyReceivedAt) * 1000d);

        private IEnumerator RefreshSocialParty()
        {
            fetchingParty = true;
            var session = socialSession;
            var commandEpoch = partyCommandEpoch;
            var fresh = new Reply<BasePartyState>();
            yield return api.Send("/parties", null, fresh);
            if (session != socialSession) yield break;
            fetchingParty = false;
            if (commandEpoch != partyCommandEpoch || sendingParty) yield break;
            nextPartyPoll = Time.realtimeSinceStartupAsDouble + 2;
            if (!fresh.Succeeded)
            {
                if (partyState == null)
                {
                    partyError = fresh.Error;
                    if (socialMenu == SocialMenu.Party) DrawPartyMenu();
                }
                yield break;
            }
            var previous = PartyFingerprint(partyState);
            if (partyState == null) partyError = null;
            partyState = fresh.Data;
            partyReceivedAt = Time.realtimeSinceStartupAsDouble;
            var access = SocialParty?.members?.FirstOrDefault(member => member.playerId == accountId)?.membershipId;
            if (membershipAccess != access)
            {
                membershipAccess = access;
                InvalidateChatParty();
            }
            if (socialMenu == SocialMenu.Party && previous != PartyFingerprint(partyState))
                DrawPartyMenu();
        }

        private static string PartyFingerprint(BasePartyState state) => state == null ? "" :
            state.party?.id + ":" + state.party?.revision + ":" + InvitationIds(state.incoming) + ":" + InvitationIds(state.outgoing);

        private static string InvitationIds(BaseInvitation[] invitations) =>
            invitations == null ? "" : string.Join(",", invitations.Select(invitation => invitation.id));

        private void DrawPartyMenu()
        {
            var party = SocialParty;
            var members = party?.members ?? Array.Empty<BasePartyMember>();
            var title = party == null ? "Группа" : $"Группа · {members.Length} / {partyState.capacity}";
            hud.Menu(title, partyError ?? (partyState == null ? "Загрузка…" : ""), CloseSocialParty);
            if (sendingParty) { hud.Line("Команда отправляется…"); return; }
            if (pendingParty != null)
            {
                hud.Choice("Проверить операцию", () => StartCoroutine(SendPartyCommand()));
                return;
            }
            if (partyState == null) return;
            var incoming = CurrentInvitation();
            if (incoming != null && party == null)
            {
                hud.Line($"{incoming.inviterCharacterName} приглашает вас в группу.");
                hud.Choice("Принять", () => BeginPartyAction("accept", "invitationId", incoming.id), true);
                hud.Choice("Отказаться", () => BeginPartyAction("decline", "invitationId", incoming.id));
            }
            var isLeader = party?.leaderPlayerId == accountId;
            foreach (var member in members)
            {
                var caption = $"{member.characterName} · ур. {member.level}";
                hud.Line(member.playerId == party.leaderPlayerId ? "Лидер · " + caption : caption);
                if (isLeader && member.playerId != accountId)
                {
                    hud.Choice("Передать лидерство · " + member.characterName,
                        () => BeginPartyAction("transfer", "targetPlayerId", member.playerId));
                    hud.Choice("Исключить · " + member.characterName,
                        () => BeginPartyAction("kick", "targetPlayerId", member.playerId));
                }
            }
            if (party != null)
            {
                if (members.Any(member => member.playerId == accountId && member.characterId != hero.id))
                    hud.Choice("Сменить персонажа", () => BeginPartyAction("change-character"));
                hud.Choice("Выйти из группы", () => BeginPartyAction("leave"));
                if (isLeader) hud.Choice("Распустить группу", () => OpenSocialMenu(SocialMenu.Disband));
            }
            var outgoing = (partyState.outgoing ?? Array.Empty<BaseInvitation>())
                .Where(invitation => invitation.expiresAt > PartyServerTime).ToArray();
            foreach (var invitation in outgoing)
                hud.Choice("Отменить приглашение · " + SocialPlayerName(invitation.targetPlayerId),
                    () => BeginPartyAction("cancel", "invitationId", invitation.id));
            if (!CanInvite) return;
            foreach (var target in partyState.players ?? Array.Empty<NamedRecord>())
            {
                if (target.id == accountId || members.Any(member => member.playerId == target.id) ||
                    outgoing.Any(invitation => invitation.targetPlayerId == target.id)) continue;
                hud.Choice("Пригласить · " + target.name, () => BeginPartyAction("invite", "targetPlayerId", target.id));
            }
        }

        private void DrawDisbandMenu()
        {
            hud.Menu("Распустить группу", "Все участники покинут группу.", ShowSocialParty);
            hud.Choice("Распустить", () =>
            {
                socialMenu = SocialMenu.Party;
                BeginPartyAction("disband");
            });
        }

        private string SocialPlayerName(string playerId) =>
            partyState?.players?.FirstOrDefault(player => player.id == playerId)?.name ??
            relationshipState?.relationships?.FirstOrDefault(player => player.playerId == playerId)?.playerName ?? "Игрок";

        private void BeginPartyAction(string action, string key = null, string value = null)
        {
            if (sendingParty || pendingParty != null || partyState == null) return;
            pendingParty = BaseSocialRequests.Party(SocialParty, action, key, value);
            StartCoroutine(SendPartyCommand());
        }

        private IEnumerator SendPartyCommand()
        {
            sendingParty = true;
            partyCommandEpoch++;
            partyError = null;
            DrawSocialMenu();
            var session = socialSession;
            var fresh = new Reply<BasePartyResult>();
            yield return api.Send("/parties/actions", pendingParty, fresh);
            if (session != socialSession) yield break;
            sendingParty = false;
            if (fresh.Succeeded || fresh.Rejected) pendingParty = null;
            if (!fresh.Succeeded) partyError = fresh.Error;
            nextPartyPoll = 0;
            if (!fetchingParty) yield return RefreshSocialParty();
            if (session == socialSession) DrawSocialMenu();
        }

        private IEnumerator RefreshRelationships()
        {
            if (fetchingRelationships) yield break;
            fetchingRelationships = true;
            var session = socialSession;
            var commandEpoch = relationshipCommandEpoch;
            var result = new Reply<BaseSocialState>();
            yield return api.Send("/social", null, result);
            if (session != socialSession) yield break;
            fetchingRelationships = false;
            if (commandEpoch != relationshipCommandEpoch || sendingRelationship) yield break;
            nextRelationshipsPoll = Time.realtimeSinceStartupAsDouble + 5;
            var changed = relationshipState?.revision != result.Data?.revision || result.Error != null;
            if (result.Succeeded) relationshipState = result.Data;
            else relationshipError ??= result.Error;
            if (changed && (socialMenu == SocialMenu.Author || socialMenu == SocialMenu.Friends)) DrawSocialMenu();
        }

        private void ShowChatAuthor(BaseChatMessage message)
        {
            if (busy) return;
            socialAuthor = message;
            OpenSocialMenu(SocialMenu.Author);
        }

        private void DrawAuthorMenu()
        {
            if (socialAuthor == null) return;
            var own = socialAuthor.senderPlayerId == accountId;
            var target = own ? socialAuthor.recipientPlayerId : socialAuthor.senderPlayerId;
            if (string.IsNullOrEmpty(target) || target == accountId) { CloseSocialParty(); return; }
            var name = own ? socialAuthor.recipientName : socialAuthor.senderName;
            hud.Menu(string.IsNullOrEmpty(name) ? SocialPlayerName(target) : name, partyError ?? relationshipError ?? "", CloseSocialParty);
            hud.Choice("Личное сообщение", () => ReplyToSocialPlayer(target, name));
            if (CanInvite && SocialParty?.members?.Any(member => member.playerId == target) != true &&
                pendingParty == null && !sendingParty)
                hud.Choice("Пригласить в группу", () => BeginPartyAction("invite", "targetPlayerId", target));
            else if (pendingParty != null && !sendingParty)
                hud.Choice("Проверить приглашение", () => StartCoroutine(SendPartyCommand()));
            if (sendingParty) hud.Line("Приглашение отправляется…");
            if (relationshipState != null) DrawRelationshipActions(target);
        }

        private void DrawFriendsMenu()
        {
            hud.Menu("Игроки", relationshipError ?? (relationshipState == null ? "Загрузка…" : ""), CloseSocialParty);
            if (relationshipState?.relationships == null) return;
            if (relationshipState.relationships.Length == 0) hud.Line("Нет друзей, заявок и заблокированных игроков.");
            foreach (var relationship in relationshipState.relationships)
            {
                hud.Line(relationship.playerName);
                if (relationship.friendship == "accepted" && !relationship.blocked)
                {
                    hud.Choice("Личное сообщение", () => ReplyToSocialPlayer(relationship.playerId, relationship.playerName));
                    if (CanInvite && SocialParty?.members?.Any(member => member.playerId == relationship.playerId) != true &&
                        pendingParty == null && !sendingParty)
                        hud.Choice("Пригласить в группу", () => BeginPartyAction("invite", "targetPlayerId", relationship.playerId));
                }
                DrawRelationshipActions(relationship.playerId);
            }
        }

        private void DrawRelationshipActions(string target)
        {
            if (sendingRelationship) return;
            if (pendingRelationship != null)
            {
                if (pendingRelationship.targetPlayerId == target)
                    hud.Choice("Проверить операцию", () => StartCoroutine(SendRelationshipAction()));
                return;
            }
            var relation = relationshipState.relationships?.FirstOrDefault(relationship => relationship.playerId == target);
            var friendship = relation?.friendship switch
            {
                "incoming" => ("Принять заявку", "friend-accept"),
                "outgoing" => ("Отменить заявку", "friend-cancel"),
                "accepted" => ("Удалить из друзей", "friend-remove"),
                _ => ("Добавить в друзья", "friend-request"),
            };
            if (relation?.blocked != true)
            {
                hud.Choice(friendship.Item1, () => BeginRelationshipAction(target, friendship.Item2, relation?.revision ?? 0));
                if (relation?.friendship == "incoming")
                    hud.Choice("Отказать в заявке", () => BeginRelationshipAction(target, "friend-decline", relation.revision));
            }
            var blocked = relation?.blocked == true;
            hud.Choice(blocked ? "Убрать из ЧС" : "Добавить в ЧС",
                () => BeginRelationshipAction(target, blocked ? "unblock" : "block", relation?.revision ?? 0));
        }

        private void BeginRelationshipAction(string target, string action, long revision)
        {
            if (pendingRelationship != null || sendingRelationship) return;
            pendingRelationship = new BaseSocialAction { targetPlayerId = target, action = action, expectedRevision = revision };
            StartCoroutine(SendRelationshipAction());
        }

        private IEnumerator SendRelationshipAction()
        {
            sendingRelationship = true;
            relationshipCommandEpoch++;
            relationshipError = null;
            DrawSocialMenu();
            var session = socialSession;
            var result = new Reply<BaseSocialResult>();
            yield return api.Send("/social/actions", JsonUtility.ToJson(pendingRelationship), result);
            if (session != socialSession) yield break;
            sendingRelationship = false;
            if (result.Succeeded || result.Rejected) pendingRelationship = null;
            if (!result.Succeeded) relationshipError = result.Error;
            if (result.Succeeded) InvalidateChatPolicy();
            nextRelationshipsPoll = 0;
            yield return RefreshRelationships();
            if (session == socialSession) DrawSocialMenu();
        }
    }
}
