import { createContext, useEffect, useLayoutEffect, useRef, useState, type Key, type KeyboardEvent, type PointerEvent } from "react";
import { animateReorderPositions, captureReorderPositions, clearReorderShifts, measureReorderRows, shiftReorderRows, type ReorderRow } from "./tableReorderMotion";
import { previewTableRowMove, sameTableOrder, type TableRowMove } from "./tableRowOrder";

interface PointerDrag {
    id: number;
    originX: number;
    originY: number;
    x: number;
    y: number;
    started: boolean;
}

interface ActiveDrag<RowKey extends Key> {
    table: HTMLTableElement;
    keys: readonly RowKey[];
    leadKey: RowKey;
    rows: ReorderRow<RowKey>[];
    moving: ReorderRow<RowKey>[];
    remaining: ReorderRow<RowKey>[];
    gap?: number;
    pointer?: PointerDrag;
}

const SCROLL_EDGE = 48;
const SCROLL_STEP = 14;
const START_DISTANCE = 5;

/** Finds the drop target using unshifted row midpoints so it stays stable during animation. */
function findPointerGap({ table, remaining }: ActiveDrag<Key>, { x, y }: PointerDrag) {
    const { top, bottom } = table.getBoundingClientRect();
    const { left, right } = (table.parentElement ?? table).getBoundingClientRect();
    if (x < Math.max(0, left) || x > Math.min(window.innerWidth, right)
        || y < Math.max(0, top) || y > Math.min(window.innerHeight, bottom)) return undefined;

    let first = 0;
    let last = remaining.length;
    while (first < last) {
        const middle = Math.floor((first + last) / 2);
        const row = remaining[middle];
        if (y < top + row.top + row.height / 2) last = middle;
        else first = middle + 1;
    }
    return first;
}

