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
        private readonly int maxY;
        private readonly float scale;
        private readonly TerrainMaterial[] palette;
        private readonly string[] modelKinds;
        private readonly int[] blocks;
        private readonly Mesh mesh;
        private readonly Mesh collisionMesh;
        private readonly MeshCollider collision;
        private readonly Texture2D tiles;
        private readonly Dictionary<Collider, Vector3Int> cellTargets = new();
        private readonly List<Vector3Int> collisionFaces = new();
        private readonly Dictionary<Vector3Int, int> health = new();
        private HashSet<Vector3Int> removed = new();

        public BaseTerrain(Transform parent, SceneConfig config, BaseVisuals visuals)
        {
            size = config.plot.size.Vector;
            minY = config.plot.minY;
            maxY = size.y - 1;
            scale = config.plot.blockSizeMeters;
            palette = config.terrain.materials;
            modelKinds = Array.ConvertAll(palette, ModelKind);
            blocks = new int[size.x * (maxY - minY + 1) * size.z];
            Array.Fill(blocks, -1);
            var kinds = new Dictionary<string, int> { ["air"] = -1 };
            for (var index = 0; index < palette.Length; index++) kinds.Add(palette[index].kind, index);

            var area = size.x * size.z;
            foreach (var layer in config.terrain.layers)
                for (var y = Math.Max(layer.minY, minY); y <= Math.Min(layer.maxY, maxY); y++)
                    Array.Fill(blocks, kinds[layer.kind], (y - minY) * area, area);
            foreach (var cell in config.terrain.cells)
                if (Contains(cell.position.Vector)) blocks[Index(cell.position.Vector)] = kinds[cell.kind];

            var node = new GameObject("Слои участка", typeof(MeshFilter), typeof(MeshRenderer), typeof(MeshCollider));
            node.transform.SetParent(parent, false);
            mesh = new Mesh { name = "Поверхности открытых клеток" };
            collisionMesh = new Mesh { name = "Твёрдые поверхности участка" };
            node.GetComponent<MeshFilter>().sharedMesh = mesh;
            collision = node.GetComponent<MeshCollider>();
            tiles = CreateTiles();
            var surfaces = new Material[palette.Length];
            for (var index = 0; index < surfaces.Length; index++)
            {
                var entry = palette[index];
                var color = ColorUtility.TryParseHtmlString(entry.color, out var parsed) ? parsed : Color.gray;
                if (entry.IsLiquid) color.a = .77f;
                surfaces[index] = visuals.Paint("terrain-" + entry.kind, color);
                if (entry.IsLiquid) MakeWater(surfaces[index]);
                else surfaces[index].mainTexture = tiles;
            }
            node.GetComponent<MeshRenderer>().sharedMaterials = surfaces;
            var models = new BaseItemModels(visuals);
            for (var y = minY; y <= maxY; y++)
            for (var z = 0; z < size.z; z++)
            for (var x = 0; x < size.x; x++)
            {
                var cell = new Vector3Int(x, y, z);
                var index = blocks[Index(cell)];
                if (index >= 0 && (modelKinds[index] != null || palette[index].IsPassable))
                    AddCellTarget(node.transform, cell, palette[index], modelKinds[index], surfaces[index], visuals, models);
            }
            Rebuild();
        }

        public TerrainMaterial At(Vector3Int p)
        {
            if (!Contains(p) || removed.Contains(p)) return null;
            var material = blocks[Index(p)];
            return material < 0 ? null : palette[material];
        }

        public int Hp(Vector3Int p, TerrainMaterial material) => health.GetValueOrDefault(p, material.maxHp);

        public bool HitCell(RaycastHit hit, out Vector3Int cell)
        {
            if (cellTargets.TryGetValue(hit.collider, out cell)) return true;
            if (hit.collider != collision || hit.triangleIndex < 0) return false;
            var face = hit.triangleIndex / 2;
            if (face >= collisionFaces.Count) return false;
            cell = collisionFaces[face];
            return true;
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
            foreach (var target in cellTargets)
                target.Key.gameObject.SetActive(!removed.Contains(target.Value));
            Rebuild();
        }

        private bool Contains(Vector3Int p) =>
            p.x >= 0 && p.x < size.x && p.y >= minY && p.y <= maxY && p.z >= 0 && p.z < size.z;

        private int Index(Vector3Int p) => ((p.y - minY) * size.z + p.z) * size.x + p.x;

        private static string ModelKind(TerrainMaterial material) => material.model switch
        {
            "chest" => "chest",
            "sprout" or "grass" or "reeds" or "leaves" => material.model,
            _ => (material.generation?.role ?? material.kind) switch
            {
                "chest" or "treasure" or "cave-chest" => "chest",
                "reeds" or "frozen-reeds" => "reeds",
                "ground-cover" or "tall-grass" or "frosted-grass" => "grass",
                "tree-canopy" or "oak-leaves" or "snowy-oak-leaves" => "leaves",
                _ => null,
            },
        };

        private void AddCellTarget(Transform parent, Vector3Int cell, TerrainMaterial material, string modelKind,
            Material surface, BaseVisuals visuals, BaseItemModels models)
        {
            var node = BaseVisuals.Group(material.name, parent, (Vector3)cell * scale);
            node.transform.localScale = Vector3.one * scale;
            var box = node.AddComponent<BoxCollider>();
            box.center = Vector3.one * .5f;
            box.size = Vector3.one;
            box.isTrigger = material.IsPassable;
            cellTargets.Add(box, cell);

            if (modelKind == "chest")
            {
                var model = models.Create(node.transform, "chest");
                model.transform.localPosition = new Vector3(.5f, .05f, .5f);
                model.transform.localScale = Vector3.one * 4.6f;
            }
            else if (modelKind == "leaves")
            {
                BaseVisuals.Part(material.name, node.transform, visuals.Rock, surface, Vector3.one * .5f,
                    new Vector3(1f, 1f, 1f), Quaternion.Euler(12f, 26f, 8f));
            }
            else if (modelKind != null)
            {
                var reeds = modelKind == "reeds";
                for (var stem = 0; stem < 4; stem++)
                {
                    var angle = stem * 90f + 32f;
                    var rotation = Quaternion.Euler(0f, angle, reeds ? 12f : 30f);
                    var height = (reeds ? .68f : .45f) + stem * .05f;
                    var center = new Vector3(.5f, height * .44f, .5f) + rotation * new Vector3(.14f, 0f, 0f);
                    BaseVisuals.Part(material.name, node.transform, reeds ? visuals.Cylinder : visuals.Rock,
                        surface, center, new Vector3(reeds ? .053f : .13f, height, .058f), rotation);
                }
            }
        }

        private static void MakeWater(Material material)
        {
            material.SetOverrideTag("RenderType", "Transparent");
            material.SetFloat("_Mode", 3);
            material.SetInt("_SrcBlend", (int)BlendMode.One);
            material.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
            material.SetInt("_ZWrite", 0);
            material.EnableKeyword("_ALPHAPREMULTIPLY_ON");
            material.renderQueue = (int)RenderQueue.Transparent;
            material.SetFloat("_Glossiness", .7f);
        }

        private void Rebuild()
        {
            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var uv = new List<Vector2>();
            var faces = new List<int>[palette.Length];
            var solidTriangles = new List<int>();
            collisionFaces.Clear();
            for (var i = 0; i < faces.Length; i++) faces[i] = new List<int>();
            for (var y = minY; y <= maxY; y++)
            for (var z = 0; z < size.z; z++)
            for (var x = 0; x < size.x; x++)
            {
                var p = new Vector3Int(x, y, z);
                var material = At(p);
                if (material == null) continue;
                var index = blocks[Index(p)];
                if (modelKinds[index] != null) continue;
                foreach (var direction in Directions)
                {
                    var next = p + direction;
                    var neighbor = At(next);
                    if (neighbor != null && modelKinds[blocks[Index(next)]] == null
                        && (material.IsPassable || !neighbor.IsPassable)) continue;
                    var start = vertices.Count;
                    AddFace(p, direction, vertices, normals, uv);
                    AddQuad(start, faces[index]);
                    if (material.IsPassable) continue;
                    AddQuad(start, solidTriangles);
                    collisionFaces.Add(p);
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
            collisionMesh.Clear();
            collisionMesh.indexFormat = mesh.indexFormat;
            collisionMesh.SetVertices(vertices);
            collisionMesh.SetTriangles(solidTriangles, 0);
            if (solidTriangles.Count > 0) collision.sharedMesh = collisionMesh;
        }

        private void AddFace(Vector3Int cell, Vector3 normal, List<Vector3> vertices,
            List<Vector3> normals, List<Vector2> uv)
        {
            var half = scale * .5f;
            var center = ((Vector3)cell + Vector3.one * .5f) * scale + normal * half;
            var side = (Mathf.Abs(normal.y) > .5f ? Vector3.right : Vector3.Cross(Vector3.up, normal)) * half;
            var vertical = Vector3.Cross(normal, side);
            vertices.Add(center - side - vertical);
            vertices.Add(center + side - vertical);
            vertices.Add(center + side + vertical);
            vertices.Add(center - side + vertical);
            uv.AddRange(FaceUvs);
            for (var i = 0; i < 4; i++) normals.Add(normal);
        }

        private static void AddQuad(int start, List<int> triangles)
        {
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
            Object.Destroy(collisionMesh);
            Object.Destroy(tiles);
        }
    }
}
