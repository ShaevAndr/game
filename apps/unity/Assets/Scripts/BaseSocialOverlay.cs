using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal sealed class BaseSocialOverlay
    {
        private static readonly Color Panel = new(.056f, .105f, .119f, .96f);
        private static readonly Color ButtonColor = new(.14f, .24f, .25f);
        private static readonly Color Selected = new(.2f, .37f, .32f);
        private static readonly Color Paper = new(.96f, .95f, .89f);
        private static readonly Color Muted = new(.74f, .74f, .65f);

        private readonly Font font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
        private readonly RectTransform root, panel, history;
        private readonly Button compactButton, invite, target, send, older, newer;
        private readonly Button[] tabs;
        private readonly Text inviteLabel, compactLabel, targetLabel, newerLabel, status;
        private readonly ScrollRect scroll;
        private readonly InputField input;

        public bool Expanded { get; private set; }
        public bool Typing => panel.gameObject.activeInHierarchy && input.isFocused;
        public bool AtBottom => history.rect.height <= scroll.viewport.rect.height || scroll.verticalNormalizedPosition <= .04f;
        public string Draft { get => input.text; set => input.text = value; }

        public BaseSocialOverlay(Transform parent, Action toggle, Action invitations, Action<int> selectView,
            Action selectTarget, Action submit, Action loadOlder, Action loadNewer)
        {
            root = Rect("Чат и приглашения", parent);
            Pin(root, Vector2.zero, Vector2.one, Vector2.zero, Vector2.zero);
            var compact = Button(root, "Чат", toggle);
            Pin(compact.Rect, Vector2.zero, Vector2.zero, new Vector2(18, 152), new Vector2(146, 188));
            compactButton = compact.Control;
            compactLabel = compact.Label;

            var prompt = Button(root, "Приглашение", invitations);
            Pin(prompt.Rect, new Vector2(.5f, 1), new Vector2(.5f, 1), new Vector2(-175, -146), new Vector2(175, -109));
            invite = prompt.Control;
            inviteLabel = prompt.Label;

            panel = Rect("Лента чата", root);
            Pin(panel, Vector2.zero, Vector2.zero, new Vector2(18, 193), new Vector2(425, 515));
            Tint(panel, Panel);

            var tabBar = Rect("Каналы", panel);
            Pin(tabBar, Vector2.up, Vector2.one, new Vector2(8, -42), new Vector2(-8, -8));
            var channels = new[] { "Все", "Мир", "Группа", "Личные" };
            tabs = new Button[channels.Length];
            for (var index = 0; index < channels.Length; index++)
            {
                var tab = index;
                var button = Button(tabBar, channels[index], () => selectView(tab));
                Pin(button.Rect, new Vector2(index / 4f, 0), new Vector2((index + 1) / 4f, 1), new Vector2(2, 0), new Vector2(-2, 0));
                tabs[index] = button.Control;
            }

            var viewport = Rect("История", panel);
            Pin(viewport, Vector2.zero, Vector2.one, new Vector2(10, 121), new Vector2(-10, -82));
            Tint(viewport, Color.clear);
            viewport.gameObject.AddComponent<RectMask2D>();
            scroll = viewport.gameObject.AddComponent<ScrollRect>();
            scroll.viewport = viewport;
            scroll.horizontal = false;
            scroll.movementType = ScrollRect.MovementType.Clamped;
            scroll.scrollSensitivity = 35f;
            history = Rect("Сообщения", viewport);
            history.pivot = Vector2.up;
            Pin(history, Vector2.up, Vector2.one, Vector2.zero, Vector2.zero);
            var layout = history.gameObject.AddComponent<VerticalLayoutGroup>();
            layout.spacing = 7f;
            layout.childControlWidth = layout.childControlHeight = true;
            layout.childForceExpandHeight = false;
            history.gameObject.AddComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            scroll.content = history;

            var before = Button(panel, "Раньше", loadOlder);
            Pin(before.Rect, Vector2.up, Vector2.up, new Vector2(10, -76), new Vector2(124, -47));
            older = before.Control;
            var after = Button(panel, "Новые сообщения", loadNewer);
            Pin(after.Rect, Vector2.one, Vector2.one, new Vector2(-208, -76), new Vector2(-10, -47));
            newer = after.Control;
            newerLabel = after.Label;

            status = Label(panel, "", 15, TextAnchor.MiddleLeft);
            status.color = Muted;
            Pin(status.rectTransform, Vector2.zero, Vector2.right, new Vector2(10, 88), new Vector2(-10, 118));
            var destination = Button(panel, "Кому · Мир", selectTarget);
            Pin(destination.Rect, Vector2.zero, Vector2.right, new Vector2(10, 50), new Vector2(-10, 84));
            target = destination.Control;
            targetLabel = destination.Label;

            var compose = Rect("Сообщение", panel);
            Pin(compose, Vector2.zero, Vector2.right, new Vector2(10, 10), new Vector2(-50, 45));
            var field = Tint(compose, ButtonColor);
            input = compose.gameObject.AddComponent<InputField>();
            input.targetGraphic = field;
            input.characterLimit = 2000;
            input.onEndEdit.AddListener(_ =>
            {
                if (!input.wasCanceled && (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter)))
                    submit();
            });
            input.textComponent = Label(compose, "", 18, TextAnchor.MiddleLeft);
            Pin(input.textComponent.rectTransform, Vector2.zero, Vector2.one, new Vector2(8, 0), new Vector2(-8, 0));
            input.placeholder = Label(compose, "Сообщение", 18, TextAnchor.MiddleLeft);
            var hint = (Text)input.placeholder;
            hint.color = Muted;
            Pin(hint.rectTransform, Vector2.zero, Vector2.one, new Vector2(8, 0), new Vector2(-8, 0));
            var submitButton = Button(panel, "↑", submit);
            Pin(submitButton.Rect, Vector2.right, Vector2.right, new Vector2(-44, 10), new Vector2(-10, 45));
            send = submitButton.Control;
            send.name = "Отправить";
            Invite(null);
            Expand(false);
        }

        public void Dispose()
        {
            root.gameObject.SetActive(false);
            UnityEngine.Object.Destroy(root.gameObject);
        }

        public void Visible(bool value)
        {
            if (root.gameObject.activeSelf != value) root.gameObject.SetActive(value);
        }

        public void Raise()
        {
            if (root.GetSiblingIndex() != root.parent.childCount - 1) root.SetAsLastSibling();
        }

        public void Expand(bool value)
        {
            if (!value) input.DeactivateInputField();
            Expanded = value;
            panel.gameObject.SetActive(value);
        }

        public void Focus() => input.ActivateInputField();
        public void Unfocus() => input.DeactivateInputField();

        public void Invite(string title)
        {
            inviteLabel.text = title ?? "";
            invite.gameObject.SetActive(title != null);
        }

        public void State(int view, bool inParty, string destination, string message, int unread, int pending, bool hasOlder,
            bool canSend, bool commandPending)
        {
            for (var index = 0; index < tabs.Length; index++)
                ((Image)tabs[index].targetGraphic).color = index == view ? Selected : ButtonColor;
            tabs[2].interactable = inParty;
            compactButton.gameObject.SetActive(Expanded || unread > 0);
            compactLabel.text = Expanded ? "Свернуть чат" : unread > 0 ? $"Чат · {unread}" : "Чат";
            targetLabel.text = destination;
            target.interactable = !commandPending;
            input.interactable = !commandPending;
            status.text = message;
            older.gameObject.SetActive(hasOlder);
            newer.gameObject.SetActive(pending > 0);
            newerLabel.text = $"Новые сообщения · {pending}";
            send.interactable = canSend;
            send.GetComponentInChildren<Text>().text = commandPending ? "↻" : "↑";
        }

        public void Messages(IEnumerable<BaseChatMessage> messages, string viewerId, Action<BaseChatMessage> author,
            bool keepPosition)
        {
            var previousHeight = history.rect.height;
            var previousOffset = history.anchoredPosition.y;
            for (var index = history.childCount - 1; index >= 0; index--)
            {
                var row = history.GetChild(index);
                row.gameObject.SetActive(false);
                UnityEngine.Object.Destroy(row.gameObject);
            }
            foreach (var message in messages)
            {
                var name = message.authorName;
                if (message.channel == "direct" && message.senderPlayerId == viewerId)
                    name += " → " + message.recipientName;
                var channel = message.channel switch { "direct" => "Личные", "party" => "Группа", _ => "Мир" };
                var heading = Button(history, $"[{channel}] {name}", () => author(message));
                heading.Control.interactable = message.senderPlayerId != viewerId ||
                    message.channel == "direct" && message.recipientPlayerId != viewerId;
                heading.Rect.gameObject.AddComponent<LayoutElement>().minHeight = 23f;
                heading.Label.alignment = TextAnchor.MiddleLeft;
                var segment = message.segments is { Length: > 0 } ? message.segments[0].text : "";
                Label(history, segment, 17, TextAnchor.UpperLeft);
            }
            LayoutRebuilder.ForceRebuildLayoutImmediate(history);
            if (keepPosition)
            {
                var offset = Mathf.Max(0, previousOffset + history.rect.height - previousHeight);
                history.anchoredPosition = new Vector2(history.anchoredPosition.x, offset);
            }
            else
            {
                scroll.verticalNormalizedPosition = 0;
            }
        }

        private (RectTransform Rect, Button Control, Text Label) Button(Transform parent, string title, Action activate)
        {
            var rect = Rect(title, parent);
            var image = Tint(rect, ButtonColor);
            var button = rect.gameObject.AddComponent<Button>();
            button.targetGraphic = image;
            button.onClick.AddListener(() => activate());
            var label = Label(rect, title, 17, TextAnchor.MiddleCenter);
            label.resizeTextForBestFit = true;
            label.resizeTextMinSize = 12;
            label.resizeTextMaxSize = 17;
            Pin(label.rectTransform, Vector2.zero, Vector2.one, new Vector2(5, 0), new Vector2(-5, 0));
            return (rect, button, label);
        }

        private Text Label(Transform parent, string value, int size, TextAnchor alignment)
        {
            var text = Rect("Текст", parent).gameObject.AddComponent<Text>();
            text.font = font;
            text.fontSize = size;
            text.alignment = alignment;
            text.color = Paper;
            text.supportRichText = false;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Overflow;
            text.text = value;
            text.raycastTarget = false;
            return text;
        }

        private static RectTransform Rect(string title, Transform parent)
        {
            var rect = new GameObject(title, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            return rect;
        }

        private static Image Tint(RectTransform rect, Color color)
        {
            var image = rect.gameObject.AddComponent<Image>();
            image.color = color;
            return image;
        }

        private static void Pin(RectTransform rect, Vector2 min, Vector2 max, Vector2 from, Vector2 to)
        {
            rect.anchorMin = min;
            rect.anchorMax = max;
            rect.offsetMin = from;
            rect.offsetMax = to;
        }
    }
}
