import { useMemo, useRef, useState, type ReactNode } from "react";
import type { ListItem } from "../../../../types/list";
import type Theme from "../../../../util/Theme";
import Table, { type TableColumn } from "../../../common/display/Table";
import Select from "../../../common/forms/Input/Select";
import Pagination from "../../../common/navigation/Pagination";
import { LIST_CAPACITY } from "../practiceFields";
import { CSV_FIELDS, type CsvFile, type CsvImportBatch, type CsvPreviewRow } from "./listCsv";
import useListCSVPreview from "./useListCSVPreview";

const PREVIEW_PAGE_SIZE = 25;

interface Props {
    file: CsvFile;
    items: readonly ListItem[];
    theme: Theme;
    renderImportAction: (batch: CsvImportBatch) => ReactNode;
}

const columns: TableColumn<CsvPreviewRow>[] = [
    { id: "number", header: "Row", renderCell: row => row.number },
    { id: "problemId", header: "Problem", renderCell: row => row.problemId },
    { id: "result", header: "Result", renderCell: row => row.result },
];
const getRowKey = (row: CsvPreviewRow) => row.number;

export default function ListCsvPreview({ file, items, theme, renderImportAction }: Props) {
    const { mapping, unit, preview, changeMapping, setUnit } = useListCSVPreview(file, items);
    const [page, setPage] = useState(0);
    const previewViewport = useRef<HTMLDivElement>(null);
    const rows = preview?.rows;
    const rowCount = rows?.length ?? 0;
    const pageRows = useMemo(() => {
        const start = page * PREVIEW_PAGE_SIZE;
        return rows?.slice(start, start + PREVIEW_PAGE_SIZE);
    }, [rows, page]);
    const columnOptions = file.headers.map((header, index) => [index, header || `Column ${index + 1}`] as const);
    const readyCount = preview?.items.length ?? 0;

    function changePage(nextPage: number) {
        setPage(nextPage);
        if (previewViewport.current) previewViewport.current.scrollTop = 0;
    }

    return (
        <>
            <div className="row g-2">
                {CSV_FIELDS.map(([field, label]) => (
                    <label key={field} className="col-sm-6">
                        {label}
                        <Select
                            value={mapping[field] ?? ""}
                            onValueChange={value => {
                                changeMapping(field, value === "" ? undefined : Number(value));
                                changePage(0);
                            }}
                            options={[["", field === "problemId" ? "Choose a column" : "Skip field"], ...columnOptions]}
                        />
                    </label>
                ))}
                {mapping.timeSpent !== undefined && (
                    <label className="col-sm-6">
                        Active time unit
                        <Select value={unit} onValueChange={value => {
                            setUnit(value === "minutes" ? "minutes" : "seconds");
                            changePage(0);
                        }}
                            options={[["seconds", "Seconds"], ["minutes", "Minutes"]]} />
                    </label>
                )}
            </div>
            {preview ? (
                <>
                    {readyCount > 0 ? (
                        <p className="mb-0" role="status">
                            {readyCount} ready to add at the bottom of this list. {preview.skippedCount} will be skipped.
                        </p>
                    ) : rowCount === 0 ? (
                        <p className="mb-0" role="status">This CSV has no practice records.</p>
                    ) : preview.existingCount === rowCount ? (
                        <p className="mb-0" role="status">Every problem in this CSV is already in this list.</p>
                    ) : (
                        <p className="theme-text-danger mb-0" role="alert">No rows can be imported. Check the row results below.</p>
                    )}
                    {preview.overCapacity && <p role="alert">This import exceeds the {LIST_CAPACITY.toLocaleString()}-item list limit.</p>}
                    {pageRows && pageRows.length > 0 && (
                        <div ref={previewViewport} className="table-responsive" style={{ maxHeight: "16rem" }}
                            tabIndex={0} role="region" aria-label="CSV preview">
                            <Table compact theme={theme} columns={columns} rows={pageRows} getRowKey={getRowKey} />
                        </div>
                    )}
                    {rowCount > PREVIEW_PAGE_SIZE && (
                        <Pagination compact label="CSV preview pages" theme={theme}
                            selected={page} perPage={PREVIEW_PAGE_SIZE} totalCount={rowCount}
                            pageSelected={changePage} />
                    )}
                    {renderImportAction(preview)}
                </>
            ) : <p className="mb-0" role="status">Choose the column that contains the problem IDs.</p>}
        </>
    );
}
