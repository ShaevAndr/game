using System.Collections.Generic;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed class BaseVoxel : MonoBehaviour
    {
        public PlacedObject Object { get; set; }
    }

    internal sealed class BaseWorld : MonoBehaviour
    {
        private readonly Dictionary<Vector3Int, BaseVoxel> voxels = new();
        private readonly Dictionary<string, Material> materials = new();
        private readonly HashSet<Vector3Int> visibleCells = new();
        private readonly List<Vector3Int> removed = new();
        private SceneConfig config;
        private CharacterController player;
        private Camera view;
        private Material surface;
        private Texture2D groundTiles;
        private float pitch = 55f;
        private float speedY;

        private float Scale => config.plot.blockSizeMeters;

        public void Open(SceneConfig scene)
        {
            config = scene;
            surface = Resources.Load<Material>("BaseSurface");
            var size = scene.plot.size.Vector;
            var grass = Paint("ground", new Color(.37f, .49f, .31f));
            groundTiles = MakeGroundTiles();
            grass.mainTexture = groundTiles;
            grass.mainTextureScale = new Vector2(size.x, size.z);
            var ground = Cube("Участок", transform, new Vector3(size.x, 1, size.z) * (.5f * Scale),
                new Vector3(size.x, 1, size.z) * Scale, grass);
            // The camera clears to the same horizon color on both player targets.
            var light = new GameObject("Солнце", typeof(Light)).GetComponent<Light>();
            light.transform.SetParent(transform);
            light.transform.rotation = Quaternion.Euler(43f, -35f, 0f);
            light.type = LightType.Directional;
            light.color = new Color(1f, .88f, .73f);
            light.intensity = 1.15f;
            RenderSettings.ambientLight = new Color(.42f, .48f, .53f);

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
            view.clearFlags = CameraClearFlags.SolidColor;
            view.backgroundColor = new Color(.65f, .74f, .77f);
            view.nearClipPlane = .03f;
            view.farClipPlane = 110f;

            // Edge colliders close the plot without obstructing the view.
            foreach (var side in new[] { -1, 1 })
            {
                var x = (side < 0 ? 0f : size.x) * Scale + side * .25f;
                var z = (side < 0 ? 0f : size.z) * Scale + side * .25f;
                Edge(new Vector3(x, size.y * Scale * .5f, ground.transform.position.z),
                    new Vector3(.5f, size.y * Scale, size.z * Scale + 1f));
                Edge(new Vector3(ground.transform.position.x, size.y * Scale * .5f, z),
                    new Vector3(size.x * Scale + 1f, size.y * Scale, .5f));
            }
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
            if (player.isGrounded) speedY = jump ? config.movement.jumpMeters : -.5f;
            speedY -= config.movement.gravityMeters * dt;
            var walking = player.transform.TransformDirection(new Vector3(movement.x, 0f, movement.y));
            var hit = player.Move((walking * config.movement.speedMeters + Vector3.up * speedY) * dt);
            if ((hit & CollisionFlags.Above) != 0) speedY = Mathf.Min(0f, speedY);
        }

        public Point Feet()
        {
            var p = player.transform.position / Scale;
            if (player.isGrounded && Mathf.Abs(Mathf.Round(p.y) - p.y) <= player.skinWidth / Scale + .002f)
                p.y = Mathf.Max(p.y, Mathf.Round(p.y));
            return new Point(p);
        }

        public bool Aim(bool placement, out Vector3Int cell, out PlacedObject target)
        {
            cell = default;
            target = null;
            var ray = new Ray(view.transform.position, view.transform.forward);
            if (!Physics.Raycast(ray, out var hit, config.movement.reachMeters, ~(1 << 2), QueryTriggerInteraction.Collide))
                return false;
            target = hit.collider.GetComponentInParent<BaseVoxel>()?.Object;
            if (!placement && target != null)
            {
                cell = target.position.Vector;
                return true;
            }
            if (!placement) return false;

            if (target != null)
            {
                // Chest and herb meshes occupy part of their voxel.
                cell = target.position.Vector + Vector3Int.RoundToInt(hit.normal);
            }
            else
            {
                cell = Vector3Int.FloorToInt((hit.point + hit.normal * .001f) / Scale);
            }
            var size = config.plot.size.Vector;
            return cell.x >= 0 && cell.y > 0 && cell.z >= 0 &&
                cell.x < size.x && cell.y < size.y && cell.z < size.z;
        }

        public void Show(BaseSnapshot snapshot, long now)
        {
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
                var masonry = entry.kind == "masonry";
                Cube("Блок", model.transform, Vector3.one * .5f, Vector3.one, masonry
                    ? Paint("stone", new Color(.49f, .54f, .57f))
                    : Paint("wood", new Color(.62f, .43f, .25f)));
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

        private static Texture2D MakeGroundTiles()
        {
            const int pixels = 32;
            var tile = new Texture2D(pixels, pixels, TextureFormat.RGBA32, true);
            var colors = new Color32[pixels * pixels];
            for (var y = 0; y < pixels; y++)
            for (var x = 0; x < pixels; x++)
            {
                var grain = (x * 13 + y * 31 + x * y * 7) % 17;
                var value = (byte)(x == 0 || y == 0 ? 168 : 208 + grain);
                colors[y * pixels + x] = new Color32(value, value, value, 255);
            }
            tile.wrapMode = TextureWrapMode.Repeat;
            tile.SetPixels32(colors);
            tile.Apply();
            return tile;
        }

        private static void Hide(BaseVoxel voxel)
        {
            voxel.gameObject.SetActive(false);
            Destroy(voxel.gameObject);
        }

        private void OnDestroy()
        {
            foreach (var material in materials.Values) Destroy(material);
            if (groundTiles != null) Destroy(groundTiles);
        }
    }
}
