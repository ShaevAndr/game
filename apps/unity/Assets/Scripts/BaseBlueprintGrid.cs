using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    [RequireComponent(typeof(CanvasRenderer))]
    internal sealed class BaseBlueprintGrid : MaskableGraphic
    {
        private IReadOnlyList<string> rows;
        private int columns;
        private float size;
        private Color32 empty;
        private Color32 occupied;

        public void Show(IReadOnlyList<string> layer, int width, float cellSize, Color emptyCell, Color occupiedCell)
        {
            rows = layer;
            columns = width;
            size = cellSize;
            empty = emptyCell;
            occupied = occupiedCell;
            SetVerticesDirty();
        }

        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            if (rows == null) return;
            var bounds = GetPixelAdjustedRect();
            var left = bounds.center.x - columns * size / 2f;
            for (var y = 0; y < rows.Count; y++)
            {
                var row = rows[y];
                for (var x = 0; x < columns; x++)
                {
                    var glyph = Glyph(x < row.Length ? row[x] : '.');
                    var rect = new Rect(left + x * size + 1f, bounds.yMax - (y + 1) * size + 1f, size - 2f, size - 2f);
                    DrawCell(mesh, rect, glyph == BaseGlyph.None ? empty : occupied);
                    if (glyph != BaseGlyph.None)
                        BaseHudIcon.Draw(mesh, rect, BaseHudIcon.ItemColor(glyph), glyph);
                }
            }
        }

        private static BaseGlyph Glyph(char cell) => cell switch
        {
            'K' => BaseGlyph.Stone,
            'D' => BaseGlyph.Wood,
            'C' => BaseGlyph.Chest,
            'T' => BaseGlyph.Herb,
            _ => BaseGlyph.None,
        };

        private static void DrawCell(VertexHelper mesh, Rect rect, Color32 fill)
        {
            var first = mesh.currentVertCount;
            mesh.AddVert(rect.min, fill, Vector2.zero);
            mesh.AddVert(new Vector2(rect.xMin, rect.yMax), fill, Vector2.zero);
            mesh.AddVert(rect.max, fill, Vector2.zero);
            mesh.AddVert(new Vector2(rect.xMax, rect.yMin), fill, Vector2.zero);
            mesh.AddTriangle(first, first + 1, first + 2);
            mesh.AddTriangle(first, first + 2, first + 3);
        }
    }
}
