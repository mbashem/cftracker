import type { Key } from "react";

export interface ReorderRow<RowKey extends Key> {
    key: RowKey;
    row: HTMLTableRowElement;
    top: number;
    height: number;
}

const OFFSET = "--table-reorder-offset";
const REORDERING = "data-reorder-preview";

/** Measures row positions and heights relative to the table before dragging. */
export function measureReorderRows<RowKey extends Key>(table: HTMLTableElement, keys: readonly RowKey[]): ReorderRow<RowKey>[] {
    const tableTop = table.getBoundingClientRect().top;
    return Array.from(table.tBodies[0].rows, (row, index) => {
        const { top, height } = row.getBoundingClientRect();
        return { key: keys[index], row, top: top - tableTop, height };
    });
}

/** Moves rows visually while preserving their DOM order. */
export function shiftReorderRows(table: HTMLTableElement, firstTop: number, displayOrder: readonly ReorderRow<Key>[]) {
    table.setAttribute(REORDERING, "");
    let top = firstTop;
    for (const entry of displayOrder) {
        const distance = top - entry.top;
        const offset = distance === 0 ? "" : `${distance}px`;
        if (entry.row.style.getPropertyValue(OFFSET) !== offset) entry.row.style.setProperty(OFFSET, offset);
        top += entry.height;
    }
}

/** Clears drag offsets and their CSS transitions. */
export function clearReorderShifts(table: HTMLTableElement, rows: readonly ReorderRow<Key>[]) {
    table.removeAttribute(REORDERING);
    for (const { row } of rows) row.style.removeProperty(OFFSET);
}

/** Captures current visual positions before the row order changes. */
export function captureReorderPositions(table: HTMLTableElement) {
    const top = table.getBoundingClientRect().top;
    return {
        table,
        positions: new Map(Array.from(table.tBodies[0].rows, row => [row, row.getBoundingClientRect().top - top])),
    };
}

/** Animates visible rows from captured positions into the new layout. */
export function animateReorderPositions({ table, positions }: ReturnType<typeof captureReorderPositions>) {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return [];
    const top = table.getBoundingClientRect().top;
    const animations: Animation[] = [];
    for (const [row, previousTop] of positions) {
        const bounds = row.getBoundingClientRect();
        const distance = previousTop - (bounds.top - top);
        if (Math.max(bounds.bottom, bounds.bottom + distance) < 0
            || Math.min(bounds.top, bounds.top + distance) > window.innerHeight) continue;
        if (distance === 0 || !row.animate) continue;
        animations.push(row.animate([{ transform: `translateY(${distance}px)` }, { transform: "none" }], {
            duration: 160, easing: "ease-out",
        }));
    }
    return animations;
}
