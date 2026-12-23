using System.Collections.Generic;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed class BaseHeldItem
    {
        private const int HeldLayer = 30;
        private readonly BaseItemModels itemModels;
        private readonly Camera camera;
        private readonly Transform model;
        private readonly Dictionary<string, GameObject> models = new();
        private GameObject selected;

        public BaseHeldItem(Camera view, BaseVisuals visuals)
        {
            itemModels = new BaseItemModels(visuals);
            var overlay = BaseVisuals.Group("Камера предмета в руках", view.transform, Vector3.zero);
            overlay.layer = HeldLayer;
            camera = overlay.AddComponent<Camera>();
            camera.CopyFrom(view);
            camera.clearFlags = CameraClearFlags.Depth;
            camera.cullingMask = 1 << HeldLayer;
            camera.depth = view.depth + 1f;
            camera.farClipPlane = 3f;
            camera.enabled = false;
            view.cullingMask &= ~(1 << HeldLayer);
            model = BaseVisuals.Group("Предмет в руках", camera.transform, Vector3.zero).transform;
        }

        public void Set(string itemId, string kind, string toolClassId, Color? blockColor)
        {
            var modelKind = blockColor.HasValue ? kind : BaseItemModels.Key(itemId, kind, toolClassId);
            if (modelKind == null)
            {
                if (selected != null) selected.SetActive(false);
                selected = null;
                camera.enabled = false;
                return;
            }
            var key = blockColor.HasValue ? modelKind + ":" + ColorUtility.ToHtmlStringRGBA(blockColor.Value) : modelKind;
            if (!models.TryGetValue(key, out var item))
            {
                item = itemModels.Create(model, modelKind, blockColor);
                item.transform.localRotation = Quaternion.Euler(12f, -21f, -23f);
                itemModels.AddGrip(item.transform);
                models.Add(key, item);
            }
            if (selected != item)
            {
                if (selected != null) selected.SetActive(false);
                selected = item;
                selected.SetActive(true);
            }
            Position();
            camera.enabled = true;
        }

        public void Position()
        {
            // Screen-relative placement keeps the item below the reticle in different Game view sizes.
            if (selected != null)
                model.localPosition = camera.transform.InverseTransformPoint(
                    camera.ViewportToWorldPoint(new Vector3(.74f, .15f, .64f)));
        }
    }
}
