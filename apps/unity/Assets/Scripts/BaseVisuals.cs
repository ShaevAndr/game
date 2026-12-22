using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace ElementalTactics
{
    internal sealed class BaseVisuals : IDisposable
    {
        private readonly List<Mesh> ownedMeshes = new();
        private readonly Func<string, Color, Material> paint;
        public Mesh Cube { get; }
        public Mesh Cylinder { get; }
        public Mesh Rock { get; }
        public Mesh Pine { get; }

        public BaseVisuals(Func<string, Color, Material> paint)
        {
            this.paint = paint;
            Cube = Resources.GetBuiltinResource<Mesh>("Cube.fbx");
            Cylinder = Profile("Цилиндр", 8, new[] { -.5f, .5f }, new[] { .5f, .5f }, 0f);
            Rock = Profile("Грани камня", 7, new[] { -.5f, -.18f, .36f, .5f },
                new[] { .32f, .5f, .39f, .22f }, .24f);
            Pine = Profile("Грани хвои", 7, new[] { -.5f, -.38f, .5f },
                new[] { .22f, .5f, 0f }, .09f);
        }

        public Material Paint(string key, Color color) => paint(key, color);

        public static GameObject Group(string name, Transform parent, Vector3 position)
        {
            var group = new GameObject(name) { layer = parent.gameObject.layer };
            group.transform.SetParent(parent, false);
            group.transform.localPosition = position;
            return group;
        }

        public static GameObject Part(string name, Transform parent, Mesh mesh, Material material,
            Vector3 position, Vector3 scale, Quaternion? rotation = null)
        {
            var part = Group(name, parent, position);
            part.transform.localScale = scale;
            if (rotation.HasValue) part.transform.localRotation = rotation.Value;
            part.AddComponent<MeshFilter>().sharedMesh = mesh;
            part.AddComponent<MeshRenderer>().sharedMaterial = material;
            return part;
        }

        public void Tree(Transform parent, Vector3 position, float height, float width, float angle, bool warm)
        {
            var tree = Group("Сосна", parent, position).transform;
            tree.localRotation = Quaternion.Euler(0f, angle, 0f);
            Part("Ствол", tree, Cylinder, Paint("bark", new Color(.32f, .21f, .13f)),
                new Vector3(0f, height * .32f, 0f), new Vector3(width * .125f, height * .64f, width * .125f));
            var bough = warm ? Paint("pine-warm", new Color(.35f, .48f, .23f))
                : Paint("pine", new Color(.19f, .40f, .28f));
            var tip = warm ? Paint("pine-warm-tip", new Color(.46f, .54f, .27f))
                : Paint("pine-tip", new Color(.26f, .49f, .33f));
            Part("Нижние ветви", tree, Pine, bough, new Vector3(0f, height * .48f, 0f),
                new Vector3(width, height * .42f, width));
            Part("Средние ветви", tree, Pine, bough, new Vector3(0f, height * .64f, 0f),
                new Vector3(width * .78f, height * .43f, width * .78f), Quaternion.Euler(0f, 24f, 0f));
            Part("Верхушка", tree, Pine, tip, new Vector3(0f, height * .81f, 0f),
                new Vector3(width * .58f, height * .40f, width * .58f), Quaternion.Euler(0f, -18f, 0f));
        }

        public Mesh Mesh(string name, List<Vector3> vertices, params List<int>[] submeshes)
        {
            var mesh = new Mesh { name = name, subMeshCount = submeshes.Length };
            mesh.SetVertices(vertices);
            for (var index = 0; index < submeshes.Length; index++) mesh.SetTriangles(submeshes[index], index);
            mesh.RecalculateNormals();
            mesh.UploadMeshData(true);
            ownedMeshes.Add(mesh);
            return mesh;
        }

        public Mesh Extrude(string name, Vector2[] outline, float thickness)
        {
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            var depth = thickness * .5f;
            for (var index = 1; index < outline.Length - 1; index++)
            {
                Triangle(vertices, triangles, Point(outline[0], -depth), Point(outline[index + 1], -depth),
                    Point(outline[index], -depth));
                Triangle(vertices, triangles, Point(outline[0], depth), Point(outline[index], depth),
                    Point(outline[index + 1], depth));
            }
            for (var index = 0; index < outline.Length; index++)
            {
                var next = (index + 1) % outline.Length;
                var a = Point(outline[index], -depth);
                var b = Point(outline[next], -depth);
                var c = Point(outline[next], depth);
                var d = Point(outline[index], depth);
                Triangle(vertices, triangles, a, b, d);
                Triangle(vertices, triangles, b, c, d);
            }
            return Mesh(name, vertices, triangles);
        }

        private static Vector3 Point(Vector2 point, float depth) => new Vector3(point.x, point.y, depth);

        private Mesh Profile(string name, int sides, float[] levels, float[] radii, float irregularity)
        {
            var rings = new Vector3[levels.Length, sides];
            for (var level = 0; level < levels.Length; level++)
            for (var side = 0; side < sides; side++)
            {
                var angle = side * Mathf.PI * 2f / sides + level * irregularity;
                var radius = radii[level] * (1f + Mathf.Sin(side * 2.7f + level * 1.8f) * irregularity);
                rings[level, side] = new Vector3(Mathf.Cos(angle) * radius, levels[level], Mathf.Sin(angle) * radius);
            }
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            for (var side = 0; side < sides; side++)
            {
                var next = (side + 1) % sides;
                var top = levels.Length - 1;
                Triangle(vertices, triangles, Vector3.up * levels[0], rings[0, side], rings[0, next]);
                if (radii[top] > 0f)
                    Triangle(vertices, triangles, Vector3.up * levels[top], rings[top, next], rings[top, side]);
                for (var level = 0; level < top; level++)
                {
                    var bottom = rings[level, side];
                    var upper = rings[level + 1, side];
                    var bottomNext = rings[level, next];
                    var upperNext = rings[level + 1, next];
                    Triangle(vertices, triangles, bottom, upper, bottomNext);
                    if (radii[level + 1] > 0f)
                        Triangle(vertices, triangles, bottomNext, upper, upperNext);
                }
            }
            return Mesh(name, vertices, triangles);
        }

        public static void Triangle(List<Vector3> vertices, List<int> triangles, Vector3 a, Vector3 b, Vector3 c)
        {
            var start = vertices.Count;
            vertices.Add(a);
            vertices.Add(b);
            vertices.Add(c);
            triangles.Add(start);
            triangles.Add(start + 1);
            triangles.Add(start + 2);
        }

        public void Dispose()
        {
            foreach (var mesh in ownedMeshes) Object.Destroy(mesh);
        }
    }
}
