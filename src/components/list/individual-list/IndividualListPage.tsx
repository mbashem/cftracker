import { useEffect, useRef, useState } from "react";
import type Theme from "../../../util/Theme";
import useToast from "../../../hooks/useToast";
import Loading from "../../common/display/Loading";
import type { List } from "../../../types/list";
import ListPracticeTable from "./components/ListPracticeTable";
import ListSelectionActions from "./components/ListSelectionActions";
import ListToolbar from "./components/ListToolbar";
import useIndividualListPage from "./useIndividualListPage";

interface Props {
  listId: number;
  lists: readonly List[];
  theme: Theme;
}

/** Shows one list and pauses conflicting actions while its reorder preview is open. */
export default function IndividualListPage({ listId, lists, theme }: Props) {
  const details = useIndividualListPage(listId, lists);
  const { list, visible, problemsById, busy, announcement } = details;
  const { showSuccessToast } = useToast();
  const selectionControl = useRef<HTMLInputElement>(null);
  const [reorderPreviewing, setReorderPreviewing] = useState(false);

  useEffect(() => {
    if (announcement) showSuccessToast(announcement, 500);
  }, [announcement, showSuccessToast]);

  if (details.isLoading) return <Loading />;
  if (list === undefined) return details.error === undefined ? null : <p role="alert">Failed to load this list.</p>;

  return (
    <div className="pb-5">
      {details.error !== undefined && <p role="alert">Could not refresh the list. Reload to see the latest records.</p>}
      <ListToolbar
        theme={theme}
        list={list}
        busy={busy || reorderPreviewing}
        filters={details.filters}
        onFilterChange={details.changeFilters}
        onAddProblem={details.addProblem}
        onImport={details.importItems}
      />
      <ListSelectionActions
        count={details.selectedCount}
        copyLists={details.copyLists}
        theme={theme}
        busy={busy || reorderPreviewing}
        copyDestination={details.copyDestination}
        onCopyDestinationChange={details.changeCopyDestination}
        onCopy={details.copySelected}
        onRemove={details.removeSelected}
        onRemoved={() => selectionControl.current?.focus()}
        onError={details.reportError}
      />
      <ListPracticeTable
        items={visible}
        selection={details.selection}
        problemsById={problemsById}
        theme={theme}
        bulkBusy={details.bulkBusy}
        savingProblemIds={details.savingProblemIds}
        selectionControl={selectionControl}
        effectiveStatus={details.effectiveStatus}
        onSelectVisible={details.selectVisible}
        onSelectItem={details.selectItem}
        onSave={details.savePracticeField}
        onSaveRating={details.saveMyRating}
        onError={details.reportError}
        reorderPreviewing={reorderPreviewing}
        reorder={{
          selection: details.selection,
          disabledReason: details.reorderDisabledReason,
          busy,
          rowLabels: { singular: "problem", plural: "problems" },
          onPreviewChange: setReorderPreviewing,
          onConfirm: details.confirmReorder,
          onError: details.reportError,
        }}
      />
      {visible.length === 0 && <p className="mt-2">{list.items.length === 0 ? "This list is empty." : "No problems match these filters."}</p>}
    </div>
  );
}
