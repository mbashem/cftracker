import { createContext, type Key } from "react";

export interface ReorderControls {
    pendingKey?: Key;
    disabledReason?: string;
    confirmationDisabled: boolean;
    cancelDisabled: boolean;
    confirm: () => void;
    cancel: () => void;
}

export const TableReorderContext = createContext<ReorderControls | undefined>(undefined);
export const TableDragHandleContext = createContext<((element: HTMLButtonElement | null) => void) | undefined>(undefined);
