using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal enum BaseGlyph
    {
        None, Blueprint, Backpack, Refresh, Map, Place, Interact, Jump, Move, Crosshair,
        Chest, Herb, Remove, Strike, Fill, Pickup, Empty, Cube, Stone, Wood, Resin,
        Axe, Pickaxe, Tool, Sword, Armor, Potion, Scroll,
    }

    [RequireComponent(typeof(CanvasRenderer))]
    internal sealed class BaseHudIcon : MaskableGraphic
    {
        private BaseGlyph glyph;

        public BaseGlyph Glyph
        {
            get => glyph;
            set
            {
                if (glyph == value) return;
                glyph = value;
                SetVerticesDirty();
            }
        }

        public static BaseGlyph ForItem(BaseInventorySlot item)
        {
            switch (item.ToolClassId)
            {
                case "axe": return BaseGlyph.Axe;
                case "pickaxe": return BaseGlyph.Pickaxe;
            }

            switch (item.ItemId)
            {
                case "woodcutting-axe":
                case "copper-axe": return BaseGlyph.Axe;
                case "mining-pick": return BaseGlyph.Pickaxe;
                case "oak-wood":
                case "pine-wood": return BaseGlyph.Wood;
                case "tree-resin": return BaseGlyph.Resin;
                case "healing-herb":
                case "wild-flax":
                case "reed": return BaseGlyph.Herb;
                case "flint": return BaseGlyph.Stone;
            }

            return item.Kind switch
            {
                "tool" or "tools" => BaseGlyph.Tool,
                "weapon" or "weapons" or "main-hand" => BaseGlyph.Sword,
                "equipment" or "armor" or "body" or "head" or "hands" or "legs" or "feet" => BaseGlyph.Armor,
                "potion" or "potions" => BaseGlyph.Potion,
                "scroll" or "scrolls" => BaseGlyph.Scroll,
                "resource" or "resources" => BaseGlyph.Stone,
                _ => BaseGlyph.Cube,
            };
        }

        public static Color ItemColor(BaseGlyph icon) => icon switch
        {
            BaseGlyph.Herb => new Color(.62f, .77f, .45f),
            BaseGlyph.Resin or BaseGlyph.Wood => new Color(.83f, .61f, .38f),
            BaseGlyph.Potion => new Color(.84f, .51f, .51f),
            BaseGlyph.Stone or BaseGlyph.Sword or BaseGlyph.Tool or BaseGlyph.Pickaxe or BaseGlyph.Axe
                => new Color(.69f, .78f, .81f),
            _ => new Color(.84f, .75f, .55f),
        };

        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            Draw(mesh, GetPixelAdjustedRect(), color, glyph);
        }

        public static void Draw(VertexHelper mesh, Rect rect, Color tint, BaseGlyph glyph)
        {
            var pen = new Pen(mesh, rect, tint);
            switch (glyph)
            {
                case BaseGlyph.Blueprint:
                    pen.Path(4, 3, 15, 3, 20, 8, 20, 21, 4, 21, 4, 3);
                    pen.Path(15, 3, 15, 8, 20, 8);
                    pen.Path(8, 17, 8, 10, 15, 10, 15, 17, 8, 17);
                    pen.Path(8, 14, 11, 14, 11, 17);
                    break;
                case BaseGlyph.Backpack:
                    pen.Path(4, 21, 4, 10, 7, 6, 17, 6, 20, 10, 20, 21, 4, 21);
                    pen.Path(9, 6, 9, 3, 15, 3, 15, 6);
                    pen.Path(4, 10, 8, 13, 16, 13, 20, 10);
                    pen.Path(8, 16, 16, 16, 16, 19, 8, 19, 8, 16);
                    break;
                case BaseGlyph.Refresh:
                    pen.Arc(12, 12, 8, 160, 320);
                    pen.Path(18, 2, 18, 7, 13, 7);
                    pen.Arc(12, 12, 8, -20, 140);
                    pen.Path(6, 22, 6, 17, 11, 17);
                    break;
                case BaseGlyph.Map:
                    pen.Path(3, 5, 9, 3, 15, 5, 21, 3, 21, 19, 15, 21, 9, 19, 3, 21, 3, 5);
                    pen.Path(9, 3, 9, 19);
                    pen.Path(15, 5, 15, 21);
                    pen.Path(5, 15, 9, 12, 15, 14, 19, 10);
                    break;
                case BaseGlyph.Place:
                    pen.Cube(10);
                    pen.Path(12, 2, 12, 8);
                    pen.Path(9, 5, 15, 5);
                    break;
                case BaseGlyph.Interact:
                    pen.Arc(12, 12, 8, 0, 360);
                    pen.Path(7, 12, 16, 12);
                    pen.Path(12, 8, 16, 12, 12, 16);
                    break;
                case BaseGlyph.Jump:
                    pen.Path(12, 17, 12, 3, 7, 8);
                    pen.Path(12, 3, 17, 8);
                    pen.Path(4, 21, 20, 21);
                    break;
                case BaseGlyph.Move:
                    pen.Arc(12, 12, 10, 0, 360);
                    pen.Arc(12, 12, 2, 0, 360);
                    pen.Path(10, 7, 12, 5, 14, 7);
                    pen.Path(10, 17, 12, 19, 14, 17);
                    pen.Path(7, 10, 5, 12, 7, 14);
                    pen.Path(17, 10, 19, 12, 17, 14);
                    break;
                case BaseGlyph.Crosshair:
                    pen.Path(12, 3, 12, 9);
                    pen.Path(12, 15, 12, 21);
                    pen.Path(3, 12, 9, 12);
                    pen.Path(15, 12, 21, 12);
                    break;
                case BaseGlyph.Chest:
                    pen.Path(3, 10, 6, 5, 18, 5, 21, 10, 21, 20, 3, 20, 3, 10, 21, 10);
                    pen.Path(10, 10, 10, 15, 14, 15, 14, 10);
                    break;
                case BaseGlyph.Herb:
                    pen.Path(12, 21, 12, 12, 9, 8);
                    pen.Path(12, 12, 15, 8);
                    pen.Path(12, 13, 7, 13, 4, 9, 4, 4, 9, 5, 12, 9);
                    pen.Path(12, 13, 17, 13, 20, 9, 20, 4, 15, 5, 12, 9);
                    pen.Path(7, 21, 17, 21);
                    break;
                case BaseGlyph.Remove:
                    pen.Cube(10);
                    pen.Path(8, 5, 16, 5);
                    break;
                case BaseGlyph.Strike:
                    pen.Path(13, 2, 5, 13, 11, 13, 10, 22, 19, 10, 13, 10, 13, 2);
                    break;
                case BaseGlyph.Fill:
                    pen.Path(5, 11, 9, 21, 18, 21, 21, 11, 5, 11);
                    pen.Path(6, 11, 6, 7, 10, 4, 15, 4, 19, 7, 19, 11);
                    pen.Path(9, 15, 12, 14, 15, 15, 18, 14);
                    break;
                case BaseGlyph.Pickup:
                    pen.Path(12, 4, 12, 14, 8, 10);
                    pen.Path(12, 14, 16, 10);
                    pen.Path(4, 14, 4, 20, 20, 20, 20, 14);
                    break;
                case BaseGlyph.Empty:
                    pen.Path(12, 9, 15, 12, 12, 15, 9, 12, 12, 9);
                    break;
                case BaseGlyph.Cube:
                    pen.Cube(3);
                    break;
                case BaseGlyph.Stone:
                    pen.Path(3, 14, 8, 6, 16, 4, 21, 14, 16, 21, 6, 20, 3, 14);
                    pen.Path(8, 6, 10, 14, 16, 4);
                    pen.Path(3, 14, 10, 14, 21, 14);
                    pen.Path(10, 14, 16, 21);
                    break;
                case BaseGlyph.Wood:
                    pen.Path(4, 14, 8, 13, 11, 16, 10, 20, 6, 21, 3, 18, 4, 14);
                    pen.Path(4, 14, 16, 4, 19, 4, 21, 7, 21, 9, 10, 20);
                    pen.Path(6, 16, 8, 17);
                    pen.Path(13, 11, 18, 7);
                    break;
                case BaseGlyph.Resin:
                    pen.Path(12, 3, 6, 13, 5, 17, 8, 21, 16, 21, 19, 17, 18, 13, 12, 3);
                    pen.Path(9, 14, 8, 17, 10, 18);
                    break;
                case BaseGlyph.Axe:
                    pen.Path(6, 21, 16, 7);
                    pen.Path(14, 8, 11, 6, 15, 2, 21, 6, 19, 12, 16, 10, 14, 8);
                    break;
                case BaseGlyph.Pickaxe:
                    pen.Path(6, 21, 16, 6);
                    pen.Path(8, 5, 14, 4, 19, 7, 21, 12);
                    break;
                case BaseGlyph.Tool:
                    pen.Path(6, 21, 16, 11, 19, 11, 21, 8, 21, 5, 17, 8, 14, 5, 17, 2, 14, 2, 11, 5, 11, 8, 3, 17, 6, 21);
                    break;
                case BaseGlyph.Sword:
                    pen.Path(8, 15, 18, 4, 21, 3, 20, 7, 10, 17);
                    pen.Path(5, 13, 12, 20);
                    pen.Path(8, 16, 3, 21);
                    break;
                case BaseGlyph.Armor:
                    pen.Path(8, 4, 3, 7, 5, 12, 8, 11, 7, 21, 17, 21, 16, 11, 19, 12, 21, 7, 16, 4, 14, 7, 10, 7, 8, 4);
                    pen.Path(8, 15, 16, 15);
                    break;
                case BaseGlyph.Potion:
                    pen.Path(9, 4, 15, 4, 15, 10, 19, 14, 19, 18, 16, 21, 8, 21, 5, 18, 5, 14, 9, 10, 9, 4);
                    pen.Path(8, 4, 16, 4);
                    pen.Path(5, 16, 19, 16);
                    break;
                case BaseGlyph.Scroll:
                    pen.Path(7, 4, 19, 4, 19, 18, 17, 21, 5, 21, 3, 19, 3, 16, 15, 16, 15, 19, 17, 21);
                    pen.Path(7, 4, 7, 16);
                    pen.Path(10, 8, 16, 8);
                    pen.Path(10, 12, 16, 12);
                    break;
            }
        }

        private readonly struct Pen
        {
            private readonly VertexHelper mesh;
            private readonly Color tint;
            private readonly Vector2 origin;
            private readonly float scale;

            public Pen(VertexHelper mesh, Rect rect, Color tint)
            {
                this.mesh = mesh;
                this.tint = tint;
                scale = Mathf.Min(rect.width, rect.height) / 24f;
                origin = rect.center + new Vector2(-12f, 12f) * scale;
            }

            public void Cube(float top)
            {
                var halfHeight = (21f - top) / 2f;
                var upperEdge = top + halfHeight * .42f;
                var middle = top + halfHeight;
                Path(12, top, 20, upperEdge, 20, 21f - upperEdge + top, 12, 21, 4, 21f - upperEdge + top, 4, upperEdge, 12, top);
                Path(4, upperEdge, 12, middle, 20, upperEdge);
                Path(12, middle, 12, 21);
            }

            public void Path(params float[] points)
            {
                for (var index = 2; index < points.Length; index += 2)
                    Segment(new Vector2(points[index - 2], points[index - 1]), new Vector2(points[index], points[index + 1]));
            }

            public void Arc(float x, float y, float radius, float from, float to)
            {
                var count = Mathf.CeilToInt((to - from) / 15f);
                var center = new Vector2(x, y);
                var last = PointOnArc(center, radius, from);
                for (var index = 1; index <= count; index++)
                {
                    var next = PointOnArc(center, radius, Mathf.Lerp(from, to, (float)index / count));
                    Segment(last, next);
                    last = next;
                }
            }

            private static Vector2 PointOnArc(Vector2 center, float radius, float degrees)
            {
                var angle = degrees * Mathf.Deg2Rad;
                return center + new Vector2(Mathf.Cos(angle), Mathf.Sin(angle)) * radius;
            }

            private void Segment(Vector2 a, Vector2 b)
            {
                var delta = (b - a).normalized * .65f;
                var normal = new Vector2(-delta.y, delta.x);
                var first = mesh.currentVertCount;
                Vertex(a - delta - normal);
                Vertex(a - delta + normal);
                Vertex(b + delta + normal);
                Vertex(b + delta - normal);
                mesh.AddTriangle(first, first + 1, first + 2);
                mesh.AddTriangle(first, first + 2, first + 3);
            }

            private void Vertex(Vector2 point) => mesh.AddVert(origin + new Vector2(point.x, -point.y) * scale, tint, Vector2.zero);
        }
    }
}
