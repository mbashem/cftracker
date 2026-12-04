import { memo, useMemo, type Ref } from "react";
import { shallowEqual } from "react-redux";
import type Problem from "../../../../types/CF/Problem";
import { PRACTICE_STATUS_LABELS, type ListItem, type PracticeFields, type PracticeStatus } from "../../../../types/list";
import type Theme from "../../../../util/Theme";
import { getProblemUrl } from "../../../../util/util";
import ExternalLink from "../../../common/navigation/ExternalLink";
import Table, { type TableColumn } from "../../../common/display/Table";
import Checkbox from "../../../common/forms/Input/Checkbox";
import Select from "../../../common/forms/Input/Select";
import PracticeFieldCell from "./PracticeFieldCell";
import { DIFFICULTY_OPTIONS, formatActiveMinutes, formatLocalSolvedOn, HELP_OPTIONS, STATUS_OPTIONS } from "../practiceFields";
import "./ListPracticeTable.css";

interface Props {
    items: readonly ListItem[];
    selection: ReadonlySet<string>;
    problemsById: ReadonlyMap<string, Problem>;
    theme: Theme;
    bulkBusy: boolean;
    savingProblemIds: ReadonlySet<string>;
    selectionControl: Ref<HTMLInputElement>;
    effectiveStatus: (item: ListItem) => PracticeStatus | undefined;
    onSelectVisible: () => void;
    onSelectItem: (problemId: string, checked: boolean) => void;
    onSave: (problemId: string, field: keyof PracticeFields, value: string) => Promise<void>;
    onSaveRating: (problemId: string, value: string) => Promise<void>;
    onError: (error: unknown) => void;
}

interface PracticeRow {
    item: ListItem;
    problem?: Problem;
    status?: PracticeStatus;
    selected: boolean;
    busy: boolean;
}

const getProblemKey = ({ item }: PracticeRow) => item.problemId;

const HELP_BACKGROUND = {
    "": undefined,
    test_case: "bg-success-tint bg-lighten-1",
    hint: "bg-success-tint bg-lighten-2",
    editorial: "bg-success-tint bg-lighten-3",
    solution: "bg-success-tint bg-lighten-4",
};

