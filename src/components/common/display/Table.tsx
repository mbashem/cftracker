import { memo, useLayoutEffect, useMemo, useRef, useState, type Key, type ReactNode } from "react";
import type Theme from "../../../util/Theme";
import useTableReorderGesture, { TableReorderContext } from "./table/useTableReorderGesture";
import { previewTableRowMove, sameTableOrder, type TableRowMove } from "./table/tableRowOrder";
import "./table/TableReorder.css";

export type { TableRowMove } from "./table/tableRowOrder";

export interface TableColumn<Row> {
    id: string;
    header: ReactNode;
    renderCell: (row: Row) => ReactNode;
    columnClassName?: string;
    cellClassName?: string;
    headerTitle?: string;
    rowHeader?: boolean;
}

export interface TableReorderOptions<RowKey extends Key> {
    selection?: ReadonlySet<RowKey>;
    disabledReason?: string;
    busy?: boolean;
    rowLabels?: { singular: string; plural: string };
    onPreviewChange?: (previewing: boolean) => void;
    onConfirm: (move: TableRowMove<RowKey>) => void | Promise<void>;
    onError?: (reason: unknown) => void;
}

interface Props<Row, RowKey extends Key> {
    columns: readonly TableColumn<Row>[];
    rows: readonly Row[];
    getRowKey: (row: Row) => RowKey;
    theme: Theme;
    className?: string;
    compact?: boolean;
    headerOverrides?: Readonly<Record<string, ReactNode>>;
    isRowEqual?: (first: Row, second: Row) => boolean;
    reorder?: TableReorderOptions<RowKey>;
}

interface RowProps<Row> extends Pick<Props<Row, Key>, "columns" | "isRowEqual"> {
    row: Row;
    className?: string;
}

/** Renders a row with the configured cells and row headers. */
function TableRow<Row>({ columns, row, className }: RowProps<Row>) {
    return (
        <tr className={className}>
            {columns.map(column => column.rowHeader ? (
                <th key={column.id} scope="row" className={column.cellClassName}>{column.renderCell(row)}</th>
            ) : (
                <td key={column.id} className={column.cellClassName}>{column.renderCell(row)}</td>
            ))}
        </tr>
    );
}

/** Preserves rows whose columns, data, and drop marker are unchanged. */
const MemoizedTableRow = memo(TableRow, (previous, next) =>
    previous.columns === next.columns && previous.isRowEqual === next.isRowEqual
    && previous.className === next.className
    && (Object.is(previous.row, next.row) || next.isRowEqual?.(previous.row, next.row) === true),
) as typeof TableRow;

/** Renders keyed rows and manages the draft when reordering is enabled. */
function Table<Row, RowKey extends Key>({
    columns, rows, getRowKey, theme, className = "", compact, headerOverrides, isRowEqual, reorder,
}: Props<Row, RowKey>) {
    const [draft, setDraft] = useState<{ move: TableRowMove<RowKey>; original: readonly Row[] }>();
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const pendingMove = draft && reorder && !reorder.disabledReason && sameTableOrder(draft.original, rows, getRowKey) ? draft.move : undefined;
    if (draft && !pendingMove) setDraft(undefined);

    const previewing = pendingMove !== undefined;
    const onPreviewChange = reorder?.onPreviewChange;
    useLayoutEffect(() => {
        onPreviewChange?.(previewing);
    }, [onPreviewChange, previewing]);

    const displayRows = useMemo(() => pendingMove ? previewTableRowMove(rows, getRowKey, pendingMove) : rows, [rows, getRowKey, pendingMove]);
    const keys = useMemo(() => displayRows.map(getRowKey), [displayRows, getRowKey]);
    const singularRowLabel = reorder?.rowLabels?.singular ?? "row";
    let disabledReason = reorder?.disabledReason;
    if (!disabledReason && pendingMove) disabledReason = "Confirm or cancel the current reorder.";
    const busy = saving || reorder?.busy === true;
    if (!disabledReason && busy) disabledReason = "Wait for the current change to finish.";
    if (!disabledReason && reorder && (keys.length < 2 || keys.every(key => reorder.selection?.has(key)))) {
        disabledReason = `Leave at least one other ${singularRowLabel} to drop beside.`;
    }
    const { indicator, captureMotion, ...reorderHandlers } = useTableReorderGesture(
        keys, reorder?.selection, !reorder || disabledReason !== undefined, move => setDraft({ move, original: rows }),
    );

    /** Submits the staged move once and clears the preview when the save finishes. */
    async function confirmReorder() {
        if (!reorder || !pendingMove || busy || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        try {
            await reorder.onConfirm(pendingMove);
        } catch (reason) {
            if (reorder.onError) reorder.onError(reason);
            else console.error(reason);
        } finally {
            savingRef.current = false;
            setSaving(false);
            setDraft(undefined);
        }
    }

    const table = (
        <div className="table-responsive">
            <table className={`table table-bordered m-0 ${theme.table}${compact ? " table-sm" : ""} ${className}`}>
                <colgroup>
                    {columns.map(column => <col key={column.id} className={column.columnClassName} />)}
                </colgroup>
                <thead className={theme.thead}>
                    <tr>
                        {columns.map(column => (
                            <th key={column.id} scope="col" title={column.headerTitle}>
                                {headerOverrides?.[column.id] ?? column.header}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className={theme.bg}>
                    {displayRows.map((row, index) => (
                        <MemoizedTableRow key={keys[index]} columns={columns} row={row} isRowEqual={isRowEqual}
                            className={indicator?.key === keys[index] ? `table-drop-${indicator.edge}` : undefined} />
                    ))}
                </tbody>
            </table>
        </div>
    );
    if (!reorder) return table;

    const rowLabel = indicator?.count === 1 ? singularRowLabel : reorder.rowLabels?.plural ?? "rows";
    return (
        <TableReorderContext.Provider value={{
            ...reorderHandlers,
            pendingKey: pendingMove?.leadKey,
            disabledReason,
            saving: busy,
            confirm: () => void confirmReorder(),
            cancel: () => {
                captureMotion();
                setDraft(undefined);
            },
        }}>
            <div className="visually-hidden" aria-live="polite">
                {indicator && `Move ${indicator.count} ${rowLabel} ${indicator.edge} ${String(indicator.key)}.`}
                {pendingMove && "Previewing a reorder. Confirm or cancel to continue."}
            </div>
            {table}
        </TableReorderContext.Provider>
    );
}

export default memo(Table) as typeof Table;
