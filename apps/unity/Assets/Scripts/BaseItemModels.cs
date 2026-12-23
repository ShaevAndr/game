using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace ElementalTactics
{
    internal sealed class BaseItemModels
    {
        private readonly BaseVisuals visuals;
        private Material Wood => visuals.Paint("held-wood", new Color(.41f, .22f, .11f));
        private Material Iron => visuals.Paint("held-iron", new Color(.53f, .64f, .68f));
        private Material Edge => visuals.Paint("held-edge", new Color(.77f, .82f, .82f));
        private Material Brass => visuals.Paint("held-brass", new Color(.75f, .5f, .2f));

        public BaseItemModels(BaseVisuals visuals) => this.visuals = visuals;

        public static string Key(string itemId, string kind, string toolClassId)
        {
            if (string.IsNullOrEmpty(itemId)) return null;
            if (toolClassId == "axe" || itemId.EndsWith("-axe", StringComparison.Ordinal)) return "axe";
            if (toolClassId == "pickaxe" || itemId == "mining-pick") return "pickaxe";
            if (toolClassId == "shovel") return "shovel";
            if (toolClassId == "sickle") return "sickle";
            if (toolClassId == "blade" || itemId.EndsWith("sword", StringComparison.Ordinal) || kind == "sword" || kind == "weapons")
                return "sword";
            if (kind is "equipment" or "armor") return "armor";
            if (kind is "scrolls" or "scroll") return "scroll";
            if (itemId == "clay-flask") return "clay-flask";
            if (itemId == "water-flask" || kind == "flask") return "water-flask";
            if (itemId.Contains("potion") || kind == "potions") return "potion";
            if (kind == "masonry" || kind == "planks" || kind == "chest" || kind == "herb") return kind;
            if (itemId is "oak-wood" or "pine-wood") return "wood";
            if (itemId is "healing-herb" or "wild-flax" or "reed") return "herb";
            if (itemId == "tree-resin") return "resin";
            if (itemId == "opal-ore") return "opal";
            if (itemId == "masonry" || kind == "block") return "masonry";
            if (itemId == "flint" || itemId.Contains("ore") || kind == "resources") return "stones";
            return "pouch";
        }

        public GameObject Create(Transform parent, string key, Color? blockColor = null)
        {
            var item = BaseVisuals.Group("Модель " + key, parent, Vector3.zero);
            var root = item.transform;
            if (blockColor is { } color)
            {
                var name = "build-" + key + "-" + ColorUtility.ToHtmlStringRGBA(color);
                Block(root, visuals.Paint(name, color), visuals.Paint(name + "-edge", Color.Lerp(color, Color.white, .24f)));
                return item;
            }
            switch (key)
            {
                case "axe": Axe(root); break;
                case "pickaxe": Pickaxe(root); break;
                case "shovel":
                    Shaft(root, .23f);
                    var scoop = visuals.Extrude("Штык лопаты", new[]
                    {
                        new Vector2(-.063f, .14f), new Vector2(.063f, .14f),
                        new Vector2(.052f, .23f), new Vector2(0f, .27f), new Vector2(-.052f, .23f),
                    }, .016f);
                    Part("Штык", root, scoop, Iron, Vector3.zero, Vector3.one);
                    break;
                case "sickle":
                    Shaft(root, .18f);
                    var hook = visuals.Extrude("Лезвие серпа", new[]
                    {
                        new Vector2(-.02f, .09f), new Vector2(.01f, .1f), new Vector2(.005f, .174f),
                        new Vector2(.05f, .206f), new Vector2(.109f, .184f), new Vector2(.078f, .233f),
                        new Vector2(.028f, .251f), new Vector2(-.033f, .216f), new Vector2(-.052f, .156f),
                    }, .012f);
                    Part("Лезвие", root, hook, Iron, Vector3.zero, Vector3.one);
                    break;
                case "sword": Sword(root); break;
                case "clay-flask": Flask(root, new Color(.65f, .34f, .21f)); break;
                case "water-flask": Flask(root, new Color(.25f, .62f, .69f)); break;
                case "potion": Flask(root, new Color(.65f, .23f, .34f)); break;
                case "masonry": Block(root, visuals.Paint("stone", new Color(.49f, .54f, .57f)), Edge); break;
                case "planks": Block(root, visuals.Paint("wood", new Color(.62f, .43f, .25f)), Wood); break;
                case "chest": Chest(root); break;
                case "stones":
                    Part("Камень", root, visuals.Rock, Iron, new Vector3(-.033f, .046f, 0f), new Vector3(.125f, .106f, .116f), Quaternion.Euler(12f, -23f, 16f));
                    Part("Осколок", root, visuals.Rock, Edge, new Vector3(.058f, .027f, .022f), new Vector3(.071f, .072f, .068f), Quaternion.Euler(25f, 30f, -28f));
                    break;
                case "opal":
                    Part("Порода", root, visuals.Rock, Iron, new Vector3(0f, .045f, 0f), new Vector3(.145f, .112f, .12f));
                    var crystal = visuals.Paint("opal", new Color(.73f, .49f, .91f));
                    Part("Опал", root, visuals.Rock, crystal, new Vector3(-.026f, .093f, -.037f),
                        new Vector3(.084f, .071f, .057f), Quaternion.Euler(12f, -23f, 28f));
                    Part("Опал", root, visuals.Rock, crystal, new Vector3(.038f, .067f, -.047f),
                        new Vector3(.047f, .041f, .044f), Quaternion.Euler(-22f, 12f, 10f));
                    break;
                case "wood":
                    for (var index = -1; index <= 1; index++)
                    {
                        var center = new Vector3(index * .057f, index == 0 ? .035f : -.006f, 0f);
                        var angle = Quaternion.Euler(90f, -8f, 0f);
                        Part("Полено", root, visuals.Cylinder, Wood, center, new Vector3(.076f, .154f, .076f), angle);
                        Part("Спил", root, visuals.Cylinder, visuals.Paint("wood-cut", new Color(.83f, .61f, .34f)),
                            center + angle * Vector3.up * .078f, new Vector3(.061f, .006f, .061f), angle);
                    }
                    break;
                case "resin":
                    Part("Смола", root, visuals.Rock, visuals.Paint("resin", new Color(.94f, .54f, .12f)),
                        new Vector3(0f, .07f, 0f), new Vector3(.12f, .17f, .12f), Quaternion.Euler(6f, -20f, -20f));
                    break;
                case "armor":
                    Part("Нагрудник", root, visuals.Rock, Wood, new Vector3(0f, .047f, 0f), new Vector3(.21f, .25f, .075f));
                    Part("Пряжка", root, visuals.Cube, Brass, new Vector3(0f, .006f, .045f), new Vector3(.045f, .027f, .015f));
                    for (var side = -1; side <= 1; side += 2)
                        Part("Наплечник", root, visuals.Rock, Iron, new Vector3(side * .111f, .116f, 0f), new Vector3(.086f, .087f, .084f));
                    break;
                case "scroll":
                    var parchment = visuals.Paint("parchment", new Color(.89f, .72f, .44f));
                    Part("Пергамент", root, visuals.Cylinder, parchment, new Vector3(0f, .067f, 0f), new Vector3(.089f, .22f, .09f), Quaternion.Euler(0f, 0f, -29f));
                    Part("Печать", root, visuals.Rock, visuals.Paint("seal", new Color(.69f, .23f, .18f)),
                        new Vector3(.005f, .08f, .048f), new Vector3(.049f, .054f, .023f));
                    break;
                case "blueprint":
                    var blueprint = visuals.Paint("blueprint-paper", new Color(.27f, .57f, .75f));
                    Part("Лист", root, visuals.Cube, blueprint, new Vector3(0f, .08f, 0f), new Vector3(.186f, .218f, .013f));
                    Part("Рулон", root, visuals.Cylinder, Iron, new Vector3(0f, .178f, -.012f), new Vector3(.043f, .194f, .043f), Quaternion.Euler(0f, 0f, 90f));
                    for (var index = 0; index < 3; index++)
                        Part("Линия", root, visuals.Cube, Edge, new Vector3(-.011f, .102f - index * .032f, -.008f), new Vector3(.108f, .008f, .004f));
                    break;
                case "backpack":
                    var canvas = visuals.Paint("backpack-canvas", new Color(.47f, .56f, .34f));
                    Part("Рюкзак", root, visuals.Rock, canvas, new Vector3(0f, .08f, 0f), new Vector3(.205f, .239f, .132f));
                    Part("Карман", root, visuals.Rock, canvas, new Vector3(0f, .035f, -.061f), new Vector3(.137f, .11f, .041f));
                    for (var side = -1; side <= 1; side += 2)
                    {
                        var x = side * .054f;
                        Part("Ремень", root, visuals.Cube, Wood, new Vector3(x, .091f, -.066f), new Vector3(.019f, .16f, .012f));
                        Part("Пряжка", root, visuals.Cube, Brass, new Vector3(x, .07f, -.074f), new Vector3(.025f, .021f, .01f));
                    }
                    break;
                case "map":
                    var paper = visuals.Paint("map-paper", new Color(.81f, .73f, .50f));
                    var forest = visuals.Paint("map-green", new Color(.39f, .57f, .31f));
                    for (var panel = -1; panel <= 1; panel++)
                    {
                        var fold = BaseVisuals.Group("Сгиб", root, new Vector3(panel * .074f, .07f, panel * .014f)).transform;
                        fold.localRotation = Quaternion.Euler(0f, panel == 0 ? 13f : -17f, 0f);
                        Part("Бумага", fold, visuals.Cube, paper, Vector3.zero, new Vector3(.08f, .175f, .008f));
                        Part("Лес", fold, visuals.Rock, forest, new Vector3(-.008f, panel * .022f, -.005f), new Vector3(.065f, .093f, .004f));
                    }
                    break;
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

            return item;
        }

        public void AddGrip(Transform root)
        {
            var glove = visuals.Paint("held-glove", new Color(.32f, .22f, .17f));
            Part("Перчатка", root, visuals.Rock, glove, new Vector3(.01f, -.06f, -.012f),
                new Vector3(.092f, .105f, .085f));
            Part("Наруч", root, visuals.Cylinder, Wood, new Vector3(.04f, -.136f, -.044f),
                new Vector3(.083f, .115f, .08f), Quaternion.Euler(20f, 0f, 24f));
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

        private void Chest(Transform root)
        {
            Part("Корпус", root, visuals.Cube, Wood, new Vector3(0f, .06f, 0f), new Vector3(.19f, .115f, .14f));
            Part("Крышка", root, visuals.Cube, visuals.Paint("wood-cut", new Color(.83f, .61f, .34f)),
                new Vector3(0f, .127f, 0f), new Vector3(.20f, .028f, .15f));
            Part("Замок", root, visuals.Cube, Brass, new Vector3(0f, .097f, -.076f), new Vector3(.038f, .04f, .016f));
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
