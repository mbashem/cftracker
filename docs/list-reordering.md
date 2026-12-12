# List reordering design

The list user can move one row or a selected group. The shared table owns the interaction and preview. Confirming hands the move to a supplied save callback.

## Reorder flow

```mermaid
sequenceDiagram
    actor User as List user
    participant Table as Shared table
    participant Gesture as Reorder gesture
    participant Save as Save callback

    User->>Table: Grab a row by its grip
    Table->>Gesture: onPointerDown or onKeyDown
    Gesture->>Gesture: begin and measureReorderRows
    loop While moving
        Table->>Gesture: onPointerMove or onKeyDown
        Gesture->>Gesture: markGap and shiftReorderRows
    end
    User->>Table: Drop
    Table->>Gesture: onPointerUp or onKeyDown
    Gesture->>Table: drop emits onPreview
    Table-->>User: Show the proposed order with confirm and cancel

    alt Cancel
        User->>Table: Press the cross
        Table-->>User: Restore the loaded row order
    else Confirm
        User->>Table: Press the tick
        Table->>Save: confirmReorder calls onConfirm with the move
        alt Accepted
            Save-->>Table: Supply saved rows
        else Rejected
            Save-->>Table: Reject the save
            Table-->>User: Clear the preview and report the error
        end
    end
```

## Shared table setup

The table receives `rows` in their saved order and a `getRowKey` function that gives each row a stable identity. A column renders `TableReorderHandle` with the corresponding key. The optional `reorder` configuration supplies the current selection and defines what to do on confirmation. [Shared table](../src/components/common/display/Table.tsx) · [Row handle](../src/components/common/display/table/TableReorderHandle.tsx)

| Function or callback | When it runs | What it does |
| --- | --- | --- |
| `Table` | On render | Owns the reorder draft and saving state. It calls `useTableReorderGesture` with the displayed keys, selection, and whether movement is allowed. |
| `useTableReorderGesture` | As `Table` renders | Tracks the active drag, drop indicator, and animation state. It provides the handle's event handlers. |
| `TableRow` and `MemoizedTableRow` | On row render | Render cells and the drop marker. Memoization lets unaffected rows skip rendering as the marker moves. |
| `TableReorderHandle` | In a row's configured cell | Wires the grip to the gesture handlers. When its row leads a pending move, it renders `ConfirmCancelButtons` and focuses the tick. It returns focus to the grip when the preview closes. |
| `ConfirmCancelButtons` | The lead row shows a pending move | Renders the labeled tick and cross and connects them to the table's `confirm` and `cancel` callbacks. |

## Starting and moving the group

| Function | When it runs | What it does |
| --- | --- | --- |
| `onPointerDown` | The user presses the grip | Calls `begin()`, records the starting coordinates, and captures the pointer so events keep reaching the grip as it moves. |
| `begin` | Pointer press or keyboard pickup | Starts an eligible drag and calls `measureReorderRows()`. Dragging a selected row picks up the selected group in table order. Dragging an unselected row picks up that row alone. The remaining rows define valid insertion points. |
| `measureReorderRows` | At pickup | Records each row's position and height relative to the table as a stable baseline for calculating shifts and hit targets. |
| `onPointerMove` | The captured pointer moves | Waits for enough movement to distinguish a drag from a click, then calls `updatePointer()`. |
| `updatePointer` | On pointer movement or after an edge-scroll frame | Calls `findPointerGap()` and `markGap()`. Near a viewport edge, it scrolls and recalculates the target at the same pointer position. |
| `findPointerGap` | While dragging and on pointer release | Finds the first remaining row whose original midpoint lies below the pointer. This yields an insertion point before that row, or at the end. The original midpoints keep the target stable during animation. A pointer outside the visible table has no target. |
| `onKeyDown` | The grip receives Space, Enter, an arrow key, or Escape | Space or Enter picks up with `begin()` or drops with `drop()`. Up and Down move one insertion point using `markGap()`. Escape calls `stop()` to cancel the gesture. |
| `markGap` | The insertion point changes | Builds the proposed group placement, calls `shiftReorderRows()`, and updates the visual marker and screen-reader announcement. An absent target restores the starting layout. |
| `shiftReorderRows` | `markGap()` proposes a layout | Translates rows to their proposed positions with CSS, preserving DOM order during the drag. |
| `onPointerCancel` and `onBlur` | The pointer is canceled, capture is lost, or the keyboard grip loses focus | Call `stop()` for the matching gesture. |

