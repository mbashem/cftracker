import type { ListAddResult, ListItem, ListItemInput, ListWithItem } from "../../../../types/list";
import { DIFFICULTY_OPTIONS, HELP_OPTIONS, STATUS_OPTIONS, normalizeSolvedOn, practiceError } from "../practiceFields";

const BASE_CSV_FIELDS = [
    ["problemId", "Problem ID", "problem_id"],
    ["status", "Status", "status"],
    ["helpUsed", "Help used", "help_used"],
    ["solvedOn", "Solved on (date, time, timezone)", "solved_on"],
    ["timeSpent", "Active time", "time_spent_seconds"],
    ["notes", "Notes", "notes"],
] as const;

export const CSV_FIELDS = [
    ...BASE_CSV_FIELDS,
    ["difficulty", "Practice difficulty", "difficulty"],
] as const;

export type CsvField = typeof CSV_FIELDS[number][0];
export type CsvMapping = Partial<Record<CsvField, number>>;
export type CsvTimeUnit = "seconds" | "minutes";

export interface CsvFile {
    headers: string[];
    records: string[][];
}

export interface CsvPreviewRow {
    number: number;
    problemId: string;
    result: string;
}

export interface CsvImportBatch {
    items: ListItemInput[];
    skippedCount: number;
    overCapacity: boolean;
}

export type ListCsvImporter = (items: ListItemInput[]) => Promise<ListAddResult>;

const EXPORT_HEADERS = [...BASE_CSV_FIELDS.map(([, , header]) => header), "my_rating", "difficulty"];
const LEGACY_ESCAPE_HEADER = "cftracker_escaped_text";

export function parseListCsv(text: string): CsvFile {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let state: "unquoted" | "quoted" | "closed" = "unquoted";
    const input = text.replace(/^\uFEFF/, "");

    function finishField() {
        row.push(field);
        field = "";
        state = "unquoted";
    }

    for (let index = 0; index < input.length; index++) {
        const character = input[index];
        if (state === "quoted") {
            if (character !== '"') field += character;
            else if (input[index + 1] === '"') {
                field += '"';
                index++;
            } else state = "closed";
        } else if (character === ",") {
            finishField();
        } else if (character === "\r" || character === "\n") {
            finishField();
            rows.push(row);
            row = [];
            if (character === "\r" && input[index + 1] === "\n") index++;
        } else if (state === "closed" || (character === '"' && field !== "")) {
            throw new Error(`Unexpected character in CSV row ${rows.length + 1}.`);
        } else if (character === '"') {
            state = "quoted";
        } else field += character;
    }
    if (state === "quoted") throw new Error(`Unclosed quote in CSV row ${rows.length + 1}.`);
    if (row.length > 0 || field !== "" || state === "closed") {
        finishField();
        rows.push(row);
    }
    const [headers, ...records] = rows;
    if (!headers?.some(header => header.trim() !== "")) throw new Error("The CSV needs a header row.");
    return { headers, records };
}

export function defaultCsvMapping(headers: string[]): CsvMapping {
    const normalized = headers.map(header => header.trim().toLowerCase().replace(/\s+/g, "_"));
    const mapping: CsvMapping = {};
    for (const [field, , header] of CSV_FIELDS) {
        const index = normalized.findIndex(value => value === header);
        if (index >= 0) mapping[field] = index;
    }
    return mapping;
}

function enumValue<T extends string>(value: string, options: readonly [T, string][]) {
    return options.find(([key, label]) => key === value || label.toLowerCase() === value)?.[0];
}

function csvTime(value: string, unit: CsvTimeUnit) {
    if (!/^\d+(\.\d+)?$/.test(value)) return NaN;
    const [whole, fraction = ""] = value.split(".");
    const decimal = fraction.replace(/0+$/, "");
    if (unit === "seconds") return decimal === "" ? Number(whole) : NaN;
    // Exact decimal minutes that resolve to a whole second need at most two decimal places.
    if (decimal.length > 2) return NaN;
    return Number(whole) * 60 + Number(decimal.padEnd(2, "0")) * 60 / 100;
}

