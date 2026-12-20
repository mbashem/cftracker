import { useCallback, useMemo, useRef, useState } from "react";
import useToast from "../../../hooks/useToast";
import { EMPTY_ARRAY, SearchKeys } from "../../../util/constants";
import { isDefined } from "../../../util/util";
import { Path } from "../../../util/route/path";
import useListApi from "../../../data/hooks/useListApi";
import useProblemsStore from "../../../data/hooks/useProblemsStore";
import useSubmissionsStore from "../../../data/hooks/useSubmissionsStore";
import { selectProblemSubmissionStatuses } from "../../../data/hooks/problemSubmissionStatuses";
import useAppNavigation from "../../../hooks/useAppNavigation";
import type { List, ListItem, ListItemInput, PracticeDifficulty, PracticeFields, PracticeHelp, PracticeStatus } from "../../../types/list";
import { AppError } from "../../../types/result";
import type { TableRowMove } from "../../common/table/Table";
import { myRatingError, parseActiveMinutes, parseLocalSolvedOn, parseMyRating, practiceError } from "./practiceFields";

/** Initializes filters, selection, and pending-write state for one list. */
function initialDetails() {
    return {
        filters: { search: "", status: "", help: "" },
        selection: new Set<string>(),
        copyTo: "",
        bulkBusy: false,
        savingProblemIds: new Set<string>(),
        announcement: "",
    };
}

const practiceFieldPatch = {
    status: (value: string) => ({ status: (value || null) as PracticeStatus | null }),
    helpUsed: (value: string) => ({ helpUsed: (value || null) as PracticeHelp | null }),
    notes: (value: string) => ({ notes: value || null }),
    solvedOn: (value: string) => ({ solvedOn: parseLocalSolvedOn(value) }),
    timeSpent: (value: string) => ({ timeSpent: parseActiveMinutes(value) }),
    difficulty: (value: string) => ({ difficulty: (value || null) as PracticeDifficulty | null }),
} satisfies Record<keyof PracticeFields, (value: string) => PracticeFields>;

