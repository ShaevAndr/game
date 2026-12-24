using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal enum BaseGlyph
    {
        None, Refresh, Place, Interact, Jump, Move, Crosshair,
        Chest, Herb, Strike, Fill, Pickup, Empty, Party, Chat,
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
                case BaseGlyph.Refresh:
                    pen.Arc(12, 12, 8, 160, 320);
                    pen.Path(18, 2, 18, 7, 13, 7);
                    pen.Arc(12, 12, 8, -20, 140);
                    pen.Path(6, 22, 6, 17, 11, 17);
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
                case BaseGlyph.Party:
                    pen.Arc(9, 7, 3, 0, 360);
                    pen.Arc(16, 8, 2.5f, 0, 360);
                    pen.Path(3, 20, 3, 16, 6, 13, 12, 13, 15, 16, 15, 20, 3, 20);
                    pen.Path(16, 13, 19, 13, 22, 16, 22, 20, 18, 20);
                    break;
                case BaseGlyph.Chat:
                    pen.Path(3, 4, 21, 4, 21, 17, 10, 17, 5, 21, 5, 17, 3, 17, 3, 4);
                    pen.Path(7, 9, 17, 9);
                    pen.Path(7, 12, 14, 12);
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
