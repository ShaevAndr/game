using System.Collections.Generic;
using System.Linq;

namespace ElementalTactics
{
    internal sealed partial class BasePrototype
    {
        private Blueprint activePlan;
        private int activeLayer;

        private sealed class Blueprint
        {
            public readonly string Name;
            public readonly string[][] Layers;
            public readonly int Width;
            public readonly int Height;

            public Blueprint(string name, params string[][] layers)
            {
                Name = name;
                Layers = layers;
                Width = layers.SelectMany(layer => layer).Max(row => row.Length);
                Height = layers.Max(layer => layer.Length);
            }
        }

        private static readonly Blueprint[] Plans =
        {
            new("Каменный навес",
                new[] { "KKK", "K.K", "KKK" },
                new[] { "D.D", "...", "D.D" },
                new[] { "DDD", "DDD", "DDD" }),
            new("Грядка с кладовой",
                new[] { "KKK", "KCT", "K.K" },
                new[] { "DDD", "D..", "D.D" }),
            new("Входная арка",
                new[] { "K.K" },
                new[] { "D.D" },
                new[] { "DDD" }),
            new("Стена с окном",
                new[] { "KKKKK" },
                new[] { "KK.KK" },
                new[] { "DDDDD" }),
            new("Площадка",
                new[] { "DDD", "DDD", "DDD" },
                new[] { "K.K", "...", "K.K" }),
        };

        private static readonly IReadOnlyDictionary<char, string> Legend = new Dictionary<char, string>
        {
            ['K'] = "masonry",
            ['D'] = "planks",
            ['C'] = "chest",
            ['T'] = "herb",
        };

        private void ChooseBuild()
        {
            if (busy) return;
            if (activePlan != null) ShowPlan(activePlan, activeLayer);
            else ShowBlueprints();
        }

        private void ShowBlueprints()
        {
            hud.Menu("Чертежи", "", hud.CloseMenu);
            foreach (var plan in Plans)
                hud.Choice(plan.Name, () => ShowPlan(plan, plan == activePlan ? activeLayer : 0), true);
            hud.Line("Отдельные элементы");
            foreach (var option in config.builds)
            {
                var costs = string.Join(", ", option.ingredients.Select(cost =>
                    $"{ItemName(cost.itemId)} {BackpackQuantity(cost.itemId)}/{cost.quantity}"));
                var title = $"{option.name} · {costs}";
                if (option.groupIds is { Length: > 0 })
                {
                    var groups = option.groupIds.Select(id => config.blockGroups?.FirstOrDefault(group => group.id == id)?.name ?? id);
                    title += "\n" + string.Join(" · ", groups);
                }
                hud.BuildChoice(option, title, () => SelectBuild(option), selected == option);
            }
        }

        private void ShowPlan(Blueprint plan, int layer)
        {
            activePlan = plan;
            activeLayer = layer;
            hud.Menu(plan.Name, "Вид сверху", hud.CloseMenu);
            hud.BlueprintLayers(plan.Layers.Length, layer, next => ShowPlan(plan, next));
            hud.BlueprintLayer(plan.Layers, layer, plan.Width, plan.Height);
            if (layer > 0) hud.Line("Приглушённые клетки показывают блоки на нижних слоях.");
            hud.Choice("Все чертежи и элементы", ShowBlueprints);

            var parts = plan.Layers.SelectMany(rows => rows.SelectMany(row => row))
                .Where(Legend.ContainsKey).GroupBy(cell => cell)
                .Select(group => (Symbol: group.Key, Count: group.Count(),
                    Option: config.builds.FirstOrDefault(option => option.kind == Legend[group.Key])))
                .Where(entry => entry.Option != null).ToArray();

            hud.Line("Элементы чертежа");
            foreach (var part in parts)
            {
                var entry = part.Option;
                hud.BuildChoice(entry, $"{entry.name} × {part.Count} · взять", () => SelectBuild(entry));
            }
            var costs = parts.SelectMany(part => part.Option.ingredients.Select(cost => (cost.itemId, Amount: cost.quantity * part.Count)))
                .GroupBy(cost => cost.itemId)
                .Select(group => $"{ItemName(group.Key)} {BackpackQuantity(group.Key)}/{group.Sum(cost => cost.Amount)}");
            hud.Line("На весь чертёж · " + string.Join(", ", costs));
        }
    }
}
