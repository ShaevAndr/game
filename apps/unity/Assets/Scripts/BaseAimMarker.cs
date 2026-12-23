using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

namespace ElementalTactics
{
    internal sealed class BaseAimMarker : IDisposable
    {
        private static readonly int[] BoxPath = { 0, 1, 2, 3, 0, 4, 5, 1, 5, 6, 2, 6, 7, 3, 7, 4 };
        private static readonly Color PlacementColor = new(.52f, 1f, .84f, .85f);
        private static readonly Color TargetColor = new(1f, .83f, .44f, .95f);
        private readonly Material material;
        private readonly LineRenderer box;
        private readonly LineRenderer face;
        private readonly Vector3[] corners = new Vector3[8];
        private readonly List<Renderer> targetRenderers = new();
        private readonly float scale;
        private Transform target;

        public BaseAimMarker(Transform parent, float scale)
        {
            this.scale = scale;
            material = new Material(Resources.Load<Shader>("BaseAimOutline"));
            box = Line("Контур цели", parent, BoxPath.Length, scale * .024f);
            face = Line("Грань установки", parent, 4, scale * .035f);
            face.loop = true;
        }

        public void Placement(Vector3Int cell, Vector3 normal)
        {
            var center = ((Vector3)cell + Vector3.one * .5f) * scale;
            DrawBox(new Bounds(center, Vector3.one * (scale * .98f)), PlacementColor);
            var faceCenter = center - normal * (scale * .492f);
            var across = (Mathf.Abs(normal.y) > .5f ? Vector3.right : Vector3.Cross(normal, Vector3.up)) * (scale * .47f);
            var along = Vector3.Cross(normal, across);
            face.SetPosition(0, faceCenter - across - along);
            face.SetPosition(1, faceCenter + across - along);
            face.SetPosition(2, faceCenter + across + along);
            face.SetPosition(3, faceCenter - across + along);
            face.startColor = face.endColor = PlacementColor;
            face.enabled = true;
        }

        public void Target(Transform model)
        {
            if (model == null)
            {
                Hide();
                return;
            }
            if (target != model)
            {
                target = model;
                model.GetComponentsInChildren(targetRenderers);
            }
            face.enabled = false;
            if (targetRenderers.Count == 0)
            {
                box.enabled = false;
                return;
            }
            var bounds = targetRenderers[0].bounds;
            for (var index = 1; index < targetRenderers.Count; index++)
                bounds.Encapsulate(targetRenderers[index].bounds);
            bounds.Expand(scale * .035f);
            DrawBox(bounds, TargetColor);
        }

        public void Hide()
        {
            box.enabled = face.enabled = false;
        }

        public void CellTarget(Vector3Int cell)
        {
            face.enabled = false;
            var center = ((Vector3)cell + Vector3.one * .5f) * scale;
            DrawBox(new Bounds(center, Vector3.one * (scale * 1.025f)), TargetColor);
        }

        private void DrawBox(Bounds bounds, Color color)
        {
            var min = bounds.min;
            var max = bounds.max;
            corners[0] = min;
            corners[1] = new Vector3(max.x, min.y, min.z);
            corners[2] = new Vector3(max.x, min.y, max.z);
            corners[3] = new Vector3(min.x, min.y, max.z);
            corners[4] = new Vector3(min.x, max.y, min.z);
            corners[5] = new Vector3(max.x, max.y, min.z);
            corners[6] = max;
            corners[7] = new Vector3(min.x, max.y, max.z);
            for (var index = 0; index < BoxPath.Length; index++)
                box.SetPosition(index, corners[BoxPath[index]]);
            box.startColor = box.endColor = color;
            box.enabled = true;
        }

        private LineRenderer Line(string name, Transform parent, int pointCount, float width)
        {
            var line = new GameObject(name).AddComponent<LineRenderer>();
            line.transform.SetParent(parent, false);
            line.sharedMaterial = material;
            line.useWorldSpace = true;
            line.positionCount = pointCount;
            line.startWidth = line.endWidth = width;
            line.shadowCastingMode = ShadowCastingMode.Off;
            line.receiveShadows = false;
            line.enabled = false;
            return line;
        }

        public void Dispose() => Object.Destroy(material);
    }
}
