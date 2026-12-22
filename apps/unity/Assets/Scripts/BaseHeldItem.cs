using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace ElementalTactics
{
    internal sealed class BaseHeldItem
    {
        private const int HeldLayer = 30;
        private readonly BaseVisuals visuals;
        private readonly Camera camera;
        private readonly Transform model;
        private readonly Dictionary<string, GameObject> models = new();
        private GameObject selected;
        private Material Wood => visuals.Paint("held-wood", new Color(.41f, .22f, .11f));
        private Material Iron => visuals.Paint("held-iron", new Color(.53f, .64f, .68f));
        private Material Edge => visuals.Paint("held-edge", new Color(.77f, .82f, .82f));
        private Material Brass => visuals.Paint("held-brass", new Color(.75f, .5f, .2f));

        public BaseHeldItem(Camera view, BaseVisuals visuals)
        {
            this.visuals = visuals;
            var overlay = BaseVisuals.Group("Камера предмета в руках", view.transform, Vector3.zero);
            overlay.layer = HeldLayer;
            camera = overlay.AddComponent<Camera>();
            camera.CopyFrom(view);
            camera.clearFlags = CameraClearFlags.Depth;
            camera.cullingMask = 1 << HeldLayer;
            camera.depth = view.depth + 1f;
            camera.farClipPlane = 3f;
            camera.enabled = false;
            view.cullingMask &= ~(1 << HeldLayer);
            model = BaseVisuals.Group("Предмет в руках", camera.transform, Vector3.zero).transform;
        }

        public void Set(string itemId, string kind, string toolClassId)
        {
            var key = ModelKey(itemId, kind, toolClassId);
            if (key == null)
            {
                if (selected != null) selected.SetActive(false);
                selected = null;
                camera.enabled = false;
                return;
            }
            if (!models.TryGetValue(key, out var item))
            {
                item = Build(key);
                models.Add(key, item);
            }
            if (selected != item)
            {
                if (selected != null) selected.SetActive(false);
                selected = item;
                selected.SetActive(true);
            }
            Position();
            camera.enabled = true;
        }

        public void Position()
        {
            // Screen-relative placement keeps the item below the reticle in different Game view sizes.
            if (selected != null)
                model.localPosition = camera.transform.InverseTransformPoint(
                    camera.ViewportToWorldPoint(new Vector3(.74f, .15f, .64f)));
        }

        private static string ModelKey(string itemId, string kind, string toolClassId)
        {
            if (string.IsNullOrEmpty(itemId)) return null;
            if (toolClassId == "axe" || itemId.EndsWith("-axe", StringComparison.Ordinal)) return "axe";
            if (toolClassId == "pickaxe" || itemId == "mining-pick") return "pickaxe";
            if (itemId.EndsWith("sword", StringComparison.Ordinal) || kind == "sword" || kind == "weapons") return "sword";
            if (itemId == "clay-flask") return "clay-flask";
            if (itemId == "water-flask" || kind == "flask") return "water-flask";
            if (itemId.Contains("potion") || kind == "potions") return "potion";
            if (kind == "masonry" || kind == "planks" || kind == "chest" || kind == "herb") return kind;
            if (itemId == "oak-wood" || itemId == "pine-wood" || itemId == "planks") return "planks";
            if (itemId == "healing-herb") return "herb";
            if (itemId == "flint" || itemId == "masonry" || kind == "block") return "masonry";
            return "pouch";
        }

        private GameObject Build(string key)
        {
            var item = BaseVisuals.Group("Модель " + key, model, Vector3.zero);
            item.SetActive(false);
            var root = item.transform;
            root.localRotation = Quaternion.Euler(12f, -21f, -23f);
            switch (key)
            {
                case "axe": Axe(root); break;
                case "pickaxe": Pickaxe(root); break;
                case "sword": Sword(root); break;
                case "clay-flask": Flask(root, new Color(.65f, .34f, .21f)); break;
                case "water-flask": Flask(root, new Color(.25f, .62f, .69f)); break;
                case "potion": Flask(root, new Color(.65f, .23f, .34f)); break;
                case "masonry": Block(root, visuals.Paint("stone", new Color(.49f, .54f, .57f)), Edge); break;
                case "planks": Block(root, visuals.Paint("wood", new Color(.62f, .43f, .25f)), Wood); break;
                case "chest": Block(root, Wood, Brass); break;
                case "herb":
                    for (var index = -1; index <= 1; index++)
                        Part("Лист", root, visuals.Rock, visuals.Paint("held-leaf", new Color(.32f, .64f, .34f)),
                            new Vector3(index * .039f, .083f, .01f), new Vector3(.054f, .16f, .032f),
                            Quaternion.Euler(9f, 0f, index * -31f));
                    break;
                default:
                    Part("Мешочек", root, visuals.Rock, visuals.Paint("held-pouch", new Color(.65f, .49f, .32f)),
                        new Vector3(0f, .035f, 0f), new Vector3(.16f, .18f, .10f));
                    Part("Перевязь", root, visuals.Cylinder, Wood, new Vector3(0f, .123f, 0f),
                        new Vector3(.077f, .022f, .062f));
                    break;
            }

            var glove = visuals.Paint("held-glove", new Color(.32f, .22f, .17f));
            Part("Перчатка", root, visuals.Rock, glove, new Vector3(.01f, -.06f, -.012f),
                new Vector3(.092f, .105f, .085f));
            Part("Наруч", root, visuals.Cylinder, Wood, new Vector3(.04f, -.136f, -.044f),
                new Vector3(.083f, .115f, .08f), Quaternion.Euler(20f, 0f, 24f));
            return item;
        }

        private void Shaft(Transform root, float length)
        {
            Part("Рукоять", root, visuals.Cylinder, Wood, new Vector3(0f, length * .5f - .075f, 0f),
                new Vector3(.035f, length, .035f));
            var grip = visuals.Paint("held-wrap", new Color(.61f, .47f, .3f));
            for (var offset = 0; offset < 4; offset++)
                Part("Обмотка", root, visuals.Cylinder, grip, new Vector3(0f, -.077f + offset * .018f, 0f),
                    new Vector3(.039f, .009f, .039f), Quaternion.Euler(0f, 0f, -12f));
        }

        private void Axe(Transform root)
        {
            Shaft(root, .31f);
            var blade = visuals.Extrude("Лезвие топора", new[]
            {
                new Vector2(-.036f, .185f), new Vector2(.16f, .15f), new Vector2(.175f, .20f),
                new Vector2(.168f, .27f), new Vector2(.123f, .296f), new Vector2(-.036f, .24f),
            }, .036f);
            Part("Топорище", root, blade, Iron, Vector3.zero, Vector3.one);
            Part("Режущая кромка", root, visuals.Cube, Edge, new Vector3(.169f, .219f, 0f),
                new Vector3(.012f, .098f, .037f), Quaternion.Euler(0f, 0f, 5f));
        }

        private void Pickaxe(Transform root)
        {
            Shaft(root, .32f);
            var head = visuals.Extrude("Наконечник кирки", new[]
            {
                new Vector2(0f, -.029f), new Vector2(.145f, -.075f), new Vector2(.112f, -.015f),
                new Vector2(.052f, .025f), new Vector2(-.004f, .035f), new Vector2(-.023f, .017f),
            }, .032f);
            Part("Остриё", root, head, Iron, new Vector3(0f, .226f, 0f), Vector3.one);
            Part("Обратное остриё", root, head, Iron, new Vector3(0f, .226f, 0f),
                Vector3.one * .86f, Quaternion.Euler(0f, 180f, 0f));
            Part("Крепление", root, visuals.Cylinder, Edge, new Vector3(0f, .232f, 0f),
                new Vector3(.052f, .058f, .052f));
        }

        private void Sword(Transform root)
        {
            Shaft(root, .13f);
            Part("Гарда", root, visuals.Cube, Brass, new Vector3(0f, .069f, 0f), new Vector3(.136f, .027f, .032f));
            var blade = visuals.Extrude("Клинок", new[]
            {
                new Vector2(-.027f, .074f), new Vector2(.027f, .074f), new Vector2(.022f, .303f),
                new Vector2(0f, .36f), new Vector2(-.022f, .303f),
            }, .022f);
            Part("Клинок", root, blade, Edge, Vector3.zero, Vector3.one);
            Part("Дол", root, visuals.Cube, Iron, new Vector3(0f, .192f, -.0115f),
                new Vector3(.015f, .207f, .003f));
            Part("Навершие", root, visuals.Rock, Brass, new Vector3(0f, -.089f, 0f),
                new Vector3(.061f, .048f, .051f));
        }

        private void Flask(Transform root, Color color)
        {
            var glass = visuals.Paint("flask-" + ColorUtility.ToHtmlStringRGB(color), color);
            glass.SetFloat("_Glossiness", .7f);
            Part("Фляга", root, visuals.Rock, glass, new Vector3(0f, .057f, 0f), new Vector3(.145f, .17f, .102f));
            Part("Горлышко", root, visuals.Cylinder, glass, new Vector3(0f, .153f, 0f), new Vector3(.057f, .064f, .053f));
            Part("Пробка", root, visuals.Cylinder, Wood, new Vector3(0f, .194f, 0f), new Vector3(.051f, .037f, .048f));
            Part("Обвязка", root, visuals.Cylinder, Brass, new Vector3(0f, .146f, 0f), new Vector3(.07f, .021f, .064f));
        }

        private void Block(Transform root, Material main, Material seam)
        {
            Part("Блок", root, visuals.Cube, main, new Vector3(0f, .071f, 0f), Vector3.one * .17f);
            Part("Полоса", root, visuals.Cube, seam, new Vector3(0f, .095f, 0f), new Vector3(.173f, .012f, .173f));
        }

        private static void Part(string name, Transform parent, Mesh mesh, Material material,
            Vector3 position, Vector3 scale, Quaternion? rotation = null)
        {
            var renderer = BaseVisuals.Part(name, parent, mesh, material, position, scale, rotation)
                .GetComponent<MeshRenderer>();
            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.receiveShadows = false;
        }
    }
}