[Gesture handling](../src/components/common/display/table/useTableReorderGesture.ts) · [Row motion](../src/components/common/display/table/tableReorderMotion.ts)

## Dropping and previewing

| Function or callback | When it runs | What it does |
| --- | --- | --- |
| `onPointerUp` | The captured pointer is released | Recomputes the target at the final pointer position and calls `drop()`. |
| `stop` | Drop, cancellation, or an invalidated drag | Stops edge scrolling, clears the indicator, and calls `clearReorderShifts()`. It calls `captureMotion()` first when the rows should animate into their next layout. |
| `clearReorderShifts` | When the active drag ends | Removes the temporary offsets and transitions so normal table layout can resume. |
| `sameTableOrder` | While a gesture or draft is active | Compares the sequence of keys. A changed sequence invalidates the move. Updates to cell values alone preserve the draft. |
| `drop` | Pointer release or keyboard drop | Calls `stop()`, then validates the target and starting order. It calls `previewTableRowMove()` to skip a move that would keep the same order. A valid move is sent to the internal `onPreview` callback. |
| `onPreview` and `previewTableRowMove` | After a valid drop | `onPreview` stores the move and its starting order in `Table`. On render, `previewTableRowMove()` inserts the moving rows before `beforeKey`, or at the end when that key is absent. The table renders this draft and reports its active state through `onPreviewChange`, if supplied. |
| `captureMotion` and `captureReorderPositions` | Before ending a drag with motion or discarding a staged preview | `captureMotion()` calls `captureReorderPositions()` to snapshot the visual positions before they change. |
| `animateReorderPositions` | In the layout effect after React updates the rows | Animates moved rows from the captured positions into their layout positions. Reduced-motion preferences suppress this animation. |

The move carries `leadKey` to identify the row that shows the tick and cross, `keys` for the moving group in order, and optional `beforeKey` for the first row after that group. [Order calculation](../src/components/common/display/table/tableRowOrder.ts) · [Shared table](../src/components/common/display/Table.tsx)

## Confirming or canceling

The caller can supply a `disabledReason` to block new gestures and pause confirmation controls while keeping any valid preview visible.

- **Cross.** The table's `cancel` callback calls `captureMotion()`, clears the draft, and renders the supplied rows again.
- **Tick.** The table's `confirmReorder()` calls the supplied `onConfirm(move)` once and pauses duplicate submissions while it runs. The save callback persists the move and supplies the updated rows. If it rejects, the table reports the error through `onError` when provided. When the save settles, the table clears the draft and the handle becomes available again. [Shared table](../src/components/common/display/Table.tsx)

## List persistence

- In Lists, `onConfirm` saves through `POST /api/v1/lists/:listId/items/move`. The backend locks the owned list in a transaction, assigns sparse positions around the destination, and rebalances the list when more space is needed.
- The response contains positions for the moved rows, or the entire list when `rebalanced` is true. A missing destination returns `409`. If selected problems were removed meanwhile, the server reports their IDs and moves the remaining problems. [List operations](../backend/LIST_OPERATIONS.md)

## Example

Given `[A, B, C, D, E]`, select `B` and `D` and drop the group before `A`. The table previews `[B, D, A, C, E]`. Confirm sends the following request body. Omitting `before_problem_id` moves the group to the end.

```json
{
    "problem_ids": ["B", "D"],
    "before_problem_id": "A"
}
```

## Verification

The shared-table test covers a selected group with numeric row keys. List integration tests cover pointer previews, confirmation, keyboard cancellation, and a rejected save. [Shared table tests](../tests/common/Table.test.tsx) · [List integration tests](../tests/list/ListIntegration.test.tsx)
