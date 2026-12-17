import { memo, useState, type Key, type ReactNode, type Ref } from "react";
import { pointerIntersection } from "@dnd-kit/collision";
import { Accessibility, type Draggable } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";
import { DragDropProvider, DragOverlay } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import type Theme from "../../../util/Theme";
import { isDefined } from "../../../util/util";
import { TableDragHandleContext, TableReorderContext } from "./tableReorderContext";
import { getMovingTableRowKeys } from "./tableRowOrder";
import useTable, { type TableReorderOptions } from "./useTable";
import "./TableReorder.css";

export type { TableRowMove } from "./tableRowOrder";
export type { TableReorderOptions } from "./useTable";

export interface TableColumn<Row> {
    id: string;
    header: ReactNode;
    renderCell: (row: Row) => ReactNode;
    columnClassName?: string;
    cellClassName?: string;
    headerTitle?: string;
    rowHeader?: boolean;
}

interface Props<Row, RowKey extends Key> {
    columns: readonly TableColumn<Row>[];
    rows: readonly Row[];
    getRowKey: (row: Row) => RowKey;
    theme: Theme;
    className?: string;
    compact?: boolean;
    headerOverrides?: Readonly<Record<string, ReactNode>>;
    /** Lets callers compare row data when the row reference changes. */
    isRowEqual?: (first: Row, second: Row) => boolean;
    reorder?: TableReorderOptions<RowKey>;
}

interface RowProps<Row> extends Pick<Props<Row, Key>, "columns" | "isRowEqual"> {
    row: Row;
    className?: string;
    rowRef?: Ref<HTMLTableRowElement>;
}

/** Renders a row with the configured cells and row headers. */
function TableRow<Row>({ columns, row, className, rowRef }: RowProps<Row>) {
    return (
        <tr ref={rowRef} className={className}>
            {columns.map(column => column.rowHeader ? (
                <th key={column.id} scope="row" className={column.cellClassName}>{column.renderCell(row)}</th>
            ) : (
                <td key={column.id} className={column.cellClassName}>{column.renderCell(row)}</td>
            ))}
        </tr>
    );
}

/** Reuses the row when its renderers, ref, marker, and data are unchanged. */
const MemoizedTableRow = memo(TableRow, (previous, next) =>
    previous.columns === next.columns && previous.isRowEqual === next.isRowEqual
    && previous.className === next.className && previous.rowRef === next.rowRef
    && (Object.is(previous.row, next.row) || next.isRowEqual?.(previous.row, next.row) === true),
) as typeof TableRow;

const SORTABLE_PLUGINS = [SortableKeyboardPlugin];
const REORDER_ANIMATION = { duration: 160, easing: "ease-out" };
const SELECTED_ROW = { selected: true };
const UNSELECTED_ROW = { selected: false };

/** Keeps a selected row from becoming a destination for its own moving group. */
function acceptsUnselectedRow(source: Pick<Draggable, "data">) {
    return source.data.selected !== true;
}

/** Registers a native row and its grip with dnd kit while keeping React in charge of row order. */
function SortableTableRow<Row>({ rowKey, index, selected, disabled, ...props }: RowProps<Row> & {
    rowKey: Key;
    index: number;
    selected: boolean;
    disabled: boolean;
}) {
    const { ref, handleRef } = useSortable({
        id: `${typeof rowKey}:${String(rowKey)}`,
        index,
        disabled,
        data: selected ? SELECTED_ROW : UNSELECTED_ROW,
        accept: selected ? acceptsUnselectedRow : undefined,
        collisionDetector: pointerIntersection,
        // Group moves and confirmation are applied together by React after the drop.
        plugins: SORTABLE_PLUGINS,
        transition: { ...REORDER_ANIMATION, idle: true },
    });
    return (
        <TableDragHandleContext.Provider value={handleRef}>
            <MemoizedTableRow {...props} rowRef={ref} />
        </TableDragHandleContext.Provider>
    );
}

