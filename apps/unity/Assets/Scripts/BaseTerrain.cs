using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace ElementalTactics
{
    internal sealed class BaseTerrain : IDisposable
    {
        private static readonly Vector3Int[] Directions =
        {
            Vector3Int.right, Vector3Int.left, Vector3Int.up, Vector3Int.down,
            new(0, 0, 1), new(0, 0, -1),
        };
        private static readonly Vector2[] FaceUvs = { Vector2.zero, Vector2.right, Vector2.one, Vector2.up };
        private readonly Vector3Int size;
        private readonly int minY;
        private readonly float scale;
        private readonly TerrainMaterial[] palette;
        private readonly int[] blocks;
        private readonly Mesh mesh;
        private readonly MeshCollider collision;
        private readonly Texture2D tiles;
        private readonly Dictionary<Collider, Vector3Int> treasures = new();
        private readonly Dictionary<Vector3Int, int> health = new();
        private HashSet<Vector3Int> removed = new();

        public BaseTerrain(Transform parent, SceneConfig config, BaseVisuals visuals)
        {
            size = config.plot.size.Vector;
            minY = config.plot.minY;
            scale = config.plot.blockSizeMeters;
            palette = config.terrain.materials;
            blocks = new int[size.x * (1 - minY) * size.z];
            Array.Fill(blocks, -1);
            var kinds = new Dictionary<string, int> { ["air"] = -1 };
            for (var index = 0; index < palette.Length; index++) kinds.Add(palette[index].kind, index);

            var area = size.x * size.z;
            foreach (var layer in config.terrain.layers)
                for (var y = layer.minY; y <= layer.maxY; y++)
                    Array.Fill(blocks, kinds[layer.kind], (y - minY) * area, area);
            foreach (var cell in config.terrain.cells)
                blocks[Index(cell.position.Vector)] = kinds[cell.kind];

            var node = new GameObject("Слои участка", typeof(MeshFilter), typeof(MeshRenderer), typeof(MeshCollider));
            node.transform.SetParent(parent, false);
            mesh = new Mesh { name = "Поверхности открытых клеток" };
            node.GetComponent<MeshFilter>().sharedMesh = mesh;
            collision = node.GetComponent<MeshCollider>();
            tiles = CreateTiles();
            var surfaces = new Material[palette.Length];
            for (var index = 0; index < surfaces.Length; index++)
            {
                var entry = palette[index];
                ColorUtility.TryParseHtmlString(entry.color, out var color);
                surfaces[index] = visuals.Paint("terrain-" + entry.kind, color);
                surfaces[index].mainTexture = tiles;
            }
            node.GetComponent<MeshRenderer>().sharedMaterials = surfaces;
            var models = new BaseItemModels(visuals);
            foreach (var cell in config.terrain.cells)
            {
                if (cell.kind != "treasure") continue;
                var position = cell.position.Vector;
                var chest = BaseVisuals.Group("Тайник", node.transform, (Vector3)position * scale);
                var model = models.Create(chest.transform, "chest");
                model.transform.localPosition = new Vector3(.5f, .05f, .5f) * scale;
                model.transform.localScale = Vector3.one * (4.6f * scale);
                var box = chest.AddComponent<BoxCollider>();
                box.center = Vector3.one * (.5f * scale);
                box.size = Vector3.one * scale;
                treasures.Add(box, position);
            }
            Rebuild();
        }

        public TerrainMaterial At(Vector3Int p)
        {
            if (p.y < minY || p.y > 0 || p.x < 0 || p.x >= size.x || p.z < 0 || p.z >= size.z
                || removed.Contains(p)) return null;
            var material = blocks[Index(p)];
            return material < 0 ? null : palette[material];
        }

        public int Hp(Vector3Int p, TerrainMaterial material) => health.GetValueOrDefault(p, material.maxHp);

        public bool HitCell(RaycastHit hit, out Vector3Int cell)
        {
            if (treasures.TryGetValue(hit.collider, out cell)) return true;
            if (hit.collider != collision) return false;
            cell = Vector3Int.FloorToInt((hit.point - hit.normal * .001f) / scale);
            return At(cell) != null;
        }

        public void Show(TerrainChange[] changes)
        {
            health.Clear();
            var opened = new HashSet<Vector3Int>();
            foreach (var change in changes ?? Array.Empty<TerrainChange>())
            {
                var p = change.position.Vector;
                if (change.hp == 0) opened.Add(p);
                else health[p] = change.hp;
            }
            if (removed.SetEquals(opened)) return;
            removed = opened;
            foreach (var treasure in treasures)
                treasure.Key.gameObject.SetActive(!removed.Contains(treasure.Value));
            Rebuild();
        }

        private int Index(Vector3Int p) => ((p.y - minY) * size.z + p.z) * size.x + p.x;

        private void Rebuild()
        {
            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var uv = new List<Vector2>();
            var faces = new List<int>[palette.Length];
            for (var i = 0; i < faces.Length; i++) faces[i] = new List<int>();
            for (var y = minY; y <= 0; y++)
            for (var z = 0; z < size.z; z++)
            for (var x = 0; x < size.x; x++)
            {
                var p = new Vector3Int(x, y, z);
                var material = At(p);
                if (material == null || material.kind == "treasure") continue;
                foreach (var direction in Directions)
                {
                    var neighbor = At(p + direction);
                    if (neighbor == null || neighbor.kind == "treasure")
                        AddFace(p, direction, vertices, normals, uv, faces[blocks[Index(p)]]);
                }
            }
            collision.sharedMesh = null;
            mesh.Clear();
            mesh.indexFormat = vertices.Count > ushort.MaxValue ? IndexFormat.UInt32 : IndexFormat.UInt16;
            mesh.SetVertices(vertices);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, uv);
            mesh.subMeshCount = faces.Length;
            for (var i = 0; i < faces.Length; i++) mesh.SetTriangles(faces[i], i, false);
            mesh.RecalculateBounds();
            collision.sharedMesh = mesh;
        }

        private void AddFace(Vector3Int cell, Vector3 normal, List<Vector3> vertices,
            List<Vector3> normals, List<Vector2> uv, List<int> triangles)
        {
            var half = scale * .5f;
            var center = ((Vector3)cell + Vector3.one * .5f) * scale + normal * half;
            var side = (Mathf.Abs(normal.y) > .5f ? Vector3.right : Vector3.Cross(Vector3.up, normal)) * half;
            var vertical = Vector3.Cross(normal, side);
            var start = vertices.Count;
            vertices.Add(center - side - vertical);
            vertices.Add(center + side - vertical);
            vertices.Add(center + side + vertical);
            vertices.Add(center - side + vertical);
            uv.AddRange(FaceUvs);
            for (var i = 0; i < 4; i++) normals.Add(normal);
            triangles.Add(start);
            triangles.Add(start + 1);
            triangles.Add(start + 2);
            triangles.Add(start);
            triangles.Add(start + 2);
            triangles.Add(start + 3);
        }

        private static Texture2D CreateTiles()
        {
            const int size = 32;
            var texture = new Texture2D(size, size, TextureFormat.RGBA32, true);
            var colors = new Color32[size * size];
            for (var y = 0; y < size; y++)
            for (var x = 0; x < size; x++)
            {
                var grain = (x * 13 + y * 31 + x * y * 7) % 17;
                var value = (byte)(x == 0 || y == 0 ? 190 : 222 + grain);
                colors[y * size + x] = new Color32(value, value, value, 255);
            }
            texture.SetPixels32(colors);
            texture.Apply();
            return texture;
        }

        public void Dispose()
        {
            if (collision != null) collision.sharedMesh = null;
            Object.Destroy(mesh);
            Object.Destroy(tiles);
        }
    }
}
