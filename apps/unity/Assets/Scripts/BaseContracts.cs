using System;
using System.Globalization;
using UnityEngine;

namespace ElementalTactics
{
    [Serializable] internal sealed class Login { public string token; public NamedRecord account; }
    [Serializable] internal sealed class AccountSelection { public string accountId; }
    [Serializable] internal sealed class HeroSelection { public string characterId; }
    [Serializable] internal sealed class NamedRecord { public string id; public string name; }
    [Serializable] internal sealed class MapView { public string name; public MapLocation[] locations; }
    [Serializable] internal sealed class MapLocation { public string id; public string name; public string description; public string kind; }
    [Serializable] internal sealed class MapEntry { public string kind; }
    [Serializable] internal class Operation { public string operationId = Guid.NewGuid().ToString(); }
    [Serializable] internal sealed class SceneConfig
    {
        public Plot plot;
        public Movement movement;
        public BuildOption[] builds;
        public BaseFeature[] features;
        public TerrainConfig terrain;
        public string waterIngredientItemId;
    }
    [Serializable] internal sealed class Plot { public Cell size; public Point spawn; public float blockSizeMeters; public int minY; }
    [Serializable] internal sealed class TerrainConfig
    {
        public TerrainLayer[] layers;
        public TerrainCell[] cells;
        public TerrainMaterial[] materials;
    }
    [Serializable] internal sealed class TerrainLayer { public int minY, maxY; public string kind; }
    [Serializable] internal sealed class TerrainCell { public Cell position; public string kind; }
    [Serializable] internal sealed class TerrainChange { public Cell position; public int hp; }
    [Serializable] internal sealed class TerrainMaterial
    {
        public string kind, name, color, preferredToolClassId;
        public int maxHp;
    }
    [Serializable] internal sealed class Movement
    {
        public float widthMeters, heightMeters, speedMeters, jumpMeters, gravityMeters, stepMeters, reachMeters;
    }

    [Serializable] internal sealed class BuildOption
    {
        public string kind, name, primaryIngredientItemId, preferredToolClassId;
        public int maxHp;
        public MaterialCost[] ingredients, salvage;
    }
    [Serializable] internal sealed class MaterialCost { public string itemId; public int quantity; }

    [Serializable] internal struct Cell
    {
        public int x, y, z;
        public Cell(Vector3Int p) { x = p.x; y = p.y; z = p.z; }
        public Vector3Int Vector => new Vector3Int(x, y, z);
    }

    [Serializable] internal struct Point
    {
        public float x, y, z;
        public Point(Vector3 p) { x = p.x; y = p.y; z = p.z; }
        public Vector3 Vector => new Vector3(x, y, z);
    }

    [Serializable] internal sealed class BaseSnapshot
    {
        public long revision;
        public long serverTime;
        public PlacedObject[] objects;
        public BaseFeatureState[] features;
        public BaseDrop[] drops;
        public TerrainChange[] terrainChanges;
    }

    [Serializable] internal sealed class BaseFeature
    {
        public string id, kind, name;
        public Cell position;
        public int maxHp;
    }

    [Serializable] internal sealed class BaseFeatureState { public string id; public int hp; }
    [Serializable] internal sealed class BaseDrop
    {
        public string id, itemId;
        public int quantity;
        public Cell position;
        public long expiresAt;
    }

    [Serializable] internal sealed class PlacedObject
    {
        public string kind;
        public Cell position;
        public string inventoryId;
        public long readyAt;
        public int hp;
    }

    [Serializable] internal class TargetAction
    {
        public string type;
        public Cell position;
        public Point player;

        public string Command(long revision)
        {
            return "{\"operationId\":\"" + Guid.NewGuid() + "\",\"expectedRevision\":" +
                revision.ToString(CultureInfo.InvariantCulture) + ",\"action\":" + JsonUtility.ToJson(this) + "}";
        }
    }

    [Serializable] internal sealed class PlaceAction : TargetAction { public string kind; }
    [Serializable] internal sealed class HeldAction : TargetAction { public string instanceId; }
    [Serializable] internal sealed class DropAction : TargetAction { public string instanceId; public int quantity; }
    [Serializable] internal sealed class PickupAction : TargetAction { public string dropId; }
    [Serializable] internal sealed class InventoryView
    {
        public Container[] inventories;
        public ItemStack[] items;
        public ItemDefinition[] definitions;
    }

    [Serializable] internal sealed class Container { public string id; public string name; public int capacity; public bool primary; }
    [Serializable] internal sealed class ItemDefinition
    {
        public string id, name, description, groupId, toolClassId, equipSlot;
        public int stackLimit;
    }
    [Serializable] internal sealed class ItemStack
    {
        public string id, inventoryId, itemId, equippedSlot;
        public int quantity;
        public ItemAction[] actions;
        public ItemQuality quality;
    }
    [Serializable] internal sealed class ItemAction { public string id, label, reason; public bool enabled; }
    [Serializable] internal sealed class ItemQuality { public ItemRank rank; }
    [Serializable] internal sealed class ItemRank { public string name, frameColor; }
    [Serializable] internal sealed class ItemOperation : Operation
    {
        public string action;
    }
    [Serializable] internal sealed class ItemQuantityOperation : Operation
    {
        public string action;
        public int quantity;
    }
    [Serializable] internal sealed class ItemMergeOperation : Operation
    {
        public string action = "merge";
        public string targetInstanceId;
    }
    [Serializable] internal sealed class Transfer
    {
        public string operationId = Guid.NewGuid().ToString();
        public string instanceId;
        public string targetInventoryId;
        public int quantity;
    }

    [Serializable] internal sealed class InventoryResult { public string[] itemIds; }
    [Serializable] internal sealed class PendingCommand
    {
        public string body;
        public bool transfer;
        public string itemInstanceId;
    }
}
