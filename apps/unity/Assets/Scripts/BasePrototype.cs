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
        private string season;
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
        private string SeasonQuery => season == null ? "" : "?season=" + season;
        private string PendingKey => "base-prototype.pending:" + api.Origin + ":" + hero.id +
            (season == null ? "" : ":" + season);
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
            ReleaseMouse();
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
                hud.Choice("Отправиться · " + location.name, () => StartCoroutine(Enter(location, null)), true);
                hud.Choice("Отправиться · Летний участок", () => StartCoroutine(Enter(location, "summer")));
                hud.Choice("Отправиться · Зимний участок", () => StartCoroutine(Enter(location, "winter")));
            }
            if (!map.locations.Any(location => location.kind == "base"))
                hud.Line("На карте сервера нет личной базы.");
            hud.Choice("Подключение", () => ConnectionMenu());
        }

        private IEnumerator Enter(MapLocation location, string destinationSeason)
        {
            if (busy) yield break;
            busy = true;
            season = destinationSeason;
            var name = season switch { "summer" => "Летний участок", "winter" => "Зимний участок", _ => location.name };
            hud.Menu(name, "Загрузка базы…");
            var entry = new Reply<MapEntry>();
            yield return api.Send(MapPath + "/locations/" + Uri.EscapeDataString(location.id) + "/enter",
                JsonUtility.ToJson(new Operation()), entry);
            if (entry.Data?.kind != "base")
            {
                ShowMap(entry.Error ?? "Сервер не открыл личную базу.");
                yield break;
            }

            var scene = new Reply<SceneConfig>();
            yield return api.Send(BasePath + "/scene" + SeasonQuery, null, scene);
            if (scene.Data?.plot == null || scene.Data.movement == null || scene.Data.plot.blockSizeMeters <= 0f ||
                scene.Data.builds == null || scene.Data.builds.Length == 0 || scene.Data.terrain?.materials == null ||
                scene.Data.terrain.layers == null || scene.Data.terrain.cells == null)
            {
                ShowMap(scene.Error ?? "От сервера не получены настройки участка.");
                yield break;
            }
            if (season != null && scene.Data.season != season)
            {
                ShowMap("Сервер не открыл выбранный сезон.");
                yield break;
            }

            var state = new Reply<BaseSnapshot>();
            yield return api.Send(BasePath + SeasonQuery, null, state);
            if (state.Data?.objects == null)
            {
                ShowMap(state.Error ?? "От сервера не получено состояние участка.");
                yield break;
            }

            config = scene.Data;
            selected = null;
            touchAim = Application.isMobilePlatform || (Input.touchSupported && !Input.mousePresent);
            lastCursor = Input.mousePosition;
            heldItemId = PlayerPrefs.GetString(HeldKey, "");
            inventory = null;
            notice = touchAim ? "Потяните по сцене, чтобы повернуть камеру."
                : "Tab · режим мыши   ·   Удерживайте ПКМ для поворота камеры";
            pending = ReadPending();
            world = new GameObject("Личная база").AddComponent<BaseWorld>();
            world.Open(config);
            UpdateSnapshot(state.Data);
            hud.CloseMenu();
            hud.ShowControls(ChooseBuild, () => OpenInventory(""), () => StartCoroutine(Refresh()), LeaveBase,
                Place, Interact, () => jump = true, Retry, ToggleMouseMode);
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
            TrackPointer();
            hud.Status(notice, pending != null, busy);
            if (Input.GetKeyDown(KeyCode.Escape))
            {
                if (hud.MenuOpen) CloseInventory();
                ReleaseMouse();
                return;
            }
            if (hud.MenuOpen || !Application.isFocused) return;
            if (Input.GetKeyDown(KeyCode.Tab) && !touchAim)
            {
                ToggleMouseMode();
                return;
            }
            if (Input.GetKeyDown(KeyCode.I))
            {
                OpenInventory("");
                return;
            }

            var keys = new Vector2((Input.GetKey(KeyCode.D) ? 1f : 0f) - (Input.GetKey(KeyCode.A) ? 1f : 0f),
                (Input.GetKey(KeyCode.W) ? 1f : 0f) - (Input.GetKey(KeyCode.S) ? 1f : 0f));
            world.Move(Vector2.ClampMagnitude(hud.Walk + keys, 1f), CameraTurn(),
                jump || Input.GetKeyDown(KeyCode.Space), Mathf.Min(Time.deltaTime, .05f));
            jump = false;
            hud.Depth(world.DepthMeters);

            UpdateAim(now);
        }

        private void LateUpdate()
        {
            if (world != null && hud.MenuOpen && (Captured || cameraDrag)) ReleaseMouse();
            if (world != null && (busy || hud.MenuOpen)) world.ClearHighlight();
        }

        private void OnApplicationFocus(bool focused)
        {
            if (!focused && world != null) ReleaseMouse();
        }

        private void OnDestroy()
        {
            if (world != null) ReleaseMouse();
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
            yield return api.Send(BasePath + SeasonQuery, null, state);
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
