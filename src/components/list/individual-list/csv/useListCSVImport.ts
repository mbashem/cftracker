import { useEffect, useRef, useState } from "react";
import { parseListCsv, type CsvFile, type CsvImportBatch, type ListCsvImporter } from "./listCsv";

interface SelectedCsv {
    version: number;
    file: CsvFile;
}

type ImportFeedback =
    | { kind: "error"; message: string }
    | { kind: "success"; addedCount: number; skippedCount: number };

export default function useListCSVImport(busy: boolean, onImport: ListCsvImporter) {
    const [selected, setSelected] = useState<SelectedCsv>();
    const [feedback, setFeedback] = useState<ImportFeedback>();
    const fileVersion = useRef(0);

    useEffect(() => () => { fileVersion.current++; }, []);

    function reportError(version: number, reason: unknown, fallback: string) {
        if (fileVersion.current !== version) return;
        console.error(fallback, reason);
        setFeedback({ kind: "error", message: reason instanceof Error ? reason.message : fallback });
    }

    async function readFile(selectedFile?: File) {
        const version = ++fileVersion.current;
        setSelected(undefined);
        setFeedback(undefined);
        if (!selectedFile) return;

        try {
            const text = await selectedFile.text();
            if (fileVersion.current !== version) return;
            setSelected({ version, file: parseListCsv(text) });
        } catch (reason) {
            reportError(version, reason, "Could not read the CSV file.");
        }
    }

    async function submit(batch: CsvImportBatch) {
        if (busy || !selected || selected.version !== fileVersion.current || !batch.items.length || batch.overCapacity) return;
        const { version } = selected;
        setFeedback(undefined);

        try {
            const { added, duplicateProblemIds } = await onImport(batch.items);
            if (fileVersion.current !== version) return;
            setSelected(undefined);
            setFeedback({
                kind: "success",
                addedCount: added.length,
                skippedCount: batch.skippedCount + duplicateProblemIds.length,
            });
        } catch (reason) {
            reportError(version, reason, "Failed to import CSV.");
        }
    }

    return { selected, feedback, readFile, submit };
}
