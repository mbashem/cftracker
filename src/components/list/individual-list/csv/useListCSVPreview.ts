import { useMemo, useState } from "react";
import type { ListItem } from "../../../../types/list";
import { LIST_CAPACITY } from "../practiceFields";
import {
    defaultCsvMapping, previewListCsv,
    type CsvField, type CsvFile, type CsvTimeUnit,
} from "./listCsv";

export default function useListCSVPreview(file: CsvFile, items: readonly ListItem[]) {
    const [mapping, setMapping] = useState(() => defaultCsvMapping(file.headers));
    const [unit, setUnit] = useState<CsvTimeUnit>(() => mapping.timeSpent === undefined ? "minutes" : "seconds");

    const preview = useMemo(() => {
        if (mapping.problemId === undefined) return undefined;
        const existingIds = new Set(items.map(item => item.problemId));
        const prepared = previewListCsv(file, mapping, unit, existingIds);
        return {
            ...prepared,
            skippedCount: prepared.rows.length - prepared.items.length,
            overCapacity: prepared.items.length + items.length > LIST_CAPACITY,
        };
    }, [file, mapping, unit, items]);

    function changeMapping(field: CsvField, column?: number) {
        setMapping(current => ({ ...current, [field]: column }));
    }

    return { mapping, unit, preview, changeMapping, setUnit };
}
