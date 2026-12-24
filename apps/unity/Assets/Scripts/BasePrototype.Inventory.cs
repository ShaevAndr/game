using System;
using System.Collections;
using System.Linq;
using UnityEngine;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype
    {
        private string heldItemId = "";
        private bool inventoryListShown;

        private Container Backpack => inventory?.inventories.FirstOrDefault(item => item.primary);
        private ItemStack HeldItem => inventory?.items.FirstOrDefault(item => item.id == heldItemId && CanHold(item));
        private ItemDefinition Definition(string itemId) => inventory?.definitions.FirstOrDefault(item => item.id == itemId);
        private string ItemName(string itemId) => Definition(itemId)?.name ?? itemId;

        private int BackpackQuantity(string itemId)
        {
            var backpack = Backpack;
            return backpack == null ? 0 : inventory.items.Where(item =>
                item.inventoryId == backpack.id && string.IsNullOrEmpty(item.equippedSlot) && item.itemId == itemId).Sum(item => item.quantity);
        }

        private bool CanHold(ItemStack item)
        {
            var backpack = Backpack;
            return backpack != null && item.inventoryId == backpack.id && string.IsNullOrEmpty(item.equippedSlot);
        }

        private BuildOption BuildForItem(string itemId) =>
            config?.builds.FirstOrDefault(option => option.primaryIngredientItemId == itemId);

        private void RememberHeld(string id)
        {
            heldItemId = id;
            if (id.Length == 0) PlayerPrefs.DeleteKey(HeldKey);
            else PlayerPrefs.SetString(HeldKey, id);
            PlayerPrefs.Save();
        }

        private void UpdateHeld()
        {
            var held = HeldItem;
            if (held == null && heldItemId.Length > 0)
            {
                RememberHeld("");
                selected = null;
            }
            if (held != null)
            {
                var definition = Definition(held.itemId);
                selected = BuildForItem(held.itemId);
                world.SetHeld(held.itemId, selected?.kind ?? definition?.groupId, ToolClass(definition), selected?.BlockColor);
                hud.HeldName(ItemName(held.itemId));
                return;
            }
            world.SetHeld(selected?.kind, selected?.kind, null, selected?.BlockColor);
            hud.HeldName(selected?.name);
        }

        private void HoldItem(ItemStack item, bool toggle = true)
        {
            if (busy || pending != null || !CanHold(item)) return;
            selected = null;
            RememberHeld(toggle && heldItemId == item.id ? "" : item.id);
            UpdateHeld();
            CloseInventory();
        }

        private void SelectBuild(BuildOption option)
        {
            RememberHeld("");
            selected = option;
            UpdateHeld();
            CloseInventory();
        }

        private void CloseInventory()
        {
            inventoryOpen = null;
            inventoryListShown = false;
            hud.CloseMenu();
        }

        private void OpenInventory(string chestId)
        {
            if (busy) return;
            inventoryOpen = chestId;
            StartCoroutine(RefreshInventoryMenu());
        }

        private IEnumerator RefreshInventoryMenu()
        {
            busy = true;
            notice = "Загрузка инвентаря…";
            ShowInventory();
            yield return ReadInventory();
            if (notice == "Загрузка инвентаря…") notice = "";
            busy = false;
            if (inventoryOpen != null) ShowInventory();
        }

        private void ShowInventory()
        {
            if (inventoryOpen == null) return;
            inventoryListShown = true;
            var chest = inventory?.inventories.FirstOrDefault(container => container.id == inventoryOpen);
            hud.Menu(chest?.name ?? (inventoryOpen.Length == 0 ? $"Инвентарь · {hero.name}" : "Сундук"), notice, CloseInventory);
            if (pending != null && !busy) hud.Choice("Проверить операцию", Retry, true);
            var backpack = Backpack;
            if (backpack == null) return;
            if (inventoryOpen.Length > 0 && chest == null && !busy) hud.Line("Сундук недоступен.");

            if (chest == null)
            {
                var equipment = inventory.items.Where(item => !string.IsNullOrEmpty(item.equippedSlot))
                    .OrderBy(item => item.equippedSlot).Select(item => Slot(item, backpack, null)).ToArray();
                if (equipment.Length > 0) hud.InventoryGrid("Экипировка", equipment.Length, equipment);
            }
            if (chest != null) hud.Line(inventory.items.Any(item => item.inventoryId == chest.id)
                ? "Освободите сундук перед разрушением."
                : "Пустой сундук можно разбить инструментом на участке.");
            InventoryContents(backpack, chest);
            if (chest != null) InventoryContents(chest, backpack);
        }

        private void InventoryContents(Container from, Container to)
        {
            var items = inventory.items.Where(item => item.inventoryId == from.id && string.IsNullOrEmpty(item.equippedSlot))
                .OrderBy(item => Definition(item.itemId)?.groupId).ThenBy(item => ItemName(item.itemId))
                .ThenBy(item => item.id).Select(item => Slot(item, from, to)).ToArray();
            hud.InventoryGrid(from.name, from.capacity, items);
        }

        private BaseInventorySlot Slot(ItemStack item, Container from, Container to)
        {
            var definition = Definition(item.itemId);
            return new BaseInventorySlot
            {
                Name = ItemName(item.itemId), ItemId = item.itemId, Kind = definition?.groupId,
                ToolClassId = ToolClass(definition), Quantity = item.quantity, Held = heldItemId == item.id,
                FrameColor = item.quality?.rank?.frameColor,
                Open = () => { if (!busy) ShowItemActions(item, from, to); },
                TakeInHand = CanHold(item) ? () => HoldItem(item, toggle: false) : null,
            };
        }

        private void ShowItemActions(ItemStack item, Container from, Container to)
        {
            inventoryListShown = false;
            var definition = Definition(item.itemId);
            var description = $"{from.name} · {item.quantity} шт.";
            if (item.quality?.rank?.name is string rank && rank.Length > 0) description += " · " + rank;
            hud.Menu(ItemName(item.itemId), description, ShowInventory);
            if (!string.IsNullOrEmpty(definition?.description)) hud.Line(definition.description);
            if (pending != null)
            {
                hud.Choice("Проверить операцию", Retry, true);
                return;
            }

            if (CanHold(item))
                hud.Choice(heldItemId == item.id ? "Убрать из руки" : "Взять в руку", () => HoldItem(item), true);
            foreach (var action in item.actions ?? Array.Empty<ItemAction>())
            {
                if (visit != null && !from.primary) break;
                if (action.id is not ("equip" or "unequip" or "read" or "split" or "merge")) continue;
                if (!action.enabled)
                {
                    if (!string.IsNullOrEmpty(action.reason)) hud.Line(action.reason);
                    continue;
                }
                hud.Choice(action.label, () => ExecuteItemAction(item, from, to, action));
            }
            if (to != null && Allows(item, "transfer"))
                hud.Choice("Перенести в «" + to.name + "»", () => ChooseQuantity(item, from, to, "Перенести", item.quantity,
                    quantity => TransferItem(item, to.id, quantity)));
            if (CanHold(item) && Allows(item, "delete"))
                hud.Choice("Выбросить", () => ChooseQuantity(item, from, to, "Выбросить", item.quantity,
                    quantity => DropItem(item, quantity), "Предмет упадёт рядом и исчезнет через минуту."));
        }

        private static bool Allows(ItemStack item, string action) =>
            item.actions?.Any(entry => entry.id == action && entry.enabled) == true;

        private void ExecuteItemAction(ItemStack item, Container from, Container to, ItemAction action)
        {
            if (action.id == "split")
            {
                ChooseQuantity(item, from, to, "Разделить", item.quantity - 1, quantity =>
                    StartCommand(JsonUtility.ToJson(new ItemQuantityOperation { action = action.id, quantity = quantity }), false, item.id));
                return;
            }
            if (action.id == "merge")
            {
                hud.Menu("Объединить", ItemName(item.itemId), () => ShowItemActions(item, from, to));
                var limit = Definition(item.itemId)?.stackLimit ?? 0;
                foreach (var other in inventory.items.Where(other => other.id != item.id && other.itemId == item.itemId &&
                    other.inventoryId == item.inventoryId && string.IsNullOrEmpty(other.equippedSlot) &&
                    other.quantity + item.quantity <= limit))
                {
                    hud.Choice($"{ItemName(other.itemId)} · {other.quantity} шт.", () =>
                        StartCommand(JsonUtility.ToJson(new ItemMergeOperation { targetInstanceId = other.id }), false, item.id));
                }
                return;
            }
            StartCommand(JsonUtility.ToJson(new ItemOperation { action = action.id }), false, item.id);
        }

        private void ChooseQuantity(ItemStack item, Container from, Container to, string verb, int max,
            Action<int> submit, string description = "")
        {
            hud.Menu(verb + " · " + ItemName(item.itemId), description, () => ShowItemActions(item, from, to));
            if (max == 1)
            {
                hud.Choice(verb + " одну единицу", () => submit(1), true);
                return;
            }
            hud.Line($"Количество от 1 до {max}");
            var input = hud.Address("1");
            input.contentType = InputField.ContentType.IntegerNumber;
            var invalid = false;
            hud.Choice(verb, () =>
            {
                if (int.TryParse(input.text, out var quantity) && quantity > 0 && quantity <= max)
                    submit(quantity);
                else if (!invalid)
                {
                    hud.Line($"Введите целое число от 1 до {max}.");
                    invalid = true;
                }
            }, true);
            hud.Choice(verb + " всё", () => submit(max));
        }

        private void TransferItem(ItemStack item, string target, int quantity)
        {
            if (visit != null && !string.IsNullOrEmpty(inventoryOpen))
            {
                TransferSharedChest(item, target, quantity);
                return;
            }
            var command = new Transfer { instanceId = item.id, targetInventoryId = target, quantity = quantity };
            StartCommand(JsonUtility.ToJson(command), true);
        }

        private void DropItem(ItemStack item, int quantity)
        {
            var player = world.Feet();
            var action = new DropAction
            {
                type = "drop", instanceId = item.id, quantity = quantity, player = player,
                position = new Cell(Vector3Int.FloorToInt(player.Vector)),
            };
            StartCommand(action.Command(snapshot.revision, season), false);
        }
    }
}
