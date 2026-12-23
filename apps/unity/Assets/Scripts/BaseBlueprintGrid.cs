using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    [RequireComponent(typeof(CanvasRenderer))]
    internal sealed class BaseBlueprintGrid : MaskableGraphic
    {
        private static readonly Color32 GridLine = new(45, 70, 45, 255);
        private static readonly Color32 Grass = new(118, 151, 81, 255);
        private static readonly Color32 GrassShade = new(107, 141, 74, 255);
        private static readonly Color32 LowerLayers = new(74, 104, 67, 255);
        private static readonly Color32 BlockEdge = new(42, 57, 48, 255);
        private IReadOnlyList<string[]> layers;
        private int layer;
        private int columns;
        private int rows;
        private Texture atlas;
        private Dictionary<char, Rect> uvs;

        public override Texture mainTexture => atlas != null ? atlas : base.mainTexture;

        public void Show(IReadOnlyList<string[]> plan, int activeLayer, int width, int height,
            Texture modelAtlas, Dictionary<char, Rect> modelUvs)
        {
            layers = plan;
            layer = activeLayer;
            columns = width;
            rows = height;
            atlas = modelAtlas;
            uvs = modelUvs;
            SetMaterialDirty();
            SetVerticesDirty();
        }

        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            if (layers == null) return;
            var bounds = GetPixelAdjustedRect();
            var size = Mathf.Floor(Mathf.Min(bounds.width / (columns + 2), bounds.height / (rows + 2)));
            if (size < 4f) return;
            var plot = new Rect(bounds.center.x - (columns + 2) * size / 2f,
                bounds.center.y - (rows + 2) * size / 2f, (columns + 2) * size, (rows + 2) * size);
            DrawCell(mesh, plot, GridLine);
            for (var y = -1; y <= rows; y++)
            for (var x = -1; x <= columns; x++)
            {
                var cell = new Rect(plot.xMin + (x + 1) * size + 1f,
                    plot.yMax - (y + 2) * size + 1f, size - 2f, size - 2f);
                DrawCell(mesh, cell, (x + y) % 2 == 0 ? Grass : GrassShade);
                if (x < 0 || y < 0 || x >= columns || y >= rows) continue;

                var part = At(layer, x, y);
                if (part != '.' && uvs.TryGetValue(part, out var uv))
                    DrawBlock(mesh, cell, uv);
                else if (HasLowerBlock(x, y))
                    DrawCell(mesh, Inset(cell, cell.width * .15f), LowerLayers);
            }
        }

        private bool HasLowerBlock(int x, int y)
        {
            for (var level = 0; level < layer; level++)
                if (At(level, x, y) != '.') return true;
            return false;
        }

        private char At(int level, int x, int y)
        {
            var map = layers[level];
            return y < map.Length && x < map[y].Length ? map[y][x] : '.';
        }

        private void DrawBlock(VertexHelper mesh, Rect cell, Rect uv)
        {
            var block = Inset(cell, cell.width * .08f);
            DrawCell(mesh, block, BlockEdge);
            DrawCell(mesh, Inset(block, block.width * .06f), LowerLayers);
            DrawQuad(mesh, block, Color.white, uv);
        }

        private static Rect Inset(Rect rect, float amount) =>
            new Rect(rect.x + amount, rect.y + amount, rect.width - amount * 2f, rect.height - amount * 2f);

        private void DrawCell(VertexHelper mesh, Rect rect, Color32 fill) => DrawQuad(mesh, rect, fill, uvs['.']);

        private static void DrawQuad(VertexHelper mesh, Rect rect, Color32 fill, Rect uv)
        {
            var first = mesh.currentVertCount;
            mesh.AddVert(rect.min, fill, uv.min);
            mesh.AddVert(new Vector2(rect.xMin, rect.yMax), fill, new Vector2(uv.xMin, uv.yMax));
            mesh.AddVert(rect.max, fill, uv.max);
            mesh.AddVert(new Vector2(rect.xMax, rect.yMin), fill, new Vector2(uv.xMax, uv.yMin));
            mesh.AddTriangle(first, first + 1, first + 2);
            mesh.AddTriangle(first, first + 2, first + 3);
        }
    }
}
