using System;
using System.Collections.Generic;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed partial class BaseWorld
    {
        private readonly Dictionary<string, PartyAvatar> partyAvatars = new();
        private readonly HashSet<string> visiblePartyMembers = new();
        private readonly List<string> departedPartyMembers = new();
        public float Yaw => player.transform.eulerAngles.y;

        public void SetPose(Point position, float yaw)
        {
            player.enabled = false;
            player.transform.SetPositionAndRotation(position.Vector * Scale + Vector3.up * .01f, Quaternion.Euler(0f, yaw, 0f));
            player.enabled = true;
            speedY = 0f;
        }

        public void ShowPlayers(ExpeditionPlayer[] members, string ownMembershipId)
        {
            visiblePartyMembers.Clear();
            foreach (var member in members ?? Array.Empty<ExpeditionPlayer>())
            {
                if (string.IsNullOrEmpty(member.membershipId) || member.membershipId == ownMembershipId || !member.online) continue;
                visiblePartyMembers.Add(member.membershipId);
                var target = member.position.Vector * Scale;
                if (!partyAvatars.TryGetValue(member.membershipId, out var avatar))
                {
                    avatar = CreatePartyAvatar(member, target);
                    partyAvatars.Add(member.membershipId, avatar);
                }
                avatar.Target = target;
                avatar.Yaw = member.yaw;
                avatar.Name.text = member.name ?? "";
            }

            departedPartyMembers.Clear();
            foreach (var entry in partyAvatars)
            {
                if (visiblePartyMembers.Contains(entry.Key)) continue;
                Destroy(entry.Value.Body.gameObject);
                departedPartyMembers.Add(entry.Key);
            }
            foreach (var memberId in departedPartyMembers) partyAvatars.Remove(memberId);
        }

        private void LateUpdate()
        {
            if (partyAvatars.Count == 0) return;
            var ease = 1f - Mathf.Exp(-Time.unscaledDeltaTime * 14f);
            foreach (var member in partyAvatars.Values)
            {
                var old = member.Body.position;
                member.Body.position = (old - member.Target).sqrMagnitude > 9f
                    ? member.Target : Vector3.Lerp(old, member.Target, ease);
                member.Body.rotation = Quaternion.Slerp(member.Body.rotation, Quaternion.Euler(0f, member.Yaw, 0f), ease);
                var moving = (old - member.Target).sqrMagnitude > .018f;
                var stride = moving ? Mathf.Sin(Time.unscaledTime * 10f) * 23f : 0f;
                member.LeftLeg.localRotation = Quaternion.Euler(stride, 0f, 0f);
                member.RightLeg.localRotation = Quaternion.Euler(-stride, 0f, 0f);
                member.Name.transform.rotation = view.transform.rotation;
            }
        }

        private PartyAvatar CreatePartyAvatar(ExpeditionPlayer member, Vector3 position)
        {
            var body = BaseVisuals.Group("Участник группы", transform, position).transform;
            body.rotation = Quaternion.Euler(0f, member.yaw, 0f);
            var colorIndex = 0;
            foreach (var letter in member.membershipId) colorIndex = (colorIndex + letter) % 12;
            var coat = visuals.Paint("party-coat-" + colorIndex, Color.HSVToRGB(colorIndex / 12f, .54f, .64f));
            var belt = visuals.Paint("party-leather", new Color(.26f, .18f, .12f));
            var skin = visuals.Paint("party-skin", new Color(.82f, .65f, .49f));
            var boots = visuals.Paint("party-boots", new Color(.20f, .23f, .28f));
            BaseVisuals.Part("Куртка", body, visuals.Cube, coat, new Vector3(0f, 1.15f, 0f), new Vector3(.49f, .62f, .32f));
            BaseVisuals.Part("Голова", body, visuals.Cube, skin, new Vector3(0f, 1.61f, .015f), new Vector3(.31f, .33f, .29f));
            BaseVisuals.Part("Рюкзак", body, visuals.Cube, belt, new Vector3(0f, 1.21f, -.205f), new Vector3(.36f, .43f, .17f));
            foreach (var side in new[] { -1f, 1f })
                BaseVisuals.Part("Рука", body, visuals.Cube, coat, new Vector3(side * .31f, 1.11f, .015f),
                    new Vector3(.14f, .52f, .18f), Quaternion.Euler(0f, 0f, side * 8f));

            var left = Leg(-.13f);
            var right = Leg(.13f);
            var label = BaseVisuals.Group("Имя", body, Vector3.up * 2.03f).AddComponent<TextMesh>();
            label.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            label.GetComponent<MeshRenderer>().sharedMaterial = label.font.material;
            label.anchor = TextAnchor.MiddleCenter;
            label.alignment = TextAlignment.Center;
            label.fontSize = 54;
            label.characterSize = .032f;
            label.richText = false;
            label.color = new Color(.98f, .95f, .81f);
            return new PartyAvatar { Body = body, LeftLeg = left, RightLeg = right, Name = label, Target = position };

            Transform Leg(float x)
            {
                var leg = BaseVisuals.Group("Нога", body, new Vector3(x, .82f, 0f)).transform;
                BaseVisuals.Part("Штанина", leg, visuals.Cube, belt, new Vector3(0f, -.30f, 0f), new Vector3(.18f, .58f, .22f));
                BaseVisuals.Part("Сапог", leg, visuals.Cube, boots, new Vector3(0f, -.72f, .055f), new Vector3(.20f, .20f, .34f));
                return leg;
            }
        }

        private sealed class PartyAvatar
        {
            public Transform Body, LeftLeg, RightLeg;
            public TextMesh Name;
            public Vector3 Target;
            public float Yaw;
        }
    }
}