/** Loads one list and coordinates its filters, selection, and writes. */
export default function useIndividualListPage(listId: number, lists: readonly List[]) {
    const { showErrorToast } = useToast();
    const { navigateTo } = useAppNavigation();
    const { useGetListQuery, updateListItem, removeProblemsFromList, getListWithItems, addListItems, moveListItems } = useListApi();
    const { data: list, isLoading, isFetching = false, error } = useGetListQuery(listId);
    const { problemsById, setProblemRating } = useProblemsStore();
    const { submissions, hasCompleteHistory } = useSubmissionsStore();
    const { solved, attempted } = selectProblemSubmissionStatuses(submissions);
    const [details, setDetails] = useState(initialDetails);
    const pendingBulkWrite = useRef(false);
    const pendingProblemWrites = useRef(new Set<string>());

    const { filters, selection, copyTo } = details;
    const items = list?.items ?? EMPTY_ARRAY;
    /** Uses the saved practice status first, then derives it from CF submissions. */
    const effectiveStatus = useCallback((item: ListItem): PracticeStatus | undefined => {
        if (item.status != null) return item.status;
        if (solved.has(item.problemId)) return "solved";
        if (attempted.has(item.problemId)) return "attempted";
        return hasCompleteHistory ? "not_started" : undefined;
    }, [solved, attempted, hasCompleteHistory]);
    const visible = useMemo(() => {
        const search = filters.search.trim().toLowerCase();
        return items.filter(item => {
            const problem = problemsById.get(item.problemId);
            return (!filters.status || (effectiveStatus(item) ?? "unset") === filters.status)
                && (!filters.help || (item.helpUsed ?? "unset") === filters.help)
                && (item.problemId.toLowerCase().includes(search) || problem?.name.toLowerCase().includes(search));
        });
    }, [effectiveStatus, filters, items, problemsById]);
    const selected = visible.filter(item => selection.has(item.problemId));
    const copyLists = lists.filter(candidate => candidate.id !== listId);
    const copyDestination = copyLists.find(candidate => String(candidate.id) === copyTo)?.id;
    const { bulkBusy, savingProblemIds } = details;
    const busy = bulkBusy || savingProblemIds.size > 0 || isFetching;
    const filtered = Boolean(filters.search.trim() || filters.status || filters.help);
    const reorderDisabledReason = filtered ? "Clear filters to reorder this list." : undefined;

    /** Applies filter changes and clears the current selection. */
    function changeFilters(change: Partial<typeof filters>) {
        setDetails(current => ({ ...current, filters: { ...current.filters, ...change }, selection: new Set() }));
    }

    /** Clears any visible selection or selects all visible rows. */
    const selectVisible = useCallback(() => {
        setDetails(current => ({
            ...current,
            selection: visible.some(item => current.selection.has(item.problemId))
                ? new Set() : new Set(visible.map(item => item.problemId)),
        }));
    }, [visible]);

    /** Adds or removes one problem from the selection. */
    const selectItem = useCallback((problemId: string, checked: boolean) => {
        setDetails(current => {
            const next = new Set(current.selection);
            if (checked) next.add(problemId);
            else next.delete(problemId);
            return { ...current, selection: next };
        });
    }, []);

    /** Runs one bulk action at a time and blocks row writes until it finishes. */
    const writeBulk = useCallback(async <T>(action: (activeId: number) => Promise<T>): Promise<T> => {
        if (isFetching || pendingBulkWrite.current || pendingProblemWrites.current.size > 0) {
            throw new AppError("LIST_BUSY", "Wait for the current list change to finish.", true);
        }
        pendingBulkWrite.current = true;
        setDetails(current => ({ ...current, bulkBusy: true, announcement: "" }));
        try {
            return await action(listId);
        } finally {
            pendingBulkWrite.current = false;
            setDetails(current => ({ ...current, bulkBusy: false }));
        }
    }, [isFetching, listId]);

    /** Runs a problem write when that problem and bulk actions are idle. */
    const writeProblem = useCallback(async (problemId: string, action: () => Promise<unknown>) => {
        const pending = pendingProblemWrites.current;
        if (pendingBulkWrite.current || pending.has(problemId)) {
            throw new Error("Wait for the current list change to finish.");
        }
        pending.add(problemId);
        const started = new Set(pending);
        setDetails(current => ({ ...current, savingProblemIds: started, announcement: "" }));
        try {
            await action();
        } finally {
            pending.delete(problemId);
            const remaining = new Set(pending);
            setDetails(current => ({ ...current, savingProblemIds: remaining }));
        }
    }, []);

    /** Removes the selected visible problems and clears their selection. */
    async function removeSelected() {
        const ids = new Set(selected.map(item => item.problemId));
        const { removedProblemIds, absentProblemIds } = await writeBulk(id => removeProblemsFromList(id, [...ids]));
        const alreadyRemoved = absentProblemIds.length ? ` · Already absent ${absentProblemIds.length}` : "";
        setDetails(current => ({
            ...current,
            selection: new Set([...current.selection].filter(id => !ids.has(id))),
            announcement: `Removed ${removedProblemIds.length}${alreadyRemoved}.`,
        }));
    }

    /** Copies selected practice records and reports duplicates skipped at the destination. */
    async function copySelected() {
        if (copyDestination === undefined) return;
        await writeBulk(async () => {
            const destination = await getListWithItems(copyDestination);
            const existingIds = new Set(destination.items.map(item => item.problemId));
            const additions = selected.filter(item => !existingIds.has(item.problemId));
            const skipped = selected.length - additions.length;
            const result = additions.length > 0 ? await addListItems(copyDestination, additions) : undefined;
            const duplicates = skipped + (result?.duplicateProblemIds.length ?? 0);
            setDetails(current => ({ ...current, announcement: `Copied ${result?.added.length ?? 0} · Duplicates skipped ${duplicates}.` }));
        });
    }

    /** Validates and saves one practice field in the active list. */
    const savePracticeField = useCallback(async (problemId: string, field: keyof PracticeFields, value: string) => {
        const patch = practiceFieldPatch[field](value);
        const invalid = practiceError(patch);
        if (invalid !== undefined) throw new Error(invalid);
        await writeProblem(problemId, () => updateListItem(listId, problemId, patch));
        setDetails(current => ({ ...current, announcement: `Saved practice details for ${problemId}.` }));
    }, [listId, updateListItem, writeProblem]);

    /** Validates and saves a personal rating shared across lists. */
    const saveMyRating = useCallback(async (problemId: string, value: string) => {
        const rating = parseMyRating(value);
        const invalid = myRatingError(rating);
        if (invalid !== undefined) throw new Error(invalid);
        await writeProblem(problemId, () => setProblemRating(problemId, rating));
        setDetails(current => ({ ...current, announcement: `Saved My rating for ${problemId}.` }));
    }, [setProblemRating, writeProblem]);

    /** Shows an error message or a fallback in a toast. */
    const reportError = useCallback((reason: unknown) => {
        showErrorToast(reason instanceof Error ? reason.message : "Could not update this list.");
    }, [showErrorToast]);

    /** Saves the confirmed group move and drops concurrently removed problems from the selection. */
    const confirmReorder = useCallback(async (move: TableRowMove<string>) => {
        const result = await writeBulk(id => moveListItems(id, move.keys, move.beforeKey));
        if (!result.ok) {
            reportError(result.error);
            return;
        }
        const { absentProblemIds, listApiCacheUpdateError } = result.value;
        if (isDefined(listApiCacheUpdateError)) showErrorToast(listApiCacheUpdateError.message, 3000);
        if (absentProblemIds.length > 0) {
            const absent = new Set(absentProblemIds);
            setDetails(current => ({
                ...current,
                selection: new Set([...current.selection].filter(id => !absent.has(id))),
            }));
            showErrorToast("Some problems were already removed. The remaining order has been saved.");
        }
    }, [moveListItems, reportError, showErrorToast, writeBulk]);

    /** Appends imported practice records through the bulk add API. */
    function importItems(items: ListItemInput[]) {
        return writeBulk(id => addListItems(id, items));
    }

    /** Opens Problems with the active list as the add destination. */
    function addProblem() {
        navigateTo(Path.PROBLEMS, {
            [SearchKeys.ListId]: listId,
            [SearchKeys.UseFilterStorage]: false,
        });
    }

    return {
        list, isLoading, error, problemsById, effectiveStatus, busy, bulkBusy, savingProblemIds, filters, changeFilters,
        visible, selection, selectedCount: selected.length, copyLists, selectVisible, selectItem, copyDestination,
        changeCopyDestination: (destination: string) => setDetails(current => ({ ...current, copyTo: destination })),
        copySelected, removeSelected, savePracticeField, saveMyRating, reportError, addProblem, importItems,
        reorderDisabledReason, confirmReorder,
        announcement: details.announcement,
    };
}

export type ListDetails = ReturnType<typeof useIndividualListPage>;
