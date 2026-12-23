using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace ElementalTactics
{
    internal sealed class BaseResources
    {
        public const int DropLayer = 31;
        private const float FallSeconds = .38f;
        private readonly BaseVisuals visuals;
        private readonly Transform root;
        private readonly float scale;
        private readonly Dictionary<Collider, BaseFeature> features = new();
        private readonly Dictionary<Collider, Collider> treeTargets = new();
        private readonly Dictionary<string, int> featureHealth = new();
        private readonly Dictionary<string, DropModel> drops = new();
        private readonly Dictionary<Collider, DropModel> dropTargets = new();
        private readonly HashSet<string> visibleDrops = new();
        private readonly List<string> removedDrops = new();
        private bool hasSnapshot;

        private sealed class DropModel
        {
            public Collider Target { get; }
            public Transform Visual { get; }
            public Transform Root => Visual.parent;
            public BaseDrop Drop { get; set; }
            public double LandAt { get; set; }

            public DropModel(Collider target, Transform visual, double landAt)
            {
                Target = target;
                Visual = visual;
                LandAt = landAt;
            }
        }

        public BaseResources(BaseVisuals visuals, Transform parent, float scale, BaseFeature[] definitions)
        {
            this.visuals = visuals;
            this.scale = scale;
            root = BaseVisuals.Group("Ресурсы участка", parent, Vector3.zero).transform;
            foreach (var feature in definitions ?? Array.Empty<BaseFeature>())
            {
                var model = CellModel(feature.name, feature.position);
                var collision = model.AddComponent<BoxCollider>();
                collision.center = Vector3.one * .5f;
                collision.size = Vector3.one;
                switch (feature.kind)
                {
                    case "tree":
                        Oak(model.transform);
                        foreach (var part in model.GetComponentsInChildren<MeshFilter>())
                            treeTargets.Add(SelectableBox(part.gameObject, part.sharedMesh.bounds), collision);
                        break;
                    case "stone": Stone(model.transform); break;
                    case "water":
                        collision.isTrigger = true;
                        collision.center = new Vector3(.5f, .09f, .5f);
                        collision.size = new Vector3(1f, .18f, 1f);
                        Water(model.transform);
                        break;
                }
                features.Add(collision, feature);
            }
        }

        public void Show(BaseSnapshot snapshot, HashSet<Vector3Int> occupied, long now)
        {
            featureHealth.Clear();
            foreach (var entry in snapshot.features ?? Array.Empty<BaseFeatureState>())
                featureHealth[entry.id] = entry.hp;
            foreach (var entry in features)
            {
                var feature = entry.Value;
                var alive = feature.kind == "water" || featureHealth.GetValueOrDefault(feature.id, feature.maxHp) > 0;
                entry.Key.gameObject.SetActive(alive && !occupied.Contains(feature.position.Vector));
            }

            visibleDrops.Clear();
            foreach (var drop in snapshot.drops ?? Array.Empty<BaseDrop>())
            {
                if (drop.expiresAt <= now) continue;
                visibleDrops.Add(drop.id);
                if (!drops.TryGetValue(drop.id, out var model))
                {
                    model = CreateDrop(drop);
                    drops.Add(drop.id, model);
                    dropTargets.Add(model.Target, model);
                }
                model.Root.localPosition = (Vector3)drop.position.Vector * scale;
                model.Drop = drop;
            }
            removedDrops.Clear();
            foreach (var id in drops.Keys)
                if (!visibleDrops.Contains(id)) removedDrops.Add(id);
            foreach (var id in removedDrops) RemoveDrop(id);
            hasSnapshot = true;
        }

        public void UpdateDrops(long now)
        {
            var time = Time.unscaledTimeAsDouble;
            var moved = false;
            removedDrops.Clear();
            foreach (var model in drops.Values)
            {
                if (model.Drop.expiresAt <= now) removedDrops.Add(model.Drop.id);
                else if (model.LandAt > 0f)
                {
                    var remaining = Mathf.Clamp01((float)((model.LandAt - time) / FallSeconds));
                    var fallen = 1f - remaining;
                    model.Visual.localPosition = Vector3.up * (.94f * (1f - fallen * fallen));
                    moved = true;
                    if (remaining <= 0f) model.LandAt = 0f;
                }
            }
            foreach (var id in removedDrops) RemoveDrop(id);
            if (moved) Physics.SyncTransforms();
        }

        public bool Occupies(Vector3Int cell)
        {
            if (HasFeature(cell)) return true;
            foreach (var model in drops.Values)
                if (model.Drop.position.Vector == cell) return true;
            return false;
        }

        public bool HasFeature(Vector3Int cell)
        {
            foreach (var entry in features)
                if (entry.Key.gameObject.activeSelf && entry.Value.position.Vector == cell) return true;
            return false;
        }

        public bool FeatureAt(Collider collision, out BaseFeature feature, out Transform model)
        {
            if (treeTargets.TryGetValue(collision, out var trunk)) collision = trunk;
            model = collision.transform;
            return features.TryGetValue(collision, out feature);
        }

        public bool DropAt(Collider collision, out BaseDrop drop, out Transform visual)
        {
            dropTargets.TryGetValue(collision, out var model);
            drop = model?.Drop;
            visual = model?.Visual;
            return drop != null;
        }

        private void RemoveDrop(string id)
        {
            var model = drops[id];
            model.Root.gameObject.SetActive(false);
            Object.Destroy(model.Root.gameObject);
            dropTargets.Remove(model.Target);
            drops.Remove(id);
        }

        private GameObject CellModel(string name, Cell cell)
        {
            var model = BaseVisuals.Group(name, root, (Vector3)cell.Vector * scale);
            model.transform.localScale = Vector3.one * scale;
            return model;
        }

        private DropModel CreateDrop(BaseDrop drop)
        {
            var model = CellModel("Предмет на земле", drop.position);
            model.layer = DropLayer;
            var visual = BaseVisuals.Group("Содержимое", model.transform, hasSnapshot ? Vector3.up * .94f : Vector3.zero);
            var rock = drop.itemId == "flint";
            var color = rock ? new Color(.49f, .59f, .68f) : new Color(.63f, .38f, .17f);
            BaseVisuals.Part("Предмет", visual.transform, rock ? visuals.Rock : visuals.Cylinder,
                visuals.Paint(rock ? "drop-flint" : "drop-wood", color),
                new Vector3(.5f, rock ? .19f : .23f, .5f), new Vector3(.47f, .35f, .43f),
                Quaternion.Euler(rock ? 7f : 71f, 31f, -17f));
            BaseVisuals.Part("Блик", visual.transform, visuals.Rock,
                visuals.Paint("drop-glint", new Color(.96f, .74f, .36f)),
                new Vector3(.5f, .53f, .5f), new Vector3(.13f, .21f, .13f), Quaternion.Euler(0f, 35f, 18f));
            var collision = SelectableBox(visual, new Bounds(new Vector3(.5f, .34f, .5f), new Vector3(.82f, .65f, .82f)));
            return new DropModel(collision, visual.transform, hasSnapshot ? Time.unscaledTimeAsDouble + FallSeconds : 0f);
        }

        private static BoxCollider SelectableBox(GameObject model, Bounds bounds)
        {
            var collision = model.AddComponent<BoxCollider>();
            collision.isTrigger = true;
            collision.center = bounds.center;
            collision.size = bounds.size;
            return collision;
        }

        private void Oak(Transform model)
        {
            var bark = visuals.Paint("oak-bark", new Color(.37f, .24f, .15f));
            var shade = visuals.Paint("oak-leaf", new Color(.28f, .50f, .24f));
            var sun = visuals.Paint("oak-tip", new Color(.43f, .58f, .26f));
            BaseVisuals.Part("Ствол", model, visuals.Cylinder, bark,
                new Vector3(.5f, .85f, .5f), new Vector3(.26f, 1.7f, .28f), Quaternion.Euler(-5f, 0f, 5f));
            BaseVisuals.Part("Ветвь", model, visuals.Cylinder, bark,
                new Vector3(.73f, 1.31f, .5f), new Vector3(.13f, .83f, .15f), Quaternion.Euler(3f, 0f, -36f));
            BaseVisuals.Part("Крона", model, visuals.Rock, shade,
                new Vector3(.30f, 1.9f, .55f), new Vector3(1.34f, 1.28f, 1.27f), Quaternion.Euler(-8f, 38f, -9f));
            BaseVisuals.Part("Листва", model, visuals.Rock, sun,
                new Vector3(.86f, 2.12f, .41f), new Vector3(1.36f, 1.16f, 1.33f), Quaternion.Euler(12f, -32f, 18f));
            BaseVisuals.Part("Верхушка", model, visuals.Rock, shade,
                new Vector3(.53f, 2.58f, .60f), new Vector3(1.17f, 1.04f, 1.18f), Quaternion.Euler(-10f, 7f, -15f));
        }

        private void Stone(Transform model)
        {
            var gray = visuals.Paint("resource-stone", new Color(.49f, .56f, .58f));
            var dark = visuals.Paint("resource-stone-dark", new Color(.38f, .45f, .48f));
            BaseVisuals.Part("Камень", model, visuals.Rock, gray, new Vector3(.54f, .32f, .47f),
                new Vector3(.83f, .72f, .94f), Quaternion.Euler(-13f, 18f, -15f));
            BaseVisuals.Part("Скол", model, visuals.Rock, dark, new Vector3(.25f, .18f, .65f),
                new Vector3(.44f, .37f, .46f), Quaternion.Euler(11f, -32f, -17f));
        }

        private void Water(Transform model)
        {
            var blue = visuals.Paint("resource-water", new Color(.18f, .57f, .67f, .73f));
            blue.SetOverrideTag("RenderType", "Transparent");
            blue.SetFloat("_Mode", 3);
            blue.SetInt("_SrcBlend", (int)BlendMode.One);
            blue.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
            blue.SetInt("_ZWrite", 0);
            blue.EnableKeyword("_ALPHAPREMULTIPLY_ON");
            blue.renderQueue = (int)RenderQueue.Transparent;
            blue.SetFloat("_Glossiness", .7f);
            var water = BaseVisuals.Part("Родник", model, visuals.Cylinder, blue, new Vector3(.5f, .09f, .5f),
                new Vector3(.94f, .16f, .94f));
            water.GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
            var glow = visuals.Paint("source-ripple", new Color(.56f, .76f, .77f));
            BaseVisuals.Part("Отблеск", model, visuals.Rock, glow, new Vector3(.55f, .174f, .43f),
                new Vector3(.43f, .012f, .06f), Quaternion.Euler(0f, 13f, 0f));
        }
    }
}
