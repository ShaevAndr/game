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

            public Blueprint(string name, params string[][] layers)
            {
                Name = name;
                Layers = layers;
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
                hud.Choice($"{option.name} · {costs}", () => SelectBuild(option), selected == option);
            }
        }

        private void ShowPlan(Blueprint plan, int layer)
        {
            activePlan = plan;
            activeLayer = layer;
            hud.Menu(plan.Name, $"Вид сверху · слой {layer + 1} из {plan.Layers.Length}", hud.CloseMenu);
            hud.BlueprintLayer(plan.Layers[layer]);
            if (layer > 0) hud.Choice("Предыдущий слой", () => ShowPlan(plan, layer - 1));
            if (layer + 1 < plan.Layers.Length) hud.Choice("Следующий слой", () => ShowPlan(plan, layer + 1), true);
            hud.Choice("Все чертежи и элементы", ShowBlueprints);

            var parts = plan.Layers.SelectMany(rows => rows.SelectMany(row => row))
                .Where(Legend.ContainsKey).GroupBy(cell => cell)
                .Select(group => (Symbol: group.Key, Count: group.Count(),
                    Option: config.builds.FirstOrDefault(option => option.kind == Legend[group.Key])))
                .Where(entry => entry.Option != null).ToArray();

            hud.Line("Легенда · пустые клетки оставьте свободными");
            foreach (var part in parts)
            {
                var entry = part.Option;
                hud.Choice($"{part.Symbol} · {entry.name} × {part.Count} · взять", () => SelectBuild(entry));
            }
            var costs = parts.SelectMany(part => part.Option.ingredients.Select(cost => (cost.itemId, Amount: cost.quantity * part.Count)))
                .GroupBy(cost => cost.itemId)
                .Select(group => $"{ItemName(group.Key)} {BackpackQuantity(group.Key)}/{group.Sum(cost => cost.Amount)}");
            hud.Line("На весь чертёж · " + string.Join(", ", costs));
        }
    }
}
