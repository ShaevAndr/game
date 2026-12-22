using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace ElementalTactics
{
    internal sealed class BaseLandscape
    {
        private readonly BaseVisuals visuals;
        private readonly Transform root;
        private readonly Vector2 plot;
        private readonly float groundHeight;
        private readonly float waterHeight;
        private readonly System.Random random = new(10473);

        public BaseLandscape(BaseVisuals visuals, Transform parent, Vector2 plot, float groundHeight)
        {
            this.visuals = visuals;
            this.plot = plot;
            this.groundHeight = groundHeight;
            waterHeight = groundHeight - .22f;
            root = BaseVisuals.Group("Окрестности Тихой пристани", parent, Vector3.zero).transform;
            Terrain();
            Water();
            Groves();
            Hills();
        }

        private void Terrain()
        {
            var x = Axis(plot.x, 62f, 62f);
            var z = Axis(plot.y, 30f, 68f);
            var vertices = new List<Vector3>();
            var triangles = new[] { new List<int>(), new List<int>(), new List<int>(), new List<int>() };
            for (var column = 0; column < x.Count - 1; column++)
            for (var row = 0; row < z.Count - 1; row++)
            {
                if (x[column] >= 0f && x[column + 1] <= plot.x && z[row] >= 0f && z[row + 1] <= plot.y) continue;
                var a = LandPoint(x[column], z[row]);
                var b = LandPoint(x[column], z[row + 1]);
                var c = LandPoint(x[column + 1], z[row]);
                var d = LandPoint(x[column + 1], z[row + 1]);
                TerrainFace(vertices, triangles, a, b, d);
                TerrainFace(vertices, triangles, a, d, c);
            }
            var meadow = BaseVisuals.Part("Берег", root, visuals.Mesh("Рельеф берега", vertices, triangles),
                visuals.Paint("meadow", new Color(.40f, .52f, .29f)), Vector3.zero, Vector3.one);
            meadow.GetComponent<MeshRenderer>().sharedMaterials = new[]
            {
                visuals.Paint("meadow", new Color(.40f, .52f, .29f)),
                visuals.Paint("meadow-light", new Color(.44f, .55f, .31f)),
                visuals.Paint("meadow-dark", new Color(.36f, .47f, .27f)),
                visuals.Paint("sand", new Color(.67f, .59f, .39f)),
            };
        }

        private static List<float> Axis(float plotLength, float before, float after)
        {
            var coordinates = new List<float>();
            Span(coordinates, -before, 0f, 1.8f);
            Span(coordinates, 0f, plotLength, 1.8f);
            Span(coordinates, plotLength, plotLength + after, 1.8f);
            coordinates.Add(plotLength + after);
            return coordinates;
        }

        private static void Span(List<float> coordinates, float start, float end, float spacing)
        {
            var count = Mathf.CeilToInt((end - start) / spacing);
            for (var index = 0; index < count; index++) coordinates.Add(Mathf.Lerp(start, end, (float)index / count));
        }

        private void TerrainFace(List<Vector3> vertices, List<int>[] triangles, Vector3 a, Vector3 b, Vector3 c)
        {
            var height = (a.y + b.y + c.y) / 3f;
            var palette = height < waterHeight + .2f ? 3 : random.Next(3);
            BaseVisuals.Triangle(vertices, triangles[palette], a, b, c);
        }

        private Vector3 LandPoint(float x, float z) => new Vector3(x, LandHeight(x, z), z);

        private float LandHeight(float x, float z)
        {
            var distance = Mathf.Max(0f, -x, x - plot.x, -z, z - plot.y);
            var slope = Mathf.Clamp01(distance / 3f);
            var contour = Mathf.Sin((x - plot.x * .5f) * .46f) * .65f + Mathf.Sin(x * .23f + .7f) * .9f;
            var inlet = z - plot.y - 3.9f - contour;
            var farShore = 39f + Mathf.Sin(x * .13f) * 5f - (z - plot.y);
            var lake = Mathf.SmoothStep(0f, 1f, Mathf.Min(inlet, farShore) / 3.3f);
            var waves = Mathf.Sin(x * .22f + z * .14f) * .31f + Mathf.Cos(x * .43f - z * .20f) * .16f;
            return groundHeight + slope * waves - lake * 2.4f;
        }

        private void Water()
        {
            var water = visuals.Paint("lake", new Color(.17f, .47f, .52f));
            water.SetFloat("_Glossiness", .66f);
            var minX = -62f;
            var maxX = plot.x + 62f;
            var minZ = plot.y + 1.4f;
            var maxZ = plot.y + 49f;
            var vertices = new List<Vector3>();
            var triangles = new List<int>();
            FlatQuad(vertices, triangles, minX, minZ, maxX, maxZ, waterHeight);
            BaseVisuals.Part("Озеро", root, visuals.Mesh("Вода озера", vertices, triangles),
                water, Vector3.zero, Vector3.one).GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;

            var glints = new List<Vector3>();
            var glintTriangles = new List<int>();
            for (var index = 0; index < 115; index++)
            {
                var x = Range(-23f, plot.x + 23f);
                var z = plot.y + Range(5f, 36f);
                var length = Range(.25f, 1.85f);
                var height = waterHeight + .008f;
                BaseVisuals.Triangle(glints, glintTriangles, new Vector3(x, height, z),
                    new Vector3(x + length * .35f, height, z + Range(.025f, .07f)),
                    new Vector3(x + length, height, z));
            }
            BaseVisuals.Part("Блики на воде", root, visuals.Mesh("Рябь", glints, glintTriangles),
                visuals.Paint("lake-glints", new Color(.35f, .64f, .66f)), Vector3.zero,
                Vector3.one).GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
        }

        private static void FlatQuad(List<Vector3> vertices, List<int> triangles,
            float minX, float minZ, float maxX, float maxZ, float height)
        {
            var a = new Vector3(minX, height, minZ);
            var b = new Vector3(minX, height, maxZ);
            var c = new Vector3(maxX, height, maxZ);
            var d = new Vector3(maxX, height, minZ);
            BaseVisuals.Triangle(vertices, triangles, a, b, c);
            BaseVisuals.Triangle(vertices, triangles, a, c, d);
        }

        private void Groves()
        {
            for (var index = 0; index < 21; index++)
            {
                var x = index % 2 == 0 ? Range(-12f, -2f) : plot.x + Range(2f, 12f);
                var z = Range(-6f, plot.y + 3f);
                Tree(x, z, Range(2.6f, 4.7f));
            }
            Tree(1.7f, plot.y + 2.1f, 3.6f);
            Tree(plot.x - 1.8f, plot.y + 2.0f, 4.2f);
            for (var index = 0; index < 29; index++)
                Tree(Range(-26f, plot.x + 26f), plot.y + Range(45f, 58f), Range(2.3f, 4.6f));

            Outcrop(-2.3f, plot.y - 2f, 2.0f);
            Outcrop(plot.x + 1.9f, plot.y + .5f, 2.6f);
            Outcrop(plot.x * .70f, plot.y + 2.55f, 1.6f);
            Outcrop(plot.x * .21f, plot.y + 5.2f, 2.3f);
            Outcrop(2.7f, -2.35f, 1.6f);
        }

        private void Tree(float x, float z, float height)
        {
            var position = LandPoint(x, z);
            if (position.y < waterHeight) return;
            visuals.Tree(root, position - Vector3.up * .12f, height, height * Range(.37f, .49f),
                Range(0f, 360f), random.Next(4) == 0);
        }

        private void Outcrop(float x, float z, float size)
        {
            var color = visuals.Paint("outcrop", new Color(.47f, .52f, .49f));
            BaseVisuals.Part("Валун", root, visuals.Rock, color, LandPoint(x, z) + Vector3.up * size * .12f,
                new Vector3(size, size * .6f, size * .71f), Quaternion.Euler(7f, Range(0f, 180f), -10f));
            BaseVisuals.Part("Осколок", root, visuals.Rock, color,
                LandPoint(x - size * .48f, z + size * .22f) + Vector3.up * size * .09f,
                new Vector3(size * .55f, size * .37f, size * .43f), Quaternion.Euler(-9f, Range(0f, 180f), 12f));
        }

        private void Hills()
        {
            var distant = visuals.Paint("ridge-far", new Color(.43f, .56f, .62f));
            var middle = visuals.Paint("ridge-middle", new Color(.36f, .48f, .49f));
            var nearer = visuals.Paint("ridge-near", new Color(.30f, .42f, .36f));
            for (var index = -3; index <= 3; index++)
            {
                var x = plot.x * .5f + index * 17f;
                Hill(x + Range(-4f, 4f), plot.y + Range(68f, 78f), Range(27f, 38f),
                    Range(13f, 24f), distant);
                Hill(x + Range(-6f, 6f), plot.y + Range(53f, 63f), Range(21f, 30f),
                    Range(5f, 11f), middle);
            }
            Hill(-21f, plot.y + 42f, 29f, 8.5f, nearer);
            Hill(plot.x + 22f, plot.y + 44f, 35f, 10.5f, nearer);
            Hill(-25f, 3f, 22f, 7f, nearer);
            Hill(plot.x + 25f, -4f, 28f, 9.5f, nearer);
        }

        private void Hill(float x, float z, float width, float height, Material material)
        {
            BaseVisuals.Part("Хребет", root, visuals.Pine, material,
                new Vector3(x, groundHeight + height * .32f, z), new Vector3(width, height * 1.25f, width * .81f),
                Quaternion.Euler(Range(-11f, 11f), Range(0f, 360f), Range(-15f, 15f)));
            BaseVisuals.Part("Склон", root, visuals.Rock, material,
                new Vector3(x + width * .24f, groundHeight - .3f, z - width * .08f),
                new Vector3(width * .86f, height * .63f, width * .83f),
                Quaternion.Euler(3f, Range(0f, 360f), -14f));
        }

        private float Range(float min, float max) => Mathf.Lerp(min, max, (float)random.NextDouble());
    }
}
