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
        private string accountId;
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
            (visit != null ? ":" + visit.visitId + ":" + visit.membershipId : season == null ? "" : ":" + season);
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
            hud.Menu("Тихая пристань", error ?? "");
#if UNITY_WEBGL && !UNITY_EDITOR
            hud.Choice("Подключиться снова", () => StartCoroutine(Connect()));
            hud.Choice("Выбрать аккаунт", () => StartCoroutine(ChooseAccount()));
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

        private string AccountKey => "base-prototype.account:" + serverOrigin;
        private string HeroKey => "base-prototype.hero:" + serverOrigin + ":" + accountId;

        private IEnumerator Connect(string selectedAccount = null, bool chooseHero = false)
        {
            if (busy) yield break;
            busy = true;
            ResetSocial();
            ResetExpedition();
            hero = null;
            accountId = selectedAccount ?? PlayerPrefs.GetString(AccountKey, DemoAccount);
            hud.Menu("Тихая пристань", "Подключение к игровому серверу…");
            api = new GameApi(serverOrigin);
            var login = new Reply<Login>();
            yield return api.Send("/identity/session", JsonUtility.ToJson(new AccountSelection { accountId = accountId }), login);
            if (!login.Succeeded || string.IsNullOrEmpty(login.Data.token))
            {
                ConnectionMenu(login.Error ?? "Игровая сессия не создана.");
                yield break;
            }
            api.Token = login.Data.token;

            var characters = new Reply<RecordList>();
            yield return api.ReadRecords("/characters", characters);
            if (characters.Data?.items == null)
            {
                ConnectionMenu(characters.Error);
                yield break;
            }
            var savedHero = PlayerPrefs.GetString(HeroKey, accountId == DemoAccount ? DemoHero : "");
            var preferred = Array.Find(characters.Data.items, character => character.id == savedHero);
            if (!chooseHero && (preferred != null || characters.Data.items.Length == 1 || accountId == DemoAccount && characters.Data.items.Length > 0))
            {
                yield return SelectHero(preferred ?? characters.Data.items[0]);
                yield break;
            }
            busy = false;
            hud.Menu("Персонажи", login.Data.account?.name ?? "");
            foreach (var character in characters.Data.items)
                hud.Choice(character.name, () => StartCoroutine(SelectHero(character)));
            if (characters.Data.items.Length == 0) hud.Line("На аккаунте нет персонажей.");
            hud.Choice("Выбрать другой аккаунт", () => StartCoroutine(ChooseAccount()));
        }

        private IEnumerator ChooseAccount()
        {
            if (busy) yield break;
            busy = true;
            var accounts = new Reply<RecordList>();
            yield return new GameApi(serverOrigin).ReadRecords("/accounts", accounts);
            busy = false;
            if (accounts.Data?.items == null)
            {
                if (hero == null) ConnectionMenu(accounts.Error);
                else ShowMap(accounts.Error);
                yield break;
            }
            hud.Menu("Аккаунты", "");
            foreach (var account in accounts.Data.items)
                hud.Choice(account.name, () => StartCoroutine(Connect(account.id, true)));
            hud.Choice("Назад", () => { if (hero == null) ConnectionMenu(); else ShowMap(); });
        }

        private IEnumerator SelectHero(NamedRecord character)
        {
            busy = true;
            var selection = new Reply<HeroSelection>();
            yield return api.Send("/identity/session/character",
                JsonUtility.ToJson(new HeroSelection { characterId = character.id }), selection);
            if (selection.Data?.characterId != character.id)
            {
                ConnectionMenu(selection.Error ?? "Сервер не выбрал персонажа.");
                yield break;
            }

            var mapReply = new Reply<MapView>();
            yield return api.Send(MapPath, null, mapReply);
            if (mapReply.Data?.locations == null)
            {
                ConnectionMenu(mapReply.Error ?? "Сервер не прислал карту.");
                yield break;
            }
            hero = character;
            map = mapReply.Data;
            PlayerPrefs.SetString(AccountKey, accountId);
            PlayerPrefs.SetString(HeroKey, hero.id);
            ShowMap();
        }

        private void ShowMap(string error = "")
        {
            HideSocialParty();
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
            hud.Choice("Групповой поход", () => StartCoroutine(ShowExpeditionChoices()));
            hud.Choice("Группа", ShowSocialParty);
            hud.Choice("Чат", ToggleSocialChat);
            hud.Choice("Сменить игрока", () => StartCoroutine(ChooseAccount()));
            hud.Choice("Подключение", () => ConnectionMenu());
        }

        private IEnumerator Enter(MapLocation location, string destinationSeason)
        {
            if (busy) yield break;
            busy = true;
            HideSocialParty();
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
            if (!ValidScene(scene.Data))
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

            OpenWorld(scene.Data, state.Data);
            yield return ReadInventory();
            FinishOpeningWorld();
        }

        private static bool ValidScene(SceneConfig scene) =>
            scene?.plot != null && scene.movement != null && scene.plot.blockSizeMeters > 0f &&
            scene.builds?.Length > 0 && scene.terrain?.materials != null &&
            scene.terrain.layers != null && scene.terrain.cells != null;

        private void OpenWorld(SceneConfig scene, BaseSnapshot state)
        {
            config = scene;
            selected = null;
            touchAim = Application.isMobilePlatform || (Input.touchSupported && !Input.mousePresent);
            lastCursor = Input.mousePosition;
            heldItemId = PlayerPrefs.GetString(HeldKey, "");
            inventory = null;
            snapshot = null;
            notice = touchAim ? "Потяните по сцене, чтобы повернуть камеру."
                : "Tab · режим мыши   ·   Удерживайте ПКМ для поворота камеры";
            pending = ReadPending();
            world = new GameObject(visit == null ? "Личная база" : "Групповой участок").AddComponent<BaseWorld>();
            world.Open(config);
            UpdateSnapshot(state);
            hud.CloseMenu();
            hud.ShowControls(ChooseBuild, () => OpenInventory(""), () => StartCoroutine(Refresh()), LeaveBase,
                Place, Interact, () => jump = true, Retry, ToggleMouseMode, ShowSocialParty, ToggleSocialChat);
        }

        private void FinishOpeningWorld()
        {
            busy = false;
            if (pending != null) notice = "Результат предыдущей операции ещё не подтверждён.";
        }

        private void LeaveBase()
        {
            if (busy) return;
            if (visit != null) StartCoroutine(LeaveExpedition());
            else ShowMap();
        }

        private void Update()
        {
            TickExpedition();
            var socialHasInput = UpdateSocial();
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
            if (socialHasInput) return;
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
            ResetSocial();
            if (world != null) ReleaseMouse();
        }

        private void StartCommand(string body, bool transfer, string itemInstanceId = null, string sharedChestId = null)
        {
            if (busy || pending != null) return;
            pending = new PendingCommand { body = body, transfer = transfer, itemInstanceId = itemInstanceId, sharedChestId = sharedChestId };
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
            if (visit != null && !string.IsNullOrEmpty(pending.sharedChestId))
            {
                yield return ConfirmExpeditionPose();
                var transfer = new Reply<InventoryResult>();
                yield return api.Send(SharedChestPath(pending.sharedChestId), AddMembership(pending.body), transfer);
                if (transfer.Data?.itemIds != null) yield return ReadSnapshot();
                yield return Resolve(transfer.Data?.itemIds != null, transfer.Rejected, transfer.Status, transfer.Error);
            }
            else if (pending.transfer || Guid.TryParse(pending.itemInstanceId, out _))
            {
                var transfer = new Reply<InventoryResult>();
                var path = pending.transfer ? "/inventory-transfers" : $"/item-instances/{pending.itemInstanceId}/actions";
                yield return api.Send(path, pending.body, transfer);
                yield return Resolve(transfer.Data?.itemIds != null, transfer.Rejected, transfer.Status, transfer.Error);
            }
            else
            {
                yield return ConfirmExpeditionPose();
                var change = new Reply<BaseSnapshot>();
                yield return api.Send(ActionPath, ExpeditionActionBody(pending.body), change);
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
            var activeWorld = world;
            var state = new Reply<BaseSnapshot>();
            yield return api.Send(SnapshotPath, null, state);
            if (world == null || world != activeWorld) yield break;
            if (state.Data?.objects != null) UpdateSnapshot(state.Data);
            else notice = state.Error ?? "От сервера не получено состояние участка.";
        }

        private void UpdateSnapshot(BaseSnapshot state)
        {
            if (visit != null && snapshot != null && world != null && snapshot.revision > state.revision) return;
            snapshot = state;
            receivedAt = Time.realtimeSinceStartupAsDouble;
            world.Show(state, state.serverTime);
        }

        private IEnumerator ReadInventory(bool poseConfirmed = false)
        {
            var activeWorld = world;
            var chestId = inventoryOpen;
            var sharedChest = visit != null && !string.IsNullOrEmpty(chestId);
            if (sharedChest && !poseConfirmed) yield return ConfirmExpeditionPose();
            var fresh = new Reply<InventoryView>();
            var path = sharedChest ? SharedChestPath(chestId) : "/characters/" + hero.id + "/inventories";
            yield return api.Send(path, null, fresh);
            if (world == null || world != activeWorld || sharedChest && chestId != inventoryOpen) yield break;
            if (fresh.Data?.inventories != null && fresh.Data.items != null && fresh.Data.definitions != null)
            {
                inventory = fresh.Data;
                UpdateHeld();
            }
            else
            {
                if (sharedChest && inventory?.inventories != null)
                {
                    inventory.inventories = inventory.inventories.Where(item => item.id != chestId).ToArray();
                    inventory.items = inventory.items.Where(item => item.inventoryId != chestId).ToArray();
                }
                notice = fresh.Error ?? "От сервера не получен инвентарь.";
            }
        }

        private string BuildName(string kind) => config.builds.FirstOrDefault(entry => entry.kind == kind)?.name ?? kind;
    }
}