/** Tracks pointer and keyboard reordering and emits a move for confirmation. */
export default function useTableReorderGesture<RowKey extends Key>(
    keys: readonly RowKey[],
    selection: ReadonlySet<RowKey> | undefined,
    disabled: boolean,
    onPreview: ((move: TableRowMove<RowKey>) => void) | undefined,
) {
    const active = useRef<ActiveDrag<RowKey> | undefined>(undefined);
    const scrollFrame = useRef<number | undefined>(undefined);
    const lastTable = useRef<HTMLTableElement | undefined>(undefined);
    const pendingMotion = useRef<ReturnType<typeof captureReorderPositions> | undefined>(undefined);
    const animations = useRef<Animation[]>([]);
    const [indicator, setIndicator] = useState<{ key: RowKey; edge: "before" | "after"; count: number }>();

    useEffect(() => () => {
        if (scrollFrame.current !== undefined) window.cancelAnimationFrame(scrollFrame.current);
        for (const animation of animations.current) animation.cancel();
    }, []);

    useLayoutEffect(() => {
        const drag = active.current;
        if (drag && (disabled || !sameTableOrder(drag.keys, keys, key => key))) stop(false);
        if (!pendingMotion.current) return;
        for (const animation of animations.current) animation.cancel();
        animations.current = animateReorderPositions(pendingMotion.current);
        pendingMotion.current = undefined;
    }, [disabled, indicator, keys]);

    /** Saves row positions for the animation after the next layout change. */
    function captureMotion() {
        if (lastTable.current) pendingMotion.current = captureReorderPositions(lastTable.current);
    }

    /** Picks up the lead row or its selected group and measures the starting layout. */
    function begin(handle: HTMLButtonElement, key: Key) {
        const table = handle.closest("table");
        const leadKey = keys.find(candidate => candidate === key);
        if (disabled || !table || active.current || leadKey === undefined) return undefined;
        pendingMotion.current = undefined;
        for (const animation of animations.current) animation.cancel();
        animations.current = [];
        const movingKeys = selection?.has(leadKey) ? selection : new Set([leadKey]);
        const rows = measureReorderRows(table, keys);
        const moving = rows.filter(row => movingKeys.has(row.key));
        const remaining = rows.filter(row => !movingKeys.has(row.key));
        if (remaining.length === 0) return undefined;
        const drag: ActiveDrag<RowKey> = { table, keys, leadKey, rows, moving, remaining };
        lastTable.current = table;
        active.current = drag;
        return drag;
    }

    /** Updates the insertion marker and shifts rows toward the proposed order. */
    function markGap(drag: ActiveDrag<RowKey>, gap: number | undefined) {
        if (drag.gap === gap) return;
        drag.gap = gap;
        if (gap === undefined) {
            shiftReorderRows(drag.table, drag.rows[0].top, drag.rows);
            setIndicator(undefined);
            return;
        }
        shiftReorderRows(drag.table, drag.rows[0].top, [
            ...drag.remaining.slice(0, gap), ...drag.moving, ...drag.remaining.slice(gap),
        ]);
        const before = drag.remaining[gap];
        setIndicator({
            key: (before ?? drag.remaining[gap - 1]).key,
            edge: before ? "before" : "after",
            count: drag.moving.length,
        });
    }

    /** Clears drag visuals and scrolling and optionally captures positions for the next animation. */
    function stop(animate = true) {
        const drag = active.current;
        if (drag) {
            if (animate && indicator) captureMotion();
            clearReorderShifts(drag.table, drag.rows);
        }
        active.current = undefined;
        if (scrollFrame.current !== undefined) window.cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = undefined;
        setIndicator(undefined);
        return drag;
    }

    /** Previews a valid drop that changes the row order. */
    function drop() {
        const drag = stop();
        if (!drag || drag.gap === undefined || disabled || !sameTableOrder(drag.keys, keys, key => key)) return;
        const move = {
            leadKey: drag.leadKey,
            keys: drag.moving.map(row => row.key),
            beforeKey: drag.remaining[drag.gap]?.key,
        };
        if (previewTableRowMove(keys, key => key, move) !== keys) onPreview?.(move);
    }

    /** Updates the drop target and scrolls near the viewport edge. */
    function updatePointer(drag: ActiveDrag<RowKey>, pointer: PointerDrag) {
        markGap(drag, findPointerGap(drag, pointer));
        const speed = pointer.y < SCROLL_EDGE ? -SCROLL_STEP : pointer.y > window.innerHeight - SCROLL_EDGE ? SCROLL_STEP : 0;
        if (speed === 0 || drag.gap === undefined || scrollFrame.current !== undefined) return;
        scrollFrame.current = window.requestAnimationFrame(() => {
            scrollFrame.current = undefined;
            if (active.current !== drag) return;
            const previous = window.scrollY;
            window.scrollBy(0, speed);
            if (window.scrollY !== previous) updatePointer(drag, pointer);
        });
    }

    /** Captures the pointer and records where the drag began. */
    function onPointerDown(event: PointerEvent<HTMLButtonElement>, key: Key) {
        if (event.button !== 0) return;
        const drag = begin(event.currentTarget, key);
        if (!drag) return;
        drag.pointer = {
            id: event.pointerId, originX: event.clientX, originY: event.clientY, x: event.clientX, y: event.clientY, started: false,
        };
        event.currentTarget.setPointerCapture?.(event.pointerId);
    }

    /** Updates the drag once the pointer crosses the movement threshold. */
    function onPointerMove(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        const pointer = drag?.pointer;
        if (!drag || !pointer || pointer.id !== event.pointerId) return;
        if (!pointer.started && Math.hypot(event.clientX - pointer.originX, event.clientY - pointer.originY) < START_DISTANCE) return;
        pointer.started = true;
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        if (scrollFrame.current !== undefined) window.cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = undefined;
        updatePointer(drag, pointer);
    }

    /** Resolves the final drop target at the release position. */
    function onPointerUp(event: PointerEvent<HTMLButtonElement>) {
        const drag = active.current;
        const pointer = drag?.pointer;
        if (!drag || !pointer || pointer.id !== event.pointerId) return;
        if (pointer.started) drag.gap = findPointerGap(drag, { ...pointer, x: event.clientX, y: event.clientY });
        drop();
    }

    /** Ends the drag when its pointer is canceled or capture is lost. */
    function onPointerCancel(event: PointerEvent<HTMLButtonElement>) {
        if (active.current?.pointer?.id === event.pointerId) stop();
    }

    /** Handles keyboard pickup, movement, drop, and cancellation. */
    function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, key: Key) {
        const drag = active.current;
        if (event.key === "Escape" && drag?.leadKey === key) {
            event.preventDefault();
            stop();
        } else if (event.key === " " || event.key === "Enter") {
            event.preventDefault();
            if (event.repeat) return;
            if (drag && !drag.pointer && drag.leadKey === key) drop();
            else if (!drag) {
                const pickedUp = begin(event.currentTarget, key);
                if (pickedUp) {
                    const index = keys.indexOf(pickedUp.leadKey);
                    const moving = new Set(pickedUp.moving.map(row => row.key));
                    markGap(pickedUp, keys.slice(0, index).filter(key => !moving.has(key)).length);
                }
            }
        } else if (drag && !drag.pointer && drag.leadKey === key && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            const gap = Math.max(0, Math.min(drag.remaining.length, (drag.gap ?? 0) + (event.key === "ArrowUp" ? -1 : 1)));
            markGap(drag, gap);
            (drag.remaining[gap] ?? drag.remaining[gap - 1]).row.scrollIntoView?.({ block: "nearest" });
        }
    }

    /** Cancels a keyboard drag when its handle loses focus. */
    function onBlur(key: Key) {
        if (active.current?.leadKey === key && !active.current.pointer) stop();
    }

    return { indicator, captureMotion, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, onBlur };
}

interface ReorderControls extends Omit<ReturnType<typeof useTableReorderGesture<Key>>, "indicator" | "captureMotion"> {
    pendingKey?: Key;
    disabledReason?: string;
    confirmationDisabled: boolean;
    confirm: () => void;
    cancel: () => void;
}

export const TableReorderContext = createContext<ReorderControls | undefined>(undefined);
