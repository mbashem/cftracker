import type { ListItem } from "../../../../types/list";
import type Theme from "../../../../util/Theme";
import Button from "../../../common/buttons/Button";
import Input from "../../../common/forms/Input/Input";
import type { ListCsvImporter } from "./listCsv";
import ListCsvPreview from "./ListCsvPreview";
import useListCSVImport from "./useListCSVImport";

interface Props {
    items: readonly ListItem[];
    busy: boolean;
    theme: Theme;
    onImport: ListCsvImporter;
}

export default function ListCsvImport({ items, busy, theme, onImport }: Props) {
    const { selected, feedback, readFile, submit } = useListCSVImport(busy, onImport);

    return (
        <fieldset disabled={busy} className="d-grid gap-3">
            {feedback?.kind === "error" && <p role="alert" className="theme-text-danger mb-0">{feedback.message}</p>}
            <label>
                CSV file
                <Input type="file" accept=".csv,text/csv" onFileChange={readFile} />
            </label>
            {selected && (
                <ListCsvPreview
                    key={selected.version}
                    file={selected.file}
                    items={items}
                    theme={theme}
                    renderImportAction={batch => {
                        const count = batch.items.length;
                        if (count === 0) return null;
                        return (
                            <Button variant="primary" disabled={batch.overCapacity} onClick={() => void submit(batch)}>
                                {busy ? "Importing…" : `Import ${count} ${count === 1 ? "problem" : "problems"}`}
                            </Button>
                        );
                    }}
                />
            )}
            {feedback?.kind === "success" && (
                <p role="status" className="mb-0">Imported {feedback.addedCount} · Skipped {feedback.skippedCount}.</p>
            )}
        </fieldset>
    );
}
