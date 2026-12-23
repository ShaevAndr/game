using System;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace ElementalTactics
{
    internal sealed class BaseInventorySlot
    {
        public string Name, ItemId, Kind, ToolClassId, FrameColor;
        public int Quantity;
        public bool Held, Selected;
        public Action Open;
        public Action TakeInHand;
    }

    internal sealed class BaseInventorySlotButton : Button
    {
        public Action TakeInHand { private get; set; }

        public override void OnPointerClick(PointerEventData eventData)
        {
            if (eventData.button == PointerEventData.InputButton.Right)
            {
                if (IsActive() && IsInteractable()) TakeInHand?.Invoke();
                return;
            }
            base.OnPointerClick(eventData);
        }
    }
}
