using System;
using System.Collections.Generic;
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
        public bool TouchOnly { get; set; }

        public void OnInitializePotentialDrag(PointerEventData e) => e.useDragThreshold = false;

        public void OnPointerDown(PointerEventData e)
        {
            if (pointer.HasValue || e.button != PointerEventData.InputButton.Left || (TouchOnly && e.pointerId < 0)) return;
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
        private static readonly Color Gold = new(.91f, .81f, .58f);
        private static readonly Color Muted = new(.66f, .64f, .56f);
        private static readonly Color Dimmed = new(.53f, .59f, .58f, .65f);
        private static readonly Color InventoryPanel = new(.063f, .086f, .112f);
        private static readonly Color EmptyFrame = new(.20f, .21f, .18f);
        private static readonly Color ItemFrame = new(.48f, .42f, .27f);
        private Canvas canvas;
        private BaseMenuPreviews previews;
        private GraphicRaycaster raycaster;
        private PointerEventData pointer;
        private readonly List<RaycastResult> pointerHits = new();
        private Font font;
        private RectTransform controls;
        private RectTransform modal;
        private RectTransform list;
        private Text status;
        private Text aim;
        private Text held;
        private Text depth;
        private BaseHudIcon crosshair;
        private BaseHudIcon buildIcon;
        private BaseHudIcon useIcon;
        private Button buildButton;
        private Button useButton;
        private Button retryButton;
        private Button mouseButton;
        private DragControl look;
        private DragControl walk;

        public bool MenuOpen => modal != null;
        public Vector2 Walk => walk.Direction;
        public Vector2 TouchLook() => look.TakeDelta() * .23f;

        public void Open()
        {
            font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            canvas = gameObject.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = gameObject.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(760f, 530f);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.Expand;
            raycaster = gameObject.AddComponent<GraphicRaycaster>();
            var input = new GameObject("Ввод", typeof(EventSystem), typeof(StandaloneInputModule));
            input.transform.SetParent(transform, false);
            var events = input.GetComponent<EventSystem>();
            events.sendNavigationEvents = false;
            pointer = new PointerEventData(events);
        }

        private BaseMenuPreviews Previews => previews ??= new BaseMenuPreviews(transform);

        private void OnDestroy() => previews?.Dispose();

        public bool OverControls(Vector2 cursor)
        {
            pointer.position = cursor;
            pointerHits.Clear();
            raycaster.Raycast(pointer, pointerHits);
            return pointerHits.Count > 0 && pointerHits[0].gameObject != look.gameObject;
        }

        public void ShowControls(Action choose, Action inventory, Action refresh, Action leave,
            Action place, Action interact, Action jump, Action retry, Action toggleMouse, Action party, Action chat)
        {
            HideControls();
            controls = Rect("Управление", transform);
            Fit(controls);
            var view = Rect("Поворот камеры", controls);
            Fit(view);
            Image(view, Color.clear);
            look = view.gameObject.AddComponent<DragControl>();
            look.TouchOnly = true;

            var toolbar = Rect("Меню", controls);
            Pin(toolbar, Vector2.one, Vector2.one, new Vector2(-460f, -72f), new Vector2(-18f, -12f));
            Row(toolbar);
            mouseButton = IconButton(toolbar, "Скрыть курсор · Tab", BaseGlyph.Crosshair, toggleMouse);
            PreviewButton(toolbar, "Чертёж", "blueprint", choose);
            PreviewButton(toolbar, "Рюкзак", "backpack", inventory);
            IconButton(toolbar, "Обновить", BaseGlyph.Refresh, refresh);
            IconButton(toolbar, "Группа", BaseGlyph.Party, party);
            IconButton(toolbar, "Чат", BaseGlyph.Chat, chat);
            PreviewButton(toolbar, "К карте", "map", leave);

            crosshair = Icon(controls, BaseGlyph.Crosshair, 24f, Paper);
            aim = Label(controls, "", 23, TextAnchor.MiddleCenter);
            depth = Label(controls, "", 21, TextAnchor.MiddleLeft);
            Pin(depth.rectTransform, Vector2.up, Vector2.up, new Vector2(18f, -72f), new Vector2(237f, -12f));

            var pad = Rect("Движение", controls);
            Pin(pad, Vector2.zero, Vector2.zero, new Vector2(18f, 16f), new Vector2(150f, 148f));
            Image(pad, new Color(.05f, .12f, .13f, .68f));
            walk = pad.gameObject.AddComponent<DragControl>();
            Icon(pad, BaseGlyph.Move, 84f, Paper);

            var actions = Rect("Действия", controls);
            Pin(actions, Vector2.right, Vector2.right, new Vector2(-244f, 16f), new Vector2(-18f, 86f));
            Row(actions);
            buildButton = IconButton(actions, "Поставить", BaseGlyph.Place, place, Highlight);
            buildIcon = buildButton.GetComponentInChildren<BaseHudIcon>();
            useButton = IconButton(actions, "Действие", BaseGlyph.Interact, interact);
            useIcon = useButton.GetComponentInChildren<BaseHudIcon>();
            IconButton(actions, "Прыжок", BaseGlyph.Jump, jump);

            held = Label(controls, "", 22, TextAnchor.MiddleCenter);
            held.color = Gold;
            held.resizeTextForBestFit = true;
            held.resizeTextMinSize = 14;
            held.resizeTextMaxSize = 22;
            Pin(held.rectTransform, Vector2.zero, Vector2.right, new Vector2(160f, 16f), new Vector2(-254f, 55f));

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

        public void MouseMode(bool touch, bool captured)
        {
            if (mouseButton.gameObject.activeSelf == touch) mouseButton.gameObject.SetActive(!touch);
            var label = captured ? "Показать курсор · Tab" : "Скрыть курсор · Tab";
            if (mouseButton.name != label) mouseButton.name = label;
            mouseButton.interactable = !captured;
        }

        public void UpdateAim(string target, string interaction, bool canPlace, bool canUse, bool centered, Vector2 cursor)
        {
            if (aim.text != target) aim.text = target;
            if (crosshair.gameObject.activeSelf != centered) crosshair.gameObject.SetActive(centered);
            PositionAim(centered, cursor);
            if (!string.IsNullOrEmpty(interaction) && useButton.name != interaction) useButton.name = interaction;
            useIcon.Glyph = interaction switch
            {
                "Открыть" => BaseGlyph.Chest,
                "Собрать" => BaseGlyph.Herb,
                "Ударить" => BaseGlyph.Strike,
                "Наполнить" => BaseGlyph.Fill,
                "Подобрать" => BaseGlyph.Pickup,
                _ => BaseGlyph.Interact,
            };
            buildButton.interactable = canPlace;
            useButton.interactable = canUse;
            buildIcon.color = canPlace ? Gold : Dimmed;
            useIcon.color = canUse ? Gold : Dimmed;
        }

        private void PositionAim(bool centered, Vector2 cursor)
        {
            var rect = aim.rectTransform;
            if (centered)
            {
                rect.pivot = Vector2.one * .5f;
                Pin(rect, new Vector2(.1f, .5f), new Vector2(.9f, .5f), new Vector2(0f, -94f), new Vector2(0f, -22f));
                aim.alignment = TextAnchor.MiddleCenter;
                return;
            }

            RectTransformUtility.ScreenPointToLocalPointInRectangle(controls, cursor, null, out var point);
            var bounds = controls.rect;
            var width = Mathf.Min(385f, bounds.width * .45f);
            var toLeft = point.x + width + 15f > bounds.xMax;
            rect.anchorMin = rect.anchorMax = Vector2.one * .5f;
            rect.pivot = new Vector2(toLeft ? 1f : 0f, 1f);
            rect.sizeDelta = new Vector2(width, 72f);
            rect.anchoredPosition = new Vector2(point.x + (toLeft ? -15f : 15f),
                Mathf.Clamp(point.y - 12f, bounds.yMin + 72f, bounds.yMax));
            aim.alignment = toLeft ? TextAnchor.UpperRight : TextAnchor.UpperLeft;
        }

        public void HeldName(string name)
        {
            if (controls != null && held.text != name) held.text = name ?? "";
        }

        public void Depth(float meters)
        {
            var value = meters >= .1f ? $"Глубина {meters:0.0} м" : "";
            if (depth.text != value) depth.text = value;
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

        public void BlueprintLayers(int count, int current, Action<int> select)
        {
            var tabs = Rect("Слои", list);
            Row(tabs);
            tabs.gameObject.AddComponent<LayoutElement>().minHeight = 46f;
            for (var index = 0; index < count; index++)
            {
                var layer = index;
                var button = AddButton(tabs, $"Слой {layer + 1}", () => select(layer), layer == current ? Highlight : ButtonColor);
                button.GetComponent<LayoutElement>().minHeight = 46f;
                button.interactable = layer != current;
            }
        }

        public void BlueprintLayer(IReadOnlyList<string[]> layers, int current, int columns, int rows)
        {
            var layer = Rect("Сетка слоя", list);
            var graphic = layer.gameObject.AddComponent<BaseBlueprintGrid>();
            graphic.raycastTarget = false;
            var size = Mathf.Min(460f / (columns + 2), 50f);
            layer.gameObject.AddComponent<LayoutElement>().minHeight = (rows + 2) * size;
            var atlas = Previews.BlueprintAtlas(out var uvs);
            graphic.Show(layers, current, columns, rows, atlas, uvs);
        }

        public void InventoryGrid(string title, int capacity, IReadOnlyList<BaseInventorySlot> items)
        {
            const int columns = 8;
            const int cellSize = 64;
            const int gap = 7;
            var occupied = items?.Count ?? 0;
            var total = Mathf.Max(capacity, occupied);
            var section = Rect(title, list);
            Image(section, InventoryPanel).raycastTarget = false;
            var sectionLayout = section.gameObject.AddComponent<VerticalLayoutGroup>();
            sectionLayout.padding = new RectOffset(14, 14, 12, 14);
            sectionLayout.spacing = 8f;
            sectionLayout.childControlWidth = sectionLayout.childControlHeight = true;
            sectionLayout.childForceExpandHeight = false;

            var heading = Rect("Вместимость", section);
            heading.gameObject.AddComponent<LayoutElement>().minHeight = 32f;
            var name = Label(heading, title, 23, TextAnchor.MiddleLeft);
            name.color = Gold;
            Pin(name.rectTransform, Vector2.zero, Vector2.one, Vector2.zero, new Vector2(-158f, 0f));
            var count = Label(heading, $"{occupied} / {capacity} мест", 18, TextAnchor.MiddleRight);
            count.color = capacity > 0 && occupied >= capacity ? new Color(.93f, .61f, .53f) : Muted;
            Pin(count.rectTransform, Vector2.right, Vector2.one, new Vector2(-151f, 0f), Vector2.zero);

            var grid = Rect("Ячейки", section);
            var layout = grid.gameObject.AddComponent<GridLayoutGroup>();
            layout.constraint = GridLayoutGroup.Constraint.FixedColumnCount;
            layout.constraintCount = columns;
            layout.cellSize = new Vector2(cellSize, cellSize);
            layout.spacing = new Vector2(gap, gap);
            for (var index = 0; index < total; index++)
                InventoryCell(grid, index < occupied ? items[index] : null);
        }

        private void InventoryCell(RectTransform grid, BaseInventorySlot item)
        {
            var title = item == null ? "Пустая ячейка" : item.Name;
            if (item != null && string.IsNullOrEmpty(title))
                title = string.IsNullOrEmpty(item.ItemId) ? "Предмет" : item.ItemId;
            var cell = Rect(title, grid);
            var emphasized = item != null && (item.Held || item.Selected);
            var frameColor = item == null ? EmptyFrame : ItemFrame;
            if (!string.IsNullOrEmpty(item?.FrameColor) && ColorUtility.TryParseHtmlString(item.FrameColor, out var rankColor))
                frameColor = rankColor;
            var border = emphasized ? 3f : 1f;
            var frame = Image(cell, emphasized ? Gold : frameColor);
            frame.raycastTarget = item?.Open != null;
            var surface = Rect("Фон", cell);
            Pin(surface, Vector2.zero, Vector2.one, Vector2.one * border, Vector2.one * -border);
            var background = Image(surface, emphasized ? new Color(.25f, .22f, .14f)
                : item == null ? new Color(.079f, .103f, .128f) : new Color(.135f, .154f, .170f));
            background.raycastTarget = false;

            if (item == null)
            {
                Icon(surface, BaseGlyph.Empty, 18f, EmptyFrame);
                return;
            }

            var preview = Rect("Модель", surface);
            Pin(preview, Vector2.zero, Vector2.one, Vector2.one * 3f, Vector2.one * -3f);
            PreviewImage(preview, Previews.Item(item.ItemId, item.Kind, item.ToolClassId));
            if (item.Quantity > 1)
            {
                var quantity = Label(surface, item.Quantity.ToString(), 16, TextAnchor.LowerRight);
                Pin(quantity.rectTransform, Vector2.zero, Vector2.one, new Vector2(4f, 2f), new Vector2(-4f, -2f));
            }
            if (item.Open != null)
            {
                var button = cell.gameObject.AddComponent<BaseInventorySlotButton>();
                button.targetGraphic = background;
                button.onClick.AddListener(() => item.Open());
                button.TakeInHand = item.TakeInHand;
            }
        }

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
            var button = Button(parent, title, click, color ?? ButtonColor);
            var rect = (RectTransform)button.transform;
            var label = Label(rect, title, 25, TextAnchor.MiddleCenter);
            label.resizeTextForBestFit = true;
            label.resizeTextMinSize = 17;
            label.resizeTextMaxSize = 25;
            Fit(label.rectTransform);
            return button;
        }

        public void BuildChoice(BuildOption option, string title, Action click, bool selected = false)
        {
            var button = AddButton(list, title, click, selected ? Highlight : ButtonColor);
            var label = button.GetComponentInChildren<Text>();
            Pin(label.rectTransform, Vector2.zero, Vector2.one, new Vector2(62f, 0f), new Vector2(-12f, 0f));
            label.alignment = TextAnchor.MiddleLeft;
            var picture = Rect("Модель", button.transform);
            Pin(picture, new Vector2(0f, .5f), new Vector2(0f, .5f), new Vector2(10f, -23f), new Vector2(56f, 23f));
            PreviewImage(picture, Previews.Build(option.kind, option.BlockColor));
        }

        private static void PreviewImage(RectTransform rect, Texture texture)
        {
            var preview = rect.gameObject.AddComponent<RawImage>();
            preview.texture = texture;
            preview.raycastTarget = false;
        }

        private Button IconButton(Transform parent, string title, BaseGlyph glyph, Action click, Color? color = null)
        {
            var button = Button(parent, title, click, color ?? ButtonColor);
            Icon(button.transform, glyph, 36f, Paper);
            return button;
        }

        private void PreviewButton(Transform parent, string title, string model, Action click)
        {
            var button = Button(parent, title, click, ButtonColor);
            var preview = Rect("Модель", button.transform);
            Pin(preview, Vector2.one * .5f, Vector2.one * .5f, -Vector2.one * 22f, Vector2.one * 22f);
            PreviewImage(preview, Previews.Build(model));
        }

        private static Button Button(Transform parent, string title, Action click, Color color)
        {
            var rect = Rect(title, parent);
            var image = Image(rect, color);
            var button = rect.gameObject.AddComponent<Button>();
            button.targetGraphic = image;
            button.onClick.AddListener(() => click());
            var layout = rect.gameObject.AddComponent<LayoutElement>();
            layout.minHeight = 59f;
            return button;
        }

        private static BaseHudIcon Icon(Transform parent, BaseGlyph glyph, float size, Color tint)
        {
            var rect = Rect(glyph.ToString(), parent);
            var half = Vector2.one * (size * .5f);
            Pin(rect, Vector2.one * .5f, Vector2.one * .5f, -half, half);
            var icon = rect.gameObject.AddComponent<BaseHudIcon>();
            icon.raycastTarget = false;
            icon.Glyph = glyph;
            icon.color = tint;
            return icon;
        }

        private Text Label(Transform parent, string value, int size, TextAnchor alignment)
        {
            var label = Rect("Текст", parent).gameObject.AddComponent<Text>();
            label.font = font;
            label.fontSize = size;
            label.alignment = alignment;
            label.color = Paper;
            label.supportRichText = false;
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
