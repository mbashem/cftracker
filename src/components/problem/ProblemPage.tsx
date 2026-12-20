import { faArrowLeft, faCalendarDays } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import Button from "../common/buttons/Button";
import Card from "../common/cards/Card";
import Filter from "../common/forms/Filter";
import Loading from "../common/display/Loading";
import Pagination from "../common/navigation/Pagination";
import ProblemFilterModal from "./ProblemFilterModal";
import ProblemTable from "./problem-list/ProblemTable";
import useProblemPage from "./useProblemPage";
import { formatTimestampDate } from "../../util/time";
import useUser from "../../hooks/useUser";
import useToast from "../../hooks/useToast";
import { isBackendAccessEnabled } from "../../util/backendAccess";

function getSubmissionRangeText(after?: number, before?: number) {
  const range = [];
  if (after !== undefined) range.push(`From ${formatTimestampDate(after)}`);
  if (before !== undefined) range.push(`Before ${formatTimestampDate(before)}`);
  return range.join(" · ");
}

function ProblemPage() {
  const { isAuthenticated } = useUser();
  const { showErrorToast } = useToast();
  const {
    state,
    theme,
    list,
    problemList,
    tagList,
    selected,
    filter,
    filterState,
    ratingRange,
    contestIdRange,
    solveStatus,
    solved,
    attempted,
    currentPageProblems,
    selectableVerdictStatuses,
    showAddToList,
    problemsAddedToList,
    isRandomActive,
    submissionRange,
    updateFilter,
    setSelected,
    setSolveStatus,
    setTags,
    setRandomProblem,
    sortList,
    goToSelectedList,
    addProblemToList,
    deleteProblemFromList,
  } = useProblemPage();

  return (
    <>
      <div>
        {(submissionRange.after !== undefined || submissionRange.before !== undefined) && (
          <div className="mb-3" role="status">
            <Card
              type="inline"
              title="Submission range"
              description={getSubmissionRangeText(submissionRange.after, submissionRange.before)}
              icon={<FontAwesomeIcon icon={faCalendarDays} />}
              innerClassName="container px-0 py-3"
            />
          </div>
        )}
        <Filter
          search={filter.search}
          searchName="problemSearch"
          searchPlaceHolder="Problem Name or Id"
          name="Problem"
          onSearch={(search) => {
            setSelected(0);
            updateFilter({ search });
          }}
          length={problemList.problems.length}
          perPage={filter.perPage}
          selected={selected}
          setRandom={setRandomProblem}
          theme={theme}
          isRandomActive={isRandomActive}
        >
          <ProblemFilterModal
            theme={theme}
            filter={filter}
            filterState={filterState}
            ratingRange={ratingRange}
            contestIdRange={contestIdRange}
            selectableVerdictStatuses={selectableVerdictStatuses}
            solveStatus={solveStatus}
            tags={tagList.tags}
            updateFilter={updateFilter}
            setSolveStatus={setSolveStatus}
            setTags={setTags}
          />
        </Filter>

        <div className={"container p-0 pt-3 pb-3 " + theme.bg}>
          {list && (
            <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
              <p className="mb-0" role="status" aria-label="Selected list">
                Adding problems to <strong className="text-break">{list.name}</strong>
              </p>
              <Button theme={theme} compact onClick={goToSelectedList}>
                <FontAwesomeIcon icon={faArrowLeft} className="me-1" aria-hidden="true" />
                Back to list
              </Button>
            </div>
          )}
          <div className={"h-100 text-center pb-3 " + theme.bg}>
            {state.problemList.loading ? (
              <Loading />
            ) : (
              <ProblemTable
                problems={currentPageProblems}
                solved={solved}
                attempted={attempted}
                perPage={filter.perPage}
                pageSelected={isRandomActive ? 0 : selected}
                theme={theme}
                filterState={filterState}
                showAddToList={showAddToList}
                showListPicker={isBackendAccessEnabled() && isAuthenticated && !showAddToList}
                addToList={(id) => { void addProblemToList(id).catch(error => showErrorToast(error?.message ?? "Could not add problem to list.")); }}
                problemsAddedToList={problemsAddedToList}
                deleteFromList={(id) => { void deleteProblemFromList(id).catch(error => showErrorToast(error?.message ?? "Could not remove problem from list.")); }}
                sortList={sortList}
              />
            )}
          </div>
        </div>
      </div>

      <footer className={"pt-2 " + theme.bg}>
        <Pagination
          totalCount={problemList.problems.length}
          perPage={filter.perPage}
          selected={selected}
          theme={theme}
          pageSelected={setSelected}
          pageSize={(perPage) => updateFilter({ perPage })}
          isRandomActive={isRandomActive}
          isLoading={state.problemList.loading}
        />
      </footer>
    </>
  );
}

export default ProblemPage;
