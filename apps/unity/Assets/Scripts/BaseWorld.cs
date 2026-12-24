using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace ElementalTactics
{
    internal sealed class BaseVoxel : MonoBehaviour
    {
        public PlacedObject Object { get; set; }
    }

    internal readonly struct BaseAim
    {
        public readonly RaycastHit Hit;
        public readonly PlacedObject Object;
        public readonly BaseFeature Feature;
        public readonly BaseDrop Drop;
        public readonly TerrainMaterial Terrain;
        public readonly Vector3Int TerrainCell;
        public readonly Transform Model;
        public readonly bool BuildSurface;
        public Vector3Int SourceCell => Object != null ? Object.position.Vector : TerrainCell;

        public BaseAim(RaycastHit hit, PlacedObject placed = null, BaseFeature feature = null,
            BaseDrop drop = null, Transform model = null, bool buildSurface = false,
            TerrainMaterial terrain = null, Vector3Int terrainCell = default)
        {
            Hit = hit;
            Object = placed;
            Feature = feature;
            Drop = drop;
            Terrain = terrain;
            TerrainCell = terrainCell;
            Model = model;
            BuildSurface = buildSurface;
        }
    }

    internal sealed partial class BaseWorld : MonoBehaviour
    {
        private const int TargetLayers = Physics.DefaultRaycastLayers;
        private readonly Dictionary<Vector3Int, BaseVoxel> voxels = new();
        private readonly Dictionary<string, BuildOption> builds = new();
        private readonly Dictionary<string, Material> materials = new();
        private readonly HashSet<Vector3Int> visibleCells = new();
        private readonly List<Vector3Int> removed = new();
        private SceneConfig config;
        private CharacterController player;
        private Camera view;
        private Material surface;
        private Material sky;
        private BaseTerrain terrain;
        private BaseVisuals visuals;
        private BaseResources resources;
        private BaseHeldItem held;
        private BaseAimMarker aimMarker;
        private Light diggingLight;
        private bool previousFog;
        private FogMode previousFogMode;
        private Color previousFogColor;
        private float previousFogStart, previousFogEnd;
        private AmbientMode previousAmbientMode;
        private Color previousAmbientLight;
        private float pitch;
        private float speedY;

        private float Scale => config.plot.blockSizeMeters;
        public float DepthMeters => Mathf.Max(0f, config.plot.spawn.y * Scale - player.transform.position.y);

        public void Open(SceneConfig scene)
        {
            config = scene;
            pitch = scene.IsSeasonal ? 4f : 12f;
            foreach (var build in scene.builds) builds.Add(build.kind, build);
            surface = Resources.Load<Material>("BaseSurface");
            visuals = new BaseVisuals(Paint);
            var size = scene.plot.size.Vector;
            terrain = new BaseTerrain(transform, scene, visuals);
            aimMarker = new BaseAimMarker(transform, Scale);
            _ = new BaseLandscape(visuals, transform, new Vector2(size.x, size.z) * Scale, Scale);
            resources = new BaseResources(visuals, transform, Scale, scene.features);
            var light = new GameObject("Солнце", typeof(Light)).GetComponent<Light>();
            light.transform.SetParent(transform);
            light.transform.rotation = Quaternion.Euler(42f, -32f, 0f);
            light.type = LightType.Directional;
            light.color = new Color(1f, .91f, .77f);
            light.intensity = 1.10f;
            light.shadows = LightShadows.Soft;
            light.shadowStrength = .69f;

            var avatar = new GameObject("Герой");
            avatar.transform.SetParent(transform, false);
            avatar.transform.position = scene.plot.spawn.Vector * Scale + Vector3.up * .01f;
            player = avatar.AddComponent<CharacterController>();
            player.height = scene.movement.heightMeters;
            player.radius = scene.movement.widthMeters * .5f;
            player.center = Vector3.up * player.height * .5f;
            player.skinWidth = .015f;
            player.stepOffset = scene.movement.stepMeters;
            player.minMoveDistance = 0f;
            avatar.layer = 2;

            view = new GameObject("Вид героя", typeof(Camera)).GetComponent<Camera>();
            view.transform.SetParent(avatar.transform, false);
            view.transform.localPosition = Vector3.up * player.height * .9f;
            view.transform.localRotation = Quaternion.Euler(pitch, 0f, 0f);
            view.nearClipPlane = .03f;
            view.farClipPlane = Mathf.Max(115f, size.z * Scale + 96f);
            view.cullingMask &= ~(1 << BaseMenuPreviews.PreviewLayer);
            Atmosphere();
            held = new BaseHeldItem(view, visuals);
            diggingLight = BaseVisuals.Group("Свет под землёй", avatar.transform, Vector3.up * (player.height * .8f))
                .AddComponent<Light>();
            diggingLight.type = LightType.Point;
            diggingLight.range = 5f;
            diggingLight.intensity = .85f;
            diggingLight.color = new Color(1f, .88f, .72f);
            diggingLight.enabled = false;

            // Edge colliders close the plot without obstructing the view.
            var wallHeight = (size.y - scene.plot.minY) * Scale;
            var wallCenter = (size.y + scene.plot.minY) * Scale * .5f;
            foreach (var side in new[] { -1, 1 })
            {
                var x = (side < 0 ? 0f : size.x) * Scale + side * .25f;
                var z = (side < 0 ? 0f : size.z) * Scale + side * .25f;
                Edge(new Vector3(x, wallCenter, size.z * Scale * .5f),
                    new Vector3(.5f, wallHeight, size.z * Scale + 1f));
                Edge(new Vector3(size.x * Scale * .5f, wallCenter, z),
                    new Vector3(size.x * Scale + 1f, wallHeight, .5f));
            }
        }

        private void Atmosphere()
        {
            previousFog = RenderSettings.fog;
            previousFogMode = RenderSettings.fogMode;
            previousFogColor = RenderSettings.fogColor;
            previousFogStart = RenderSettings.fogStartDistance;
            previousFogEnd = RenderSettings.fogEndDistance;
            previousAmbientMode = RenderSettings.ambientMode;
            previousAmbientLight = RenderSettings.ambientLight;
            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(.42f, .48f, .53f);
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.Linear;
            RenderSettings.fogColor = new Color(.68f, .77f, .78f);
            RenderSettings.fogStartDistance = 32f;
            RenderSettings.fogEndDistance = view.farClipPlane - 8f;
            view.backgroundColor = RenderSettings.fogColor;
            view.clearFlags = CameraClearFlags.SolidColor;
            var shader = Shader.Find("Skybox/Procedural");
            if (shader == null) return;
            sky = new Material(shader);
            sky.SetColor("_SkyTint", new Color(.5f, .61f, .73f));
            sky.SetColor("_GroundColor", new Color(.68f, .73f, .72f));
            sky.SetFloat("_AtmosphereThickness", .82f);
            sky.SetFloat("_Exposure", 1.06f);
            sky.SetFloat("_SunSize", .027f);
            view.gameObject.AddComponent<Skybox>().material = sky;
            view.clearFlags = CameraClearFlags.Skybox;
        }

        private void Edge(Vector3 position, Vector3 size)
        {
            var edge = new GameObject("Граница", typeof(BoxCollider));
            edge.transform.SetParent(transform, false);
            edge.transform.position = position;
            edge.GetComponent<BoxCollider>().size = size;
            edge.layer = 2;
        }

        public void Move(Vector2 movement, Vector2 turn, bool jump, float dt)
        {
            player.transform.Rotate(0f, turn.x, 0f);
            pitch = Mathf.Clamp(pitch - turn.y, -79f, 79f);
            view.transform.localRotation = Quaternion.Euler(pitch, 0f, 0f);
            held.Position();
            if (player.isGrounded) speedY = jump ? config.movement.jumpMeters : -.5f;
            speedY -= config.movement.gravityMeters * dt;
            var walking = player.transform.TransformDirection(new Vector3(movement.x, 0f, movement.y));
            var hit = player.Move((walking * config.movement.speedMeters + Vector3.up * speedY) * dt);
            if ((hit & CollisionFlags.Above) != 0) speedY = Mathf.Min(0f, speedY);
            diggingLight.enabled = view.transform.position.y < (config.IsSeasonal ? config.plot.spawn.y : 1f) * Scale;
        }

        public Point Feet()
        {
            var p = player.transform.position / Scale;
            if (player.isGrounded && Mathf.Abs(Mathf.Round(p.y) - p.y) <= player.skinWidth / Scale + .002f)
                p.y = Mathf.Max(p.y, Mathf.Round(p.y));
            return new Point(p);
        }

        public BaseAim Aim(Vector2? cursor)
        {
            var direction = cursor.HasValue
                ? view.ScreenPointToRay(cursor.Value).direction : view.transform.forward;
            if (!Physics.Raycast(view.transform.position, direction, out var hit,
                config.movement.reachMeters, TargetLayers, QueryTriggerInteraction.Collide)) return default;

            if (resources.DropAt(hit.collider, out var drop, out var dropModel))
                return new BaseAim(hit, drop: drop, model: dropModel);
            if (resources.FeatureAt(hit.collider, out var feature, out var featureModel))
                return new BaseAim(hit, feature: feature, model: featureModel);
            if (terrain.HitCell(hit, out var terrainCell))
            {
                var block = terrain.At(terrainCell);
                return new BaseAim(hit, buildSurface: !block.IsPassable && (config.IsSeasonal || block.kind != "treasure"),
                    terrain: block, terrainCell: terrainCell);
            }
            var voxel = hit.collider.GetComponentInParent<BaseVoxel>();
            return new BaseAim(hit, placed: voxel?.Object, model: voxel?.transform, buildSurface: IsSupport(voxel));
        }

        public bool CanPlace(BaseAim aim, string kind, out Vector3Int cell)
        {
            cell = default;
            if (!aim.BuildSurface) return false;
            var normal = Vector3Int.RoundToInt(aim.Hit.normal);
            if (normal.sqrMagnitude != 1) return false;
            cell = aim.SourceCell + normal;
            var size = config.plot.size.Vector;
            if (cell.x < 0 || cell.y < config.plot.minY || cell.z < 0 || cell.x >= size.x || cell.y >= size.y || cell.z >= size.z
                || terrain.At(cell) != null || voxels.ContainsKey(cell) || resources.Occupies(cell)) return false;

            var spawnY = config.plot.spawn.y;
            if (cell.y >= spawnY - 1f && cell.y <= spawnY + 3f && Entrance(cell)) return false;
            var below = cell + Vector3Int.down;
            var foundation = terrain.At(below);
            if (config.IsSeasonal)
            {
                if (!InReach(new Cell(cell)) || !CanSeeCell(aim.SourceCell) || !CanSeeCell(cell)) return false;
                if (kind == "herb" && foundation?.generation?.role != "surface") return false;
            }
            else if (kind == "herb") return cell.y == 1 && foundation?.kind == "grass";
            if (kind == "chest" && !IsSupport(foundation) && !IsSupport(voxels.GetValueOrDefault(below))) return false;

            var feet = Feet().Vector * Scale;
            var height = config.movement.heightMeters;
            var width = config.movement.widthMeters;
            var body = new Bounds(feet + Vector3.up * (height * .5f), new Vector3(width, height, width));
            var destination = new Bounds(((Vector3)cell + Vector3.one * .5f) * Scale, Vector3.one * (Scale - .0001f));
            return !body.Intersects(destination);
        }

        public bool IsChestSupport(PlacedObject target) =>
            voxels.GetValueOrDefault(target.position.Vector + Vector3Int.up)?.Object.kind == "chest";

        public int TerrainHp(BaseAim aim) => terrain.Hp(aim.TerrainCell, aim.Terrain);

        public string TerrainProtection(BaseAim aim)
        {
            if (aim.Terrain.kind == "bedrock") return "неразрушимо";
            var cell = aim.TerrainCell;
            if (cell.y == config.plot.spawn.y - 1f && Entrance(cell)) return "защищённый вход";
            if (config.IsSeasonal) return "";
            var above = cell + Vector3Int.up;
            if (voxels.GetValueOrDefault(above)?.Object.kind is "chest" or "herb" ||
                resources.HasFeature(above) || terrain.At(above)?.kind == "treasure") return "служит опорой";
            return "";
        }

        private bool Entrance(Vector3Int cell)
        {
            var spawn = config.plot.spawn.Vector;
            return Mathf.Abs(cell.x + .5f - spawn.x) <= 1f && Mathf.Abs(cell.z + .5f - spawn.z) <= 1f;
        }

        public bool InReach(Cell cell)
        {
            var bounds = new Bounds(((Vector3)cell.Vector + Vector3.one * .5f) * Scale, Vector3.one * Scale);
            var eye = Feet().Vector * Scale + Vector3.up * (config.movement.heightMeters * .9f);
            return bounds.SqrDistance(eye) <= config.movement.reachMeters * config.movement.reachMeters;
        }

        private bool CanSeeCell(Vector3Int cell)
        {
            var eye = view.transform.position;
            var offset = ((Vector3)cell + Vector3.one * .5f) * Scale - eye;
            if (!Physics.Raycast(eye, offset.normalized, out var hit, offset.magnitude,
                TargetLayers, QueryTriggerInteraction.Ignore)) return true;
            if (terrain.HitCell(hit, out var hitCell)) return hitCell == cell;
            return hit.collider.GetComponentInParent<BaseVoxel>()?.Object.position.Vector == cell;
        }

        private bool IsSupport(TerrainMaterial material) => material != null && (config.IsSeasonal
            ? !material.IsPassable : material.kind != "treasure");

        private bool IsSupport(BaseVoxel voxel) => BuildOption.IsBlock(voxel?.Object.kind)
            || (config.IsSeasonal && voxel?.Object.kind == "chest");

        public void Highlight(BaseAim aim, bool placement, Vector3Int cell)
        {
            if (placement) aimMarker.Placement(cell, aim.Hit.normal);
            else if (aim.Terrain != null || (config.IsSeasonal && aim.Object != null && aim.BuildSurface))
                aimMarker.CellTarget(aim.SourceCell);
            else aimMarker.Target(aim.Model);
        }

        public void ClearHighlight() => aimMarker.Hide();
        public void SetHeld(string itemId, string kind, string toolClassId, Color? blockColor) =>
            held.Set(itemId, kind, toolClassId, blockColor);

        public void UpdateDrops(long now) => resources.UpdateDrops(now);

        public void Show(BaseSnapshot snapshot, long now)
        {
            terrain.Show(snapshot.terrainChanges);
            visibleCells.Clear();
            foreach (var entry in snapshot.objects)
            {
                var cell = entry.position.Vector;
                visibleCells.Add(cell);
                if (voxels.TryGetValue(cell, out var current) && current.Object.kind == entry.kind)
                {
                    current.Object = entry;
                    continue;
                }
                if (current != null) Hide(current);
                voxels[cell] = CreateVoxel(entry);
            }
            removed.Clear();
            foreach (var pair in voxels)
            {
                if (visibleCells.Contains(pair.Key)) continue;
                Hide(pair.Value);
                removed.Add(pair.Key);
            }
            foreach (var cell in removed) voxels.Remove(cell);
            resources.Show(snapshot, visibleCells, now);
            UpdateHerbs(now);
            Physics.SyncTransforms();
        }

        public void UpdateHerbs(long now)
        {
            foreach (var pair in voxels)
            {
                var voxel = pair.Value;
                if (voxel.Object.kind != "herb") continue;
                var ripe = voxel.Object.readyAt <= now;
                voxel.transform.localScale = Vector3.one * Scale * (ripe ? 1f : .68f);
            }
        }

        private BaseVoxel CreateVoxel(PlacedObject entry)
        {
            var model = new GameObject(entry.kind);
            model.transform.SetParent(transform, false);
            model.transform.localPosition = (Vector3)entry.position.Vector * Scale;
            model.transform.localScale = Vector3.one * Scale;
            var voxel = model.AddComponent<BaseVoxel>();
            voxel.Object = entry;

            if (entry.kind == "chest")
            {
                Cube("Корпус", model.transform, new Vector3(.5f, .33f, .5f), new Vector3(.96f, .66f, .92f),
                    Paint("chest", new Color(.47f, .26f, .13f)));
                Cube("Крышка", model.transform, new Vector3(.5f, .7f, .5f), new Vector3(.98f, .12f, .94f),
                    Paint("lid", new Color(.63f, .38f, .19f)));
                Cube("Замок", model.transform, new Vector3(.5f, .62f, .02f), new Vector3(.15f, .2f, .06f),
                    Paint("metal", new Color(.77f, .64f, .35f))).GetComponent<Collider>().enabled = false;
                Box(model, Vector3.one * .5f, Vector3.one, false);
            }
            else if (entry.kind == "herb")
            {
                for (var index = 0; index < 3; index++)
                {
                    var leaf = Cube("Лист", model.transform, new Vector3(.54f, .29f, .54f), new Vector3(.13f, .57f, .19f),
                        Paint("herb", new Color(.37f, .64f, .29f)));
                    leaf.transform.localRotation = Quaternion.Euler(0f, index * 120f, 29f);
                    leaf.GetComponent<Collider>().enabled = false;
                }
                Box(model, new Vector3(.5f, .34f, .5f), new Vector3(.8f, .68f, .8f), true);
            }
            else
            {
                var build = builds.GetValueOrDefault(entry.kind);
                var material = build?.BlockColor is { } color
                    ? Paint("build-" + entry.kind, color)
                    : entry.kind == "masonry" ? Paint("stone", new Color(.49f, .54f, .57f))
                    : Paint("wood", new Color(.62f, .43f, .25f));
                Cube("Блок", model.transform, Vector3.one * .5f, Vector3.one, material);
            }
            return voxel;
        }

        private static void Box(GameObject model, Vector3 center, Vector3 size, bool trigger)
        {
            var box = model.AddComponent<BoxCollider>();
            box.center = center;
            box.size = size;
            box.isTrigger = trigger;
        }

        private static GameObject Cube(string name, Transform parent, Vector3 position, Vector3 size, Material material)
        {
            var cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.name = name;
            cube.transform.SetParent(parent, false);
            cube.transform.localPosition = position;
            cube.transform.localScale = size;
            cube.GetComponent<MeshRenderer>().sharedMaterial = material;
            return cube;
        }

        private Material Paint(string key, Color color)
        {
            if (materials.TryGetValue(key, out var material)) return material;
            material = surface != null ? new Material(surface) : new Material(Shader.Find("Standard"));
            material.color = color;
            material.enableInstancing = true;
            materials.Add(key, material);
            return material;
        }

        private static void Hide(BaseVoxel voxel)
        {
            voxel.gameObject.SetActive(false);
            Destroy(voxel.gameObject);
        }

        private void OnDestroy()
        {
            aimMarker?.Dispose();
            terrain?.Dispose();
            if (visuals != null)
            {
                RenderSettings.fog = previousFog;
                RenderSettings.fogMode = previousFogMode;
                RenderSettings.fogColor = previousFogColor;
                RenderSettings.fogStartDistance = previousFogStart;
                RenderSettings.fogEndDistance = previousFogEnd;
                RenderSettings.ambientMode = previousAmbientMode;
                RenderSettings.ambientLight = previousAmbientLight;
                visuals.Dispose();
            }
            foreach (var material in materials.Values) Destroy(material);
            if (sky != null) Destroy(sky);
        }
    }
}
