import type { Key } from "react";

export interface TableRowMove<RowKey extends Key> {
    leadKey: RowKey;
    keys: RowKey[];
    beforeKey?: RowKey;
}

export function sameTableOrder<Row>(first: readonly Row[], second: readonly Row[], getKey: (row: Row) => Key) {
    return first === second || (first.length === second.length && first.every((row, index) => getKey(row) === getKey(second[index])));
}

export function previewTableRowMove<Row, RowKey extends Key>(
    rows: readonly Row[], getKey: (row: Row) => RowKey, { keys, beforeKey }: TableRowMove<RowKey>,
) {
    const moving = new Set(keys);
    const movedRows = rows.filter(row => moving.has(getKey(row)));
    const remaining = rows.filter(row => !moving.has(getKey(row)));
    const index = beforeKey === undefined ? remaining.length : remaining.findIndex(row => getKey(row) === beforeKey);
    if (index < 0 || movedRows.length !== moving.size) return rows;
    remaining.splice(index, 0, ...movedRows);
    return sameTableOrder(rows, remaining, getKey) ? rows : remaining;
}
