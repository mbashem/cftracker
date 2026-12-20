# List reordering design

The list user can move one row or a selected group. The shared table owns the interaction and preview. Confirming hands the move to a supplied save callback.

## Reorder flow

```mermaid
sequenceDiagram
    actor User as List user
    participant Table as Shared table
    participant Dnd as dnd kit
    participant Save as Save callback

    User->>Dnd: Grab a row by its grip
    Dnd->>Table: onDragStart snapshots the order and moving rows
    loop While dragging
        alt Pointer
            Dnd->>Table: onCollision supplies the intersected row, if any
        else Keyboard
            Dnd->>Table: onDragOver supplies the new target row
        end
        Table-->>User: Mark and announce the insertion point
    end
    User->>Dnd: Drop
    Dnd->>Table: onDragEnd stages a valid move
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

The table receives `rows` in their saved order and a `getRowKey` function that gives each row a stable identity. The optional `reorder` configuration names the handle column with `handleColumnId`, supplies the current selection, and defines what to do on confirmation. The handle column places the control it receives as the second argument to `renderCell`. [Shared table](../src/components/common/table/Table.tsx) · [Table state](../src/components/common/table/useTable.ts) · [Row handle](../src/components/common/table/TableReorderHandle.tsx)

| Function or callback | When it runs | What it does |
| --- | --- | --- |
| `Table` | On render | Renders the rows, reorder controls, and drag overlay from `useTable`. |
| `useTable` | As the table renders | Owns the displayed order, reorder draft, and save lifecycle. It passes the displayed keys, selection, and drag availability to `useTableDrag`. |
| `useTableDrag` | As `useTable` runs | Turns dnd kit events into an insertion marker and a proposed move. |
| `SortableTableRow` | In a reorderable table | Registers the row with dnd kit and passes the grip ref to `TableReorderHandle`. It passes confirmation controls only for the lead row. When the user drags a selected row, the other selected rows are excluded as drop targets. |
| `TableRow` and `MemoizedTableRow` | On row render | Render cells and the drop marker. Memoization lets unaffected rows skip rendering as the marker moves. |
| `TableReorderHandle` | In a row's configured cell | Registers the grip as the drag activator. When its row leads a pending move, it renders `ConfirmCancelButtons` and focuses the tick. It returns focus to the grip when the preview closes. |
| `ConfirmCancelButtons` | The lead row shows a pending move | Renders the labeled tick and cross and connects them to the table's `confirm` and `cancel` callbacks. |

## Dragging and previewing

Dnd kit handles pointer and keyboard input, target detection, scrolling, and animation. Its drag overlay shows non-interactive copies of the moving rows in list order, anchored at the grabbed row. The table marks the proposed insertion point and announces pickup, insertion, cancellation, and drops that leave the order unchanged. React applies the group order after the drop. Dnd kit animates the overlay toward the lead row and transitions the rows into their new positions. Both animations honor reduced-motion preferences. [Drag adapter](../src/components/common/table/useTableDrag.ts)

| Function or callback | When it runs | What it does |
| --- | --- | --- |
| `onDragStart` | Dnd kit picks up the grip | Snapshots the row keys and the selected group in table order. An unselected grip picks up its own row. |
| `getDrop` | A target is supplied during drag or drop | Chooses the insertion edge from the pointer's position in the target row or, for keyboard movement, the target's position relative to the lead row. |
| `onCollision` | Dnd kit refreshes pointer collisions | Updates the insertion marker and announcement when the pointer crosses a row midpoint, changes rows, or leaves the targets. |
| `onDragOver` | The keyboard sensor changes the target row | Updates the insertion marker and announcement for the new target. |
| `sameTableOrder` | While a gesture or draft is active | Compares the sequence of keys. A changed sequence invalidates the move. Updates to cell values alone preserve the draft. |
| `onDragEnd` | Dnd kit drops or cancels the drag | Clears the marker and checks the target and starting order. It sends a valid move that changes the order to the internal `onPreview` callback. |
| `onPreview` and `previewTableRowMove` | After a valid drop | `onPreview` stores the move and its starting order in `useTable`. On render, `previewTableRowMove()` inserts the moving rows before `beforeKey`, or at the end when that key is absent. The table renders this draft and reports its active state through `onPreviewChange`, if supplied. |

The move carries `leadKey` to identify the row that shows the tick and cross, `keys` for the moving group in order, and optional `beforeKey` for the first row after the group. For an after-drop, `onDragEnd` takes that key from the next non-moving row in the loaded order. [Order calculation](../src/components/common/table/tableRowOrder.ts) · [Drag adapter](../src/components/common/table/useTableDrag.ts)

## Confirming or canceling

The caller can supply a `disabledReason` to block new gestures and confirmation while keeping any valid preview visible. The user can cancel the preview whenever its save is idle.

- **Cross.** The table's `cancel` callback clears the draft and renders the supplied rows again.
- **Tick.** The table's `confirmReorder()` calls the supplied `onConfirm(move)` once and pauses duplicate submissions while it runs. The save callback persists the move and supplies the updated rows. If it rejects, the table reports the error through `onError` when provided. When the save settles, the table clears the draft and the handle becomes available again. [Table state](../src/components/common/table/useTable.ts)

## List persistence

- In Lists, `onConfirm` sends the preview's `beforeKey` as `before_problem_id` through `POST /api/v1/lists/:listId/items/move`. If there is no next row, the request omits the field to append. The backend locks the owned list during the move, assigns sparse positions, and rebalances when needed.
- The response contains positions for the moved rows, or the entire list when `rebalanced` is true. A missing destination returns `409` and requires a new destination. Lists refetches after a failed write to reconcile the order before the user tries again. If selected problems were removed meanwhile, the server reports their IDs. Lists reports whether some or all of the selection was absent, and announces a confirmed save with a status toast. [List operations](../backend/LIST_OPERATIONS.md)

## Example

Given `[A, B, C, D, E]`, select `B` and `D` and drop the group before `A`. The table previews `[B, D, A, C, E]`. Confirm sends the following request body. Dropping at the end of the loaded list omits `before_problem_id`.

```json
{
    "problem_ids": ["B", "D"],
    "before_problem_id": "A"
}
```

## Verification

The shared-table test covers a selected group with numeric row keys. List integration tests cover pointer previews, confirmation, keyboard cancellation, and a rejected save. [Shared table tests](../tests/common/Table.test.tsx) · [List integration tests](../tests/list/ListIntegration.test.tsx)