function ListPracticeTable({
    items, selection, problemsById, theme, bulkBusy, savingProblemIds, selectionControl, effectiveStatus,
    onSelectVisible, onSelectItem, onSave, onSaveRating, onError,
}: Props) {
    const columns = useMemo<TableColumn<PracticeRow>[]>(() => [
        {
            id: "selection",
            columnClassName: "practice-column-selection",
            header: null,
            renderCell: ({ item: { problemId }, selected }) => (
                <Checkbox
                    aria-label={`Select ${problemId}`}
                    checked={selected}
                    onCheckedChange={checked => onSelectItem(problemId, checked)}
                />
            ),
        },
        {
            id: "id",
            header: "ID",
            columnClassName: "practice-column-id",
            rowHeader: true,
            renderCell: ({ item }) => item.problemId,
        },
        {
            id: "name",
            header: "Name",
            columnClassName: "practice-column-name",
            renderCell: ({ problem }) => problem
                && <ExternalLink href={getProblemUrl(problem.contestId, problem.index)}>{problem.name}</ExternalLink>,
        },
        {
            id: "status",
            header: "Status",
            columnClassName: "practice-column-status",
            renderCell: ({ item, status, busy }) => {
                const statusLabel = status === undefined ? "Unset" : PRACTICE_STATUS_LABELS[status];
                const statusBackground = {
                    solved: theme.bgSuccess,
                    attempted: theme.bgDanger,
                    in_progress: theme.bgInProgress,
                    not_started: "",
                }[status ?? "not_started"];
                return (
                    <Select
                        compact
                        className={statusBackground}
                        aria-label={`Status for ${item.problemId}`}
                        value={item.status ?? ""}
                        disabled={busy}
                        onValueChange={value => void onSave(item.problemId, "status", value).catch(onError)}
                        options={[["", item.status == null ? `${statusLabel} (CF)` : "Use CF status"], ...STATUS_OPTIONS]}
                    />
                );
            },
        },
        {
            id: "helpUsed",
            header: "Help used",
            columnClassName: "practice-column-help",
            renderCell: ({ item: { problemId, helpUsed }, busy }) => (
                <Select
                    compact
                    className={helpUsed === "none" ? theme.bgSuccess : HELP_BACKGROUND[helpUsed ?? ""]}
                    aria-label={`Help used for ${problemId}`}
                    value={helpUsed ?? ""}
                    disabled={busy}
                    onValueChange={value => void onSave(problemId, "helpUsed", value).catch(onError)}
                    options={[["", "N/A"], ...HELP_OPTIONS]}
                />
            ),
        },
        {
            id: "solvedOn",
            header: "Solved on",
            headerTitle: "Local date and time",
            columnClassName: "practice-column-date",
            cellClassName: "practice-date",
            renderCell: ({ item: { problemId, solvedOn }, busy }) => (
                <PracticeFieldCell
                    field="solvedOn"
                    problemId={problemId}
                    value={solvedOn == null ? undefined : formatLocalSolvedOn(solvedOn)}
                    busy={busy}
                    save={value => onSave(problemId, "solvedOn", value)}
                />
            ),
        },
        {
            id: "timeSpent",
            header: "Active time (min)",
            columnClassName: "practice-column-time",
            renderCell: ({ item: { problemId, timeSpent }, busy }) => (
                <PracticeFieldCell
                    field="timeSpent"
                    problemId={problemId}
                    value={timeSpent == null ? undefined : formatActiveMinutes(timeSpent)}
                    busy={busy}
                    save={value => onSave(problemId, "timeSpent", value)}
                />
            ),
        },
        {
            id: "difficulty",
            header: "Practice difficulty",
            columnClassName: "practice-column-difficulty",
            renderCell: ({ item: { problemId, difficulty }, busy }) => (
                <Select
                    compact
                    aria-label={`Practice difficulty for ${problemId}`}
                    value={difficulty ?? ""}
                    disabled={busy}
                    onValueChange={value => void onSave(problemId, "difficulty", value).catch(onError)}
                    options={[["", "N/A"], ...DIFFICULTY_OPTIONS]}
                />
            ),
        },
        {
            id: "myRating",
            header: "My rating",
            headerTitle: "Your rating for this problem, shared across lists",
            columnClassName: "practice-column-rating",
            renderCell: ({ item: { problemId, myRating }, busy }) => (
                <PracticeFieldCell
                    field="myRating"
                    problemId={problemId}
                    value={myRating?.toString()}
                    busy={busy}
                    save={value => onSaveRating(problemId, value)}
                />
            ),
        },
        {
            id: "notes",
            header: "Notes",
            cellClassName: "practice-notes",
            renderCell: ({ item: { problemId, notes }, busy }) => (
                <PracticeFieldCell field="notes" problemId={problemId} value={notes} busy={busy} save={value => onSave(problemId, "notes", value)} />
            ),
        },
    ], [onError, onSave, onSaveRating, onSelectItem, theme]);

    const rows: PracticeRow[] = items.map(item => ({
        item,
        problem: problemsById.get(item.problemId),
        status: effectiveStatus(item),
        selected: selection.has(item.problemId),
        busy: bulkBusy || savingProblemIds.has(item.problemId),
    }));
    const selectionHeader = (
        <Checkbox
            ref={selectionControl}
            className="m-0"
            aria-label="Select visible problems"
            disabled={rows.length === 0}
            checked={rows.length > 0 && rows.every(row => row.selected)}
            onCheckedChange={onSelectVisible}
        />
    );

    return (
        <Table
            theme={theme}
            className="practice-table align-middle"
            columns={columns}
            rows={rows}
            getRowKey={getProblemKey}
            headerOverrides={{ selection: selectionHeader }}
            isRowEqual={shallowEqual}
        />
    );
}

export default memo(ListPracticeTable);
