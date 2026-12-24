using System;
using System.Collections;
using System.Globalization;
using System.Linq;
using UnityEngine;

namespace ElementalTactics
{
    [Serializable] internal sealed class ExpeditionState { public ExpeditionVisit visit; }
    [Serializable] internal sealed class ExpeditionVisit
    {
        public string visitId, locationId, season, leaderPlayerId, membershipId;
        public long revision;
        public ExpeditionPlayer[] players;
    }

    [Serializable] internal sealed class ExpeditionPlayer
    {
        public string membershipId, characterId, name;
        public Point position;
        public float yaw;
        public bool online;
    }

    [Serializable] internal sealed class ExpeditionSaves { public ExpeditionSave[] locations; }
    [Serializable] internal sealed class ExpeditionSave { public string locationId, season, updatedAt; }
    [Serializable] internal sealed class ExpeditionSeason : Operation { public string season; }
    [Serializable] internal sealed class ExpeditionResume : Operation { public string locationId; }
    [Serializable] internal sealed class ExpeditionLeave : Operation { public string membershipId; }
    [Serializable] internal sealed class ExpeditionPose
    {
        public string membershipId;
        public Point position;
        public float yaw;
    }

    internal sealed partial class BasePrototype
    {
        private const string Expeditions = "/home-base/expeditions";
        private ExpeditionVisit visit;
        private double nextExpeditionSync;
        private bool syncingExpedition;
        private bool choosingExpedition;
        private string VisitPath => Expeditions + "/" + visit.visitId;
        private string SnapshotPath => visit == null ? BasePath + SeasonQuery : VisitPath + "/state";
        private string ActionPath => visit == null ? BasePath + "/actions" : VisitPath + "/actions";

        private void ResetExpedition()
        {
            visit = null;
            choosingExpedition = false;
            nextExpeditionSync = 0;
        }

        private void TickExpedition()
        {
            if (hero == null || api == null || busy || syncingExpedition ||
                Time.realtimeSinceStartupAsDouble < nextExpeditionSync) return;
            StartCoroutine(SyncExpedition());
        }

        private IEnumerator SyncExpedition()
        {
            syncingExpedition = true;
            try { yield return ExchangeExpeditionState(); }
            finally { syncingExpedition = false; }
        }

        private IEnumerator ExchangeExpeditionState()
        {
            var client = api;
            var prior = visit;
            var reply = new Reply<ExpeditionState>();
            Point? requested = null;
            if (prior != null && world != null)
            {
                requested = world.Feet();
                yield return SendExpeditionPose(requested.Value, reply);
            }
            else
                yield return client.Send(Expeditions + "/current", null, reply);
            if (client != api) yield break;
            nextExpeditionSync = Time.realtimeSinceStartupAsDouble + (visit == null ? 1d : .15d);
            if (busy || prior != visit) yield break;
            if (reply.Data == null)
            {
                if (prior != null && reply.Status is 403 or 404 or 409 or 410)
                {
                    ResetExpedition();
                    ShowMap(reply.Status == 409 ? reply.Error : "Поход завершён или вы вышли из группы.");
                }
                yield break;
            }
            var current = ActiveVisit(reply);
            if (current == null)
            {
                if (prior != null)
                {
                    ResetExpedition();
                    ShowMap("Поход завершён.");
                }
                yield break;
            }
            if (prior == null || current.visitId != prior.visitId || current.membershipId != prior.membershipId)
            {
                yield return OpenExpedition(current);
                yield break;
            }
            ApplyExpeditionPresence(current, requested);
            if (snapshot != null && current.revision > snapshot.revision)
            {
                yield return ReadSnapshot();
                if (!busy && !string.IsNullOrEmpty(inventoryOpen))
                {
                    yield return ReadInventory(poseConfirmed: true);
                    if (!busy && inventoryListShown) ShowInventory();
                }
            }
        }

        private static ExpeditionVisit ActiveVisit(Reply<ExpeditionState> reply) =>
            string.IsNullOrEmpty(reply.Data?.visit?.visitId) ? null : reply.Data.visit;

        private IEnumerator SendExpeditionPose(Point requested, Reply<ExpeditionState> result)
        {
            var body = new ExpeditionPose { membershipId = visit.membershipId, position = requested, yaw = world.Yaw };
            yield return api.Send(VisitPath + "/position", JsonUtility.ToJson(body), result);
        }

        private IEnumerator ConfirmExpeditionPose()
        {
            if (visit == null) yield break;
            while (syncingExpedition) yield return null;
            var reply = new Reply<ExpeditionState>();
            var requested = world.Feet();
            yield return SendExpeditionPose(requested, reply);
            var state = ActiveVisit(reply);
            if (state?.visitId == visit.visitId && state.membershipId == visit.membershipId)
                ApplyExpeditionPresence(state, requested);
        }

        private void ApplyExpeditionPresence(ExpeditionVisit state, Point? requested = null, bool entering = false)
        {
            visit = state;
            world.ShowPlayers(state.players, state.membershipId);
            var own = state.players?.FirstOrDefault(member => member.membershipId == state.membershipId);
            if (own != null && (entering || requested.HasValue &&
                (requested.Value.Vector - own.position.Vector).sqrMagnitude > .025f))
                world.SetPose(own.position, own.yaw);
        }