/** Keeps the moving rows in list order with the grabbed row anchored to the overlay. */
function TableDragPreview<Row, RowKey extends Key>({
    rows, keys, leadIndex, selection, columns, tableClassName, columnGroup, bodyClassName,
}: Pick<Props<Row, RowKey>, "rows" | "columns"> & {
    keys: readonly RowKey[];
    leadIndex: number;
    selection?: ReadonlySet<RowKey>;
    tableClassName: string;
    columnGroup: ReactNode;
    bodyClassName: string;
}) {
    // Keep the group anchored to the same row throughout the drop animation.
    const [{ beforeLead, fromLead }] = useState(() => {
        const movingKeys = new Set(getMovingTableRowKeys(keys, keys[leadIndex], selection));
        const beforeLead: { key: RowKey; row: Row }[] = [];
        const fromLead: { key: RowKey; row: Row }[] = [];
        for (const [index, key] of keys.entries()) {
            if (!movingKeys.has(key)) continue;
            const section = index < leadIndex ? beforeLead : fromLead;
            section.push({ key, row: rows[index] });
        }
        return { beforeLead, fromLead };
    });

    /** Uses the same column widths and theme for both sections of the overlay. */
    function renderRows(entries: readonly { key: RowKey; row: Row }[], className = "") {
        return (
            <table className={`${tableClassName} shadow ${className}`}>
                {columnGroup}
                <tbody className={bodyClassName}>
                    {entries.map(({ key, row }) => <MemoizedTableRow key={key} columns={columns} row={row} />)}
                </tbody>
            </table>
        );
    }

    return (
        <div inert aria-hidden="true" className="table-reorder-preview">
            {beforeLead.length > 0 && renderRows(beforeLead, "table-reorder-preview-before")}
            {renderRows(fromLead)}
        </div>
    );
}

/** Renders the table and the drag overlay for reorderable rows. */
function Table<Row, RowKey extends Key>({
    columns, rows, getRowKey, theme, className = "", compact, headerOverrides, isRowEqual, reorder,
}: Props<Row, RowKey>) {
    const {
        displayRows, keys, selection, previewing, reorderDisabled, reorderControls, indicator, dragEvents,
    } = useTable(rows, getRowKey, reorder);
    const hasReorder = isDefined(reorderControls);
    const tableClassName = `table table-bordered m-0 ${theme.table}${compact ? " table-sm" : ""} ${className}`;
    const columnGroup = (
        <colgroup>
            {columns.map(column => <col key={column.id} className={column.columnClassName} />)}
        </colgroup>
    );
    const table = (
        <div className="table-responsive">
            <table className={tableClassName}>
                {columnGroup}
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
                        hasReorder ? (
                            <SortableTableRow key={keys[index]} rowKey={keys[index]} index={index} columns={columns} row={row}
                                isRowEqual={isRowEqual} selected={selection?.has(keys[index]) === true} disabled={reorderDisabled}
                                className={indicator?.key === keys[index] ? `table-drop-${indicator.edge}` : undefined} />
                        ) : <MemoizedTableRow key={keys[index]} columns={columns} row={row} isRowEqual={isRowEqual} />
                    ))}
                </tbody>
            </table>
        </div>
    );
    if (!hasReorder) return table;

    const rowLabel = indicator?.count === 1 ? reorder?.rowLabels?.singular ?? "row" : reorder?.rowLabels?.plural ?? "rows";
    return (
        <DragDropProvider {...dragEvents} plugins={defaults => defaults.filter(plugin => plugin !== Accessibility)}>
            <TableReorderContext.Provider value={reorderControls}>
                <div className="visually-hidden" aria-live="polite">
                    {indicator && `Move ${indicator.count} ${rowLabel} ${indicator.edge} ${String(indicator.key)}.`}
                    {previewing && "Previewing a reorder. Confirm or cancel to continue."}
                </div>
                {table}
            </TableReorderContext.Provider>
            <DragOverlay dropAnimation={REORDER_ANIMATION}>
                {source => isSortable(source) && source.index >= 0 && source.index < displayRows.length && (
                    <TableDragPreview key={source.id} rows={displayRows} keys={keys} leadIndex={source.index} selection={selection}
                        columns={columns} tableClassName={tableClassName} columnGroup={columnGroup} bodyClassName={theme.bg} />
                )}
            </DragOverlay>
        </DragDropProvider>
    );
}

export default memo(Table) as typeof Table;
