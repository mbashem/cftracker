import { useEffect, useId, useMemo } from "react";
import Theme from "../../../util/Theme";
import { clampNumber } from "../../../util/util";
import InputNumber from "../forms/Input/InputNumber";

interface PaginationProps {
  perPage: number;
  selected: number;
  pageSelected(selected: number): void;
  pageSize?: (size: number) => void;
  totalCount: number;
  theme: Theme;
  isRandomActive?: boolean;
  isLoading?: boolean;
  compact?: boolean;
  label?: string;
}

function Pagination(props: PaginationProps) {
  const pageSizeSelectId = useId();
  let linkClassName = "page-link " + props.theme.bgText;
  let linkWrapperClassName = "page-item";
  const isRandomActive = props.isRandomActive ?? false;
  const isLoading = props.isLoading ?? false;
  const effectiveTotalCount = isRandomActive ? Math.min(props.totalCount, 1) : props.totalCount;

  let pageCount =
    props.perPage > 0
      ? Math.floor((Math.floor(effectiveTotalCount) + Math.floor(props.perPage) - 1) / Math.floor(props.perPage))
      : 0;
  const selected = pageCount > 0 ? clampNumber(props.selected, 0, pageCount - 1) : 0;
  const canGoPrevious = !isRandomActive && pageCount > 0 && selected > 0;
  const canGoNext = !isRandomActive && pageCount > 0 && selected < pageCount - 1;
  const displayPage = pageCount > 0 ? selected + 1 : 0;
  const isRandomModeDisabled = isRandomActive;
  const isPageNavigationDisabled = isRandomModeDisabled || pageCount <= 1;
  const isPageSizeDisabled = isRandomModeDisabled || pageCount === 0;

  useEffect(() => {
    if (isLoading || isRandomActive) return;
    if (props.selected >= pageCount && props.selected !== 0 && pageCount !== 0) props.pageSelected(0);
  }, [isLoading, isRandomActive, pageCount, props.pageSelected, props.selected]);

  const pageSizeOptions = useMemo(() => {
    if (isRandomActive) return [1];

    const sizes = new Set([10, 20, 50, 100, props.totalCount, props.perPage]);
    return [...sizes].filter((size) => size > 0).sort((first, second) => first - second);
  }, [isRandomActive, props.perPage, props.totalCount]);

  return (
    <nav aria-label={props.label ?? "Page navigation"} style={props.compact ? undefined : { height: "50px" }}>
      <ul className="pagination m-0 d-flex justify-content-center">
        <li className={linkWrapperClassName}>
          <button type="button" className={linkClassName} aria-label={props.compact ? "First page" : undefined}
            onClick={() => props.pageSelected(0)} disabled={!canGoPrevious} aria-disabled={!canGoPrevious}>
            {"<<"}
          </button>
        </li>
        <li className={linkWrapperClassName}>
          <button
            type="button"
            className={linkClassName}
            aria-label={props.compact ? "Previous page" : undefined}
            onClick={() => props.pageSelected(selected - 1)}
            disabled={!canGoPrevious}
          >
            {"<"}
          </button>
        </li>
        <li className={linkWrapperClassName}>
          <button
            type="button"
            className={linkClassName}
            aria-label={props.compact ? "Next page" : undefined}
            onClick={() => props.pageSelected(selected + 1)}
            disabled={!canGoNext}
          >
            {">"}
          </button>
        </li>
        <li className={linkWrapperClassName}>
          <button
            type="button"
            className={linkClassName}
            aria-label={props.compact ? "Last page" : undefined}
            onClick={() => props.pageSelected(pageCount - 1)}
            disabled={!canGoNext}
          >
            {">>"}
          </button>
        </li>
        <li className={linkWrapperClassName + " p-2"}>
          <span>
            Page {displayPage} of {pageCount}
          </span>
        </li>
        {!props.compact && (
          <>
            <li className={linkWrapperClassName}>
              <div className="pe-2" style={{ width: "200px" }}>
                <InputNumber
                  header={"Go to page:"}
                  name={"gotoPage"}
                  value={displayPage}
                  min={1}
                  max={pageCount}
                  textClass={props.theme.bgText}
                  inputClass={props.theme.bgText}
                  onChange={(e) => {
                    if (isRandomModeDisabled || isLoading) return;
                    props.pageSelected(e - 1);
                  }}
                  disabled={isPageNavigationDisabled}
                />
              </div>
            </li>
            <li className={linkWrapperClassName}>
              <div className="d-flex justify-content-between w-100">
                <div className="input-group mb-3">
                  <div className="input-group-prepend">
                    <label className={"input-group-text " + props.theme.bgText} htmlFor={pageSizeSelectId}>
                      Per Page
                    </label>
                  </div>
                  <select
                    id={pageSizeSelectId}
                    className={"custom-select " + props.theme.bgText}
                    value={isRandomActive ? 1 : props.perPage}
                    disabled={isPageSizeDisabled}
                    onChange={(e) => {
                      if (props.pageSize) {
                        props.pageSize(clampNumber(parseInt(e.target.value), 1, props.totalCount));
                      }
                    }}
                  >
                    {pageSizeOptions.map((pageSize) => (
                      <option key={pageSize} value={pageSize}>
                        {pageSize}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </li>
          </>
        )}
      </ul>
    </nav>
  );
}

export default Pagination;
