import type { Key } from "react";
import { isDefined } from "../../../util/util";

export interface TableRowMove<RowKey extends Key> {
    leadKey: RowKey;
    keys: RowKey[];
    beforeKey?: RowKey;
}

/** Gets the moving group in table order, or only the grabbed row when it is unselected. */
export function getMovingTableRowKeys<RowKey extends Key>(
    keys: readonly RowKey[], leadKey: RowKey, selection?: ReadonlySet<RowKey>,
) {
    return selection?.has(leadKey) ? keys.filter(key => selection.has(key)) : [leadKey];
}

/** Compares the sequence of row keys independently of cell values. */
export function sameTableOrder<Row>(first: readonly Row[], second: readonly Row[], getKey: (row: Row) => Key) {
    return first === second || (first.length === second.length && first.every((row, index) => getKey(row) === getKey(second[index])));
}

/** Moves the group before its anchor or to the end, preserving its relative order. */
export function previewTableRowMove<Row, RowKey extends Key>(
    rows: readonly Row[], getKey: (row: Row) => RowKey, { keys, beforeKey }: TableRowMove<RowKey>,
) {
    const moving = new Set(keys);
    const movedRows = rows.filter(row => moving.has(getKey(row)));
    const remaining = rows.filter(row => !moving.has(getKey(row)));
    const index = isDefined(beforeKey) ? remaining.findIndex(row => getKey(row) === beforeKey) : remaining.length;
    if (index < 0 || movedRows.length !== moving.size) return rows;
    remaining.splice(index, 0, ...movedRows);
    return sameTableOrder(rows, remaining, getKey) ? rows : remaining;
}
