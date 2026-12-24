using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace ElementalTactics
{
    [Serializable] internal sealed class BasePartyState
    {
        public BaseParty party;
        public BaseInvitation[] incoming, outgoing;
        public NamedRecord[] players;
        public int capacity;
        public long serverTime;
    }

    [Serializable] internal sealed class BaseParty
    {
        public string id, leaderPlayerId;
        public long revision;
        public BasePartyMember[] members;
    }

    [Serializable] internal sealed class BasePartyMember
    {
        public string playerId, membershipId, characterId, characterName;
        public int level;
    }

    [Serializable] internal sealed class BaseInvitation
    {
        public string id, inviterCharacterName, targetPlayerId;
        public long expiresAt;
    }

    [Serializable] internal sealed class BasePartyResult
    {
        public bool replayed;
    }

    [Serializable] internal sealed class BaseSocialState
    {
        public BaseRelationship[] relationships;
        public long revision;
    }

    [Serializable] internal sealed class BaseRelationship
    {
        public string playerId, playerName, friendship;
        public long revision;
        public bool blocked;
    }

    [Serializable] internal sealed class BaseSocialAction
    {
        public string operationId = Guid.NewGuid().ToString();
        public string targetPlayerId, action;
        public long expectedRevision;
    }

    [Serializable] internal sealed class BaseSocialResult
    {
        public BaseRelationship relationship;
    }

    [Serializable] internal sealed class BaseChatSegment
    {
        public string kind = "text";
        public string text;
    }

    [Serializable] internal sealed class BaseChatMessage
    {
        public string id, senderPlayerId, senderName, authorName, channel, recipientPlayerId, recipientName;
        public BaseChatSegment[] segments;
    }

    [Serializable] internal sealed class BaseChatPage
    {
        public BaseChatMessage[] messages;
        public string after, before;
        public bool hasMore;
    }

    internal sealed class BaseChatFeed
    {
        public readonly List<BaseChatMessage> Messages = new();
        public string After, Before;
        public string Error;
        public bool HasOlder;
        public bool Loading, Dirty;
        public int Pending;
    }

    internal static class BaseSocialRequests
    {
        [Serializable] private sealed class ChatContent
        {
            public BaseChatSegment[] segments;
        }

        private static string Uuid(string value) =>
            Guid.TryParse(value, out var id) ? $"\"{id:D}\"" : "null";

        public static string Party(BaseParty party, string action, string key = null, string value = null)
        {
            var detail = key == null ? "" : $",\"{key}\":{Uuid(value)}";
            var revision = (party?.revision ?? 0).ToString(CultureInfo.InvariantCulture);
            return $"{{\"operationId\":{Uuid(Guid.NewGuid().ToString())},\"expectedPartyId\":{Uuid(party?.id)}," +
                $"\"expectedRevision\":{revision},\"action\":{{\"type\":\"{action}\"{detail}}}}}";
        }

        public static string Chat(string characterId, string target, string targetId, string message)
        {
            var detail = target switch
            {
                "party" => $",\"partyId\":{Uuid(targetId)}",
                "direct" => $",\"recipientPlayerId\":{Uuid(targetId)}",
                _ => "",
            };
            // JsonUtility escapes message text. Field names and IDs above are from the fixed API contract.
            var content = JsonUtility.ToJson(new ChatContent { segments = new[] { new BaseChatSegment { text = message } } });
            return $"{{\"operationId\":{Uuid(Guid.NewGuid().ToString())},\"authorCharacterId\":{Uuid(characterId)}," +
                $"\"destination\":{{\"kind\":\"{target}\"{detail}}}," + content.Substring(1);
        }
    }
}
