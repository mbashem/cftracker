import { useLayoutEffect, useMemo, useRef, useState, type Key } from "react";
import { isDefined } from "../../../util/util";
import { previewTableRowMove, sameTableOrder, type TableRowMove } from "./tableRowOrder";
import useTableDrag from "./useTableDrag";

export interface TableReorderOptions<RowKey extends Key> {
    handleColumnId: string;
    selection?: ReadonlySet<RowKey>;
    /** Blocks dragging and confirmation while preserving a valid preview. */
    disabledReason?: string;
    rowLabels?: { singular: string; plural: string };
    onPreviewChange?: (previewing: boolean) => void;
    onConfirm: (move: TableRowMove<RowKey>) => void | Promise<void>;
    onError?: (reason: unknown) => void;
}

export interface ReorderConfirmation {
    confirmationDisabled: boolean;
    cancelDisabled: boolean;
    confirm: () => void;
    cancel: () => void;
}

/** Owns the displayed order, reorder availability, and preview and save lifecycle. */
export default function useTable<Row, RowKey extends Key>(
    rows: readonly Row[], getRowKey: (row: Row) => RowKey, reorder?: TableReorderOptions<RowKey>,
) {
    const [draft, setDraft] = useState<{ move: TableRowMove<RowKey>; original: readonly Row[] }>();
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const hasReorder = isDefined(reorder);
    // A changed row order invalidates the draft, while cell edits can use the same move.
    const pendingMove = useMemo(() => (
        hasReorder && isDefined(draft) && sameTableOrder(draft.original, rows, getRowKey) ? draft.move : undefined
    ), [draft, hasReorder, rows, getRowKey]);
    const previewing = isDefined(pendingMove);
    if (isDefined(draft) && !previewing) setDraft(undefined);

    const onPreviewChange = reorder?.onPreviewChange;
    useLayoutEffect(() => {
        onPreviewChange?.(previewing);
    }, [onPreviewChange, previewing]);

    const displayRows = useMemo(() => (
        isDefined(pendingMove) ? previewTableRowMove(rows, getRowKey, pendingMove) : rows
    ), [rows, getRowKey, pendingMove]);
    const singularRowLabel = reorder?.rowLabels?.singular ?? "row";
    let disabledReason = reorder?.disabledReason;
    const confirmationDisabled = saving || isDefined(disabledReason);
    if (!isDefined(disabledReason) && saving) disabledReason = "Wait for the current reorder to finish.";
    if (!isDefined(disabledReason) && previewing) disabledReason = "Confirm or cancel the current reorder.";
    const selection = reorder?.selection;
    const checkSelection = hasReorder && !isDefined(disabledReason);
    const { keys, allRowsSelected } = useMemo(() => {
        const keys = displayRows.map(getRowKey);
        const allRowsSelected = checkSelection && keys.length >= 2 && isDefined(selection)
            && selection.size >= keys.length && keys.every(key => selection.has(key));
        return { keys, allRowsSelected };
    }, [displayRows, getRowKey, checkSelection, selection]);
    if (checkSelection && (keys.length < 2 || allRowsSelected)) {
        disabledReason = `Leave at least one other ${singularRowLabel} to drop beside.`;
    }
    const reorderDisabled = !hasReorder || isDefined(disabledReason);
    const { indicator, dragAnnouncement, setDragAnnouncement, ...dragEvents } = useTableDrag(
        keys, selection, reorderDisabled, move => setDraft({ move, original: rows }), reorder?.rowLabels,
    );

    /** Locks synchronously so a second confirmation cannot run before React disables the button. */
    async function confirmReorder() {
        if (!isDefined(reorder) || !isDefined(pendingMove) || confirmationDisabled || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            await reorder.onConfirm(pendingMove);
        } catch (reason) {
            if (isDefined(reorder.onError)) reorder.onError(reason);
            else console.error(reason);
        } finally {
            savingRef.current = false;
            setSaving(false);
            setDraft(undefined);
        }
    }

    const confirmation: ReorderConfirmation | undefined = previewing ? {
        confirmationDisabled,
        cancelDisabled: saving,
        confirm: () => void confirmReorder(),
        cancel: () => {
            if (savingRef.current) return;
            setDraft(undefined);
            setDragAnnouncement("Reorder preview canceled.");
        },
    } : undefined;

    return { displayRows, keys, selection, previewing, reorderDisabled, disabledReason, pendingKey: pendingMove?.leadKey, confirmation, indicator, dragAnnouncement, dragEvents };
}
