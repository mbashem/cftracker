import { useLayoutEffect, useRef, useState, type Key } from "react";
import type { CollisionEvent, DragDropManager, DragEndEvent, DragOverEvent, DragStartEvent } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import { isDefined } from "../../../util/util";
import { getMovingTableRowKeys, previewTableRowMove, sameTableOrder, type TableRowMove } from "./tableRowOrder";

interface TableDrag<RowKey extends Key> {
    manager: DragDropManager;
    order: readonly RowKey[];
    sourceIndex: number;
    group: Omit<TableRowMove<RowKey>, "beforeKey">;
    moving: ReadonlySet<RowKey>;
}

/** Adapts dnd kit targets to one staged move for the selected rows. */
export default function useTableDrag<RowKey extends Key>(
    keys: readonly RowKey[], selection: ReadonlySet<RowKey> | undefined, disabled: boolean,
    onPreview: (move: TableRowMove<RowKey>) => void,
) {
    const active = useRef<TableDrag<RowKey> | undefined>(undefined);
    const [indicator, setIndicator] = useState<{ key: RowKey; edge: "before" | "after"; count: number }>();

    useLayoutEffect(() => {
        const drag = active.current;
        if (isDefined(drag) && (disabled || !sameTableOrder(drag.order, keys, key => key))) {
            drag.manager.actions.stop({ canceled: true });
        }
    }, [disabled, keys]);

    /** Snapshots the starting order and the selected group when the grip picks up a row. */
    function onDragStart({ operation: { source } }: DragStartEvent, manager: DragDropManager) {
        if (!isSortable(source) || disabled) return;
        const leadKey = keys[source.index];
        if (!isDefined(leadKey)) return;
        const moving = getMovingTableRowKeys(keys, leadKey, selection);
        active.current = { manager, order: keys, sourceIndex: source.index, group: { leadKey, keys: moving }, moving: new Set(moving) };
    }

    /** Uses the pointer half of a row or the keyboard direction to choose its insertion edge. */
    function getDrop(drag: TableDrag<RowKey>, target: DragOverEvent["operation"]["target"], pointerY?: number) {
        if (!isSortable(target)) return undefined;
        const key = drag.order[target.index];
        if (!isDefined(key) || drag.moving.has(key)) return undefined;
        const before = isDefined(pointerY) && isDefined(target.shape)
            ? pointerY < target.shape.center.y : target.index < drag.sourceIndex;
        return { key, index: target.index, edge: before ? "before" : "after" } as const;
    }

    /** Moves the marker only when the proposed insertion point changes. */
    function showDrop(target: DragOverEvent["operation"]["target"], pointerY?: number) {
        const drag = active.current;
        const drop = isDefined(drag) ? getDrop(drag, target, pointerY) : undefined;
        if (!isDefined(drag) || !isDefined(drop)) {
            setIndicator(undefined);
            return;
        }
        const { key, edge } = drop;
        setIndicator(current => current?.key === key && current.edge === edge ? current : { key, edge, count: drag.group.keys.length });
    }

    /** Updates the pointer marker even when the pointer crosses the midpoint of the same target row. */
    function onCollision({ collisions }: CollisionEvent, manager: DragDropManager) {
        const { activatorEvent, position } = manager.dragOperation;
        if (!(activatorEvent instanceof PointerEvent)) return;
        const collision = collisions[0];
        showDrop(isDefined(collision) ? manager.registry.droppables.get(collision.id) ?? null : null, position.current.y);
    }

    /** Updates the marker when the keyboard sensor chooses another row. */
    function onDragOver({ operation: { target, activatorEvent } }: DragOverEvent) {
        if (!(activatorEvent instanceof PointerEvent)) showDrop(target);
    }

    /** Stages a valid drop and leaves saving to the confirmation controls. */
    function onDragEnd({ canceled, nativeEvent, operation: { target, activatorEvent, position } }: DragEndEvent) {
        const drag = active.current;
        active.current = undefined;
        setIndicator(undefined);
        if (canceled || disabled || !isDefined(drag) || !sameTableOrder(drag.order, keys, key => key)) return;
        const pointer = nativeEvent instanceof PointerEvent ? { x: nativeEvent.clientX, y: nativeEvent.clientY } : undefined;
        if (isDefined(pointer) && !target?.shape?.containsPoint(pointer)) return;
        const pointerY = activatorEvent instanceof PointerEvent ? pointer?.y ?? position.current.y : undefined;
        const drop = getDrop(drag, target, pointerY);
        if (!isDefined(drop)) return;
        const beforeKey = drop.edge === "before" ? drop.key : drag.order.slice(drop.index + 1).find(key => !drag.moving.has(key));
        const move = { ...drag.group, beforeKey };
        if (previewTableRowMove(keys, key => key, move) !== keys) onPreview(move);
    }

    return { indicator, onDragStart, onCollision, onDragOver, onDragEnd };
}