export function previewListCsv(
    { headers, records }: CsvFile,
    mapping: CsvMapping,
    timeUnit: CsvTimeUnit,
    existingIds: ReadonlySet<string>,
) {
    const seen = new Set<string>();
    const legacyEscapeColumn = headers.indexOf(LEGACY_ESCAPE_HEADER);
    // Older exports omitted the rating or difficulty column at the end.
    const hasExportHeaders = headers.length >= BASE_CSV_FIELDS.length && headers.length <= EXPORT_HEADERS.length
        && headers.every((header, index) => header === EXPORT_HEADERS[index]);
    const items: ListItemInput[] = [];
    const rows: CsvPreviewRow[] = [];
    let existingCount = 0;
    for (const [index, row] of records.entries()) {
        if (row.every(cell => cell === "")) continue;
        const cell = (key: CsvField) => row[mapping[key] ?? -1] ?? "";
        const text = (key: "problemId" | "notes", header: string) => {
            const value = cell(key);
            if (headers[mapping[key] ?? -1] !== header || !value.startsWith("'")) return value;
            const unescaped = value.slice(1);
            const wasEscaped = row[legacyEscapeColumn] === "1"
                || (hasExportHeaders && spreadsheetText(unescaped) === value);
            return wasEscaped ? unescaped : value;
        };
        const problemId = text("problemId", "problem_id").replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
        const statusText = cell("status").trim().toLowerCase();
        const helpText = cell("helpUsed").trim().toLowerCase();
        const difficultyText = cell("difficulty").trim().toLowerCase();
        const timeText = cell("timeSpent").trim();
        const solvedOn = cell("solvedOn").trim() || undefined;
        const item: ListItemInput = {
            problemId,
            status: enumValue(statusText, STATUS_OPTIONS),
            helpUsed: enumValue(helpText, HELP_OPTIONS),
            solvedOn: solvedOn === undefined ? undefined : normalizeSolvedOn(solvedOn) ?? solvedOn,
            timeSpent: timeText === "" ? undefined : csvTime(timeText, timeUnit),
            notes: text("notes", "notes") || undefined,
            difficulty: difficultyText === "difficult" ? "hard" : enumValue(difficultyText, DIFFICULTY_OPTIONS),
        };
        let result = "Ready";
        if (row.length !== headers.length) result = "Column count differs from the header.";
        else if (!problemId || [...problemId].length > 100 || problemId.includes("/") || problemId.includes("\0")) {
            result = "Enter a problem ID of 1–100 characters without slashes or null characters.";
        } else if (statusText && item.status === undefined) result = "Unknown status.";
        else if (helpText && item.helpUsed === undefined) result = "Unknown help level.";
        else if (difficultyText && item.difficulty === undefined) result = "Unknown practice difficulty.";
        else if (existingIds.has(problemId)) {
            existingCount++;
            result = "Already in this list.";
        } else if (seen.has(problemId)) result = "Repeated problem ID.";
        else {
            const error = practiceError(item);
            if (error !== undefined) result = error;
            else {
                items.push(item);
                seen.add(problemId);
            }
        }
        rows.push({ number: index + 2, problemId, result });
    }
    return { rows, items, existingCount };
}

function spreadsheetText(value: string) {
    // A leading apostrophe keeps formulas inert. Doubling literal leading apostrophes keeps exports reversible.
    return /^['\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
}

export function exportListCsv(items: readonly (ListItemInput & Pick<ListItem, "myRating">)[]) {
    const rows: string[][] = [EXPORT_HEADERS];
    for (const item of items) {
        rows.push([
            spreadsheetText(item.problemId), item.status ?? "", item.helpUsed ?? "", item.solvedOn ?? "",
            item.timeSpent?.toString() ?? "", spreadsheetText(item.notes ?? ""), item.myRating?.toString() ?? "",
            item.difficulty ?? "",
        ]);
    }
    return rows.map(row => row.map(value => '"' + value.replace(/"/g, '""') + '"').join(",")).join("\r\n") + "\r\n";
}

export function downloadListCsv({ name, items }: ListWithItem) {
    const file = new Blob([exportListCsv(items)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const download = document.createElement("a");
    download.href = url;
    download.download = `${name}.csv`;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}
