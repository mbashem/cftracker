import { faPlus } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ListWithItem } from "../../../../types/list";
import type Theme from "../../../../util/Theme";
import Button from "../../../common/buttons/Button";
import Select from "../../../common/forms/Input/Select";
import SearchField from "../../../common/forms/Input/SearchField";
import ListCsvActions from "../csv/ListCsvActions";
import type { ListCsvImporter } from "../csv/listCsv";
import type { ListDetails } from "../useIndividualListPage";
import { HELP_OPTIONS, STATUS_OPTIONS } from "../practiceFields";

interface Props {
    theme: Theme;
    list: ListWithItem;
    busy: boolean;
    filtersDisabled: boolean;
    filters: ListDetails["filters"];
    onFilterChange: ListDetails["changeFilters"];
    onAddProblem: () => void;
    onImport: ListCsvImporter;
}

export default function ListToolbar({ theme, list, busy, filtersDisabled, filters, onFilterChange, onAddProblem, onImport }: Props) {
    return (
        <div className="d-flex flex-wrap align-items-end gap-2 mb-3" role="group" aria-label="List toolbar">
            <div className="flex-grow-1">
                <SearchField
                    label="Search problems"
                    name="list-search"
                    placeholder="Problem Name or Id"
                    value={filters.search}
                    disabled={filtersDisabled}
                    theme={theme}
                    onSearch={search => onFilterChange({ search })}
                />
            </div>
            <label>
                Filter by status
                <Select value={filters.status} disabled={filtersDisabled} onValueChange={status => onFilterChange({ status })}
                    options={[["", "All statuses"], ["unset", "Unset"], ...STATUS_OPTIONS]} />
            </label>
            <label>
                Filter by help
                <Select value={filters.help} disabled={filtersDisabled} onValueChange={help => onFilterChange({ help })}
                    options={[["", "All help levels"], ["unset", "N/A"], ...HELP_OPTIONS]} />
            </label>
            <Button theme={theme} onClick={onAddProblem}>
                <FontAwesomeIcon icon={faPlus} /> Add Problem
            </Button>
            <ListCsvActions list={list} busy={busy} theme={theme} onImport={onImport} />
        </div>
    );
}
