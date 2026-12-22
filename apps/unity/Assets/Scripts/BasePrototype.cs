using System;
using System.Collections;
using System.Linq;
using UnityEngine;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype : MonoBehaviour
    {
        private const string DemoAccount = "ac000000-0000-4000-8000-000000000001";
        private const string DemoHero = "de000000-0000-4000-8000-000000000001";
        private const string MapPath = "/world-maps/borderlands";
        private const string SavedOrigin = "base-prototype.origin";
        private BaseHud hud;
        private BaseWorld world;
        private GameApi api;
        private NamedRecord hero;
        private MapView map;
        private SceneConfig config;
        private BaseSnapshot snapshot;
        private InventoryView inventory;
        private BuildOption selected;
        private PendingCommand pending;
        private string inventoryOpen;
        private string serverOrigin;
        private string notice = "";
        private bool busy;
        private bool jump;
        private double receivedAt;
        private double nextCropUpdate;

        private string BasePath => "/characters/" + hero.id + "/home-base";
        private string PendingKey => "base-prototype.pending:" + api.Origin + ":" + hero.id;
        private string HeldKey => "base-prototype.held:" + api.Origin + ":" + hero.id;
        private long ServerTime => snapshot.serverTime + (long)((Time.realtimeSinceStartupAsDouble - receivedAt) * 1000d);

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void StartPrototype()
        {
            new GameObject("Прототип базы").AddComponent<BasePrototype>();
        }

        private void Start()
        {
            Application.targetFrameRate = 60;
            var ui = new GameObject("Интерфейс", typeof(RectTransform));
            ui.transform.SetParent(transform, false);
            hud = ui.AddComponent<BaseHud>();
            hud.Open();
#if UNITY_WEBGL && !UNITY_EDITOR
            serverOrigin = new Uri(Application.absoluteURL).GetLeftPart(UriPartial.Authority);
            StartCoroutine(Connect());
#elif UNITY_EDITOR
            serverOrigin = PlayerPrefs.GetString(SavedOrigin, "http://127.0.0.1:3001");
            StartCoroutine(Connect());
#else
            serverOrigin = PlayerPrefs.GetString(SavedOrigin, "http://127.0.0.1:3001");
            ConnectionMenu();
#endif
        }

        private void ConnectionMenu(string error = "")
        {
            busy = false;
            hud.Menu("Тихая пристань", error.Length == 0 ? "Личная база · Игрок 1" : error);
#if UNITY_WEBGL && !UNITY_EDITOR
            hud.Choice("Подключиться снова", () => StartCoroutine(Connect()));
#else
            hud.Line("Адрес игрового сервера");
            var address = hud.Address(serverOrigin);
            hud.Choice("Подключиться", () =>
            {
                var origin = GameApi.ParseOrigin(address.text);
                if (origin == null)
                {
                    serverOrigin = address.text;
                    ConnectionMenu("Введите адрес сервера, например http://127.0.0.1:3001.");
                    return;
                }
                serverOrigin = origin;
                PlayerPrefs.SetString(SavedOrigin, origin);
                StartCoroutine(Connect());
            });
#endif
        }

        private IEnumerator Connect()
        {
            if (busy) yield break;
            busy = true;
            hud.Menu("Тихая пристань", "Подключение к игровому серверу…");
            api = new GameApi(serverOrigin);
            var login = new Reply<Login>();
            yield return api.Send("/identity/session", JsonUtility.ToJson(new AccountSelection { accountId = DemoAccount }), login);
            if (!login.Succeeded || string.IsNullOrEmpty(login.Data.token))
            {
                ConnectionMenu(login.Error ?? "Игровая сессия не создана.");
                yield break;
            }
            api.Token = login.Data.token;

            var selection = new Reply<HeroSelection>();
            yield return api.Send("/identity/session/character",
                JsonUtility.ToJson(new HeroSelection { characterId = DemoHero }), selection);
            if (selection.Data?.characterId != DemoHero)
            {
                ConnectionMenu(selection.Error ?? "Сервер не выбрал Искру. Проверьте начальные данные.");
                yield break;
            }
            var character = new Reply<NamedRecord>();
            yield return api.Send("/characters/" + DemoHero, null, character);
            hero = character.Data;
            if (hero?.id != DemoHero)
            {
                ConnectionMenu(character.Error ?? "Сервер не прислал данные Искры.");
                yield break;
            }

            var mapReply = new Reply<MapView>();
            yield return api.Send(MapPath, null, mapReply);
            if (mapReply.Data?.locations == null)
            {
                ConnectionMenu(mapReply.Error ?? "Сервер не прислал карту.");
                yield break;
            }
            map = mapReply.Data;
            ShowMap();
        }

        private void ShowMap(string error = "")
        {
            busy = false;
            if (world != null)
            {
                world.gameObject.SetActive(false);
                Destroy(world.gameObject);
                world = null;
            }
            inventoryOpen = null;
            hud.HideControls();
            hud.Menu(map.name, hero.name + (error.Length > 0 ? "\n" + error : ""));
            foreach (var location in map.locations.Where(location => location.kind == "base"))
            {
                hud.Line(location.description);
                hud.Choice("Отправиться · " + location.name, () => StartCoroutine(Enter(location)), true);
            }
            if (!map.locations.Any(location => location.kind == "base"))
                hud.Line("На карте сервера нет личной базы.");
            hud.Choice("Подключение", () => ConnectionMenu());
        }

        private IEnumerator Enter(MapLocation location)
        {
            if (busy) yield break;
            busy = true;
            hud.Menu(location.name, "Загрузка базы…");
            var entry = new Reply<MapEntry>();
            yield return api.Send(MapPath + "/locations/" + Uri.EscapeDataString(location.id) + "/enter",
                JsonUtility.ToJson(new Operation()), entry);
            if (entry.Data?.kind != "base")
            {
                ShowMap(entry.Error ?? "Сервер не открыл личную базу.");
                yield break;
            }

            var scene = new Reply<SceneConfig>();
            yield return api.Send(BasePath + "/scene", null, scene);
            if (scene.Data?.plot == null || scene.Data.movement == null || scene.Data.plot.blockSizeMeters <= 0f ||
                scene.Data.builds == null || scene.Data.builds.Length == 0)
            {
                ShowMap(scene.Error ?? "От сервера не получены настройки участка.");
                yield break;
            }

            var state = new Reply<BaseSnapshot>();
            yield return api.Send(BasePath, null, state);
            if (state.Data?.objects == null)
            {
                ShowMap(state.Error ?? "От сервера не получено состояние участка.");
                yield break;
            }

            config = scene.Data;
            selected = null;
            heldItemId = PlayerPrefs.GetString(HeldKey, "");
            inventory = null;
            notice = "Потяните по сцене, чтобы повернуть камеру.";
            pending = ReadPending();
            world = new GameObject("Личная база").AddComponent<BaseWorld>();
            world.Open(config);
            UpdateSnapshot(state.Data);
            hud.CloseMenu();
            hud.ShowControls(ChooseBuild, () => OpenInventory(""), () => StartCoroutine(Refresh()), LeaveBase,
                Place, Interact, () => jump = true, Retry);
            yield return ReadInventory();
            busy = false;
            if (pending != null) notice = "Результат предыдущей операции ещё не подтверждён.";
        }

        private void LeaveBase()
        {
            if (!busy) ShowMap();
        }

        private void Update()
        {
            if (world == null) return;
            var now = ServerTime;
            world.UpdateDrops(now);
            if (Time.realtimeSinceStartupAsDouble >= nextCropUpdate)
            {
                nextCropUpdate = Time.realtimeSinceStartupAsDouble + 1d;
                world.UpdateHerbs(now);
            }
            hud.Status(notice, pending != null, busy);
            if (Input.GetKeyDown(KeyCode.Escape) && hud.MenuOpen)
            {
                CloseInventory();
                return;
            }
            if (hud.MenuOpen) return;

            var keys = new Vector2((Input.GetKey(KeyCode.D) ? 1f : 0f) - (Input.GetKey(KeyCode.A) ? 1f : 0f),
                (Input.GetKey(KeyCode.W) ? 1f : 0f) - (Input.GetKey(KeyCode.S) ? 1f : 0f));
            world.Move(Vector2.ClampMagnitude(hud.Walk + keys, 1f), hud.Look(),
                jump || Input.GetKeyDown(KeyCode.Space), Mathf.Min(Time.deltaTime, .05f));
            jump = false;

            UpdateAim(now);

            if (Input.GetKeyDown(KeyCode.E)) Interact();
            if (Input.GetKeyDown(KeyCode.I)) OpenInventory("");
        }

        private void Place()
        {
            if (busy || pending != null || selected == null || !world.Aim(true, out var cell, out _)) return;
            var action = new PlaceAction { type = "place", kind = selected.kind, position = new Cell(cell), player = world.Feet() };
            StartCommand(action.Command(snapshot.revision), false);
        }

        private void Interact()
        {
            if (busy) return;
            if (world.AimDrop(out var drop))
            {
                if (pending == null)
                {
                    var pickup = new PickupAction { type = "pickup", dropId = drop.id, position = drop.position, player = world.Feet() };
                    StartCommand(pickup.Command(snapshot.revision), false);
                }
                return;
            }
            if (world.AimFeature(out var feature))
            {
                var held = HeldItem;
                if (pending == null && CanUseFeature(feature, held))
                {
                    var work = new HeldAction
                    {
                        type = feature.kind == "water" ? "fill" : "hit", instanceId = held.id,
                        position = feature.position, player = world.Feet(),
                    };
                    StartCommand(work.Command(snapshot.revision), false);
                }
                return;
            }
            if (!world.Aim(false, out var cell, out var target)) return;
            if (target.kind == "chest")
            {
                OpenInventory(target.inventoryId);
                return;
            }
            if (pending != null) return;
            var type = target.kind == "herb" ? "harvest" : "remove";
            var action = new TargetAction { type = type, position = new Cell(cell), player = world.Feet() };
            StartCommand(action.Command(snapshot.revision), false);
        }

        private void UpdateAim(long now)
        {
            var available = !busy && pending == null;
            if (world.AimDrop(out var drop))
            {
                var remaining = Math.Max(0, Math.Ceiling((drop.expiresAt - now) / 1000d));
                hud.UpdateAim($"{ItemName(drop.itemId)} × {drop.quantity} · {remaining:0} с", "", "Подобрать", false, available);
                return;
            }
            if (world.AimFeature(out var feature))
            {
                var usable = CanUseFeature(feature, HeldItem);
                if (feature.kind == "water")
                {
                    var water = usable ? feature.name : $"{feature.name} · нужна пустая фляга";
                    hud.UpdateAim(water, "", "Наполнить", false, available && usable);
                    return;
                }
                var hp = snapshot.features?.FirstOrDefault(entry => entry.id == feature.id)?.hp ?? feature.maxHp;
                var name = usable ? feature.name : $"{feature.name} · нужен инструмент";
                hud.UpdateAim($"{name} · {hp}/{feature.maxHp}", "", "Ударить", false, available && usable);
                return;
            }
            var canPlace = selected != null && world.Aim(true, out _, out _);
            var canUse = world.Aim(false, out _, out var target);
            var verb = target?.kind == "chest" ? "Открыть" : target?.kind == "herb" ? "Собрать" : "Разобрать";
            var label = target == null ? (canPlace ? selected.name : "") : BuildName(target.kind);
            if (target?.kind == "herb" && target.readyAt > now)
                label += $" · {Math.Ceiling((target.readyAt - now) / 1000d):0} с";
            hud.UpdateAim(label, "Поставить", verb, available && canPlace, canUse && !busy && (available || target.kind == "chest"));
        }

        private bool CanUseFeature(BaseFeature feature, ItemStack held)
        {
            if (held == null) return false;
            if (feature.kind == "water") return held.itemId == config.waterIngredientItemId;
            return Definition(held.itemId)?.toolClassId is "axe" or "pickaxe";
        }

        private void StartCommand(string body, bool transfer, string itemInstanceId = null)
        {
            if (busy || pending != null) return;
            pending = new PendingCommand { body = body, transfer = transfer, itemInstanceId = itemInstanceId };
            PlayerPrefs.SetString(PendingKey, JsonUtility.ToJson(pending));
            PlayerPrefs.Save();
            StartCoroutine(Submit());
        }

        private PendingCommand ReadPending()
        {
            var saved = PlayerPrefs.GetString(PendingKey, "");
            if (saved.Length == 0) return null;
            try { return JsonUtility.FromJson<PendingCommand>(saved); }
            catch (ArgumentException) { return null; }
        }

        private void Retry()
        {
            if (!busy && pending != null) StartCoroutine(Submit());
        }

        private IEnumerator Submit()
        {
            busy = true;
            notice = "Отправка команды…";
            if (inventoryOpen != null) ShowInventory();
            if (pending.transfer || Guid.TryParse(pending.itemInstanceId, out _))
            {
                var transfer = new Reply<InventoryResult>();
                var path = pending.transfer ? "/inventory-transfers" : $"/item-instances/{pending.itemInstanceId}/actions";
                yield return api.Send(path, pending.body, transfer);
                yield return Resolve(transfer.Data?.itemIds != null, transfer.Rejected, transfer.Status, transfer.Error);
            }
            else
            {
                var change = new Reply<BaseSnapshot>();
                yield return api.Send(BasePath + "/actions", pending.body, change);
                if (change.Data?.objects != null) UpdateSnapshot(change.Data);
                yield return Resolve(change.Data?.objects != null, change.Rejected, change.Status, change.Error);
            }
            busy = false;
            if (inventoryOpen != null) ShowInventory();
        }

        private IEnumerator Resolve(bool confirmed, bool rejected, long status, string error)
        {
            if (confirmed || rejected)
            {
                pending = null;
                PlayerPrefs.DeleteKey(PendingKey);
                PlayerPrefs.Save();
            }
            if (status == 409) yield return ReadSnapshot();
            if (confirmed || rejected) yield return ReadInventory();
            if (!confirmed) notice = error ?? "Сервер вернул неожиданный ответ. Проверьте результат операции.";
            else if (notice == "Отправка команды…") notice = "Изменения сохранены.";
        }

        private IEnumerator Refresh()
        {
            if (busy) yield break;
            busy = true;
            notice = "";
            yield return ReadSnapshot();
            yield return ReadInventory();
            busy = false;
            if (notice.Length == 0) notice = "Данные сервера обновлены.";
        }

        private IEnumerator ReadSnapshot()
        {
            var state = new Reply<BaseSnapshot>();
            yield return api.Send(BasePath, null, state);
            if (state.Data?.objects != null) UpdateSnapshot(state.Data);
            else notice = state.Error ?? "От сервера не получено состояние участка.";
        }

        private void UpdateSnapshot(BaseSnapshot state)
        {
            snapshot = state;
            receivedAt = Time.realtimeSinceStartupAsDouble;
            world.Show(state, state.serverTime);
        }

        private IEnumerator ReadInventory()
        {
            var fresh = new Reply<InventoryView>();
            yield return api.Send("/characters/" + hero.id + "/inventories", null, fresh);
            if (fresh.Data?.inventories != null && fresh.Data.items != null && fresh.Data.definitions != null)
            {
                inventory = fresh.Data;
                UpdateHeld();
            }
            else notice = fresh.Error ?? "От сервера не получен инвентарь.";
        }

        private string BuildName(string kind) => config.builds.FirstOrDefault(entry => entry.kind == kind)?.name ?? kind;
    }
}
