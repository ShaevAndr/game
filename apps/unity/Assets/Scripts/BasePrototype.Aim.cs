using System;
using System.Linq;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype
    {
        private enum AimAction { None, Place, Harvest, Open, OpenTreasure, Hit, Fill, Pickup }

        private readonly struct AimChoice
        {
            public readonly BaseAim Target;
            public readonly Vector3Int PlacementCell;
            public readonly bool CanPlace;
            public readonly AimAction Use;
            public readonly AimAction Primary;
            public readonly string Label;
            public readonly string UseLabel;

            public AimChoice(BaseAim target, string label, AimAction use = AimAction.None, string useLabel = "",
                AimAction? primary = null, bool canPlace = false, Vector3Int placementCell = default)
            {
                Target = target;
                Label = label;
                Use = use;
                UseLabel = useLabel;
                CanPlace = canPlace;
                PlacementCell = placementCell;
                Primary = primary ?? use;
            }
        }

        private bool touchAim;
        private Vector2 lastCursor;
        private bool cameraDrag;
        private bool Captured => !touchAim && Cursor.lockState == CursorLockMode.Locked;

        private void TrackPointer()
        {
            var cursor = (Vector2)Input.mousePosition;
            if (Input.touchCount > 0)
            {
                touchAim = true;
                ReleaseMouse();
            }
            else if (Input.mousePresent && (cursor != lastCursor || Input.GetMouseButtonDown(1))) touchAim = false;
            lastCursor = cursor;
            if (Cursor.visible == Captured) Cursor.visible = !Captured;
            hud.MouseMode(touchAim, Captured);
        }

        private void ToggleMouseMode()
        {
            if (touchAim || hud.MenuOpen || !Application.isFocused) return;
            if (Captured) ReleaseMouse();
            else
            {
                cameraDrag = false;
                Cursor.lockState = CursorLockMode.Locked;
                Cursor.visible = false;
            }
            hud.MouseMode(touchAim, Captured);
        }

        private void ReleaseMouse()
        {
            cameraDrag = false;
            if (Cursor.lockState == CursorLockMode.Locked) Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
        }

        private bool CursorOnScene(Vector2 cursor) => cursor.x >= 0f && cursor.y >= 0f
            && cursor.x < Screen.width && cursor.y < Screen.height && !hud.OverControls(cursor);

        private Vector2 CameraTurn()
        {
            if (touchAim) return hud.TouchLook();
            if (Input.GetMouseButtonDown(1)) cameraDrag = !Captured && CursorOnScene(lastCursor);
            if (!Input.GetMouseButton(1)) cameraDrag = false;
            if (!Captured && !cameraDrag) return Vector2.zero;
            return new Vector2(Input.GetAxisRaw("Mouse X"), Input.GetAxisRaw("Mouse Y")) * 2.3f;
        }

        private void UpdateAim(long now)
        {
            var centered = touchAim || Captured;
            var sceneAim = Application.isFocused && !cameraDrag && (centered || CursorOnScene(lastCursor));
            var choice = ReadAim(world.Aim(sceneAim && !centered ? lastCursor : null), now);
            var action = touchAim ? (choice.CanPlace ? AimAction.Place : choice.Use) : choice.Primary;
            var label = choice.Label;
            if (!touchAim && action != AimAction.None)
            {
                var verb = action == AimAction.Place ? "Поставить" : choice.UseLabel;
                label += $" · ЛКМ: {verb}";
            }
            if (action == AimAction.Hit && choice.Target.Object != null)
            {
                var salvage = SalvageText(choice.Target.Object.kind);
                if (salvage.Length > 0) label += "\n" + salvage;
            }
            hud.UpdateAim(sceneAim ? label : "", choice.UseLabel, choice.CanPlace,
                choice.Use != AimAction.None, centered, lastCursor);

            if (sceneAim && action != AimAction.None)
                world.Highlight(choice.Target, action == AimAction.Place, choice.PlacementCell);
            else
                world.ClearHighlight();

            if (!sceneAim) return;
            if (!touchAim && Input.GetMouseButtonDown(0)) ExecuteAim(choice, choice.Primary);
            else if (Input.GetKeyDown(KeyCode.E))
                ExecuteAim(choice, choice.Target.Object?.kind == "chest" ? AimAction.Open : choice.Use);
        }

        private AimChoice ReadAim(BaseAim target, long now)
        {
            var available = !busy && pending == null;
            if (target.Drop is { } drop)
            {
                var remaining = Math.Max(0, Math.Ceiling((drop.expiresAt - now) / 1000d));
                var label = $"{ItemName(drop.itemId)} × {drop.quantity} · {remaining:0} с";
                var canPickUp = available && drop.expiresAt > now && world.InReach(drop.position);
                return new AimChoice(target, label, canPickUp ? AimAction.Pickup : AimAction.None, "Подобрать");
            }
            if (target.Feature is { } feature)
            {
                var usable = CanUseFeature(feature, HeldItem);
                var canUse = available && usable && world.InReach(feature.position);
                if (feature.kind == "water")
                {
                    var label = usable ? feature.name : $"{feature.name} · нужна пустая фляга";
                    return new AimChoice(target, label, canUse ? AimAction.Fill : AimAction.None, "Наполнить");
                }
                var hp = snapshot.features?.FirstOrDefault(entry => entry.id == feature.id)?.hp ?? feature.maxHp;
                var name = usable ? feature.name : $"{feature.name} · нужен инструмент";
                return new AimChoice(target, $"{name} · {hp}/{feature.maxHp}", canUse ? AimAction.Hit : AimAction.None, "Ударить");
            }
            if (target.Object?.kind == "herb")
            {
                var name = BuildName("herb");
                if (target.Object.readyAt > now)
                    return new AimChoice(target, $"{name} · {Math.Ceiling((target.Object.readyAt - now) / 1000d):0} с");
                return new AimChoice(target, name, available ? AimAction.Harvest : AimAction.None, "Собрать");
            }

            var building = selected != null && target.BuildSurface;
            var cell = default(Vector3Int);
            var canPlace = available && building && world.CanPlace(target, selected.kind, out cell)
                && selected.ingredients.All(cost => BackpackQuantity(cost.itemId) >= cost.quantity);
            if (building)
                return new AimChoice(target, selected.name, primary: canPlace ? AimAction.Place : AimAction.None,
                    canPlace: canPlace, placementCell: cell);
            if (target.Terrain != null) return ReadTerrainAim(target, available);
            return target.Object == null ? new AimChoice(target, "") : ReadStructureAim(target, available);
        }

        private AimChoice ReadTerrainAim(BaseAim target, bool available)
        {
            var block = target.Terrain;
            var inReach = world.InReach(new Cell(target.TerrainCell));
            if (block.kind == "treasure")
                return new AimChoice(target, block.name, available && inReach ? AimAction.OpenTreasure : AimAction.None, "Открыть");
            var protection = world.TerrainProtection(target);
            if (protection.Length > 0) return new AimChoice(target, block.name + " · " + protection);
            var name = $"{block.name} · {world.TerrainHp(target)}/{block.maxHp}";
            var hasPickaxe = HeldItem is { } held && Definition(held.itemId)?.toolClassId == block.preferredToolClassId;
            if (!hasPickaxe) return new AimChoice(target, name + " · нужна кирка");
            return new AimChoice(target, name, available && inReach ? AimAction.Hit : AimAction.None, "Ударить");
        }

        private AimChoice ReadStructureAim(BaseAim target, bool available)
        {
            var placed = target.Object;
            var build = config.builds.FirstOrDefault(option => option.kind == placed.kind);
            var title = build?.name ?? placed.kind;
            if (build?.maxHp > 0) title += $" · {placed.hp}/{build.maxHp}";
            var canHit = IsMiningTool(HeldItem);
            if (placed.kind == "chest")
            {
                var open = busy ? AimAction.None : AimAction.Open;
                var filled = inventory?.items.Any(item => item.inventoryId == placed.inventoryId) ?? false;
                if (filled) return new AimChoice(target, title + " · сначала освободите сундук", open, "Открыть");
                if (!canHit) return new AimChoice(target, title, open, "Открыть");
            }
            if (world.IsChestSupport(placed)) return new AimChoice(target, title + " · опора сундука");
            if (!canHit)
            {
                var required = build?.preferredToolClassId == "pickaxe" ? "нужна кирка" : "нужен топор";
                return new AimChoice(target, title + " · " + required);
            }
            var hit = available && world.InReach(placed.position) ? AimAction.Hit : AimAction.None;
            return new AimChoice(target, title, hit, "Ударить");
        }

        private bool IsMiningTool(ItemStack item) => item != null
            && Definition(item.itemId)?.toolClassId is "axe" or "pickaxe";

        private bool CanUseFeature(BaseFeature feature, ItemStack held)
        {
            if (held == null) return false;
            if (feature.kind == "water") return held.itemId == config.waterIngredientItemId;
            return IsMiningTool(held);
        }

        private string SalvageText(string kind)
        {
            var salvage = config.builds.FirstOrDefault(build => build.kind == kind)?.salvage;
            if (salvage == null || salvage.Length == 0) return "";
            return "При разрушении: " + string.Join(", ", salvage.Select(item => $"{ItemName(item.itemId)} × {item.quantity}"));
        }

        private void Place()
        {
            if (world == null || hud.MenuOpen) return;
            var choice = ReadAim(world.Aim(null), ServerTime);
            if (choice.CanPlace) ExecuteAim(choice, AimAction.Place);
        }

        private void Interact()
        {
            if (world == null || hud.MenuOpen) return;
            var choice = ReadAim(world.Aim(null), ServerTime);
            ExecuteAim(choice, choice.Use);
        }

        private void ExecuteAim(AimChoice choice, AimAction action)
        {
            if (action == AimAction.None || busy) return;
            var target = choice.Target;
            if (action == AimAction.Open)
            {
                world.ClearHighlight();
                OpenInventory(target.Object.inventoryId);
                return;
            }
            if (pending != null) return;

            TargetAction command = action switch
            {
                AimAction.Place => new PlaceAction { type = "place", kind = selected.kind, position = new Cell(choice.PlacementCell) },
                AimAction.Harvest => new TargetAction { type = "harvest", position = target.Object.position },
                AimAction.OpenTreasure => new TargetAction { type = "open-treasure", position = new Cell(target.TerrainCell) },
                AimAction.Hit => new HeldAction { type = "hit", instanceId = HeldItem.id,
                    position = target.Terrain != null ? new Cell(target.TerrainCell) : target.Object?.position ?? target.Feature.position },
                AimAction.Fill => new HeldAction { type = "fill", instanceId = HeldItem.id, position = target.Feature.position },
                AimAction.Pickup => new PickupAction { type = "pickup", dropId = target.Drop.id, position = target.Drop.position },
                _ => throw new ArgumentOutOfRangeException(nameof(action)),
            };
            command.player = world.Feet();
            StartCommand(command.Command(snapshot.revision), false);
        }
    }
}