        private IEnumerator ShowExpeditionChoices()
        {
            if (busy) yield break;
            busy = true;
            choosingExpedition = true;
            hud.Menu("Групповой поход", "Загрузка сохранённых участков…", ShowMapFromExpedition);
            var reply = new Reply<ExpeditionSaves>();
            yield return api.Send(Expeditions + "/saved", null, reply);
            busy = false;
            if (!choosingExpedition) yield break;
            hud.Menu("Групповой поход", reply.Error ?? "", ShowMapFromExpedition);
            foreach (var saved in reply.Data?.locations ?? Array.Empty<ExpeditionSave>())
            {
                var name = SeasonName(saved.season);
                var id = saved.locationId;
                if (string.IsNullOrEmpty(id)) continue;
                var label = DateTimeOffset.TryParse(saved.updatedAt, CultureInfo.InvariantCulture, DateTimeStyles.None, out var updated)
                    ? updated.ToLocalTime().ToString("g", CultureInfo.GetCultureInfo("ru-RU"))
                    : id.Substring(0, Math.Min(id.Length, 8));
                hud.Choice($"{name} · {label}", () => StartCoroutine(StartExpedition(new ExpeditionResume { locationId = id })));
            }
            hud.Choice("Новый летний участок", () => StartCoroutine(StartExpedition(new ExpeditionSeason { season = "summer" })));
            hud.Choice("Новый зимний участок", () => StartCoroutine(StartExpedition(new ExpeditionSeason { season = "winter" })));
        }

        private void ShowMapFromExpedition()
        {
            if (busy) return;
            choosingExpedition = false;
            ShowMap();
        }

        private IEnumerator StartExpedition(Operation command)
        {
            if (busy) yield break;
            choosingExpedition = false;
            busy = true;
            var reply = new Reply<ExpeditionState>();
            yield return api.Send(Expeditions + "/enter", JsonUtility.ToJson(command), reply);
            var current = ActiveVisit(reply);
            if (current == null)
            {
                ShowMap(reply.Error ?? "Сервер не открыл групповой участок.");
                yield break;
            }
            yield return OpenExpedition(current);
        }

        private IEnumerator OpenExpedition(ExpeditionVisit current)
        {
            busy = true;
            choosingExpedition = false;
            HideSocialParty();
            ReleaseMouse();
            hud.Menu(SeasonName(current.season), "Загрузка группового участка…");
            var path = Expeditions + "/" + current.visitId;
            var scene = new Reply<SceneConfig>();
            yield return api.Send(path + "/scene", null, scene);
            var state = new Reply<BaseSnapshot>();
            if (ValidScene(scene.Data) && scene.Data.season == current.season)
                yield return api.Send(path + "/state", null, state);
            if (state.Data?.objects == null)
            {
                ResetExpedition();
                ShowMap(scene.Error ?? state.Error ?? "Сервер не прислал состояние участка.");
                nextExpeditionSync = Time.realtimeSinceStartupAsDouble + 2d;
                yield break;
            }
            if (world != null)
            {
                world.gameObject.SetActive(false);
                Destroy(world.gameObject);
                world = null;
                yield return null;
            }
            visit = current;
            season = current.season;
            inventoryOpen = null;
            OpenWorld(scene.Data, state.Data);
            ApplyExpeditionPresence(current, entering: true);
            yield return ReadInventory();
            FinishOpeningWorld();
        }

        private IEnumerator LeaveExpedition()
        {
            if (visit.leaderPlayerId != accountId)
            {
                notice = "Поход завершает лидер. Выйти из группы можно через её меню.";
                yield break;
            }
            busy = true;
            var reply = new Reply<ExpeditionState>();
            yield return api.Send(VisitPath + "/leave", JsonUtility.ToJson(new ExpeditionLeave { membershipId = visit.membershipId }), reply);
            if (reply.Data != null || reply.Status is 404 or 410)
            {
                ResetExpedition();
                ShowMap("Поход завершён.");
            }
            else
            {
                busy = false;
                notice = reply.Error ?? "Не удалось завершить поход.";
            }
        }

        private static string SeasonName(string value) => value == "winter" ? "Зимний участок" : "Летний участок";

        private string ExpeditionActionBody(string body) => visit == null ? body : AddMembership(body);

        private string AddMembership(string body) => "{\"membershipId\":\"" + visit.membershipId + "\"," + body.Substring(1);

        private string SharedChestPath(string chestId) => VisitPath + "/chests/" + Uri.EscapeDataString(chestId);

        private void TransferSharedChest(ItemStack item, string target, int quantity)
        {
            var direction = target == inventoryOpen ? "deposit" : "withdraw";
            var body = JsonUtility.ToJson(new ExpeditionChestTransfer
            {
                expectedRevision = snapshot.revision, instanceId = item.id, quantity = quantity, direction = direction,
            });
            StartCommand(body, false, sharedChestId: inventoryOpen);
        }

        [Serializable] private sealed class ExpeditionChestTransfer : Operation
        {
            public string instanceId, direction;
            public int quantity;
            public long expectedRevision;
        }
    }
}
