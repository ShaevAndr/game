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
    [Serializable] internal sealed class Operation { public string operationId = Guid.NewGuid().ToString(); }
    [Serializable] internal sealed class SceneConfig { public Plot plot; public Movement movement; public BuildOption[] builds; }
    [Serializable] internal sealed class Plot { public Cell size; public Point spawn; public float blockSizeMeters; }
    [Serializable] internal sealed class Movement
    {
        public float widthMeters, heightMeters, speedMeters, jumpMeters, gravityMeters, stepMeters, reachMeters;
    }

    [Serializable] internal sealed class BuildOption { public string kind; public string name; public MaterialCost[] ingredients; }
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
    }

    [Serializable] internal sealed class PlacedObject
    {
        public string kind;
        public Cell position;
        public string inventoryId;
        public long readyAt;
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
    [Serializable] internal sealed class InventoryView
    {
        public Container[] inventories;
        public ItemStack[] items;
        public NamedRecord[] definitions;
    }

    [Serializable] internal sealed class Container { public string id; public string name; public int capacity; public bool primary; }
    [Serializable] internal sealed class ItemStack { public string id; public string inventoryId; public string itemId; public int quantity; }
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
    }
}
