using System;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal sealed class DragControl : MonoBehaviour, IPointerDownHandler, IDragHandler, IPointerUpHandler, IInitializePotentialDragHandler
    {
        private int? pointer;
        private Vector2 origin;
        private Vector2 delta;
        public Vector2 Direction { get; private set; }

        public void OnInitializePotentialDrag(PointerEventData e) => e.useDragThreshold = false;

        public void OnPointerDown(PointerEventData e)
        {
            if (pointer.HasValue || e.button != PointerEventData.InputButton.Left) return;
            pointer = e.pointerId;
            origin = e.position;
        }

        public void OnDrag(PointerEventData e)
        {
            if (pointer != e.pointerId) return;
            var scale = GetComponentInParent<Canvas>().scaleFactor;
            Direction = Vector2.ClampMagnitude((e.position - origin) / (48f * scale), 1f);
            delta += e.delta / scale;
        }

        public void OnPointerUp(PointerEventData e)
        {
            if (pointer != e.pointerId) return;
            ResetPointer();
        }

        private void OnDisable()
        {
            ResetPointer();
            delta = Vector2.zero;
        }

        private void ResetPointer()
        {
            pointer = null;
            Direction = Vector2.zero;
        }

        public Vector2 TakeDelta()
        {
            var result = delta;
            delta = Vector2.zero;
            return result;
        }
    }

    internal sealed class BaseHud : MonoBehaviour
    {
        private static readonly Color Ink = new(.035f, .065f, .076f);
        private static readonly Color Panel = new(.056f, .105f, .119f, .97f);
        private static readonly Color ButtonColor = new(.14f, .24f, .25f);
        private static readonly Color Highlight = new(.2f, .37f, .32f);
        private static readonly Color Paper = new(.96f, .95f, .89f);
        private Canvas canvas;
        private Font font;
        private RectTransform controls;
        private RectTransform modal;
        private RectTransform list;
        private Text status;
        private Text aim;
        private Text build;
        private Text use;
        private Button buildButton;
        private Button useButton;
        private Button retryButton;
        private DragControl look;
        private DragControl walk;

        public bool MenuOpen => modal != null;
        public Vector2 Walk => walk.Direction;
        public Vector2 Look() => look.TakeDelta() * .23f;

        public void Open()
        {
            font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            canvas = gameObject.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = gameObject.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(760f, 530f);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.Expand;
            gameObject.AddComponent<GraphicRaycaster>();
            var input = new GameObject("Ввод", typeof(EventSystem), typeof(StandaloneInputModule));
            input.transform.SetParent(transform, false);
            input.GetComponent<EventSystem>().sendNavigationEvents = false;
        }

        public void ShowControls(Action choose, Action inventory, Action refresh, Action leave,
            Action place, Action interact, Action jump, Action retry)
        {
            HideControls();
            controls = Rect("Управление", transform);
            Fit(controls);
            var view = Rect("Поворот камеры", controls);
            Fit(view);
            Image(view, Color.clear);
            look = view.gameObject.AddComponent<DragControl>();

            var toolbar = Rect("Меню", controls);
            Pin(toolbar, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(18f, -72f), new Vector2(-18f, -12f));
            Row(toolbar);
            AddButton(toolbar, "Чертёж", choose);
            AddButton(toolbar, "Рюкзак", inventory);
            AddButton(toolbar, "Обновить", refresh);
            AddButton(toolbar, "К карте", leave);

            var crosshair = Label(controls, "+", 34, TextAnchor.MiddleCenter);
            Pin(crosshair.rectTransform, Vector2.one * .5f, Vector2.one * .5f, new Vector2(-20f, -20f), new Vector2(20f, 20f));
            aim = Label(controls, "", 27, TextAnchor.MiddleCenter);
            Pin(aim.rectTransform, new Vector2(.1f, .5f), new Vector2(.9f, .5f), new Vector2(0f, -64f), new Vector2(0f, -22f));

            var pad = Rect("Движение", controls);
            Pin(pad, Vector2.zero, Vector2.zero, new Vector2(18f, 16f), new Vector2(178f, 172f));
            Image(pad, new Color(.05f, .12f, .13f, .68f));
            walk = pad.gameObject.AddComponent<DragControl>();
            var guide = Label(pad, "Движение\n↑", 24, TextAnchor.MiddleCenter);
            Fit(guide.rectTransform);

            var actions = Rect("Действия", controls);
            Pin(actions, Vector2.zero, Vector2.right, new Vector2(195f, 16f), new Vector2(-18f, 86f));
            Row(actions);
            buildButton = AddButton(actions, "Поставить", place, Highlight);
            build = buildButton.GetComponentInChildren<Text>();
            useButton = AddButton(actions, "Действие", interact);
            use = useButton.GetComponentInChildren<Text>();
            AddButton(actions, "Прыжок", jump);

            retryButton = AddButton(controls, "Проверить операцию", retry, Highlight);
            Pin((RectTransform)retryButton.transform, new Vector2(.5f, 1f), new Vector2(.5f, 1f),
                new Vector2(-160f, -185f), new Vector2(160f, -120f));
            retryButton.gameObject.SetActive(false);
            status = Label(controls, "", 24, TextAnchor.MiddleCenter);
            Pin(status.rectTransform, new Vector2(.05f, 1f), new Vector2(.95f, 1f),
                new Vector2(0f, -120f), new Vector2(0f, -73f));
        }

        public void HideControls()
        {
            Forget(controls);
            controls = null;
        }

        public void UpdateAim(string target, string placement, string interaction, bool canPlace, bool canUse)
        {
            aim.text = target;
            build.text = placement;
            use.text = interaction;
            buildButton.interactable = canPlace;
            useButton.interactable = canUse;
        }

        public void Status(string message, bool retry, bool busy)
        {
            if (controls == null) return;
            status.text = message;
            if (retryButton.gameObject.activeSelf != retry) retryButton.gameObject.SetActive(retry);
            retryButton.interactable = !busy;
        }

        public void Menu(string title, string description, Action close = null)
        {
            CloseMenu();
            modal = Rect("Меню", transform);
            Fit(modal);
            Image(modal, new Color(Ink.r, Ink.g, Ink.b, .78f));

            var card = Rect("Карточка", modal);
            Pin(card, new Vector2(.04f, .04f), new Vector2(.96f, .96f), Vector2.zero, Vector2.zero);
            Image(card, Panel);

            var header = Label(card, title, 30, TextAnchor.MiddleLeft);
            Pin(header.rectTransform, new Vector2(0f, 1f), Vector2.one,
                new Vector2(22f, -61f), new Vector2(close == null ? -22f : -180f, -7f));
            if (close != null)
            {
                var button = (RectTransform)AddButton(card, "Закрыть", close).transform;
                Pin(button, Vector2.one, Vector2.one, new Vector2(-162f, -62f), new Vector2(-18f, -8f));
            }

            var scroll = Rect("Прокрутка", card);
            Pin(scroll, Vector2.zero, Vector2.one, new Vector2(20f, 17f), new Vector2(-20f, -76f));
            scroll.gameObject.AddComponent<RectMask2D>();
            // A raycast target lets the ScrollRect receive drags in gaps between rows.
            Image(scroll, Color.clear);
            var scroller = scroll.gameObject.AddComponent<ScrollRect>();
            scroller.horizontal = false;
            list = Rect("Строки", scroll);
            list.anchorMin = Vector2.up;
            list.anchorMax = Vector2.one;
            list.pivot = new Vector2(.5f, 1f);
            list.offsetMin = Vector2.zero;
            list.offsetMax = Vector2.zero;
            var layout = list.gameObject.AddComponent<VerticalLayoutGroup>();
            layout.spacing = 9f;
            layout.childControlWidth = true;
            layout.childControlHeight = true;
            layout.childForceExpandHeight = false;
            var fit = list.gameObject.AddComponent<ContentSizeFitter>();
            fit.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            scroller.viewport = scroll;
            scroller.content = list;
            if (!string.IsNullOrEmpty(description)) Line(description);
        }

        public void CloseMenu()
        {
            Forget(modal);
            modal = null;
            if (look != null) look.TakeDelta();
        }

        public void Line(string message)
        {
            var line = Label(list, message, 24, TextAnchor.MiddleLeft);
            line.horizontalOverflow = HorizontalWrapMode.Wrap;
        }

        public void Choice(string label, Action click, bool selected = false) => AddButton(list, label, click, selected ? Highlight : ButtonColor);

        public void TransferRow(string label, int quantity, Action one, Action all)
        {
            var row = Rect("Строка предмета", list);
            Row(row);
            var name = Label(row, label, 23, TextAnchor.MiddleLeft);
            var nameLayout = name.gameObject.AddComponent<LayoutElement>();
            nameLayout.flexibleWidth = 3f;
            var single = AddButton(row, "1 →", one);
            single.GetComponent<LayoutElement>().flexibleWidth = 1f;
            if (quantity > 1)
            {
                var stack = AddButton(row, "Весь стэк →", all);
                stack.GetComponent<LayoutElement>().flexibleWidth = 2f;
            }
        }

        public InputField Address(string initial)
        {
            var row = Rect("Адрес", list);
            row.gameObject.AddComponent<LayoutElement>().minHeight = 58f;
            Image(row, ButtonColor);
            var value = Label(row, "", 25, TextAnchor.MiddleLeft);
            Pin(value.rectTransform, Vector2.zero, Vector2.one, new Vector2(15f, 0f), new Vector2(-15f, 0f));
            var input = row.gameObject.AddComponent<InputField>();
            input.textComponent = value;
            input.contentType = InputField.ContentType.Standard;
            input.text = initial;
            return input;
        }

        private static void Row(RectTransform row)
        {
            var layout = row.gameObject.AddComponent<HorizontalLayoutGroup>();
            layout.spacing = 8f;
            layout.childControlWidth = true;
            layout.childControlHeight = true;
            layout.childForceExpandWidth = true;
            layout.childForceExpandHeight = true;
        }

        private Button AddButton(Transform parent, string title, Action click, Color? color = null)
        {
            var rect = Rect(title, parent);
            var image = Image(rect, color ?? ButtonColor);
            var button = rect.gameObject.AddComponent<Button>();
            button.targetGraphic = image;
            button.onClick.AddListener(() => click());
            var label = Label(rect, title, 25, TextAnchor.MiddleCenter);
            label.resizeTextForBestFit = true;
            label.resizeTextMinSize = 17;
            label.resizeTextMaxSize = 25;
            Fit(label.rectTransform);
            var layout = rect.gameObject.AddComponent<LayoutElement>();
            layout.minHeight = 59f;
            return button;
        }

        private Text Label(Transform parent, string value, int size, TextAnchor alignment)
        {
            var label = Rect("Текст", parent).gameObject.AddComponent<Text>();
            label.font = font;
            label.fontSize = size;
            label.alignment = alignment;
            label.color = Paper;
            label.text = value;
            label.raycastTarget = false;
            label.horizontalOverflow = HorizontalWrapMode.Wrap;
            label.gameObject.AddComponent<Outline>().effectColor = Ink;
            return label;
        }

        private static RectTransform Rect(string title, Transform parent)
        {
            var result = new GameObject(title, typeof(RectTransform)).GetComponent<RectTransform>();
            result.SetParent(parent, false);
            return result;
        }

        private static Image Image(RectTransform rect, Color color)
        {
            var image = rect.gameObject.AddComponent<Image>();
            image.color = color;
            return image;
        }

        private static void Fit(RectTransform rect) => Pin(rect, Vector2.zero, Vector2.one, Vector2.zero, Vector2.zero);

        private static void Pin(RectTransform rect, Vector2 min, Vector2 max, Vector2 offsetMin, Vector2 offsetMax)
        {
            rect.anchorMin = min;
            rect.anchorMax = max;
            rect.offsetMin = offsetMin;
            rect.offsetMax = offsetMax;
        }

        private static void Forget(RectTransform rect)
        {
            if (rect == null) return;
            rect.gameObject.SetActive(false);
            Destroy(rect.gameObject);
        }
    }
}
