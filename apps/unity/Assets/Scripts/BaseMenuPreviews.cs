using System;
using System.Collections.Generic;
using UnityEngine;
using Object = UnityEngine.Object;

namespace ElementalTactics
{
    internal sealed class BaseMenuPreviews : IDisposable
    {
        public const int PreviewLayer = 29;
        private const int Size = 96;
        private readonly Dictionary<string, Material> materials = new();
        private readonly Dictionary<string, Texture2D> images = new();
        private readonly BaseVisuals visuals;
        private readonly BaseItemModels models;
        private readonly Transform stage;
        private readonly Camera camera;
        private readonly Shader shader;
        private Texture2D blueprintAtlas;
        private Dictionary<char, Rect> blueprintUvs;

        public BaseMenuPreviews(Transform parent)
        {
            shader = Resources.Load<Shader>("BaseMenuPreview") ?? Shader.Find("Unlit/Color");
            stage = BaseVisuals.Group("Съёмка моделей меню", parent, Vector3.zero).transform;
            stage.position = Vector3.down * 200f;
            stage.gameObject.layer = PreviewLayer;
            camera = BaseVisuals.Group("Камера превью", stage, Vector3.zero).AddComponent<Camera>();
            camera.enabled = false;
            camera.orthographic = true;
            camera.aspect = 1f;
            camera.cullingMask = 1 << PreviewLayer;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = Color.clear;
            camera.nearClipPlane = .03f;
            camera.farClipPlane = 3f;
            visuals = new BaseVisuals(Paint);
            models = new BaseItemModels(visuals);
        }

        public Texture2D Item(string itemId, string kind, string toolClassId) =>
            Get(BaseItemModels.Key(itemId, kind, toolClassId));

        public Texture2D Build(string kind, Color? color = null) => Get(kind, color);

        public Texture2D BlueprintAtlas(out Dictionary<char, Rect> uvs)
        {
            if (blueprintAtlas == null)
            {
                var tiles = new[] { Get("masonry"), Get("planks"), Get("chest"), Get("herb") };
                var white = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                white.SetPixels(new[] { Color.white, Color.white, Color.white, Color.white });
                white.Apply();
                blueprintAtlas = new Texture2D(2, 2, TextureFormat.RGBA32, false)
                {
                    wrapMode = TextureWrapMode.Clamp,
                    filterMode = FilterMode.Bilinear,
                };
                var regions = blueprintAtlas.PackTextures(new[] { white, tiles[0], tiles[1], tiles[2], tiles[3] }, 4, 512);
                var whitePixel = regions[0].center;
                blueprintUvs = new Dictionary<char, Rect>
                {
                    ['.'] = new Rect(whitePixel, Vector2.zero),
                    ['K'] = regions[1], ['D'] = regions[2], ['C'] = regions[3], ['T'] = regions[4],
                };
                Object.Destroy(white);
            }
            uvs = blueprintUvs;
            return blueprintAtlas;
        }

        private Texture2D Get(string kind, Color? color = null)
        {
            var key = color.HasValue ? kind + ":" + ColorUtility.ToHtmlStringRGBA(color.Value) : kind;
            if (images.TryGetValue(key, out var cached)) return cached;

            var item = models.Create(stage, kind, color);
            item.transform.localRotation = Quaternion.Euler(18f, -32f, -12f);
            var renderers = item.GetComponentsInChildren<Renderer>();
            var bounds = renderers[0].bounds;
            for (var index = 1; index < renderers.Length; index++) bounds.Encapsulate(renderers[index].bounds);
            camera.transform.position = bounds.center - Vector3.forward;
            camera.orthographicSize = Mathf.Max(bounds.extents.x, bounds.extents.y) * 1.14f;

            var target = RenderTexture.GetTemporary(Size, Size, 24, RenderTextureFormat.ARGB32);
            var previous = RenderTexture.active;
            var picture = new Texture2D(Size, Size, TextureFormat.RGBA32, false)
            {
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear,
            };
            try
            {
                camera.targetTexture = target;
                camera.Render();
                RenderTexture.active = target;
                picture.ReadPixels(new Rect(0f, 0f, Size, Size), 0, 0);
                picture.Apply();
                images.Add(key, picture);
                return picture;
            }
            finally
            {
                camera.targetTexture = null;
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(target);
                item.SetActive(false);
                Object.Destroy(item);
            }
        }

        private Material Paint(string key, Color color)
        {
            if (materials.TryGetValue(key, out var material)) return material;
            material = new Material(shader) { color = color };
            materials.Add(key, material);
            return material;
        }

        public void Dispose()
        {
            if (blueprintAtlas != null) Object.Destroy(blueprintAtlas);
            foreach (var image in images.Values) Object.Destroy(image);
            foreach (var material in materials.Values) Object.Destroy(material);
            visuals.Dispose();
        }
    }
}
